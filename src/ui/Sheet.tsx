import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from 'react'
import { MOTION, prefersReducedMotion } from './motion'

export interface SheetProps {
  open: boolean
  onClose: () => void
  /** Small line above the title. */
  eyebrow?: string
  title: string
  children: ReactNode
  /** Rendered at the right of the header, before the close button. */
  headerAction?: ReactNode
  className?: string
}

/**
 * The one bottom sheet every panel uses. It slides with a CSS transition, so
 * closing while it is still opening (or the reverse) simply turns around from
 * where it is. The header can be dragged down to dismiss; the sheet follows
 * the finger and either settles back or leaves at the speed it was thrown.
 */
export function Sheet({ open, onClose, eyebrow, title, children, headerAction, className }: SheetProps) {
  const [mounted, setMounted] = useState(open)
  const [shown, setShown] = useState(false)
  const panelRef = useRef<HTMLElement>(null)
  const backdropRef = useRef<HTMLDivElement>(null)
  const returnFocusRef = useRef<HTMLElement | null>(null)
  const onCloseRef = useRef(onClose)
  onCloseRef.current = onClose
  const drag = useRef<{ id: number; startY: number; lastY: number; lastT: number; velocity: number; height: number } | null>(null)

  useEffect(() => {
    if (open) {
      setMounted(true)
      return
    }
    setShown(false)
    const timer = window.setTimeout(() => setMounted(false), MOTION.sheetOut + 40)
    return () => window.clearTimeout(timer)
  }, [open])

  // Mount closed, then open on the next frame so the transition has a start.
  useLayoutEffect(() => {
    if (!mounted || !open) return
    const panel = panelRef.current
    const backdrop = backdropRef.current
    // A sheet thrown away by hand and reopened at once starts clean.
    if (panel) {
      panel.style.transition = ''
      panel.style.transform = ''
      void panel.offsetHeight
    }
    if (backdrop) {
      backdrop.style.transition = ''
      backdrop.style.opacity = ''
    }
    const frame = requestAnimationFrame(() => setShown(true))
    return () => cancelAnimationFrame(frame)
  }, [mounted, open])

  useEffect(() => {
    if (!open) return
    returnFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
    const panel = panelRef.current
    if (panel && !panel.contains(document.activeElement)) {
      const wanted = panel.querySelector<HTMLElement>('[data-autofocus]')
      ;(wanted ?? panel).focus({ preventScroll: true })
    }
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.stopPropagation()
        onCloseRef.current()
        return
      }
      if (event.key !== 'Tab') return
      // Keep the keyboard inside the sheet while it is open.
      const box = panelRef.current
      if (!box) return
      const stops = [...box.querySelectorAll<HTMLElement>(
        'button:not(:disabled), input:not(:disabled), a[href], [tabindex]:not([tabindex="-1"])',
      )].filter((element) => !element.closest('[inert]') && element.offsetParent !== null)
      if (stops.length === 0) {
        event.preventDefault()
        return
      }
      const first = stops[0]!
      const last = stops[stops.length - 1]!
      const active = document.activeElement
      if (!box.contains(active)) {
        event.preventDefault()
        first.focus()
      } else if (event.shiftKey && (active === first || active === box)) {
        event.preventDefault()
        last.focus()
      } else if (!event.shiftKey && active === last) {
        event.preventDefault()
        first.focus()
      }
    }
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('keydown', onKey)
      const target = returnFocusRef.current
      if (target && document.contains(target)) target.focus({ preventScroll: true })
    }
  }, [open, mounted])

  if (!mounted) return null

  function clearDragStyles() {
    const panel = panelRef.current
    const backdrop = backdropRef.current
    if (panel) {
      panel.style.transition = ''
      panel.style.transform = ''
    }
    if (backdrop) {
      backdrop.style.transition = ''
      backdrop.style.opacity = ''
    }
  }

  function onPointerDown(event: ReactPointerEvent<HTMLElement>) {
    if (event.button !== 0 || (event.target as HTMLElement).closest('button, a, input, label')) return
    const panel = panelRef.current
    if (!panel) return
    drag.current = {
      id: event.pointerId,
      startY: event.clientY,
      lastY: event.clientY,
      lastT: event.timeStamp,
      velocity: 0,
      height: panel.offsetHeight,
    }
    event.currentTarget.setPointerCapture(event.pointerId)
  }

  function onPointerMove(event: ReactPointerEvent<HTMLElement>) {
    const state = drag.current
    const panel = panelRef.current
    if (!state || state.id !== event.pointerId || !panel) return
    const raw = event.clientY - state.startY
    // Pulling up meets resistance instead of a hard stop.
    const offset = raw >= 0 ? raw : -Math.sqrt(-raw) * 2
    const elapsed = event.timeStamp - state.lastT
    if (elapsed > 0) {
      state.velocity = 0.7 * ((event.clientY - state.lastY) / elapsed) + 0.3 * state.velocity
    }
    state.lastY = event.clientY
    state.lastT = event.timeStamp
    panel.style.transition = 'none'
    panel.style.transform = `translate3d(0, ${offset}px, 0)`
    const backdrop = backdropRef.current
    if (backdrop) {
      backdrop.style.transition = 'none'
      backdrop.style.opacity = String(Math.max(0, 1 - Math.max(0, offset) / state.height))
    }
  }

  function onPointerEnd(event: ReactPointerEvent<HTMLElement>) {
    const state = drag.current
    const panel = panelRef.current
    if (!state || state.id !== event.pointerId) return
    drag.current = null
    const offset = event.clientY - state.startY
    const thrown = state.velocity > 0.5 && offset > 12
    if (panel && (thrown || offset > state.height * 0.3) && prefersReducedMotion()) {
      clearDragStyles()
      onCloseRef.current()
      return
    }
    if (panel && (thrown || offset > state.height * 0.3)) {
      // Leave at roughly the speed of the finger.
      const remaining = Math.max(0, state.height - offset)
      const speed = Math.max(state.velocity, 0.9)
      const duration = Math.min(MOTION.sheetOut, Math.max(120, remaining / speed))
      panel.style.transition = `transform ${duration}ms cubic-bezier(.3, 0, .8, .6)`
      panel.style.transform = 'translate3d(0, calc(100% + 32px), 0)'
      const backdrop = backdropRef.current
      if (backdrop) {
        backdrop.style.transition = `opacity ${duration}ms linear`
        backdrop.style.opacity = '0'
      }
      onCloseRef.current()
      return
    }
    // Settle back: hand control back to the stylesheet's transition.
    if (panel) void panel.offsetHeight
    clearDragStyles()
  }

  return (
    <div className={`sheet-layer${shown ? ' is-open' : ''}`}>
      <div
        ref={backdropRef}
        className="sheet-backdrop"
        onClick={onClose}
        aria-hidden="true"
      />
      <section
        ref={panelRef}
        className={`sheet${className ? ` ${className}` : ''}`}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        tabIndex={-1}
      >
        <header
          className="sheet__header"
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerEnd}
          onPointerCancel={onPointerEnd}
        >
          <div className="sheet__grab" aria-hidden="true" />
          <span className="tape tape--sheet" aria-hidden="true" />
          <div className="sheet__titles">
            {eyebrow && <p className="sheet__eyebrow">{eyebrow}</p>}
            <h2 className="sheet__title">{title}</h2>
          </div>
          {headerAction}
          <button type="button" className="icon-btn sheet__close" aria-label="关闭" onClick={onClose}>
            <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M7 7l10 10M17 7L7 17" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" /></svg>
          </button>
        </header>
        <div className="sheet__body">{children}</div>
      </section>
    </div>
  )
}

/** Keeps showing the last real value while a sheet slides away. */
export function useLast<T>(value: T | null | undefined): T | null {
  const ref = useRef<T | null>(value ?? null)
  if (value !== null && value !== undefined) ref.current = value
  return ref.current
}

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import { MOTION } from './motion'

export interface ToastOptions {
  /** Label of the one action, e.g. 撤销. */
  action?: string
  onAction?: () => void
  tone?: 'plain' | 'warn'
  duration?: number
}

interface ToastState extends ToastOptions {
  id: number
  text: string
  leaving: boolean
}

type ShowToast = (text: string, options?: ToastOptions) => void

const ToastContext = createContext<ShowToast>(() => {})

export function useToast(): ShowToast {
  return useContext(ToastContext)
}

/** One toast at a time. A new one replaces the old; hovering or focusing holds it. */
export function ToastProvider({ children }: { children: ReactNode }) {
  const [toast, setToast] = useState<ToastState | null>(null)
  const nextId = useRef(0)
  const timer = useRef<number | undefined>(undefined)
  const held = useRef(false)
  const current = useRef<ToastState | null>(null)
  const waiting = useRef<ToastState | null>(null)

  const dismiss = useCallback((id: number) => {
    setToast((current) => (current && current.id === id ? { ...current, leaving: true } : current))
    window.setTimeout(() => {
      if (current.current?.id !== id) return
      const next = waiting.current
      waiting.current = null
      current.current = next
      setToast(next)
      if (next) armRef.current(next)
    }, MOTION.toastOut)
  }, [])
  const armRef = useRef<(state: ToastState) => void>(() => {})

  const arm = useCallback((state: ToastState) => {
    window.clearTimeout(timer.current)
    const duration = state.duration ?? (state.action ? 7000 : 2400)
    timer.current = window.setTimeout(() => {
      if (held.current) arm(state)
      else dismiss(state.id)
    }, duration)
  }, [dismiss])
  armRef.current = arm

  const show = useCallback<ShowToast>((text, options = {}) => {
    nextId.current += 1
    const state: ToastState = { ...options, id: nextId.current, text, leaving: false }
    // A chance to undo is not pushed aside by mere news; the news waits its turn.
    if (current.current?.action && !state.action) {
      waiting.current = state
      return
    }
    waiting.current = null
    held.current = false
    current.current = state
    setToast(state)
    arm(state)
  }, [arm])

  useEffect(() => () => window.clearTimeout(timer.current), [])

  const value = useMemo(() => show, [show])

  return (
    <ToastContext.Provider value={value}>
      {children}
      <div className="toast-host" role="status" aria-live="polite">
        {toast && (
          <div
            key={toast.id}
            className={`toast toast--${toast.tone ?? 'plain'}${toast.leaving ? ' is-leaving' : ''}`}
            onPointerEnter={() => { held.current = true }}
            onPointerLeave={() => { held.current = false }}
            onFocus={() => { held.current = true }}
            onBlur={() => { held.current = false }}
          >
            <span>{toast.text}</span>
            {toast.action && (
              <button
                type="button"
                className="toast__action"
                onClick={() => {
                  toast.onAction?.()
                  dismiss(toast.id)
                }}
              >
                {toast.action}
              </button>
            )}
          </div>
        )}
      </div>
    </ToastContext.Provider>
  )
}

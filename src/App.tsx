import { useCallback, useEffect, useState } from 'react'
import { JoinView } from './components/JoinView'
import { Onboarding } from './components/Onboarding'
import { clearJoinFromUrl, readEntryIntent } from './lib/invite'
import { HomePage } from './pages/HomePage'
import { useBookStore } from './state/bookStore'
import { ToastProvider } from './ui/Toast'

/** Brings the field being typed in to where it can be seen, above the keyboard. */
function revealField(element: Element | null) {
  if (!(element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement)) return
  if (['checkbox', 'radio', 'file', 'range', 'button', 'submit'].includes(element.type)) return
  const viewport = window.visualViewport
  const top = viewport?.offsetTop ?? 0
  const bottom = top + (viewport?.height ?? window.innerHeight)
  const scroller = element.closest<HTMLElement>('.sheet__body')
  const box = (element.closest('.field') ?? element).getBoundingClientRect()
  if (scroller) {
    // Inside a sheet only the sheet scrolls. The field goes to the top of
    // what shows, label and all: the bottom of the screen cannot be trusted
    // (the keyboard's own bar and the sheet's button both sit over it).
    const frame = scroller.getBoundingClientRect()
    const low = Math.max(frame.top, top)
    const high = Math.min(frame.bottom, bottom)
    const group = element.closest('.form__group, .says, .card')?.getBoundingClientRect() ?? box
    const start = Math.min(group.top, box.top)
    if (start >= low + 4 && box.bottom <= low + (high - low) * 0.45) return
    scroller.scrollTo({ top: Math.max(0, scroller.scrollTop + start - low - 10), behavior: 'smooth' })
    return
  }
  if (box.top < top + 8 || box.bottom > bottom - 8) element.scrollIntoView({ block: 'center', behavior: 'smooth' })
}

/** Keeps sheets above the on-screen keyboard, and the field in use in sight. */
function useKeyboardInset() {
  useEffect(() => {
    const viewport = window.visualViewport
    if (!viewport) return
    let frame = 0
    let timers: number[] = []
    const reveal = () => {
      timers.forEach((timer) => window.clearTimeout(timer))
      // The keyboard slides in over a few hundred milliseconds; look again as it settles.
      timers = [60, 320, 620, 1000].map((delay) => window.setTimeout(() => revealField(document.activeElement), delay))
    }
    const update = () => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => {
        const inset = Math.max(0, window.innerHeight - viewport.height - viewport.offsetTop)
        document.documentElement.style.setProperty('--keyboard', `${Math.round(inset)}px`)
        document.documentElement.style.setProperty('--viewport-h', `${Math.round(viewport.height)}px`)
        // With the keyboard up, sheets grow some room at the end so their last field can still reach the top.
        document.documentElement.classList.toggle('keyboard-up', inset > 120)
        reveal()
      })
    }
    update()
    viewport.addEventListener('resize', update)
    viewport.addEventListener('scroll', update)
    document.addEventListener('focusin', reveal)
    return () => {
      cancelAnimationFrame(frame)
      timers.forEach((timer) => window.clearTimeout(timer))
      viewport.removeEventListener('resize', update)
      viewport.removeEventListener('scroll', update)
      document.removeEventListener('focusin', reveal)
    }
  }, [])
}

/** Says nothing for a moment: most opens are instant and need no "loading". */
function Loading({ text }: { text: string }) {
  return (
    <main className="page page--center" aria-busy="true">
      <p className="loading-line loading-line--late">{text}</p>
    </main>
  )
}

function Root() {
  const store = useBookStore()
  const { ready, book, member } = store
  const [intent] = useState(() => readEntryIntent(window.location))
  const [joinCode, setJoinCode] = useState(intent.joinCode)
  useKeyboardInset()

  const leaveJoin = useCallback(() => {
    clearJoinFromUrl()
    setJoinCode(null)
  }, [])

  // Already in the invited map on this phone: the link has nothing left to do.
  const alreadyThere = joinCode !== null && book?.inviteCode === joinCode && member !== null
  useEffect(() => {
    if (alreadyThere) leaveJoin()
  }, [alreadyThere, leaveJoin])

  let screen: { key: string; node: React.ReactNode }
  if (!ready) {
    screen = { key: 'loading', node: <Loading text="正在铺开地图…" /> }
  } else if (joinCode && !alreadyThere) {
    screen = {
      key: `join-${joinCode}`,
      node: (
        <JoinView
          code={joinCode}
          localPlaceCount={store.places.length}
          hasOwnMap={book !== null && member !== null}
          onCancel={leaveJoin}
          onEnter={async (view, role, profile) => {
            await store.enterInvite(view, role, profile)
            leaveJoin()
          }}
        />
      ),
    }
  } else if (book && member) {
    screen = { key: `home-${book.id}`, node: <HomePage store={store} /> }
  } else {
    screen = {
      key: 'onboarding',
      node: <Onboarding onCreate={store.createBook} onJoinCode={setJoinCode} />,
    }
  }

  return <div key={screen.key} className="screen">{screen.node}</div>
}

export default function App() {
  return (
    <ToastProvider>
      <Root />
    </ToastProvider>
  )
}

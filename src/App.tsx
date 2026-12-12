import { useCallback, useEffect, useState } from 'react'
import { JoinView } from './components/JoinView'
import { Onboarding } from './components/Onboarding'
import { clearJoinFromUrl, readEntryIntent } from './lib/invite'
import { HomePage } from './pages/HomePage'
import { useBookStore } from './state/bookStore'
import { ToastProvider } from './ui/Toast'

/** Keeps sheets above the on-screen keyboard. */
function useKeyboardInset() {
  useEffect(() => {
    const viewport = window.visualViewport
    if (!viewport) return
    let frame = 0
    const update = () => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => {
        const inset = Math.max(0, window.innerHeight - viewport.height - viewport.offsetTop)
        document.documentElement.style.setProperty('--keyboard', `${Math.round(inset)}px`)
        document.documentElement.style.setProperty('--viewport-h', `${Math.round(viewport.height)}px`)
      })
    }
    update()
    viewport.addEventListener('resize', update)
    viewport.addEventListener('scroll', update)
    return () => {
      cancelAnimationFrame(frame)
      viewport.removeEventListener('resize', update)
      viewport.removeEventListener('scroll', update)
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

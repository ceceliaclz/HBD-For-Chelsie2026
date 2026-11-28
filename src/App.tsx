import { useCallback, useEffect, useState } from 'react'
import { JoinView } from './components/JoinView'
import { Onboarding } from './components/Onboarding'
import { clearJoinFromUrl, readEntryIntent } from './lib/invite'
import { HomePage } from './pages/HomePage'
import { useBookStore } from './state/bookStore'
import {
  ORIGINAL_COUPLE_BOOK_ID,
  SHARED_INVITE_CODE,
  isOriginalBook,
} from './sync/syncEngine'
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
  const { ready, book, member, openShared } = store
  const [intent] = useState(() => readEntryIntent(window.location))
  const [joinCode, setJoinCode] = useState(intent.joinCode)
  const [legacyError, setLegacyError] = useState(false)
  const [legacyTry, setLegacyTry] = useState(0)
  useKeyboardInset()

  // The first couple's links (?as=rabbit / ?as=dog) and the map that came
  // before their shared one must always land in their shared map.
  const legacyRole = intent.legacyRole
    ?? (book?.id === ORIGINAL_COUPLE_BOOK_ID ? member?.role ?? 'rabbit' : null)
  const [legacyDeclined, setLegacyDeclined] = useState(false)
  const wantsLegacy = ready && legacyRole !== null && !joinCode && !legacyDeclined && (
    book === null || member === null || book.id === ORIGINAL_COUPLE_BOOK_ID
    || !isOriginalBook(book) || member.role !== legacyRole
  )
  // This phone already holds a different map with places on it. Entering the
  // shared map would bring those along, so ask first instead of just doing it.
  const legacyNeedsAsking = wantsLegacy && book !== null && member !== null
    && !isOriginalBook(book) && book.id !== ORIGINAL_COUPLE_BOOK_ID
    && (store.places.length > 0 || store.partnerJoined)
  const needLegacy = wantsLegacy && !legacyNeedsAsking

  useEffect(() => {
    if (!needLegacy || legacyRole === null || legacyError) return
    let cancelled = false
    const slow = window.setTimeout(() => {
      if (!cancelled) setLegacyError(true)
    }, 12000)
    void openShared(legacyRole)
      .catch(() => {
        if (!cancelled) setLegacyError(true)
      })
      .finally(() => window.clearTimeout(slow))
    return () => {
      cancelled = true
      window.clearTimeout(slow)
    }
  }, [needLegacy, legacyRole, legacyError, legacyTry, openShared])

  useEffect(() => {
    if (legacyNeedsAsking) setJoinCode(SHARED_INVITE_CODE)
  }, [legacyNeedsAsking])

  const leaveJoin = useCallback(() => {
    clearJoinFromUrl()
    setJoinCode(null)
    // Whatever was chosen on the join screen stands; the old link stops insisting.
    setLegacyDeclined(true)
  }, [])

  // Already in the invited map on this phone: the link has nothing left to do.
  const alreadyThere = joinCode !== null && book?.inviteCode === joinCode && member !== null
  useEffect(() => {
    if (alreadyThere) leaveJoin()
  }, [alreadyThere, leaveJoin])

  let screen: { key: string; node: React.ReactNode }
  if (!ready) {
    screen = { key: 'loading', node: <Loading text="正在铺开地图…" /> }
  } else if (needLegacy && !(book && member)) {
    // No map on this phone yet: wait for the shared one. (A phone that already
    // has a map shows it at once and moves over quietly in the background.)
    screen = legacyError
      ? {
          key: 'legacy-error',
          node: (
            <main className="page page--center">
              <section className="page__panel page__panel--narrow">
                <p className="page__art" aria-hidden="true">💤</p>
                <h1 className="page__title page__title--small">地图暂时打不开</h1>
                <p className="page__intro">网络好像在打盹。</p>
                <button
                  type="button"
                  className="btn btn--primary btn--block"
                  onClick={() => {
                    setLegacyError(false)
                    setLegacyTry((count) => count + 1)
                  }}
                >
                  再试一次
                </button>
              </section>
            </main>
          ),
        }
      : { key: 'loading', node: <Loading text="正在打开你们的地图…" /> }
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

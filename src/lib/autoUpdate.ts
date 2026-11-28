/**
 * Keeps an open page from growing old. Some in-app browsers hold on to the
 * page for days; a plain refresh there shows the same old copy. So the page
 * looks for a newer build itself and, at a moment when nothing is being
 * typed or edited, quietly moves over to it.
 */
const CHECK_EVERY_MS = 3 * 60 * 1000
const PARAM = 'v'
const DONE_KEY = 'map-updated-to'

function runningBuild(): string | null {
  const script = document.querySelector<HTMLScriptElement>('script[type="module"][src*="assets/index-"]')
  return /assets\/(index-[\w-]+\.js)/.exec(script?.src ?? '')?.[1] ?? null
}

function busy(): boolean {
  const active = document.activeElement
  return document.querySelector('.sheet-layer.is-open') !== null
    || active instanceof HTMLInputElement
    || active instanceof HTMLTextAreaElement
}

async function latestBuild(): Promise<string | null> {
  try {
    const response = await fetch(`${import.meta.env.BASE_URL}index.html`, { cache: 'no-store' })
    if (!response.ok) return null
    return /assets\/(index-[\w-]+\.js)/.exec(await response.text())?.[1] ?? null
  } catch {
    return null
  }
}

export function startAutoUpdate(): void {
  if (import.meta.env.DEV) return
  const mine = runningBuild()
  if (!mine) return

  // The marker that carried us to this build has done its job.
  const here = new URL(window.location.href)
  if (here.searchParams.has(PARAM)) {
    here.searchParams.delete(PARAM)
    window.history.replaceState(null, '', here.toString())
  }

  let lastCheck = 0
  let waiting: string | null = null

  const moveOver = (build: string) => {
    if (busy()) {
      waiting = build
      return
    }
    try {
      // Never go round in circles if a cache keeps serving the old page.
      if (sessionStorage.getItem(DONE_KEY) === build) return
      sessionStorage.setItem(DONE_KEY, build)
    } catch {
      return
    }
    const next = new URL(window.location.href)
    // A new address makes even a stubborn in-app browser fetch the page again.
    next.searchParams.set(PARAM, build.replace(/^index-|\.js$/g, ''))
    window.location.replace(next.toString())
  }

  const check = async () => {
    if (waiting) {
      moveOver(waiting)
      return
    }
    if (Date.now() - lastCheck < CHECK_EVERY_MS) return
    lastCheck = Date.now()
    const latest = await latestBuild()
    if (latest && latest !== mine) moveOver(latest)
  }

  window.setTimeout(() => { void check() }, 4000)
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') void check()
  })
  window.setInterval(() => {
    if (document.visibilityState === 'visible') void check()
  }, 60_000)
}

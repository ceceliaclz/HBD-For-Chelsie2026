/** One place for the motion numbers that JavaScript needs to share with the CSS. */
export const MOTION = {
  sheetIn: 320,
  sheetOut: 220,
  toastOut: 160,
  markerOut: 160,
} as const

export function prefersReducedMotion(): boolean {
  return typeof window !== 'undefined'
    && typeof window.matchMedia === 'function'
    && window.matchMedia('(prefers-reduced-motion: reduce)').matches
}

/** A tiny tap on phones that support it. Never required. */
export function tick(ms = 8): void {
  try {
    navigator.vibrate?.(ms)
  } catch {
    // No haptics here.
  }
}

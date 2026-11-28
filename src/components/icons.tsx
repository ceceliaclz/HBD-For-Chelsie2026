import type { ReactNode } from 'react'

function Icon({ children, size = 20 }: { children: ReactNode; size?: number }) {
  return (
    <svg
      className="icon"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.7}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {children}
    </svg>
  )
}

type P = { size?: number }

export const IconCamera = (p: P) => (
  <Icon {...p}>
    <path d="M4.5 8.5h2.1l1.2-2h8.4l1.2 2H19.5A1.5 1.5 0 0 1 21 10v8.5a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 18.5V10a1.5 1.5 0 0 1 1.5-1.5Z" />
    <circle cx="12" cy="14" r="3.2" />
  </Icon>
)
export const IconSettings = (p: P) => (
  <Icon {...p}>
    <circle cx="12" cy="12" r="3" />
    <path d="M12 3.5v2.2M12 18.3v2.2M4.9 6.4l1.6 1.6M17.5 16l1.6 1.6M3.5 12h2.2M18.3 12h2.2M4.9 17.6l1.6-1.6M17.5 8l1.6-1.6" />
  </Icon>
)
export const IconPlus = (p: P) => (<Icon {...p}><path d="M12 5.5v13M5.5 12h13" /></Icon>)
export const IconHeart = (p: P) => (
  <Icon {...p}>
    <path d="M12 19.5s-7-4.4-7-9A3.9 3.9 0 0 1 9 6.5c1.3 0 2.2.6 3 1.6.8-1 1.7-1.6 3-1.600a3.9 3.9 0 0 1 4 4c0 4.6-7 9-7 9Z" />
  </Icon>
)
export const IconSearch = (p: P) => (<Icon {...p}><circle cx="11" cy="11" r="6" /><path d="m15.5 15.5 4 4" /></Icon>)
export const IconCheck = (p: P) => (<Icon {...p}><path d="m5.5 12.5 4.2 4.2 8.8-9.4" /></Icon>)
export const IconPlay = (p: P) => (<Icon {...p}><path d="M8 5.500v13l10.5-6.500Z" fill="currentColor" /></Icon>)
export const IconStop = (p: P) => (<Icon {...p}><rect x="7" y="7" width="10" height="10" rx="2" fill="currentColor" /></Icon>)
export const IconShare = (p: P) => (
  <Icon {...p}><path d="M12 15V4.500M8 8l4-4 4 4M6 12.500v5.500a1.5 1.5 0 0 0 1.5 1.500h9A1.5 1.5 0 0 0 18 18v-5.5" /></Icon>
)
export const IconFootprint = (p: P) => (
  <Icon {...p}><circle cx="6" cy="17" r="1.6" fill="currentColor" /><circle cx="11" cy="11" r="1.6" fill="currentColor" /><circle cx="17.5" cy="7" r="1.6" fill="currentColor" /><path d="M7.5 15.5 9.5 12.700M12.8 10 15.8 8" strokeDasharray="0.1 3" /></Icon>
)
export const IconClose = (p: P) => (<Icon {...p}><path d="M7 7l10 10M17 7 7 17" /></Icon>)
export const IconChevron = (p: P) => (<Icon {...p}><path d="m9.5 6 6 6-6 6" /></Icon>)

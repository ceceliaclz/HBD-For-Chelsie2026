import type { ReactNode } from 'react'

/**
 * Something that appears or disappears inside a layout. The space opens and
 * closes smoothly instead of the content below jumping.
 */
export function Collapse({ open, children, className }: { open: boolean; children: ReactNode; className?: string }) {
  return (
    <div className={`collapse${open ? ' is-open' : ''}${className ? ` ${className}` : ''}`} aria-hidden={!open} inert={!open}>
      <div className="collapse__inner">{children}</div>
    </div>
  )
}

import { useRef } from 'react'

/** A number that rolls to its new value: up when it grows, down when it shrinks. */
export function RollingNumber({ value }: { value: number }) {
  const previous = useRef(value)
  const direction = useRef<'up' | 'down' | null>(null)
  const from = useRef(value)
  if (previous.current !== value) {
    direction.current = value > previous.current ? 'up' : 'down'
    from.current = previous.current
    previous.current = value
  }
  const moving = direction.current
  return (
    <span className="roll">
      <span className="visually-hidden">{value}</span>
      {moving && (
        <span key={`out-${from.current}-${value}`} className={`roll__digit roll__digit--out-${moving}`} aria-hidden="true">
          {from.current}
        </span>
      )}
      <span key={`in-${value}`} className={`roll__digit${moving ? ` roll__digit--in-${moving}` : ''}`} aria-hidden="true">
        {value}
      </span>
    </span>
  )
}

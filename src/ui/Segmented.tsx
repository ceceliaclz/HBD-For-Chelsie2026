import type { ReactNode } from 'react'

export interface SegmentedOption<T extends string> {
  value: T
  label: ReactNode
  /** Tints the thumb (used for the two people and "together"). */
  tone?: string
}

/**
 * Pick one of a few. The highlight slides from the old choice to the new one,
 * so it is obvious what changed.
 */
export function Segmented<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string
  value: T
  options: Array<SegmentedOption<T>>
  onChange: (value: T) => void
}) {
  const index = Math.max(0, options.findIndex((option) => option.value === value))
  return (
    <div
      className="segmented"
      role="radiogroup"
      aria-label={label}
      data-tone={options[index]?.tone ?? 'accent'}
      style={{ '--seg-count': options.length, '--seg-index': index } as React.CSSProperties}
    >
      <span className="segmented__thumb" aria-hidden="true" />
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          role="radio"
          aria-checked={option.value === value}
          className="segmented__option"
          onClick={() => {
            if (option.value !== value) onChange(option.value)
          }}
        >
          {option.label}
        </button>
      ))}
    </div>
  )
}

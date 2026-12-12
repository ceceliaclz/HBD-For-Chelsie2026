import { useEffect, useMemo, useState } from 'react'
import { Collapse } from './Collapse'

const WEEKDAYS = ['一', '二', '三', '四', '五', '六', '日']

function pad(value: number): string {
  return String(value).padStart(2, '0')
}

function iso(year: number, month: number, day: number): string {
  return `${year}-${pad(month)}-${pad(day)}`
}

function parts(value: string): { year: number; month: number; day: number } | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value)
  return match ? { year: Number(match[1]), month: Number(match[2]), day: Number(match[3]) } : null
}

/**
 * A date, picked from a little paper calendar that opens in place — the same
 * on every phone, and in the same hand as the rest of the page.
 */
export function DateField({
  value,
  onChange,
  max,
  placeholder = '选个日子',
  label,
}: {
  value: string
  onChange: (value: string) => void
  /** The last day that can be picked, as YYYY-MM-DD. */
  max: string
  placeholder?: string
  label: string
}) {
  const chosen = parts(value)
  const last = parts(max)!
  const [open, setOpen] = useState(false)
  const [years, setYears] = useState(false)
  const [view, setView] = useState(() => ({ year: (chosen ?? last).year, month: (chosen ?? last).month }))

  // Opening always starts on the chosen month (or this one).
  useEffect(() => {
    if (!open) return
    const start = parts(value) ?? parts(max)!
    setView({ year: start.year, month: start.month })
    setYears(false)
  }, [open, value, max])

  const days = useMemo(() => {
    const first = new Date(view.year, view.month - 1, 1)
    const lead = (first.getDay() + 6) % 7
    const count = new Date(view.year, view.month, 0).getDate()
    return [
      ...Array.from({ length: lead }, () => null),
      ...Array.from({ length: count }, (_, index) => index + 1),
    ]
  }, [view])

  const atEnd = view.year > last.year || (view.year === last.year && view.month >= last.month)
  const step = (by: number) => {
    setView((current) => {
      const month = current.month + by
      if (month < 1) return { year: current.year - 1, month: 12 }
      if (month > 12) return { year: current.year + 1, month: 1 }
      return { year: current.year, month }
    })
  }
  const pick = (next: string) => {
    onChange(next)
    setOpen(false)
  }

  return (
    <div className={`date-field${open ? ' is-open' : ''}`}>
      {/* The plain input stays for assistive tech and tests; people use the calendar. */}
      <input
        className="date-field__native"
        type="date"
        tabIndex={-1}
        aria-hidden="true"
        value={value}
        max={max}
        onChange={(event) => onChange(event.target.value)}
      />
      <button
        type="button"
        className="field date-field__button"
        aria-label={label}
        aria-expanded={open}
        onClick={() => setOpen((on) => !on)}
      >
        <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">
          <path d="M5.2 6.400h13.600q1.2 0 1.2 1.200v10.800q0 1.2-1.2 1.200H5.200q-1.2 0-1.2-1.200V7.600q0-1.2 1.2-1.200ZM4.2 10.200h15.600M8.4 4.200v3.600M15.6 4.200v3.6" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
        <span className={chosen ? '' : 'date-field__empty'}>
          {chosen ? `${chosen.year}年${chosen.month}月${chosen.day}日` : placeholder}
        </span>
      </button>
      <Collapse open={open}>
        <div className="calendar">
          <div className="calendar__head">
            <button type="button" className="calendar__nav" aria-label="上个月" onClick={() => step(-1)}>‹</button>
            <button type="button" className="calendar__title" aria-expanded={years} onClick={() => setYears((on) => !on)}>
              {view.year}年 {view.month}月 <span aria-hidden="true">{years ? '▴' : '▾'}</span>
            </button>
            <button type="button" className="calendar__nav" aria-label="下个月" disabled={atEnd} onClick={() => step(1)}>›</button>
          </div>
          {years ? (
            <div className="calendar__years">
              {Array.from({ length: last.year - 1999 }, (_, index) => last.year - index).map((year) => (
                <button
                  key={year}
                  type="button"
                  className="calendar__year"
                  aria-pressed={year === view.year}
                  onClick={() => {
                    setView((current) => ({ year, month: year === last.year ? Math.min(current.month, last.month) : current.month }))
                    setYears(false)
                  }}
                >
                  {year}
                </button>
              ))}
            </div>
          ) : (
            <>
              <div className="calendar__week" aria-hidden="true">
                {WEEKDAYS.map((day) => <span key={day}>{day}</span>)}
              </div>
              <div className="calendar__days">
                {days.map((day, index) => {
                  if (day === null) return <span key={`gap-${index}`} />
                  const date = iso(view.year, view.month, day)
                  return (
                    <button
                      key={date}
                      type="button"
                      className="calendar__day"
                      data-day={date}
                      aria-pressed={date === value}
                      aria-current={date === max ? 'date' : undefined}
                      disabled={date > max}
                      onClick={() => pick(date)}
                    >
                      {day}
                    </button>
                  )
                })}
              </div>
            </>
          )}
          <div className="calendar__foot">
            {value && <button type="button" className="calendar__link" onClick={() => pick('')}>不记日期</button>}
            <button type="button" className="calendar__link" onClick={() => pick(max)}>就是今天</button>
          </div>
        </div>
      </Collapse>
    </div>
  )
}

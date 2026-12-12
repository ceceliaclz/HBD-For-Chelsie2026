import { useMemo, useState } from 'react'
import type { Place } from '../domain/types'
import { placeLabel } from '../geo/placeLabel'

/**
 * The trip, laid out along a pencil line: a play button, then every dated
 * place of the chosen year in order. Tap a stop to go there.
 */
/** A little vinyl record: it turns while the trip plays. */
export function Record({ spinning, label }: { spinning: boolean; label?: string }) {
  return (
    <span className={`record${spinning ? ' is-spinning' : ''}`} aria-hidden="true">
      <svg className="record__disc" viewBox="0 0 48 48">
        <circle className="record__vinyl" cx="24" cy="24" r="22.5" />
        <circle className="record__groove" cx="24" cy="24" r="18.5" />
        <circle className="record__groove" cx="24" cy="24" r="15" />
        <path className="record__shine" d="M9.5 15.5A17 17 0 0 1 17 8.600M38.5 32.500A17 17 0 0 1 31 39.4" />
        <circle className="record__label" cx="24" cy="24" r="9.5" />
        <circle className="record__hole" cx="24" cy="24" r="1.6" />
      </svg>
      {label && <span className="record__year">{label}</span>}
      <svg className="record__arm" viewBox="0 0 20 34">
        <circle cx="14" cy="5" r="3.2" />
        <path d="M14 5 12.5 20 6 28.5" />
        <path className="record__head" d="M3.5 26 8.5 30.5" />
      </svg>
    </span>
  )
}

export function Timeline({
  stops,
  years,
  year,
  onYear,
  playing,
  canPlay,
  routeShown,
  activeId,
  onPlay,
  onPick,
  onHideRoute,
  onClose,
}: {
  /** Dated places of the chosen year, oldest first. */
  stops: Place[]
  years: string[]
  year: string
  onYear: (year: string) => void
  playing: boolean
  canPlay: boolean
  routeShown: boolean
  activeId: string | null
  onPlay: () => void
  onPick: (place: Place) => void
  onHideRoute: () => void
  onClose: () => void
}) {
  const [picking, setPicking] = useState(false)
  const nodes = useMemo(() => stops.map((place) => {
    const [, , month, day] = /^(\d{4})-(\d{2})-(\d{2})/.exec(place.visitedOn ?? '') ?? []
    return { place, when: month ? `${Number(month)}.${Number(day)}` : '' }
  }), [stops])

  return (
    <nav className={`timeline${playing ? ' is-playing' : ''}`} aria-label="按时间看我们的旅行">
      <div className="timeline__lead">
        <button
          type="button"
          className="timeline__play"
          aria-label={playing ? '暂停回放' : '回放这一年的旅行'}
          aria-pressed={playing}
          disabled={!canPlay}
          onClick={onPlay}
        >
          <Record spinning={playing} />
        </button>
        {years.length > 1 ? (
          <div className="year-pick">
            <button
              type="button"
              className="timeline__year"
              aria-label={`${year} 年，换一年`}
              aria-expanded={picking}
              onClick={() => setPicking((on) => !on)}
            >
              {year}
            </button>
            {picking && (
              <>
                <button type="button" className="year-pick__veil" aria-label="收起年份" onClick={() => setPicking(false)} />
                <ul className="year-pick__list" role="listbox" aria-label="选择年份">
                  {[...years].reverse().map((item) => (
                    <li key={item}>
                      <button
                        type="button"
                        role="option"
                        aria-selected={item === year}
                        className="year-pick__year"
                        onClick={() => {
                          setPicking(false)
                          if (item !== year) onYear(item)
                        }}
                      >
                        {item}
                      </button>
                    </li>
                  ))}
                </ul>
              </>
            )}
          </div>
        ) : (
          <span className="timeline__year timeline__year--only">{year}</span>
        )}
      </div>
      <ol className="timeline__track">
        {nodes.map(({ place, when }) => (
          <li key={place.id}>
            <button
              type="button"
              className="timeline__stop"
              aria-current={activeId === place.id}
              onClick={() => onPick(place)}
            >
              <span className="timeline__when">{when}</span>
              <span className="timeline__dot" aria-hidden="true" />
              <span className="timeline__name">{placeLabel(place)}</span>
            </button>
          </li>
        ))}
      </ol>
      {!playing && (
        <button type="button" className="timeline__hide" onClick={routeShown ? onHideRoute : onClose}>
          {routeShown ? '收起路线' : '收起'}
        </button>
      )}
    </nav>
  )
}

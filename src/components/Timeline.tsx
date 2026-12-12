import { useMemo } from 'react'
import type { Place } from '../domain/types'
import { placeLabel } from '../geo/placeLabel'

/**
 * The trip, laid out along a pencil line: a play button, then every dated
 * place of the chosen year in order. Tap a stop to go there.
 */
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
}) {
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
          <svg viewBox="0 0 26 26" aria-hidden="true">
            <path className="timeline__ring" d="M15.6 2.9C9.9 1.2 3.8 5.2 2.8 11.3 1.5 17.2 5.7 22.8 11.6 23.3 17.4 24.2 22.9 20.2 23.3 14.1 24 8.5 20.5 3.7 15 3.1" />
            {playing
              ? <path d="M10.1 8.200Q10.4 12.6 9.9 17.700M15.9 8.5 15.6 17.4" />
              : <path d="M10.2 7.900Q14 10 18.2 12.700L10 18Q10.5 13.4 10.2 7.900Z" />}
          </svg>
        </button>
        {years.length > 1 ? (
          <select
            className="timeline__year"
            aria-label="选择年份"
            value={year}
            onChange={(event) => onYear(event.target.value)}
          >
            {years.map((item) => <option key={item} value={item}>{item}</option>)}
          </select>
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
      {routeShown && !playing && (
        <button type="button" className="timeline__hide" onClick={onHideRoute}>收起路线</button>
      )}
    </nav>
  )
}

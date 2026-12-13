import { useMemo } from 'react'
import { COUNTRY_TOTAL, computeProgress, flagOf } from '../domain/progress'
import type { Place } from '../domain/types'
import { placeLabel } from '../geo/placeLabel'
import { Plane } from '../ui/Car'
import { Sheet } from '../ui/Sheet'

function Bar({ value, from = 0, to, riders }: { value: number; from?: number; to: number; riders: string[] }) {
  const share = Math.max(0, Math.min(1, (value - from) / Math.max(1, to - from)))
  return (
    <div className="bar" role="progressbar" aria-valuemin={from} aria-valuemax={to} aria-valuenow={value}>
      {/* Never quite empty: one lit place already shows. */}
      <div className="bar__fill" style={{ width: `${Math.max(value > from ? 6 : 0, share * 100)}%` }}>
        <span className="bar__runner"><Plane riders={riders} /></span>
      </div>
    </div>
  )
}

/**
 * How much of the world is lit so far — by continent, country and city.
 */
export function ProgressSheet({
  open,
  places,
  riders,
  countryName,
  onClose,
  onPlace,
}: {
  open: boolean
  places: Place[]
  /** Who rides the little plane along the bars. */
  riders: string[]
  countryName: (code: string) => string
  onClose: () => void
  onPlace: (place: Place) => void
}) {
  const progress = useMemo(() => computeProgress(places), [places])
  const share = (progress.countries.length / COUNTRY_TOTAL) * 100
  const left = progress.cityGoal - progress.cities.length

  return (
    <Sheet open={open} onClose={onClose} eyebrow="我们的小世界" title="点亮进度" className="progress">
      <p className="progress__lead">
        {progress.countries.length === 0
          ? '还没有点亮的地方，从第一处开始吧。'
          : <>地球已经被我们点亮了 <strong>{share < 10 ? share.toFixed(1) : Math.round(share)}%</strong>，慢慢来，还有好多地方等着。</>}
      </p>

      <section className="progress__block">
        <h3 className="progress__head"><span>五大洲</span><b>{progress.continentCount}<i>/5</i></b></h3>
        <ul className="rings">
          {progress.continents.map((continent, index) => {
            const lit = continent.countries.length > 0
            return (
              <li key={continent.key} className={`ring${lit ? ' is-lit' : ''}`} style={{ '--i': index } as React.CSSProperties}>
                <span className="ring__stamp" aria-hidden="true">{lit ? continent.emoji : '？'}</span>
                <span className="ring__name">{continent.name}</span>
                <span className="ring__count">{lit ? `${continent.countries.length}/${continent.total} 国` : '待解锁'}</span>
              </li>
            )
          })}
        </ul>
      </section>

      <section className="progress__block">
        <h3 className="progress__head"><span>国家</span><b>{progress.countries.length}<i>/{COUNTRY_TOTAL}</i></b></h3>
        <Bar value={progress.countries.length} to={COUNTRY_TOTAL} riders={riders} />
        {progress.countries.length > 0 && (
          <ul className="stickers">
            {progress.countries.map((code, index) => (
              <li key={code} className="sticker" style={{ '--i': index } as React.CSSProperties}>
                <span aria-hidden="true">{flagOf(code)}</span>{countryName(code)}
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="progress__block">
        <h3 className="progress__head"><span>城市</span><b>{progress.cities.length}<i>/{progress.cityGoal}</i></b></h3>
        <Bar value={progress.cities.length} from={progress.cityFrom} to={progress.cityGoal} riders={riders} />
        <p className="progress__note">
          {progress.cities.length === 0 ? `第一个小目标：${progress.cityGoal} 座城` : `再点亮 ${left} 座，就到 ${progress.cityGoal} 城啦`}
        </p>
        {progress.cities.length > 0 && (
          <ul className="stickers">
            {progress.cities.map((place, index) => (
              <li key={place.id} style={{ '--i': index } as React.CSSProperties}>
                <button type="button" className="sticker sticker--city" onClick={() => onPlace(place)}>
                  {placeLabel(place)}
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>
    </Sheet>
  )
}

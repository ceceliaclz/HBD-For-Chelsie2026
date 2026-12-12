import { useEffect, useMemo, useState, type FormEvent } from 'react'
import type { Profiles } from '../domain/profiles'
import type { Place, Role, Visitor } from '../domain/types'
import { isWish } from '../domain/wishes'
import { countryLabel, formatCityLabel, searchCities, searchCountries, type CityHit } from '../geo/citySearch'
import { localToday } from '../lib/dates'
import type { PlaceInput } from '../state/bookStore'
import { placeKey } from '../storage/keys'
import { Collapse } from '../ui/Collapse'
import { Segmented } from '../ui/Segmented'
import { Sheet } from '../ui/Sheet'
import { IconCheck, IconSearch } from './icons'
import { visitorOptions } from './visitorOptions'

export type PlaceFormMode = 'visited' | 'wish'

export interface PlaceFormSheetProps {
  open: boolean
  mode: PlaceFormMode
  /** Set when the form was opened by pressing on the map. */
  initialPlace?: PlaceInput | null
  places: Place[]
  profiles: Profiles
  myRole: Role
  onClose(): void
  onSubmit(
    hit: PlaceInput,
    visitor: Visitor,
    details: { mode: PlaceFormMode; visitedOn?: string; note?: string },
  ): void
  onOpenExisting(place: Place): void
}

type HitId = Pick<CityHit, 'name' | 'countryCode'> & { placeType: string }

function sameHit(a: HitId | null, b: HitId): boolean {
  return a !== null && a.placeType === b.placeType && a.name === b.name && a.countryCode === b.countryCode
}

function savedKey(hit: PlaceInput): string {
  return placeKey({ placeType: hit.placeType, countryCode: hit.countryCode, name: hit.nameZh ?? hit.name })
}

export function PlaceFormSheet({
  open,
  mode: initialMode,
  initialPlace,
  places,
  profiles,
  myRole,
  onClose,
  onSubmit,
  onOpenExisting,
}: PlaceFormSheetProps) {
  const [mode, setMode] = useState<PlaceFormMode>(initialMode)
  const [query, setQuery] = useState('')
  const [picked, setPicked] = useState<PlaceInput | null>(null)
  const [visitor, setVisitor] = useState<Visitor>('together')
  const [visitedOn, setVisitedOn] = useState('')
  const [note, setNote] = useState('')

  useEffect(() => {
    if (!open) return
    setMode(initialMode)
    setQuery('')
    setPicked(initialPlace ?? null)
    setVisitor('together')
    setVisitedOn('')
    setNote('')
  }, [open, initialMode, initialPlace])

  const results = useMemo<PlaceInput[]>(() => {
    const countries = searchCountries(query).map((country) => ({
      placeType: 'country' as const,
      name: country.label,
      countryCode: country.countryCode,
      countryName: country.englishName,
      lat: country.lat,
      lng: country.lng,
    }))
    // A country that matches exactly leads; otherwise cities come first.
    const cities = searchCities(query, 6).map((hit) => ({ ...hit, placeType: 'city' as const }))
    const exact = countries.filter((country) => country.name === query.trim())
    const rest = countries.filter((country) => !exact.includes(country))
    return [...exact, ...cities, ...rest].slice(0, 7)
  }, [query])
  const savedByKey = useMemo(() => new Map(places.map((place) => [placeKey(place), place])), [places])

  // The best match is chosen for you; tap another row to change it.
  const selected: PlaceInput | null = picked ?? results[0] ?? null
  const existing = selected ? savedByKey.get(savedKey(selected)) ?? null : null
  const alreadyVisited = existing !== null && !isWish(existing)
  const alreadyWished = existing !== null && isWish(existing) && mode === 'wish'
  const selectedName = selected ? selected.nameZh ?? selected.name : ''

  function submit(event: FormEvent) {
    event.preventDefault()
    if (!selected) return
    if (existing && (alreadyVisited || alreadyWished)) {
      onOpenExisting(existing)
      return
    }
    onSubmit(selected, visitor, {
      mode,
      ...(mode === 'visited' && visitedOn ? { visitedOn } : {}),
      ...(mode === 'wish' && note.trim() ? { note: note.trim() } : {}),
    })
  }

  const rows: PlaceInput[] = picked && !results.some((hit) => sameHit(picked, hit))
    ? [picked, ...results]
    : results
  const submitLabel = !selected
    ? '先搜一个地方'
    : alreadyVisited
      ? `${selectedName} 已经点亮啦 · 去看看`
      : alreadyWished
        ? `${selectedName} 已在心愿单 · 去看看`
        : mode === 'visited' ? `点亮 ${selectedName}` : `想去 ${selectedName}`

  return (
    <Sheet
      open={open}
      onClose={onClose}
      eyebrow={mode === 'visited' ? '记下一处' : '还没去'}
      title={mode === 'visited' ? '点亮新地方' : '添加心愿'}
      className="classic"
    >
      <form className="form" onSubmit={submit}>
        <Segmented
          label="去过还是想去"
          value={mode}
          onChange={setMode}
          options={[
            { value: 'visited', label: '去过' },
            { value: 'wish', label: '想去' },
          ]}
        />

        <label className="field field--search">
          <IconSearch size={18} />
          <input
            type="search"
            value={query}
            enterKeyHint="search"
            autoComplete="off"
            autoCorrect="off"
            spellCheck={false}
            {...(initialPlace ? {} : { 'data-autofocus': true })}
            placeholder={picked && !query ? `${picked.nameZh ?? picked.name} · 也可以搜别的` : '搜城市或国家'}
            aria-label="搜城市或国家"
            onChange={(event) => {
              setQuery(event.target.value)
              setPicked(null)
            }}
          />
        </label>

        <Collapse open={rows.length > 0 || query.trim().length > 0}>
          <div className="results results--search" role="listbox" aria-label="搜索结果">
            {rows.length === 0 && (
              <p className="results__empty">没找到「{query.trim()}」，换个写法试试</p>
            )}
            {rows.map((hit) => {
              const isSelected = sameHit(selected, hit)
              const saved = savedByKey.get(savedKey(hit))
              return (
                <button
                  type="button"
                  key={`${hit.placeType}-${hit.countryCode}-${hit.name}`}
                  role="option"
                  aria-selected={isSelected}
                  className="result"
                  onClick={() => setPicked(hit)}
                >
                  <span className="result__text">
                    <strong>{hit.placeType === 'country' ? countryLabel(hit.countryCode, hit.name) : formatCityLabel(hit)}</strong>
                    <small>{hit.placeType === 'country' ? '整个国家 / 地区' : countryLabel(hit.countryCode, hit.countryName)}</small>
                  </span>
                  {saved && <span className="tag">{isWish(saved) ? '在心愿单' : '已点亮'}</span>}
                  <span className="result__check" aria-hidden="true"><IconCheck size={18} /></span>
                </button>
              )
            })}
          </div>
        </Collapse>

        <Collapse open={!alreadyVisited && !alreadyWished}>
          <div className="form__group">
            <span className="form__label">{mode === 'visited' ? '谁去过' : '谁想去'}</span>
            <Segmented
              label={mode === 'visited' ? '谁去过' : '谁想去'}
              value={visitor}
              onChange={setVisitor}
              options={visitorOptions(profiles, myRole)}
            />
          </div>
          <div className="swap">
            <Collapse open={mode === 'visited'}>
              <label className="form__group">
                <span className="form__label">哪天去的（可不填）</span>
                <input
                  className="field"
                  type="date"
                  value={visitedOn}
                  max={localToday()}
                  onChange={(event) => setVisitedOn(event.target.value)}
                />
              </label>
            </Collapse>
            <Collapse open={mode === 'wish'}>
              <label className="form__group">
                <span className="form__label">为什么想去？（可不填）</span>
                <input
                  className="field"
                  type="text"
                  value={note}
                  maxLength={80}
                  placeholder="一句话就好"
                  onChange={(event) => setNote(event.target.value)}
                />
              </label>
            </Collapse>
          </div>
        </Collapse>

        <div className="form__submit">
          <button className="btn btn--primary btn--block" type="submit" disabled={!selected}>
            {submitLabel}
          </button>
        </div>
      </form>
    </Sheet>
  )
}

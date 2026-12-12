import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { Globe } from '../globe/Globe'
import { IconCamera, IconHeart, IconSettings } from '../components/icons'
import { Record, Timeline } from '../components/Timeline'
import { datedStops } from '../lib/footprint'
import { MapView, flatView, type MapHandle } from '../components/MapView'
import { ProgressSheet } from '../components/ProgressSheet'
import { flagOf, milestones } from '../domain/progress'
import { Celebration, type Cheer } from '../ui/Celebration'
import { PlaceFormSheet, type PlaceFormMode } from '../components/PlaceFormSheet'
import { PlaceSheet } from '../components/PlaceSheet'
import { SettingsSheet } from '../components/SettingsSheet'
import { useFootprint } from '../components/useFootprint'
import { WishListSheet } from '../components/WishListSheet'
import { otherRole, visitorEmoji, visitorName } from '../domain/profiles'
import { computeStats } from '../domain/stats'
import type { Place, PlaceFilter, Visitor } from '../domain/types'
import { isVisited, isWish } from '../domain/wishes'
import { approxPlaceFromLngLat } from '../geo/reverseApprox'
import { countryLabel, warmSearch } from '../geo/citySearch'
import { placeLabel } from '../geo/placeLabel'
import { captureMemoryCard, formatCardDate, saveMemoryCard } from '../lib/captureMemoryCard'
import { localToday, prettyDate } from '../lib/dates'
import { earliestPhotoDate } from '../lib/exifDate'
import { inviteLink } from '../lib/invite'
import { filesToPhotoUrls } from '../lib/photos'
import type { BookStore, PlaceInput } from '../state/bookStore'
import { placeKey } from '../storage/keys'
import { Collapse } from '../ui/Collapse'
import { RollingNumber } from '../ui/RollingNumber'
import { useLast } from '../ui/Sheet'
import { useToast } from '../ui/Toast'

type OpenSheet =
  | { kind: 'form'; mode: PlaceFormMode; initial: PlaceInput | null }
  | { kind: 'place'; id: string }
  | { kind: 'wishes' }
  | { kind: 'progress' }
  | { kind: 'settings' }
  | null

export function HomePage({ store }: { store: BookStore }) {
  const {
    places, profiles, partnerJoined, photosTravel, syncStatus, news,
    addPlace, editPlace, restorePlace, removePlace, updateProfile, sync,
    addPhotos: storePhotos, removePhoto: dropPhoto, words, setWord,
  } = store
  const book = store.book!
  const member = store.member!
  const toast = useToast()
  const [filter, setFilter] = useState<PlaceFilter>('all')
  const [sheet, setSheet] = useState<OpenSheet>(null)
  const [map, setMap] = useState<Globe | null>(null)
  const [capturing, setCapturing] = useState(false)
  const [cheer, setCheer] = useState<Cheer | null>(null)
  const [inviting, setInviting] = useState(false)
  const mapHandle = useRef<MapHandle>(null)
  const me = profiles[member.role]
  const partner = profiles[otherRole(member.role)]
  const years = useMemo(
    () => [...new Set(datedStops(places, filter).map((place) => (place.visitedOn ?? '').slice(0, 4)))].sort(),
    [places, filter],
  )
  const [pickedYear, setPickedYear] = useState<string | null>(null)
  // The newest year unless another was chosen (and still exists).
  const year = pickedYear && years.includes(pickedYear) ? pickedYear : years[years.length - 1] ?? ''
  const spoken = useMemo(() => new Set(Object.keys(words).filter((id) => words[id]?.rabbit || words[id]?.dog)), [words])
  const riders = useMemo(() => (partnerJoined ? [me.emoji, partner.emoji] : [me.emoji]), [me.emoji, partner.emoji, partnerJoined])
  const [timelineOpen, setTimelineOpen] = useState(false)
  const footprint = useFootprint(map, places, filter, {
    year,
    spoken,
    riders,
  })
  // The timeline is put away like a record in its sleeve; playing brings it out.
  const timelineShown = timelineOpen || footprint.playing || footprint.shown


  useEffect(() => { warmSearch() }, [])

  const stats = useMemo(() => computeStats(places), [places])
  const visited = useMemo(() => places.filter(isVisited), [places])
  const wishCount = places.length - visited.length
  // Filters only earn their place once there is more than one kind of footprint.
  const visitorsPresent = useMemo(() => new Set(visited.map((place) => place.visitor)), [visited])
  const showFilters = visitorsPresent.size > 1
  useEffect(() => {
    if (filter !== 'all' && !visitorsPresent.has(filter as Visitor)) setFilter('all')
  }, [filter, visitorsPresent])

  const formSheet = useLast(sheet?.kind === 'form' ? sheet : null)
  const openPlaceId = sheet?.kind === 'place' ? sheet.id : null
  const openPlace = useLast(places.find((place) => place.id === openPlaceId) ?? null)
  useEffect(() => {
    if (!openPlaceId || places.some((place) => place.id === openPlaceId)) return
    // A sync can hand a place the cloud's id; follow it. If the place itself
    // is gone (removed on the other phone), the sheet closes.
    const same = openPlace ? places.find((place) => placeKey(place) === placeKey(openPlace)) : undefined
    setSheet(same ? { kind: 'place', id: same.id } : null)
  }, [openPlaceId, openPlace, places])

  /* ---------------------------------------------------- news from the cloud */
  const seenNews = useRef(0)
  useEffect(() => {
    if (!news || news.at === seenNews.current) return
    seenNews.current = news.at
    mapHandle.current?.pulse(news.places.map((place) => place.id))
    const first = news.places[0]!
    const verb = isWish(first) ? '想去' : '点亮了'
    toast(news.places.length === 1
      ? `${partner.name} ${verb} ${placeLabel(first)}`
      : `${partner.name} 新添了 ${news.places.length} 个地方`)
  }, [news, partner.name, toast])

  /* ---------------------------------------------------------- celebrating */
  /** A newly lit place gets a little party, and is told what it adds up to. */
  function celebrate(place: Place, before: Place[]) {
    const after = [...before.filter((other) => other.id !== place.id), { ...place, status: undefined }]
    const made = milestones(before, after, place)
    const lines: string[] = []
    if (made.continent) lines.push(`新大洲 · ${made.continent}`)
    if (made.country) lines.push(`第 ${made.country} 个国家`)
    if (place.placeType === 'city') lines.push(`第 ${made.city} 座城`)
    setCheer({
      id: Date.now(),
      title: placeLabel(place),
      lines,
      emoji: made.continent ? '🌏' : made.country ? '🎉' : '✨',
      stamp: flagOf(place.countryCode),
      to: partnerJoined ? `${me.name} & ${partner.name}` : me.name,
      date: prettyDate(place.visitedOn ?? localToday()),
    })
  }

  /* ------------------------------------------------------------- adding */
  async function submitPlace(
    hit: PlaceInput,
    visitor: Visitor,
    details: { mode: PlaceFormMode; visitedOn?: string; note?: string },
  ) {
    const key = placeKey({ placeType: hit.placeType, countryCode: hit.countryCode, name: hit.nameZh ?? hit.name })
    const before = places.find((place) => placeKey(place) === key) ?? null
    setSheet(null)
    if (filter !== 'all' && details.mode === 'visited' && visitor !== filter) setFilter('all')
    const saved = await addPlace(hit, visitor, {
      wish: details.mode === 'wish',
      visitedOn: details.visitedOn,
      note: details.note,
    })
    requestAnimationFrame(() => mapHandle.current?.focusPlace(saved))
    // A newly lit place is announced by its postcard; that needs no second notice.
    if (details.mode === 'visited') {
      if (!(before && isVisited(before))) celebrate(saved, places)
      return
    }
    toast(`${placeLabel(saved)} 放进心愿了 ♡`, {
      action: '撤销',
      onAction: () => {
        if (before) void restorePlace(before)
        else void removePlace(saved)
      },
    })
  }

  /* ------------------------------------------------------------ editing */
  function undoable(text: string, before: Place | null, cloud = true) {
    toast(text, before ? {
      action: '撤销',
      onAction: () => { void restorePlace(before, { cloud }) },
    } : {})
  }

  async function addPhotos(place: Place, files: File[]) {
    const [urls, photoDay] = await Promise.all([
      filesToPhotoUrls(files),
      place.visitedOn ? Promise.resolve(null) : earliestPhotoDate(files, localToday()),
    ])
    if (!urls.length) {
      toast('这些照片打不开，换几张试试', { tone: 'warn' })
      return
    }
    // No notice: the photos appearing in the sheet say it all, and each has its own ×.
    await storePhotos(place, urls, photoDay)
  }

  async function removePhoto(place: Place, index: number) {
    const before = await dropPhoto(place, index)
    undoable('移走了 1 张照片', before, false)
  }

  async function removeOpenPlace(place: Place) {
    setSheet(null)
    const before = await removePlace(place)
    undoable(`已移除 ${placeLabel(place)}`, before)
  }

  async function makeVisited(place: Place) {
    await editPlace(place, (current) => {
      const next = { ...current }
      delete next.status
      return next
    })
    requestAnimationFrame(() => mapHandle.current?.focusPlace(place))
    celebrate(place, places)
  }

  /* -------------------------------------------------------------- invite */
  /** The link only works once the cloud knows this map; make sure of that first. */
  const ensureShareable = useCallback(async () => {
    if (syncStatus === 'synced') return true
    setInviting(true)
    const status = await sync()
    setInviting(false)
    if (status !== 'synced') toast('先连上网络，才能把地图分享给 TA', { tone: 'warn' })
    return status === 'synced'
  }, [sync, syncStatus, toast])

  const copyLink = useCallback(async (done: string) => {
    const link = inviteLink(book.inviteCode)
    try {
      await navigator.clipboard.writeText(link)
      toast(done)
    } catch {
      toast('没复制上，长按设置里的链接手动复制', { tone: 'warn' })
      setSheet({ kind: 'settings' })
    }
  }, [book.inviteCode, toast])

  const invite = useCallback(async () => {
    if (inviting || !(await ensureShareable())) return
    const link = inviteLink(book.inviteCode)
    const data: ShareData = { title: '我们的地图', text: `${me.name} 邀请你一起点亮我们的地图`, url: link }
    if (typeof navigator.share === 'function' && (!navigator.canShare || navigator.canShare(data))) {
      try {
        await navigator.share(data)
        return
      } catch (error) {
        if (error instanceof DOMException && error.name === 'AbortError') return
      }
    }
    await copyLink('链接已复制，发给 TA 吧')
  }, [book.inviteCode, copyLink, ensureShareable, inviting, me.name])

  /* ------------------------------------------------------------- capture */
  async function capture() {
    if (!map || capturing) return
    setCapturing(true)
    try {
      const blob = await captureMemoryCard({
        map: flatView(map),
        places,
        profiles,
        title: partnerJoined ? `${me.name} 和 ${partner.name} 的地图` : '我们的地图',
        // A keepsake is always on cream paper, whatever theme the phone is in.
        colors: {
          paper: '#fffaf4',
          ink: '#3c2a24',
          muted: '#8a6a5c',
          accent: '#e25d4a',
          ocean: '#efe4d6',
          land: '#f7f1e8',
          border: '#e4cfc0',
          photoEdge: '#ffffff',
        },
      })
      const result = await saveMemoryCard(blob, `我们的地图-${formatCardDate().replaceAll('.', '')}.png`)
      if (result === 'saved') toast('纪念卡已保存')
    } catch {
      toast('没截成功，再试一次？', { tone: 'warn' })
    } finally {
      setCapturing(false)
    }
  }

  /* ------------------------------------------------------------ sync pill */
  const [pill, setPill] = useState<'hidden' | 'offline' | 'failed' | 'back'>('hidden')
  const failures = useRef(0)
  useEffect(() => {
    if (syncStatus === 'idle') return
    if (syncStatus === 'synced') {
      failures.current = 0
      setPill((current) => (current === 'hidden' ? 'hidden' : 'back'))
      return
    }
    failures.current += 1
    // One hiccup is not worth a word; say so only if it lasts.
    const timer = window.setTimeout(() => setPill(syncStatus), failures.current > 1 ? 0 : 3000)
    return () => window.clearTimeout(timer)
  }, [syncStatus])
  useEffect(() => {
    if (pill !== 'back') return
    const timer = window.setTimeout(() => setPill('hidden'), 1600)
    return () => window.clearTimeout(timer)
  }, [pill])
  const pillText = useLast(pill === 'hidden' ? null : pill)

  const filters: Array<{ value: PlaceFilter; label: string }> = [
    { value: 'all', label: '全部' },
    ...(['together', member.role, otherRole(member.role)] as Visitor[])
      .filter((visitor) => visitorsPresent.has(visitor))
      .map((visitor) => ({
        value: visitor as PlaceFilter,
        label: `${visitorEmoji(profiles, visitor)} ${visitorName(profiles, visitor)}`,
      })),
  ]
  const empty = places.length === 0
  const countryName = openPlace && openPlace.placeType === 'city' ? countryLabel(openPlace.countryCode) : undefined

  return (
    <main className="home">
      <MapView
        ref={mapHandle}
        places={places}
        filter={filter}
        profiles={profiles}
        spoken={spoken}
        onMapReady={setMap}
        onPlaceOpen={(place) => {
          if (footprint.playing) return
          setSheet({ kind: 'place', id: place.id })
        }}
        onLongPress={(lngLat) => {
          if (footprint.playing) return
          const approximate = approxPlaceFromLngLat(lngLat)
          setSheet({
            kind: 'form',
            mode: 'visited',
            initial: approximate.nearestCity
              ? { ...approximate.nearestCity, placeType: 'city' }
              : {
                  placeType: 'country',
                  name: countryLabel(approximate.countryCode, approximate.countryName),
                  countryCode: approximate.countryCode,
                  countryName: approximate.countryName,
                  ...lngLat,
                },
          })
        }}
      />

      <header className="home__top">
        <div className="home__meta">
          <div className="party" aria-label={partnerJoined ? `${me.name} 和 ${partner.name}` : me.name}>
            <span className="party__face" data-visitor={member.role} title={me.name}>{me.emoji}</span>
            {partnerJoined && (
              <>
                <span className="party__heart" aria-hidden="true">♥</span>
                <span className="party__face" data-visitor={otherRole(member.role)} title={partner.name}>{partner.emoji}</span>
              </>
            )}
          </div>
          <h1 className="home__title">一起走过的地方</h1>
          <Collapse open={!empty}>
            <button type="button" className="tally" aria-label="旅行统计，点开看点亮进度" onClick={() => setSheet({ kind: 'progress' })}>
              <span><strong><RollingNumber value={stats.countryCount} /></strong> 国</span>
              <span><strong><RollingNumber value={stats.cityCount} /></strong> 城</span>
              <span>一起 <strong><RollingNumber value={stats.togetherCount} /></strong> 处</span>
              <span className="tally__more" aria-hidden="true">进度 ›</span>
            </button>
          </Collapse>
          <Collapse open={!partnerJoined}>
            <button type="button" className="chip chip--invite" disabled={inviting} onClick={() => void invite()}>
              <span aria-hidden="true">💌</span>
              {inviting ? '正在准备链接…' : 'TA 还没来 · 邀请'}
            </button>
          </Collapse>
        </div>
        <div className="home__actions">
          {visited.length > 0 && (
            <button
              type="button"
              className="icon-btn pop-in"
              aria-label="保存一张地图纪念卡"
              title="保存纪念卡"
              aria-busy={capturing}
              disabled={capturing}
              onClick={() => void capture()}
            >
              <span className={`swap-icon${capturing ? ' is-b' : ''}`}>
                <IconCamera />
                <span className="spinner" aria-hidden="true" />
              </span>
            </button>
          )}
          <button
            type="button"
            className="icon-btn"
            aria-label="设置和邀请"
            title="设置"
            onClick={() => setSheet({ kind: 'settings' })}
          >
            <IconSettings />
          </button>
        </div>
      </header>

      <div className="home__bottom">
        <div className={`pill-slot${pill === 'hidden' ? '' : ' is-on'}`} role="status" aria-live="polite">
          <span className={`pill pill--${pillText ?? 'offline'}`}>
            {pillText === 'back' ? '已同步 ✓' : pillText === 'failed' ? '暂时没连上云端，稍后自动再试' : '离线中 · 先存在这台设备上'}
          </span>
        </div>

        {footprint.memory && (
          <section
            className={`memory${footprint.memory.photo ? '' : ' memory--plain'}${footprint.memory.leaving ? ' is-leaving' : ''}`}
            aria-live="polite"
          >
            <figure className="memory__print">
              <div className="memory__frame">
                {footprint.memory.photo
                  ? <img key={footprint.memory.key} src={footprint.memory.photo} alt="" />
                  : <span key={footprint.memory.key} className="memory__blank" aria-hidden="true">♡</span>}
              </div>
              <figcaption className="memory__caption">
                <b>{footprint.memory.name}</b>
                <span>{footprint.memory.caption}</span>
              </figcaption>
            </figure>
            <div className="memory__says">
              {(['rabbit', 'dog'] as const).map((role) => {
                const line = words[footprint.memory!.placeId]?.[role]
                return line
                  ? <p key={role} className="memory__say" data-visitor={role}><span aria-hidden="true">{profiles[role].emoji}</span>{line}</p>
                  : null
              })}
            </div>
          </section>
        )}

        {footprint.stops.length > 0 && !timelineShown && (
          <button
            type="button"
            className="record-btn"
            aria-label={footprint.available ? `播放 ${year} 年的足迹` : '看看足迹'}
            onClick={() => {
              setTimelineOpen(true)
              if (footprint.available) void footprint.play()
            }}
          >
            <Record spinning={false} label={year.slice(2)} />
            <span>足迹</span>
          </button>
        )}
        {footprint.stops.length > 0 && timelineShown && (
          <Timeline
            stops={footprint.stops}
            years={years}
            year={year}
            onYear={(next) => {
              footprint.hide()
              setPickedYear(next)
            }}
            playing={footprint.playing}
            canPlay={footprint.available}
            routeShown={footprint.shown}
            activeId={footprint.memory?.placeId ?? openPlaceId}
            onPlay={() => {
              if (footprint.playing) footprint.stop()
              else void footprint.play()
            }}
            onPick={(place) => {
              if (footprint.playing) footprint.stop()
              mapHandle.current?.focusPlace(place)
              setSheet({ kind: 'place', id: place.id })
            }}
            onHideRoute={() => {
              footprint.hide()
              setTimelineOpen(false)
            }}
            onClose={() => setTimelineOpen(false)}
          />
        )}

        <section className="dock" aria-label="筛选与点亮">
          <Collapse open={showFilters}>
            <div className="chips" role="group" aria-label="看谁的足迹">
              {filters.map((item) => (
                <button
                  key={item.value}
                  type="button"
                  className="chip"
                  data-visitor={item.value}
                  aria-pressed={filter === item.value}
                  onClick={() => setFilter(item.value)}
                >
                  {item.label}
                </button>
              ))}
            </div>
          </Collapse>
          <Collapse open={empty}>
            <p className="dock__hint">
              从一起去过的第一座城市开始
              <small>长按地图上的任意位置也可以</small>
            </p>
          </Collapse>
          <div className="dock__actions">
            <button
              type="button"
              className="btn btn--primary"
              onClick={() => setSheet({ kind: 'form', mode: 'visited', initial: null })}
            >
              <span className="sparkle" aria-hidden="true">✦</span>
              {empty ? '点亮第一个地方' : '点亮新地方'}
            </button>
            <button type="button" className="btn btn--soft" onClick={() => setSheet({ kind: 'wishes' })}>
              <IconHeart size={18} />
              心愿单
              {wishCount > 0 && <span className="badge"><RollingNumber value={wishCount} /></span>}
            </button>
          </div>
        </section>
      </div>

      <PlaceFormSheet
        open={sheet?.kind === 'form'}
        mode={formSheet?.mode ?? 'visited'}
        initialPlace={formSheet?.initial ?? null}
        places={places}
        profiles={profiles}
        myRole={member.role}
        onClose={() => setSheet(null)}
        onSubmit={(hit, visitor, details) => { void submitPlace(hit, visitor, details) }}
        onOpenExisting={(place) => {
          setSheet({ kind: 'place', id: place.id })
          mapHandle.current?.focusPlace(place)
        }}
      />
      <ProgressSheet
        open={sheet?.kind === 'progress'}
        places={places}
        riders={riders}
        countryName={(code) => countryLabel(code)}
        onClose={() => setSheet(null)}
        onPlace={(place) => {
          setSheet(null)
          mapHandle.current?.focusPlace(place)
        }}
      />
      <Celebration cheer={cheer} />
      <PlaceSheet
        open={sheet?.kind === 'place' && openPlace !== null}
        place={openPlace}
        countryName={countryName}
        profiles={profiles}
        myRole={member.role}
        words={openPlace ? words[openPlace.id] : undefined}
        onWord={(text) => { if (openPlace) void setWord(openPlace, text) }}
        photosTravel={photosTravel}
        onClose={() => setSheet(null)}
        onVisitor={(visitor) => { if (openPlace) void editPlace(openPlace, (p) => ({ ...p, visitor })) }}
        onVisitedOn={(visitedOn) => {
          if (!openPlace) return
          void editPlace(openPlace, (p) => {
            const next = { ...p }
            if (visitedOn) next.visitedOn = visitedOn
            else delete next.visitedOn
            return next
          })
        }}
        onNote={(note) => {
          if (!openPlace) return
          void editPlace(openPlace, (p) => {
            const next = { ...p }
            if (note) next.wishNote = note
            else delete next.wishNote
            return next
          })
        }}
        onAddPhotos={(files) => { if (openPlace) void addPhotos(openPlace, files) }}
        onRemovePhoto={(index) => { if (openPlace) void removePhoto(openPlace, index) }}
        onMakeVisited={() => { if (openPlace) void makeVisited(openPlace) }}
        onRemove={() => { if (openPlace) void removeOpenPlace(openPlace) }}
      />
      <WishListSheet
        open={sheet?.kind === 'wishes'}
        places={places}
        profiles={profiles}
        onClose={() => setSheet(null)}
        onAdd={() => setSheet({ kind: 'form', mode: 'wish', initial: null })}
        onOpen={(place) => setSheet({ kind: 'place', id: place.id })}
      />
      <SettingsSheet
        open={sheet?.kind === 'settings'}
        book={book}
        member={member}
        profiles={profiles}
        partnerJoined={partnerJoined}
        photosTravel={photosTravel}
        syncStatus={syncStatus}
        inviting={inviting}
        onClose={() => setSheet(null)}
        onProfile={(profile) => { void updateProfile(profile) }}
        onInvite={() => { void invite() }}
        onCopyLink={() => { void ensureShareable().then((ready) => { if (ready) void copyLink('链接已复制') }) }}
      />
    </main>
  )
}

import { forwardRef, useEffect, useImperativeHandle, useRef } from 'react'
import L from 'leaflet'
import { visitorEmoji, type Profiles } from '../domain/profiles'
import type { Place, PlaceFilter } from '../domain/types'
import { isWish, wishMark } from '../domain/wishes'
import { cityAuraGeoJson, placesForPins } from '../geo/cityPoints'
import { visitedCountryCodes } from '../geo/countryLookup'
import { isVisited } from '../domain/wishes'
import { placesBoundsPadding } from '../geo/fitPlaces'
import { CITY_OUTLINE_MIN_ZOOM, CITY_OUTLINE_SCALE_KM } from '../geo/mapPresentation'
import { geoCentroid, geoContains, geoDistance } from 'd3-geo'
import { Globe, rewind, type GlobeColors, type LngLat } from '../globe/Globe'
import { placeLabel } from '../geo/placeLabel'
import { prettyDate } from '../lib/dates'
import { MOTION, prefersReducedMotion, tick } from '../ui/motion'
import countriesGeoJson from '../../public/geo/countries-110m.json'

const LONG_PRESS_MS = 500
const LONG_PRESS_SLOP = 10
/** More pins than this changing at once are not animated individually. */
const BULK = 40

export interface MapViewProps {
  places: Place[]
  filter: PlaceFilter
  profiles: Profiles
  /** Ids of places someone has left a line on. */
  spoken?: Set<string>
  onLongPress: (lngLat: { lng: number; lat: number }) => void
  onPlaceOpen?: (place: Place) => void
  onMapReady?: (globe: Globe | null) => void
}

export interface MapHandle {
  /** Brings a place into view (only if it is not already) and makes its pin hop once. */
  focusPlace: (place: Place) => void
  /** Makes pins hop without moving the map — for places the other person just added. */
  pulse: (placeIds: string[]) => void
}

function atlasCountriesData(): GeoJSON.FeatureCollection {
  const raw = countriesGeoJson as unknown as { features: GeoJSON.Feature[] }
  return { type: 'FeatureCollection', features: raw.features }
}

function featureCountryCode(properties: GeoJSON.GeoJsonProperties | null | undefined): string {
  if (!properties) return ''
  const primary = String(properties.ISO_A2 ?? properties.iso_a2 ?? '').trim().toUpperCase()
  if (primary === '-99') return String(properties.ISO_A2_EH ?? '').trim().toUpperCase()
  return primary
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (char) => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char] ?? char
  ))
}

/** A small, steady tilt per place — stickers are never stuck on perfectly straight. */
function tilt(id: string): number {
  let hash = 0
  for (let index = 0; index < id.length; index += 1) hash = (hash * 31 + id.charCodeAt(index)) | 0
  return (Math.abs(hash) % 11) - 5
}

/** The pin's inner HTML. Everything is positioned in CSS around the map point. */
export function placeMarkerHtml(place: Place, profiles: Profiles, hasWords = false): string {
  const say = hasWords ? '<span class="pin__say" aria-hidden="true">“</span>' : ''
  const label = escapeHtml(placeLabel(place))
  const when = place.visitedOn ? `<span class="pin__date">${escapeHtml(prettyDate(place.visitedOn))}</span>` : ''
  const name = `<span class="pin__name">${label}${when}</span>`
  if (isWish(place)) {
    return `<div class="pin pin--wish" data-visitor="${place.visitor}" style="--tilt:${tilt(place.id)}deg"><div class="pin__body"><span class="pin__stamp" title="${wishMark(place)}">♡</span>${say}${name}</div></div>`
  }
  const photos = place.photos ?? []
  if (!photos.length) {
    const emoji = escapeHtml(visitorEmoji(profiles, place.visitor))
    return `<div class="pin pin--stamp" data-visitor="${place.visitor}" style="--tilt:${tilt(place.id)}deg"><div class="pin__body"><span class="pin__stamp">${emoji}</span>${say}${name}</div></div>`
  }
  const visible = photos.slice(-3)
  const shots = visible.map((photo, index) => (
    `<span class="pin__shot pin__shot--${visible.length}-${index}" style="background-image:url('${escapeHtml(photo)}')"></span>`
  )).join('')
  const count = photos.length > visible.length ? `<span class="pin__count">${photos.length}</span>` : ''
  return `<div class="pin pin--photo" data-visitor="${place.visitor}" style="--tilt:${tilt(place.id)}deg"><div class="pin__body"><span class="pin__stack">${shots}<span class="pin__tape"></span>${count}</span>${say}${name}</div></div>`
}

function readColors(element: HTMLElement): GlobeColors {
  const style = getComputedStyle(element)
  const read = (name: string, fallback: string) => style.getPropertyValue(name).trim() || fallback
  return {
    ocean: read('--map-ocean', '#e5edf0'),
    land: read('--map-land', '#c6dbdc'),
    border: read('--map-border', '#a3c3c7'),
    lit: read('--map-lit', '#f6df85'),
    coast: read('--map-coast', '#5f97a5'),
    wave: read('--map-wave', '#79b1b9'),
    ink: read('--ink', '#35362c'),
    paper: read('--paper', '#fffefa'),
  }
}

/**
 * The keepsake card is a flat map. This answers its questions about framing
 * with ordinary web-map maths, from wherever the globe is turned to.
 */
export function flatView(globe: Globe): L.Map {
  const crs = L.CRS.EPSG3857
  const view = globe.getView()
  const size = globe.getSize()
  const zoom = Math.min(8, Math.max(1, globe.mapZoom))
  return {
    getSize: () => L.point(size.width, size.height),
    getCenter: () => L.latLng(view.center[1], view.center[0]),
    getZoom: () => zoom,
    project: (at: L.LatLngExpression, z: number = zoom) => crs.latLngToPoint(L.latLng(at), z),
    unproject: (point: L.PointExpression, z: number = zoom) => crs.pointToLatLng(L.point(point), z),
  } as unknown as L.Map
}

/** One piece of land: a country, or one of the separate parts it is made of. */
interface LandPart {
  code: string
  feature: GeoJSON.Feature
  centroid: LngLat
}

/** A far-off part of a country lights up only once someone has been near it. */
const NEAR = 2000 / 6371

let landParts: LandPart[] | null = null
function allLandParts(): LandPart[] {
  if (landParts) return landParts
  landParts = []
  for (const raw of atlasCountriesData().features) {
    const code = featureCountryCode(raw.properties)
    const geometry = raw.geometry
    const polygons = geometry.type === 'MultiPolygon'
      ? geometry.coordinates
      : geometry.type === 'Polygon' ? [geometry.coordinates] : []
    for (const coordinates of polygons) {
      const feature = rewind({ type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates } } as GeoJSON.Feature)
      const centre = geoCentroid(feature)
      landParts.push({ code, feature, centroid: [centre[0], centre[1]] })
    }
  }
  return landParts
}

/**
 * Splits the land into lit and unlit. A country someone has been to is lit
 * where they have been: the part a place sits on and the parts around it.
 * Alaska does not light up for a trip to California.
 */
export function splitLand(places: Place[], filter: PlaceFilter): { plain: GeoJSON.Feature[]; lit: GeoJSON.Feature[] } {
  const codes = visitedCountryCodes(places, filter)
  const visits = new Map<string, { whole: boolean; points: LngLat[] }>()
  for (const place of places) {
    if (!isVisited(place) || !(filter === 'all' || place.visitor === filter)) continue
    const code = place.countryCode.trim().toUpperCase()
    const entry = visits.get(code) ?? { whole: false, points: [] }
    if (place.placeType === 'city' && Number.isFinite(place.lat) && Number.isFinite(place.lng)) entry.points.push([place.lng, place.lat])
    else entry.whole = true
    visits.set(code, entry)
  }
  const plain: GeoJSON.Feature[] = []
  const lit: GeoJSON.Feature[] = []
  const byCode = new Map<string, LandPart[]>()
  for (const part of allLandParts()) {
    if (!part.code || !codes.has(part.code)) {
      plain.push(part.feature)
      continue
    }
    byCode.set(part.code, [...(byCode.get(part.code) ?? []), part])
  }
  for (const [code, parts] of byCode) {
    const visit = visits.get(code)
    const chosen = !visit || visit.whole || parts.length === 1
      ? parts
      : parts.filter((part) => visit.points.some((point) => (
          geoDistance(point, part.centroid) < NEAR || geoContains(part.feature, point)
        )))
    // A city just off the drawn coast still lights its country.
    const on = chosen.length ? chosen : parts
    for (const part of parts) (on.includes(part) ? lit : plain).push(part.feature)
  }
  return { plain, lit }
}

interface LivePin {
  element: HTMLElement
  html: string
  lat: number
  lng: number
}

export const MapView = forwardRef<MapHandle, MapViewProps>(function MapView({
  places,
  filter,
  profiles,
  spoken,
  onLongPress,
  onPlaceOpen,
  onMapReady,
}, ref) {
  const containerRef = useRef<HTMLDivElement>(null)
  const globeRef = useRef<Globe | null>(null)
  const livePins = useRef(new Map<string, LivePin>())
  const placesById = useRef(new Map<string, Place>())
  const hadPlaces = useRef(false)
  const firstPaint = useRef(true)
  const placesRef = useRef(places)
  const filterRef = useRef(filter)
  const onMapReadyRef = useRef(onMapReady)
  const onLongPressRef = useRef(onLongPress)
  const onPlaceOpenRef = useRef(onPlaceOpen)
  const spokenRef = useRef(spoken)
  spokenRef.current = spoken

  onMapReadyRef.current = onMapReady
  placesRef.current = places
  filterRef.current = filter
  onLongPressRef.current = onLongPress
  onPlaceOpenRef.current = onPlaceOpen

  function pinElement(id: string): HTMLElement | null {
    return livePins.current.get(id)?.element.querySelector<HTMLElement>('.pin') ?? null
  }

  function hop(id: string) {
    const pin = pinElement(id)
    if (!pin) return
    pin.classList.remove('pin--hop')
    void pin.offsetWidth
    pin.classList.add('pin--hop')
    pin.addEventListener('animationend', () => pin.classList.remove('pin--hop'), { once: true })
  }

  function frame(globe: Globe, all: Place[], animate: boolean) {
    const points = all
      .filter((place) => Number.isFinite(place.lng) && Number.isFinite(place.lat) && !(place.lng === 0 && place.lat === 0))
      // Newest first: among equals, the globe turns to where they were last.
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
      .map((place): LngLat => [place.lng, place.lat])
    globe.fit(points, { animate })
  }

  useImperativeHandle(ref, () => ({
    focusPlace(place) {
      const globe = globeRef.current
      if (!globe) return
      const size = globe.getSize()
      const padding = placesBoundsPadding()
      const at: LngLat = [place.lng, place.lat]
      const point = globe.project(at)
      const inView = point.visible && globe.facing(at) > 0.45
        && point.x > padding.left && point.x < size.width - padding.right
        && point.y > padding.top && point.y < size.height - padding.bottom
      if (inView) {
        hop(place.id)
        return
      }
      const k = Math.max(globe.getView().k, globe.kForMapZoom(5))
      if (prefersReducedMotion()) {
        globe.setView(at, k)
        return
      }
      void globe.flyTo(at, k, 750).then(() => hop(place.id))
    },
    pulse(placeIds) {
      // Wait a frame so pins that just arrived exist.
      requestAnimationFrame(() => placeIds.forEach(hop))
    },
  }))

  /**
   * When pins crowd together their name tags would print over each other.
   * The most recently touched place keeps its tag; tags that would collide
   * with one already shown step back until there is room (come closer).
   */
  const declutterFrame = useRef(0)
  function declutter() {
    cancelAnimationFrame(declutterFrame.current)
    declutterFrame.current = requestAnimationFrame(() => {
      const entries = [...livePins.current.entries()]
        .map(([id, entry]) => ({
          tag: entry.element.querySelector<HTMLElement>('.pin__name'),
          behind: entry.element.classList.contains('is-behind'),
          at: placesById.current.get(id)?.updatedAt ?? '',
        }))
        .filter((entry): entry is { tag: HTMLElement; behind: boolean; at: string } => (
          entry.tag !== null && !entry.behind && !entry.tag.closest('.pin--off')
        ))
        .sort((a, b) => b.at.localeCompare(a.at))
      // Read every box first, then write, so the browser lays out only once.
      const boxes = entries.map(({ tag }) => tag.getBoundingClientRect())
      const kept: DOMRect[] = []
      entries.forEach(({ tag }, index) => {
        const box = boxes[index]!
        const hidden = kept.some((other) => (
          box.left < other.right - 2 && box.right > other.left + 2
          && box.top < other.bottom - 2 && box.bottom > other.top + 2
        ))
        if (!hidden) kept.push(box)
        tag.classList.toggle('pin__name--away', hidden)
      })
    })
  }

  function reconcilePins(next: Place[], nextProfiles: Profiles) {
    const globe = globeRef.current
    if (!globe) return
    const live = livePins.current
    const wanted = new Set(next.map((place) => place.id))
    const instant = firstPaint.current

    for (const [id, entry] of live) {
      if (wanted.has(id)) continue
      live.delete(id)
      const pin = entry.element.querySelector<HTMLElement>('.pin')
      if (pin && !prefersReducedMotion()) {
        // Leave first, then go — so a change reads as pins stepping out.
        pin.classList.add('pin--leave')
        entry.element.style.pointerEvents = 'none'
        const element = entry.element
        window.setTimeout(() => { if (globe.pinElement(id) === element) globe.removePin(id) }, MOTION.markerOut)
      } else {
        globe.removePin(id)
      }
    }

    let arriving = 0
    const newcomers = instant ? 0 : next.reduce((count, place) => count + (live.has(place.id) ? 0 : 1), 0)
    const animateArrivals = !instant && newcomers <= BULK
    for (const place of next) {
      placesById.current.set(place.id, place)
      const html = placeMarkerHtml(place, nextProfiles, spokenRef.current?.has(place.id) ?? false)
      const existing = live.get(place.id)
      if (existing && existing.lat === place.lat && existing.lng === place.lng) {
        if (existing.html !== html) {
          // Same pin, new face (a photo, a date): swap the content in place.
          existing.element.innerHTML = html
          existing.element.querySelector('.pin')?.classList.add('pin--swap')
          existing.html = html
        }
        continue
      }
      const element = globe.addPin(place.id, [place.lng, place.lat], html)
      element.setAttribute('aria-label', place.name)
      const id = place.id
      const open = () => {
        const current = placesById.current.get(id)
        if (current) onPlaceOpenRef.current?.(current)
      }
      element.addEventListener('click', open)
      element.addEventListener('keydown', (event) => {
        if (event.key !== 'Enter' && event.key !== ' ') return
        event.preventDefault()
        open()
      })
      const pin = element.querySelector<HTMLElement>('.pin')
      if (pin && animateArrivals) {
        pin.classList.add('pin--enter')
        // A handful arriving together ripple in; never a long wait.
        pin.style.animationDelay = `${Math.min(arriving * 20, 200)}ms`
        arriving += 1
      }
      live.set(place.id, { element, html, lat: place.lat, lng: place.lng })
    }
    firstPaint.current = false
    declutter()
  }

  /**
   * A filter does not rebuild the globe: every pin stays where it is and the
   * ones that do not match simply step back.
   */
  function applyFilter(all: Place[], nextFilter: PlaceFilter) {
    const visible = new Set(placesForPins(all, nextFilter).map((place) => place.id))
    const changes: Array<{ element: HTMLElement; pin: HTMLElement; off: boolean }> = []
    for (const [id, entry] of livePins.current) {
      const pin = entry.element.querySelector<HTMLElement>('.pin')
      if (!pin) continue
      const off = !visible.has(id)
      if (pin.classList.contains('pin--off') !== off) changes.push({ element: entry.element, pin, off })
    }
    // A few pins fade one by one. A crowd changes in one step.
    const container = containerRef.current
    if (container && changes.length > BULK) {
      container.classList.add('map-view--instant')
      requestAnimationFrame(() => requestAnimationFrame(() => container.classList.remove('map-view--instant')))
    }
    for (const { element, pin, off } of changes) {
      pin.classList.toggle('pin--off', off)
      if (off) {
        pin.classList.remove('pin--enter')
        element.setAttribute('aria-hidden', 'true')
        element.tabIndex = -1
      } else {
        element.removeAttribute('aria-hidden')
        element.tabIndex = 0
      }
    }
    declutter()
  }

  const shapeSignature = useRef('')
  function paintShapes(all: Place[], nextFilter: PlaceFilter) {
    const globe = globeRef.current
    if (!globe) return
    const visited = visitedCountryCodes(all, nextFilter)
    const cityKeys = all
      .filter((place) => place.placeType === 'city' && place.status !== 'wish' && place.status !== 'removed'
        && (nextFilter === 'all' || place.visitor === nextFilter))
      .map((place) => `${place.lat},${place.lng}`)
    const signature = `${[...visited].sort().join(',')}|${cityKeys.join(';')}`
    // Nothing a person could see has changed: leave the drawing alone.
    if (signature === shapeSignature.current) return
    shapeSignature.current = signature
    const land = splitLand(all, nextFilter)
    globe.setLand(land.plain, land.lit)
    globe.setAuras(
      cityAuraGeoJson(all, nextFilter, CITY_OUTLINE_SCALE_KM).features as GeoJSON.Feature[],
      globe.kForMapZoom(CITY_OUTLINE_MIN_ZOOM),
    )
  }

  useEffect(() => {
    const container = containerRef.current
    if (!container || globeRef.current) return

    const globe = new Globe(container, readColors(container), () => {
      const padding = placesBoundsPadding()
      const wide = window.innerWidth >= 720
      return { top: padding.top - (wide ? 60 : 4), bottom: wide ? 176 : 196 }
    })
    globeRef.current = globe
    globe.setLand(splitLand([], 'all').plain, [])

    const syncZoomState = () => {
      container.classList.toggle('map-view--far', globe.mapZoom < 3.5)
    }
    let lastTidy = 0
    const offMove = globe.on('move', () => {
      // Tags are tidied now and then while turning, and once more at rest.
      const now = performance.now()
      if (now - lastTidy < 220) return
      lastTidy = now
      declutter()
    })
    const offEnd = globe.on('moveend', () => {
      syncZoomState()
      declutter()
    })

    if (placesRef.current.length > 0) {
      hadPlaces.current = true
      frame(globe, placesRef.current, false)
    }
    syncZoomState()
    onMapReadyRef.current?.(globe)

    // Long press: a ring grows under the finger so the wait is visible.
    let pressTimer: number | undefined
    let pressStart: { x: number; y: number } | null = null
    let ring: HTMLElement | null = null
    let lastTouchAt = 0
    let pressFired = false
    const cancelPress = () => {
      if (pressStart) lastTouchAt = Date.now()
      window.clearTimeout(pressTimer)
      pressTimer = undefined
      pressStart = null
      ring?.remove()
      ring = null
    }

    const onContextMenu = (event: MouseEvent) => {
      event.preventDefault()
      // A touch long-press also raises contextmenu on some phones; only act once.
      if (Date.now() - lastTouchAt < 1200) return
      const rect = container.getBoundingClientRect()
      const at = globe.invert(event.clientX - rect.left, event.clientY - rect.top)
      if (at) onLongPressRef.current({ lng: at[0], lat: at[1] })
    }

    const onTouchStart = (event: TouchEvent) => {
      lastTouchAt = Date.now()
      pressFired = false
      cancelPress()
      if (event.touches.length !== 1) return
      if ((event.target as HTMLElement).closest('.pin')) return
      const touch = event.touches[0]!
      const rect = container.getBoundingClientRect()
      const x = touch.clientX - rect.left
      const y = touch.clientY - rect.top
      const at = globe.invert(x, y)
      // Off the edge of the globe there is nowhere to light up.
      if (!at) return
      pressStart = { x: touch.clientX, y: touch.clientY }
      ring = document.createElement('div')
      ring.className = 'press-ring'
      ring.style.left = `${x}px`
      ring.style.top = `${y}px`
      container.appendChild(ring)
      pressTimer = window.setTimeout(() => {
        pressTimer = undefined
        tick(10)
        const done = ring
        ring = null
        if (done) {
          done.classList.add('press-ring--done')
          window.setTimeout(() => done.remove(), 260)
        }
        pressFired = true
        onLongPressRef.current({ lng: at[0], lat: at[1] })
      }, LONG_PRESS_MS)
    }
    const onTouchMove = (event: TouchEvent) => {
      const touch = event.touches[0]
      if (!pressStart || !touch || event.touches.length !== 1) {
        cancelPress()
        return
      }
      if (Math.hypot(touch.clientX - pressStart.x, touch.clientY - pressStart.y) > LONG_PRESS_SLOP) cancelPress()
    }
    container.addEventListener('contextmenu', onContextMenu)
    container.addEventListener('touchstart', onTouchStart, { passive: true })
    container.addEventListener('touchmove', onTouchMove, { passive: true })
    // Lifting the finger after a long press must not also tap whatever has just opened under it.
    const onTouchEnd = (event: TouchEvent) => {
      if (pressFired && event.cancelable) event.preventDefault()
      pressFired = false
      cancelPress()
    }
    container.addEventListener('touchend', onTouchEnd)
    container.addEventListener('touchcancel', cancelPress, { passive: true })

    let resizeFrame = 0
    const onWindowResize = () => {
      cancelAnimationFrame(resizeFrame)
      resizeFrame = requestAnimationFrame(() => globe.resize())
    }
    window.addEventListener('resize', onWindowResize)
    const settle = window.setTimeout(() => globe.resize(), 300)

    const pins = livePins.current
    return () => {
      window.removeEventListener('resize', onWindowResize)
      window.clearTimeout(settle)
      cancelAnimationFrame(resizeFrame)
      cancelAnimationFrame(declutterFrame.current)
      container.removeEventListener('contextmenu', onContextMenu)
      container.removeEventListener('touchstart', onTouchStart)
      container.removeEventListener('touchmove', onTouchMove)
      container.removeEventListener('touchend', onTouchEnd)
      container.removeEventListener('touchcancel', cancelPress)
      cancelPress()
      offMove()
      offEnd()
      onMapReadyRef.current?.(null)
      globe.destroy()
      globeRef.current = null
      pins.clear()
      firstPaint.current = true
      shapeSignature.current = ''
    }
  }, [])

  useEffect(() => {
    const globe = globeRef.current
    if (!globe) return
    paintShapes(places, filter)
    reconcilePins(placesForPins(places, 'all'), profiles)
    applyFilter(places, filter)

    // Only the very first places frame the globe. After that it stays
    // where the person left it, whatever arrives from the other phone.
    if (!hadPlaces.current && places.length > 0) {
      hadPlaces.current = true
      frame(globe, places, !prefersReducedMotion())
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [places, filter, profiles, spoken])

  return (
    <div
      ref={containerRef}
      className="map-view globe"
      role="application"
      tabIndex={0}
      aria-label="我们的旅行地球。拖动可以转动，双指缩放，长按任意位置可以点亮那里"
    />
  )
})

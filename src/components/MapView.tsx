import { forwardRef, useEffect, useImperativeHandle, useRef } from 'react'
import L from 'leaflet'
import 'leaflet/dist/leaflet.css'
import { visitorEmoji, type Profiles } from '../domain/profiles'
import type { Place, PlaceFilter } from '../domain/types'
import { isWish, wishMark } from '../domain/wishes'
import { cityAuraGeoJson, placesForPins } from '../geo/cityPoints'
import {
  countryBorderColor,
  countryWashColor,
  visitedCountryCodes,
} from '../geo/countryLookup'
import { fitMapToPlaces, placesBoundsPadding } from '../geo/fitPlaces'
import {
  CITY_OUTLINE_MIN_ZOOM,
  CITY_OUTLINE_SCALE_KM,
  mapInteractionOptions,
} from '../geo/mapPresentation'
import { countryLabel, findCity } from '../geo/citySearch'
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
  onLongPress: (lngLat: { lng: number; lat: number }) => void
  onPlaceOpen?: (place: Place) => void
  onMapReady?: (map: L.Map | null) => void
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

const labelCache = new Map<string, string>()

function markerLabel(place: Place): string {
  // Countries saved before had English names; show them in Chinese too.
  if (place.placeType === 'country') return /[\u4e00-\u9fff]/.test(place.name) ? place.name : countryLabel(place.countryCode, place.name)
  const key = `${place.countryCode}:${place.name}`
  const cached = labelCache.get(key)
  if (cached) return cached
  const hit = findCity(place.name, place.countryCode)
  const label = hit ? hit.nameZh ?? hit.name : place.name
  labelCache.set(key, label)
  return label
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
export function placeMarkerHtml(place: Place, profiles: Profiles): string {
  const label = escapeHtml(markerLabel(place))
  const when = place.visitedOn ? `<span class="pin__date">${escapeHtml(prettyDate(place.visitedOn))}</span>` : ''
  const name = `<span class="pin__name">${label}${when}</span>`
  if (isWish(place)) {
    return `<div class="pin pin--wish" data-visitor="${place.visitor}" style="--tilt:${tilt(place.id)}deg"><div class="pin__body"><span class="pin__stamp" title="${wishMark(place)}">♡</span>${name}</div></div>`
  }
  const photos = place.photos ?? []
  if (!photos.length) {
    const emoji = escapeHtml(visitorEmoji(profiles, place.visitor))
    return `<div class="pin pin--stamp" data-visitor="${place.visitor}" style="--tilt:${tilt(place.id)}deg"><div class="pin__body"><span class="pin__stamp">${emoji}</span>${name}</div></div>`
  }
  const visible = photos.slice(-3)
  const shots = visible.map((photo, index) => (
    `<span class="pin__shot pin__shot--${visible.length}-${index}" style="background-image:url('${escapeHtml(photo)}')"></span>`
  )).join('')
  const count = photos.length > visible.length ? `<span class="pin__count">${photos.length}</span>` : ''
  return `<div class="pin pin--photo" data-visitor="${place.visitor}" style="--tilt:${tilt(place.id)}deg"><div class="pin__body"><span class="pin__stack">${shots}<span class="pin__tape"></span>${count}</span>${name}</div></div>`
}

interface MapColors {
  land: string
  border: string
}

function readMapColors(element: HTMLElement): MapColors {
  const style = getComputedStyle(element)
  return {
    land: style.getPropertyValue('--map-land').trim() || '#f7f1e8',
    border: style.getPropertyValue('--map-border').trim() || '#e4cfc0',
  }
}

function styleCountry(
  feature: GeoJSON.Feature | undefined,
  visited: Set<string>,
  colors: MapColors,
): L.PathOptions {
  const code = featureCountryCode(feature?.properties)
  if (code && visited.has(code)) {
    return {
      fillColor: countryWashColor(code),
      fillOpacity: 0.62,
      color: countryBorderColor(code),
      weight: 1.2,
      opacity: 0.95,
    }
  }
  return { fillColor: colors.land, fillOpacity: 1, color: colors.border, weight: 0.8, opacity: 1 }
}

interface LiveMarker {
  marker: L.Marker
  html: string
  lat: number
  lng: number
}

export const MapView = forwardRef<MapHandle, MapViewProps>(function MapView({
  places,
  filter,
  profiles,
  onLongPress,
  onPlaceOpen,
  onMapReady,
}, ref) {
  const containerRef = useRef<HTMLDivElement>(null)
  const mapRef = useRef<L.Map | null>(null)
  const countriesLayerRef = useRef<L.FeatureGroup | null>(null)
  const aurasLayerRef = useRef<L.GeoJSON | null>(null)
  const markersLayerRef = useRef<L.LayerGroup | null>(null)
  const liveMarkers = useRef(new Map<string, LiveMarker>())
  const placesById = useRef(new Map<string, Place>())
  const hadPlaces = useRef(false)
  const firstPaint = useRef(true)
  const colorsRef = useRef<MapColors>({ land: '#f7f1e8', border: '#e4cfc0' })
  const placesRef = useRef(places)
  const filterRef = useRef(filter)
  const onMapReadyRef = useRef(onMapReady)
  const onLongPressRef = useRef(onLongPress)
  const onPlaceOpenRef = useRef(onPlaceOpen)

  onMapReadyRef.current = onMapReady
  placesRef.current = places
  filterRef.current = filter
  onLongPressRef.current = onLongPress
  onPlaceOpenRef.current = onPlaceOpen

  function pinElement(id: string): HTMLElement | null {
    return liveMarkers.current.get(id)?.marker.getElement()?.querySelector<HTMLElement>('.pin') ?? null
  }

  function hop(id: string) {
    const pin = pinElement(id)
    if (!pin) return
    pin.classList.remove('pin--hop')
    void pin.offsetWidth
    pin.classList.add('pin--hop')
    pin.addEventListener('animationend', () => pin.classList.remove('pin--hop'), { once: true })
  }

  useImperativeHandle(ref, () => ({
    focusPlace(place) {
      const map = mapRef.current
      if (!map) return
      const size = map.getSize()
      const padding = placesBoundsPadding()
      const point = map.latLngToContainerPoint([place.lat, place.lng])
      const inView = point.x > padding.left && point.x < size.x - padding.right
        && point.y > padding.top && point.y < size.y - padding.bottom
      if (inView) {
        hop(place.id)
        return
      }
      const zoom = Math.max(map.getZoom(), 5)
      if (prefersReducedMotion()) {
        map.setView([place.lat, place.lng], zoom, { animate: false })
        return
      }
      const distance = map.getCenter().distanceTo([place.lat, place.lng])
      // Near hops are quick; crossing an ocean takes a little longer.
      const duration = Math.min(0.9, Math.max(0.5, distance / 9_000_000 + 0.45))
      map.once('moveend', () => hop(place.id))
      map.flyTo([place.lat, place.lng], zoom, { duration, easeLinearity: 0.3 })
    },
    pulse(placeIds) {
      // Wait a frame so pins that just arrived exist.
      requestAnimationFrame(() => placeIds.forEach(hop))
    },
  }))

  /**
   * When pins crowd together their name tags would print over each other.
   * The most recently touched place keeps its tag; tags that would collide
   * with one already shown step back until there is room (zoom in).
   */
  const declutterFrame = useRef(0)
  function declutter() {
    cancelAnimationFrame(declutterFrame.current)
    declutterFrame.current = requestAnimationFrame(() => {
      const entries = [...liveMarkers.current.entries()]
        .map(([id, entry]) => ({
          tag: entry.marker.getElement()?.querySelector<HTMLElement>('.pin__name') ?? null,
          at: placesById.current.get(id)?.updatedAt ?? '',
        }))
        .filter((entry): entry is { tag: HTMLElement; at: string } => (
          entry.tag !== null && !entry.tag.closest('.pin--off')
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

  function reconcileMarkers(next: Place[], nextProfiles: Profiles) {
    const layer = markersLayerRef.current
    if (!layer) return
    const live = liveMarkers.current
    const wanted = new Set(next.map((place) => place.id))
    const instant = firstPaint.current

    for (const [id, entry] of live) {
      if (wanted.has(id)) continue
      live.delete(id)
      const pin = entry.marker.getElement()?.querySelector<HTMLElement>('.pin')
      if (pin && !prefersReducedMotion()) {
        // Leave first, then go — so a filter change reads as pins stepping out.
        pin.classList.add('pin--leave')
        entry.marker.off('click')
        window.setTimeout(() => layer.removeLayer(entry.marker), MOTION.markerOut)
      } else {
        layer.removeLayer(entry.marker)
      }
    }

    let arriving = 0
    const newcomers = instant ? 0 : next.reduce((count, place) => count + (live.has(place.id) ? 0 : 1), 0)
    const animateArrivals = !instant && newcomers <= BULK
    for (const place of next) {
      placesById.current.set(place.id, place)
      const html = placeMarkerHtml(place, nextProfiles)
      const existing = live.get(place.id)
      if (existing && existing.lat === place.lat && existing.lng === place.lng) {
        if (existing.html !== html) {
          const element = existing.marker.getElement()
          // Same pin, new face (a photo, a date): swap the content in place.
          if (element) {
            element.innerHTML = html
            element.querySelector('.pin')?.classList.add('pin--swap')
          }
          existing.html = html
        }
        continue
      }
      if (existing) layer.removeLayer(existing.marker)
      const marker = L.marker([place.lat, place.lng], {
        icon: L.divIcon({ className: 'pin-anchor', html, iconSize: [0, 0], iconAnchor: [0, 0] }),
        interactive: true,
        keyboard: true,
        alt: place.name,
        riseOnHover: true,
      })
      const id = place.id
      marker.on('click', () => {
        const current = placesById.current.get(id)
        if (current) onPlaceOpenRef.current?.(current)
      })
      marker.addTo(layer)
      const pin = marker.getElement()?.querySelector<HTMLElement>('.pin')
      if (pin && animateArrivals) {
        pin.classList.add('pin--enter')
        // A handful arriving together ripple in; never a long wait.
        pin.style.animationDelay = `${Math.min(arriving * 20, 200)}ms`
        arriving += 1
      }
      live.set(place.id, { marker, html, lat: place.lat, lng: place.lng })
    }
    firstPaint.current = false
    declutter()
  }

  /**
   * A filter does not rebuild the map: every pin stays where it is and the
   * ones that do not match simply step back. Switching is instant and cheap,
   * however many places there are.
   */
  function applyFilter(all: Place[], nextFilter: PlaceFilter) {
    const visible = new Set(placesForPins(all, nextFilter).map((place) => place.id))
    const changes: Array<{ element: HTMLElement; pin: HTMLElement; off: boolean }> = []
    for (const [id, entry] of liveMarkers.current) {
      const element = entry.marker.getElement()
      const pin = element?.querySelector<HTMLElement>('.pin')
      if (!element || !pin) continue
      const off = !visible.has(id)
      if (pin.classList.contains('pin--off') !== off) changes.push({ element, pin, off })
    }
    // A few pins fade one by one. A crowd changes in one step: nobody can
    // follow a hundred fades, and the phone should not have to draw them.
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
    const countries = countriesLayerRef.current
    const auras = aurasLayerRef.current
    if (!countries || !auras) return
    const visited = visitedCountryCodes(all, nextFilter)
    const cityKeys = all
      .filter((place) => place.placeType === 'city' && place.status !== 'wish' && place.status !== 'removed'
        && (nextFilter === 'all' || place.visitor === nextFilter))
      .map((place) => `${place.lat},${place.lng}`)
    const signature = `${[...visited].sort().join(',')}|${cityKeys.join(';')}`
    // Nothing a person could see has changed: leave the SVG alone.
    if (signature === shapeSignature.current) return
    shapeSignature.current = signature
    countries.setStyle(((feature: GeoJSON.Feature | undefined) => styleCountry(feature, visited, colorsRef.current)) as unknown as L.PathOptions)
    auras.clearLayers()
    auras.addData(cityAuraGeoJson(all, nextFilter, CITY_OUTLINE_SCALE_KM) as GeoJSON.GeoJsonObject)
  }

  useEffect(() => {
    const container = containerRef.current
    if (!container || mapRef.current) return

    const map = L.map(container, {
      center: [18, 15],
      zoom: 2,
      // Fractional zoom lets "show everything" really fit a narrow phone.
      zoomSnap: 0.1,
      minZoom: 0.6,
      // Drag past the edge and you are quietly brought back to the copy that has the pins.
      worldCopyJump: true,
      maxZoom: 16,
      ...mapInteractionOptions,
    })
    mapRef.current = map
    colorsRef.current = readMapColors(container)

    const visited = visitedCountryCodes(placesRef.current, filterRef.current)
    // The world is drawn three times side by side, so there is always map
    // past the date line — a trip from China to America never runs off the edge.
    const world = atlasCountriesData()
    const countries = L.featureGroup([-360, 0, 360].map((shift) => L.geoJSON(world, {
      style: (feature) => ({ ...styleCountry(feature, visited, colorsRef.current), className: 'country-shape' }),
      coordsToLatLng: (coords) => L.latLng(coords[1]!, coords[0]! + shift),
      interactive: false,
    }))).addTo(map)
    countriesLayerRef.current = countries

    const auras = L.geoJSON(
      cityAuraGeoJson(placesRef.current, filterRef.current, CITY_OUTLINE_SCALE_KM),
      { style: { className: 'city-aura' }, interactive: false },
    )
    aurasLayerRef.current = auras

    markersLayerRef.current = L.layerGroup().addTo(map)

    const syncZoomState = () => {
      const zoom = map.getZoom()
      container.classList.toggle('map-view--far', zoom < 3.5)
      if (zoom >= CITY_OUTLINE_MIN_ZOOM) {
        if (!map.hasLayer(auras)) auras.addTo(map)
      } else if (map.hasLayer(auras)) {
        map.removeLayer(auras)
      }
    }
    map.on('zoomend', syncZoomState)
    map.on('zoomend', declutter)

    if (placesRef.current.length > 0) {
      hadPlaces.current = true
      fitMapToPlaces(map, placesRef.current, { animate: false })
    }
    syncZoomState()
    onMapReadyRef.current?.(map)

    // Long press: a ring grows under the finger so the wait is visible.
    let pressTimer: number | undefined
    let pressStart: { x: number; y: number } | null = null
    let ring: HTMLElement | null = null
    let lastTouchAt = 0
    const cancelPress = () => {
      if (pressStart) lastTouchAt = Date.now()
      window.clearTimeout(pressTimer)
      pressTimer = undefined
      pressStart = null
      ring?.remove()
      ring = null
    }

    map.on('contextmenu', (event: L.LeafletMouseEvent) => {
      L.DomEvent.preventDefault(event.originalEvent)
      // A touch long-press also raises contextmenu on some phones; only act once.
      if (Date.now() - lastTouchAt < 1200) return
      onLongPressRef.current({ lng: event.latlng.lng, lat: event.latlng.lat })
    })

    const onTouchStart = (event: TouchEvent) => {
      lastTouchAt = Date.now()
      cancelPress()
      if (event.touches.length !== 1) return
      if ((event.target as HTMLElement).closest('.pin')) return
      const touch = event.touches[0]!
      const rect = container.getBoundingClientRect()
      const x = touch.clientX - rect.left
      const y = touch.clientY - rect.top
      pressStart = { x: touch.clientX, y: touch.clientY }
      const latlng = map.containerPointToLatLng(L.point(x, y))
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
        onLongPressRef.current({ lng: latlng.lng, lat: latlng.lat })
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
    container.addEventListener('touchstart', onTouchStart, { passive: true })
    container.addEventListener('touchmove', onTouchMove, { passive: true })
    container.addEventListener('touchend', cancelPress, { passive: true })
    container.addEventListener('touchcancel', cancelPress, { passive: true })
    map.on('dragstart zoomstart', cancelPress)

    let resizeFrame = 0
    const onWindowResize = () => {
      cancelAnimationFrame(resizeFrame)
      resizeFrame = requestAnimationFrame(() => map.invalidateSize())
    }
    window.addEventListener('resize', onWindowResize)
    const settle = window.setTimeout(() => map.invalidateSize(), 300)

    const scheme = window.matchMedia?.('(prefers-color-scheme: dark)')
    const onScheme = () => {
      shapeSignature.current = ''
      colorsRef.current = readMapColors(container)
      const nowVisited = visitedCountryCodes(placesRef.current, filterRef.current)
      countries.setStyle(((feature: GeoJSON.Feature | undefined) => styleCountry(feature, nowVisited, colorsRef.current)) as unknown as L.PathOptions)
    }
    scheme?.addEventListener?.('change', onScheme)

    const markers = liveMarkers.current
    return () => {
      scheme?.removeEventListener?.('change', onScheme)
      window.removeEventListener('resize', onWindowResize)
      window.clearTimeout(settle)
      cancelAnimationFrame(resizeFrame)
      cancelAnimationFrame(declutterFrame.current)
      container.removeEventListener('touchstart', onTouchStart)
      container.removeEventListener('touchmove', onTouchMove)
      container.removeEventListener('touchend', cancelPress)
      container.removeEventListener('touchcancel', cancelPress)
      cancelPress()
      onMapReadyRef.current?.(null)
      map.remove()
      mapRef.current = null
      countriesLayerRef.current = null
      aurasLayerRef.current = null
      markersLayerRef.current = null
      markers.clear()
      firstPaint.current = true
      shapeSignature.current = ''
    }
  }, [])

  useEffect(() => {
    const map = mapRef.current
    if (!map) return
    paintShapes(places, filter)
    reconcileMarkers(placesForPins(places, 'all'), profiles)
    applyFilter(places, filter)

    // Only the very first places frame the map. After that the map stays
    // where the person left it, whatever arrives from the other phone.
    if (!hadPlaces.current && places.length > 0) {
      hadPlaces.current = true
      fitMapToPlaces(map, places, { animate: !prefersReducedMotion() })
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [places, filter, profiles])

  return (
    <div
      ref={containerRef}
      className="map-view"
      role="application"
      aria-label="我们的旅行地图。双指缩放，长按任意位置可以点亮那里"
    />
  )
})

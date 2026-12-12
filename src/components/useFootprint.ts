import { useCallback, useEffect, useRef, useState } from 'react'
import L, { type Map as LeafletMap } from 'leaflet'
import type { Place, PlaceFilter } from '../domain/types'
import { prettyDate } from '../lib/dates'
import { ROUTE_CASING, ROUTE_DOTS, datedStops, drawDottedRoute, routeLeg } from '../lib/footprint'
import { prefersReducedMotion } from '../ui/motion'

export interface FootprintMemory {
  key: string
  placeId: string
  name: string
  caption: string
  photo?: string
}

/** How many photos each stop shows during playback. The system decides. */
const PHOTOS_PER_STOP = 3

function wait(ms: number) {
  return new Promise<void>((resolve) => { window.setTimeout(resolve, ms) })
}

/**
 * The dotted route through every dated place, and its playback. Playback can
 * be stopped at any moment — by the button, or just by touching the map.
 */
export function useFootprint(
  map: LeafletMap | null,
  places: Place[],
  filter: PlaceFilter,
  options: { year?: string; traveler?: string } = {},
) {
  const [shown, setShown] = useState(false)
  const [playing, setPlaying] = useState(false)
  const [memory, setMemory] = useState<FootprintMemory | null>(null)
  const layerRef = useRef<L.LayerGroup | null>(null)
  const token = useRef(0)
  const stops = datedStops(places, filter)
    .filter((place) => !options.year || (place.visitedOn ?? '').startsWith(options.year))
  const travelerRef = useRef(options.traveler ?? '')
  travelerRef.current = options.traveler ?? ''
  const available = stops.length >= 2
  const stopsRef = useRef(stops)
  stopsRef.current = stops

  useEffect(() => {
    if (!map) {
      layerRef.current = null
      return
    }
    const layer = L.layerGroup().addTo(map)
    layerRef.current = layer
    return () => {
      layer.remove()
      layerRef.current = null
    }
  }, [map])

  const stop = useCallback(() => {
    token.current += 1
    setPlaying(false)
    setMemory(null)
    map?.stop()
  }, [map])

  // Touching the map takes the wheel back.
  useEffect(() => {
    if (!map || !playing) return
    const container = map.getContainer()
    const interrupt = () => stop()
    container.addEventListener('pointerdown', interrupt)
    container.addEventListener('wheel', interrupt, { passive: true })
    return () => {
      container.removeEventListener('pointerdown', interrupt)
      container.removeEventListener('wheel', interrupt)
    }
  }, [map, playing, stop])

  const stopsKey = stops.map((place) => `${place.id}:${place.visitedOn}`).join('|')
  useEffect(() => {
    const layer = layerRef.current
    if (!layer || playing) return
    drawDottedRoute(layer, shown && available ? stopsRef.current : [])
  }, [map, shown, available, playing, stopsKey])

  useEffect(() => {
    if (!available && shown) setShown(false)
  }, [available, shown])

  const play = useCallback(async () => {
    const layer = layerRef.current
    const list = stopsRef.current
    if (!map || !layer || list.length < 2) return
    const mine = token.current + 1
    token.current = mine
    const alive = () => token.current === mine
    const reduced = prefersReducedMotion()
    setShown(true)
    setPlaying(true)
    layer.clearLayers()

    async function present(place: Place, at: L.LatLng) {
      if (reduced) map!.setView(at, 6.2, { animate: false })
      else {
        map!.flyTo(at, 6.2, { duration: 0.7 })
        await wait(720)
      }
      if (!alive()) return
      const all = place.photos ?? []
      const photos = all.slice(0, PHOTOS_PER_STOP)
      const date = prettyDate(place.visitedOn)
      if (!photos.length) {
        setMemory({ key: place.id, placeId: place.id, name: place.name, caption: date })
        await wait(1000)
        return
      }
      for (let index = 0; index < photos.length; index += 1) {
        if (!alive()) return
        const more = all.length > photos.length ? ` · 共 ${all.length} 张` : ''
        setMemory({
          key: `${place.id}:${index}`,
          placeId: place.id,
          name: place.name,
          photo: photos[index],
          caption: photos.length > 1 ? `${date} · ${index + 1}/${photos.length}${more}` : date,
        })
        await wait(1200)
      }
    }

    async function travel(from: L.LatLng, to: L.LatLng) {
      const leg = routeLeg(from, to)
      const { points } = leg
      const near = from.distanceTo(points[points.length - 1]!) < 300000
      const casing = L.polyline([points[0]!], ROUTE_CASING).addTo(layer!)
      const line = L.polyline([points[0]!], ROUTE_DOTS).addTo(layer!)
      // Across the date line the same leg is also drawn where it arrives.
      const mirrorCasing = leg.mirror ? L.polyline([leg.mirror[0]!], ROUTE_CASING).addTo(layer!) : null
      const mirrorLine = leg.mirror ? L.polyline([leg.mirror[0]!], ROUTE_DOTS).addTo(layer!) : null
      // A little traveller rides at the head of the line.
      const rider = travelerRef.current
        ? L.marker(points[0]!, {
            icon: L.divIcon({ className: 'rider-anchor', html: `<span class="rider">${travelerRef.current}</span>`, iconSize: [0, 0] }),
            interactive: false,
            zIndexOffset: 2000,
          }).addTo(layer!)
        : null
      const riderMirror = rider && leg.mirror
        ? L.marker(leg.mirror[0]!, {
            icon: L.divIcon({ className: 'rider-anchor', html: `<span class="rider">${travelerRef.current}</span>`, iconSize: [0, 0] }),
            interactive: false,
            zIndexOffset: 2000,
          }).addTo(layer!)
        : null
      const draw = (count: number) => {
        rider?.setLatLng(points[count]!)
        riderMirror?.setLatLng(leg.mirror![count]!)
        casing.setLatLngs(points.slice(0, count + 1))
        line.setLatLngs(points.slice(0, count + 1))
        mirrorCasing?.setLatLngs(leg.mirror!.slice(0, count + 1))
        mirrorLine?.setLatLngs(leg.mirror!.slice(0, count + 1))
      }
      /** Step from the far copy of the world back onto the real one. Nothing appears to move. */
      const comeHome = () => {
        if (leg.wrap === 0) return
        const center = map!.getCenter()
        map!.setView([center.lat, center.lng - leg.wrap], map!.getZoom(), { animate: false })
      }
      if (reduced) {
        draw(points.length - 1)
        rider?.remove()
        riderMirror?.remove()
        return
      }
      map!.flyToBounds(L.latLngBounds(points), {
        paddingTopLeft: [36, 96],
        paddingBottomRight: [36, 200],
        maxZoom: near ? 8 : 4,
        duration: 0.8,
      })
      await wait(760)
      if (!alive()) return
      const started = performance.now()
      const duration = near ? 1200 : 2200
      await new Promise<void>((resolve) => {
        function frame(now: number) {
          if (!alive()) { resolve(); return }
          let t = Math.min(1, (now - started) / duration)
          t = t < 0.5 ? 2 * t * t : 1 - ((-2 * t + 2) ** 2) / 2
          draw(Math.max(1, Math.round(t * (points.length - 1))))
          if (t < 1) requestAnimationFrame(frame)
          else resolve()
        }
        requestAnimationFrame(frame)
      })
      rider?.remove()
      riderMirror?.remove()
      if (alive()) comeHome()
    }

    let cursor = L.latLng(list[0]!.lat, list[0]!.lng)
    for (let index = 0; index < list.length; index += 1) {
      if (!alive()) return
      if (index > 0) {
        setMemory(null)
        // Always travel between real positions; the leg itself knows the short way.
        const destination = L.latLng(list[index]!.lat, list[index]!.lng)
        await travel(cursor, destination)
        cursor = destination
      }
      if (!alive()) return
      await present(list[index]!, cursor)
    }
    if (!alive()) return
    setPlaying(false)
    setMemory(null)
    drawDottedRoute(layer, list)
  }, [map])

  const toggle = useCallback(() => {
    if (playing) stop()
    setShown((on) => !on)
  }, [playing, stop])

  const hide = useCallback(() => {
    if (playing) stop()
    setShown(false)
  }, [playing, stop])

  return { available, shown, playing, memory, toggle, play, stop, hide, stops }
}

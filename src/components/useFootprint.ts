import { useCallback, useEffect, useRef, useState } from 'react'
import { geoDistance, geoInterpolate } from 'd3-geo'
import type { Place, PlaceFilter } from '../domain/types'
import { prettyDate } from '../lib/dates'
import type { Globe, LngLat } from '../globe/Globe'
import { datedStops, routeLegs } from '../lib/footprint'
import { planeHtml } from '../ui/Car'
import { prefersReducedMotion } from '../ui/motion'

export interface FootprintMemory {
  key: string
  placeId: string
  name: string
  caption: string
  /** The stop's photos, shown one after another like a little slideshow. */
  photos: string[]
  index: number
  /** Set for a moment before the card goes, so it can shrink away. */
  leaving?: boolean
}

/** How many photos each stop shows during playback. The system decides. */
const PHOTOS_PER_STOP = 4

function wait(ms: number) {
  return new Promise<void>((resolve) => { window.setTimeout(resolve, ms) })
}

/**
 * The dotted route through every dated place, and its playback. Playback can
 * be stopped at any moment — by the button, or just by touching the map.
 */
export function useFootprint(
  globe: Globe | null,
  places: Place[],
  filter: PlaceFilter,
  options: { year?: string; riders?: string[]; spoken?: Set<string> } = {},
) {
  const [shown, setShown] = useState(false)
  const [playing, setPlaying] = useState(false)
  const [memory, setMemory] = useState<FootprintMemory | null>(null)
  const token = useRef(0)
  const stops = datedStops(places, filter)
    .filter((place) => !options.year || (place.visitedOn ?? '').startsWith(options.year))
  const ridersRef = useRef(options.riders ?? [])
  ridersRef.current = options.riders ?? []
  const spokenRef = useRef(options.spoken)
  spokenRef.current = options.spoken
  const available = stops.length >= 2
  const stopsRef = useRef(stops)
  stopsRef.current = stops

  const stop = useCallback(() => {
    token.current += 1
    setPlaying(false)
    setMemory(null)
    globe?.stop()
    globe?.setRider(null)
  }, [globe])

  // Touching the globe takes the wheel back.
  useEffect(() => {
    if (!globe || !playing) return
    const container = globe.container
    const interrupt = () => stop()
    container.addEventListener('pointerdown', interrupt)
    container.addEventListener('wheel', interrupt, { passive: true })
    return () => {
      container.removeEventListener('pointerdown', interrupt)
      container.removeEventListener('wheel', interrupt)
    }
  }, [globe, playing, stop])

  const stopsKey = stops.map((place) => `${place.id}:${place.visitedOn}`).join('|')
  useEffect(() => {
    if (!globe || playing) return
    globe.setRoute(shown && available ? routeLegs(stopsRef.current) : [])
  }, [globe, shown, available, playing, stopsKey])

  useEffect(() => {
    if (!available && shown) setShown(false)
  }, [available, shown])

  const play = useCallback(async () => {
    const list = stopsRef.current
    if (!globe || list.length < 2) return
    const mine = token.current + 1
    token.current = mine
    const alive = () => token.current === mine
    const reduced = prefersReducedMotion()
    setShown(true)
    setPlaying(true)
    globe.setRoute([])
    const close = globe.kForMapZoom(6.2)

    async function present(place: Place, at: LngLat) {
      if (reduced) globe!.setView(at, close)
      else await globe!.flyTo(at, close, 800)
      if (!alive()) return
      const all = place.photos ?? []
      const photos = all.slice(0, PHOTOS_PER_STOP)
      const date = prettyDate(place.visitedOn)
      // Somewhere with a line written on it is given time to be read.
      const words = spokenRef.current?.has(place.id) ? 900 : 0
      if (!photos.length) {
        setMemory({ key: place.id, placeId: place.id, name: place.name, caption: date, photos: [], index: 0 })
        await wait(1500 + words)
        return
      }
      for (let index = 0; index < photos.length; index += 1) {
        if (!alive()) return
        const more = all.length > photos.length ? ` · 共 ${all.length} 张` : ''
        setMemory({
          key: place.id,
          placeId: place.id,
          name: place.name,
          photos,
          index,
          caption: photos.length > 1 ? `${date} · ${index + 1}/${photos.length}${more}` : date,
        })
        await wait(index === 0 ? 2100 + words : 1900)
      }
    }

    async function travel(from: LngLat, to: LngLat) {
      const draw = globe!.addLeg(from, to)
      if (reduced) {
        draw(1)
        return
      }
      const angle = geoDistance(from, to)
      const along = geoInterpolate(from, to)
      // A short hop is watched from above with both ends in view. A long one
      // is followed: the globe turns under the traveller all the way across.
      const follows = angle > 0.5
      const k = follows ? Math.min(2.2, Math.max(1.25, globe!.kToFit(0.42))) : Math.min(globe!.kToFit(angle / 2, 70), globe!.kForMapZoom(8))
      const middle = along(0.5)
      await globe!.flyTo(follows ? from : [middle[0], middle[1]], k, 800)
      if (!alive()) return
      const riders = ridersRef.current
      // The plane faces the way it is going, as seen on the screen.
      let facing: 'left' | 'right' = 'right'
      let lastX = globe!.project(from).x
      const ride = (at: LngLat) => {
        if (!riders.length) return
        const x = globe!.project(at).x
        if (!follows && Math.abs(x - lastX) > 0.6) {
          const next = x < lastX ? 'left' : 'right'
          if (next !== facing) {
            facing = next
            globe!.setRider(null)
          }
          lastX = x
        }
        globe!.setRider(planeHtml(riders, facing), at)
      }
      {
        // Look a little ahead to see which way it sets off.
        const ahead = along(0.08)
        facing = globe!.project([ahead[0], ahead[1]]).x < lastX ? 'left' : 'right'
      }
      ride(from)
      const started = performance.now()
      const duration = follows ? Math.min(3400, 1800 + angle * 900) : 1200
      await new Promise<void>((resolve) => {
        function frame(now: number) {
          if (!alive()) { resolve(); return }
          let t = Math.min(1, (now - started) / duration)
          t = t < 0.5 ? 2 * t * t : 1 - ((-2 * t + 2) ** 2) / 2
          const at = along(t)
          draw(t)
          if (follows) globe!.setView([at[0], at[1]], k)
          ride([at[0], at[1]])
          if (t < 1) requestAnimationFrame(frame)
          else resolve()
        }
        requestAnimationFrame(frame)
      })
      globe!.setRider(null)
    }

    let cursor: LngLat = [list[0]!.lng, list[0]!.lat]
    for (let index = 0; index < list.length; index += 1) {
      if (!alive()) return
      if (index > 0) {
        // The photo shrinks away first; then the journey takes the stage.
        if (!reduced) {
          setMemory((current) => (current ? { ...current, leaving: true } : current))
          await wait(260)
          if (!alive()) return
        }
        setMemory(null)
        const destination: LngLat = [list[index]!.lng, list[index]!.lat]
        await travel(cursor, destination)
        cursor = destination
      }
      if (!alive()) return
      await present(list[index]!, cursor)
    }
    if (!alive()) return
    setPlaying(false)
    setMemory(null)
    globe.setRoute(routeLegs(list))
    // Step back so the whole trip can be seen at once.
    if (!reduced) globe.fit(list.map((place): LngLat => [place.lng, place.lat]), { animate: true, maxK: globe.kForMapZoom(5), home: cursor })
  }, [globe])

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

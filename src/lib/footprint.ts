import L from 'leaflet'
import type { Place, PlaceFilter } from '../domain/types'
import { isWish } from '../domain/wishes'

export function datedStops(places: Place[], filter: PlaceFilter): Place[] {
  return places
    .filter((place) => (
      place.placeType === 'city'
      && !isWish(place)
      && place.status !== 'removed'
      && Boolean(place.visitedOn)
      && filter !== 'wish'
      && (filter === 'all' || place.visitor === filter)
    ))
    .sort((a, b) => (a.visitedOn ?? '').localeCompare(b.visitedOn ?? ''))
}

export function toward(from: L.LatLng, to: L.LatLng): L.LatLng {
  let lng = to.lng
  while (lng - from.lng > 180) lng -= 360
  while (from.lng - lng > 180) lng += 360
  return L.latLng(to.lat, lng)
}

export function segmentPoints(a: L.LatLng, b: L.LatLng): L.LatLng[] {
  const dest = toward(a, b)
  const dist = a.distanceTo(dest)
  const steps = 48
  if (dist < 300000) {
    return Array.from({ length: steps + 1 }, (_, index) => {
      const t = index / steps
      return L.latLng(a.lat + (dest.lat - a.lat) * t, a.lng + (dest.lng - a.lng) * t)
    })
  }
  const dx = dest.lng - a.lng
  const dy = dest.lat - a.lat
  const len = Math.hypot(dx, dy) || 1
  const lift = Math.min(26, dist / 280000)
  const cLat = (a.lat + dest.lat) / 2 + (-dy / len) * lift
  const cLng = (a.lng + dest.lng) / 2 + (dx / len) * lift
  return Array.from({ length: steps + 1 }, (_, index) => {
    const t = index / steps
    const u = 1 - t
    return L.latLng(
      u * u * a.lat + 2 * u * t * cLat + t * t * dest.lat,
      u * u * a.lng + 2 * u * t * cLng + t * t * dest.lng,
    )
  })
}

export const ROUTE_CASING: L.PolylineOptions = {
  color: '#fffefa', weight: 6, opacity: 0.95, interactive: false, className: 'route-line',
}
export const ROUTE_DOTS: L.PolylineOptions = {
  color: '#35362c', weight: 2.2, opacity: 1, dashArray: '1 8', lineCap: 'round', interactive: false, className: 'route-line',
}

/**
 * One leg of the route, taking the short way round the globe. When that way
 * crosses the date line (China → America), the leg leaves one edge of the map
 * and arrives from the other, so it is drawn in both positions: `points`
 * leaves from the real start, `mirror` arrives at the real destination.
 */
export interface RouteLeg {
  points: L.LatLng[]
  mirror: L.LatLng[] | null
  /** How far (in degrees, ±360) the far end sits from the real destination. */
  wrap: number
}

export function routeLeg(from: L.LatLng, to: L.LatLng): RouteLeg {
  const points = segmentPoints(from, to)
  const wrap = toward(from, to).lng - to.lng
  return {
    points,
    wrap,
    mirror: wrap === 0 ? null : points.map((point) => L.latLng(point.lat, point.lng - wrap)),
  }
}

export function drawDottedRoute(layer: L.LayerGroup, stops: Place[]) {
  layer.clearLayers()
  if (stops.length < 2) return
  const legs: L.LatLng[][] = []
  for (let index = 1; index < stops.length; index += 1) {
    const leg = routeLeg(
      L.latLng(stops[index - 1]!.lat, stops[index - 1]!.lng),
      L.latLng(stops[index]!.lat, stops[index]!.lng),
    )
    legs.push(leg.points)
    if (leg.mirror) legs.push(leg.mirror)
  }
  L.polyline(legs, ROUTE_CASING).addTo(layer)
  L.polyline(legs, ROUTE_DOTS).addTo(layer)
}

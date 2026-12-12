import type { Place, PlaceFilter } from '../domain/types'
import { isWish } from '../domain/wishes'
import type { LngLat } from '../globe/Globe'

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

/** The whole trip as legs from each dated place to the next. On a globe the short way round is simply the line. */
export function routeLegs(stops: Place[]): Array<{ from: LngLat; to: LngLat }> {
  const legs: Array<{ from: LngLat; to: LngLat }> = []
  for (let index = 1; index < stops.length; index += 1) {
    legs.push({
      from: [stops[index - 1]!.lng, stops[index - 1]!.lat],
      to: [stops[index]!.lng, stops[index]!.lat],
    })
  }
  return legs
}

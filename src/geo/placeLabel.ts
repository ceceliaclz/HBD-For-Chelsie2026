import type { Place } from '../domain/types'
import { countryLabel, findCity } from './citySearch'

const cache = new Map<string, string>()

/**
 * The name a place is shown by — the same on its pin, its sheet and in
 * messages. Places saved under an English name get their Chinese one.
 */
export function placeLabel(place: Pick<Place, 'placeType' | 'name' | 'countryCode'>): string {
  if (/[\u4e00-\u9fff]/.test(place.name)) return place.name
  if (place.placeType === 'country') return countryLabel(place.countryCode, place.name)
  const key = `${place.countryCode}:${place.name}`
  const cached = cache.get(key)
  if (cached) return cached
  const hit = findCity(place.name, place.countryCode)
  const label = hit ? hit.nameZh ?? hit.name : place.name
  cache.set(key, label)
  return label
}

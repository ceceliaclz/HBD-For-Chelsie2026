import type { Place } from '../domain/types'

export const META_KEYS = {
  deviceToken: 'deviceToken',
  book: 'book',
  member: 'member',
  /** Whether the other seat has been taken, remembered for offline opens. */
  partnerJoined: 'partnerJoined',
  /** 'hard' when the cloud cannot store tombstones and rows are deleted outright. */
  removalMode: 'removalMode',
  /** Per map: which places the cloud had at the last sync (key → updatedAt). */
  cloudSeen: 'cloudSeen',
  /** Per map: cloud photo ids this phone removed and still has to tell the cloud about. */
  photoRemovals: 'photoRemovals',
  /** Whether this cloud syncs photos (remembered for offline opens). */
  photosTravel: 'photosTravel',
  /** Per map: the line each person left on each place (place id → { rabbit, dog }). */
  words: 'words',
  /** Per map: lines written here that the cloud has not received yet (place id → text). */
  wordEdits: 'wordEdits',
} as const

export function placeKey(place: Pick<Place, 'placeType' | 'countryCode' | 'name'>): string {
  return `${place.placeType}:${place.countryCode}:${place.name}`
}

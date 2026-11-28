import type { Place } from './types'

/** `photoRefs` lined up with `photos` ('' for a photo not uploaded yet). */
export function photoRefs(place: Pick<Place, 'photos' | 'photoRefs'>): string[] {
  const photos = place.photos ?? []
  const refs = place.photoRefs ?? []
  return photos.map((_, index) => refs[index] ?? '')
}

/** Sets a place's photos and their refs together; no photos means neither field. */
export function withPhotos<T extends Place>(place: T, photos: string[], refs: string[]): T {
  const next = { ...place }
  if (photos.length) {
    next.photos = photos
    next.photoRefs = photos.map((_, index) => refs[index] ?? '')
  } else {
    delete next.photos
    delete next.photoRefs
  }
  return next
}

/** Carries one place's photos (and their refs) onto another copy of the same place. */
export function carryPhotos<T extends Place>(onto: T, from: Pick<Place, 'photos' | 'photoRefs'>): T {
  return withPhotos(onto, from.photos ?? [], photoRefs(from))
}

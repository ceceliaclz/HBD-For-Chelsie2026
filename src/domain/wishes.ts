import type { Place } from './types'
import { carryPhotos } from './photos'
import { mergeVisitor } from './visitorUpgrade'

export function isWish(place: Place): boolean {
  return place.status === 'wish'
}

export function isRemoved(place: Place): boolean {
  return place.status === 'removed'
}

export function isVisited(place: Place): boolean {
  return !isWish(place) && !isRemoved(place)
}

export function livePlaces(places: Place[]): Place[] {
  return places.filter((place) => !isRemoved(place))
}

export function wishMark(place: Place): string {
  return place.visitor === 'together' ? '都想去' : '想去'
}

function keptNote(place: Place): string | undefined {
  const note = place.wishNote?.trim()
  return note || undefined
}

/** A visit always wins over a wish for the same place. Two wishes combine. */
export function mergeSamePlace(existing: Place, incoming: Place): Place {
  const existingVisit = !isWish(existing)
  const incomingVisit = !isWish(incoming)
  if (existingVisit || incomingVisit) {
    const visit = existingVisit ? existing : incoming
    const other = visit === existing ? incoming : existing
    const wishNote = keptNote(visit) ?? keptNote(other)
    const merged: Place = {
      ...visit,
      id: existing.id,
      visitor: visit.visitor,
      ...(wishNote ? { wishNote } : {}),
      visitedOn: visit.visitedOn ?? other.visitedOn,
      updatedAt: incoming.updatedAt,
    }
    merged.status = 'visited'
    return carryPhotos(merged, visit.photos?.length ? visit : other)
  }

  const wishNote = keptNote(incoming) ?? keptNote(existing)
  return {
    ...existing,
    ...incoming,
    id: existing.id,
    status: 'wish',
    visitor: mergeVisitor(existing.visitor, incoming.visitor),
    ...(wishNote ? { wishNote } : {}),
    updatedAt: incoming.updatedAt,
  }
}

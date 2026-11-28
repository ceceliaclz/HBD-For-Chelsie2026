import { openDB, type DBSchema, type IDBPDatabase } from 'idb'
import type { CoupleBook, Member, Place } from '../domain/types'
import { mergeVisitor } from '../domain/visitorUpgrade'
import { isRemoved, isWish, mergeSamePlace } from '../domain/wishes'
import { carryPhotos } from '../domain/photos'
import { newId } from '../lib/id'
import { META_KEYS, placeKey } from './keys'

interface CoupleTravelDB extends DBSchema {
  meta: {
    key: string
    value: unknown
  }
  places: {
    key: string
    value: Place
  }
}

// Name and version are what keep everyone's saved places and photos. Do not change.
const DB_NAME = 'couple-travel'
const DB_VERSION = 1

let dbPromise: Promise<IDBPDatabase<CoupleTravelDB>> | null = null

function getDb(): Promise<IDBPDatabase<CoupleTravelDB>> {
  if (!dbPromise) {
    dbPromise = openDB<CoupleTravelDB>(DB_NAME, DB_VERSION, {
      upgrade(db) {
        db.createObjectStore('meta')
        db.createObjectStore('places', { keyPath: 'id' })
      },
    })
  }
  return dbPromise
}

export async function getMeta<T>(key: string): Promise<T | undefined> {
  const db = await getDb()
  return (await db.get('meta', key)) as T | undefined
}

export async function setMeta(key: string, value: unknown): Promise<void> {
  const db = await getDb()
  await db.put('meta', value, key)
}

export async function getDeviceToken(): Promise<string> {
  const existing = await getMeta<string>(META_KEYS.deviceToken)
  if (existing) return existing
  const token = newId()
  await setMeta(META_KEYS.deviceToken, token)
  return token
}

export async function saveBook(book: CoupleBook): Promise<void> {
  await setMeta(META_KEYS.book, book)
}

export async function loadBook(): Promise<CoupleBook | null> {
  return (await getMeta<CoupleBook>(META_KEYS.book)) ?? null
}

export async function saveMember(member: Member): Promise<void> {
  await setMeta(META_KEYS.member, member)
}

export async function saveSession(book: CoupleBook, member: Member): Promise<void> {
  const db = await getDb()
  const tx = db.transaction('meta', 'readwrite')
  await Promise.all([
    tx.store.put(book, META_KEYS.book),
    tx.store.put(member, META_KEYS.member),
    tx.done,
  ])
}

export async function loadMember(): Promise<Member | null> {
  return (await getMeta<Member>(META_KEYS.member)) ?? null
}

/**
 * Adding a place that is already there merges into it: a visit beats a wish,
 * two different people become "together". A removed place starts over.
 */
export async function upsertPlace(incoming: Place): Promise<Place> {
  const db = await getDb()
  const tx = db.transaction('places', 'readwrite')
  const key = placeKey(incoming)
  const all = await tx.store.getAll()
  const existing = all.find((p) => placeKey(p) === key)

  let next = incoming
  if (existing && isRemoved(existing)) {
    next = { ...incoming, id: existing.id }
  } else if (existing) {
    next = isWish(existing) || isWish(incoming)
      ? { ...mergeSamePlace(existing, incoming), id: existing.id }
      : {
          ...existing,
          ...incoming,
          id: existing.id,
          visitor: mergeVisitor(existing.visitor, incoming.visitor),
          visitedOn: incoming.visitedOn ?? existing.visitedOn,
          updatedAt: incoming.updatedAt,
        }
    next = carryPhotos(next, existing.photos?.length ? existing : incoming)
  }
  await tx.store.put(next)
  await tx.done
  return next
}

/** Writes exactly what is given. Used for edits, where the newest choice simply wins. */
export async function writePlace(place: Place): Promise<Place> {
  const db = await getDb()
  await db.put('places', place)
  return place
}

export async function getPlace(id: string): Promise<Place | null> {
  const db = await getDb()
  return (await db.get('places', id)) ?? null
}

/** Read–change–write in one transaction, so a sync in the background cannot undo it. */
export async function changePlace(
  target: Pick<Place, 'id' | 'placeType' | 'countryCode' | 'name'>,
  change: (current: Place) => Place | null,
): Promise<Place | null> {
  const db = await getDb()
  const tx = db.transaction('places', 'readwrite')
  // A sync may have given the place the cloud's id meanwhile; it is still the same place.
  const key = placeKey(target)
  const current = (await tx.store.get(target.id))
    ?? (await tx.store.getAll()).find((place) => placeKey(place) === key)
  const next = current ? change(current) : null
  if (next) await tx.store.put(next)
  await tx.done
  return next
}

export async function listPlaces(): Promise<Place[]> {
  const db = await getDb()
  return db.getAll('places')
}

export async function replaceAllPlaces(places: Place[]): Promise<void> {
  const db = await getDb()
  const tx = db.transaction('places', 'readwrite')
  await tx.store.clear()
  for (const place of places) {
    await tx.store.put(place)
  }
  await tx.done
}

function newer(a: Place, b: Place): boolean {
  const at = Date.parse(a.updatedAt)
  const bt = Date.parse(b.updatedAt)
  if (at !== bt) return at > bt
  // Same instant: a removal wins, so a deleted place does not flicker back.
  return isRemoved(a) && !isRemoved(b)
}

const TOMBSTONE_KEEP_MS = 60 * 24 * 60 * 60 * 1000

export interface MergeResult {
  places: Place[]
  /** Rows the cloud does not have yet, or has an older copy of. */
  dirty: Place[]
}

/**
 * Folds the cloud's places into this phone's, place by place, inside one
 * transaction — anything added while the network was busy is kept.
 * The newest copy of a place wins. Photos never leave the phone, so they
 * are always carried over. The cloud's id is adopted so both phones agree.
 */
export async function mergeRemotePlaces(
  bookId: string,
  remote: Place[],
  options: { hardRemoval?: boolean } = {},
): Promise<MergeResult> {
  const db = await getDb()
  const seenKey = `${META_KEYS.cloudSeen}:${bookId}`
  const seenBefore = ((await db.get('meta', seenKey)) ?? {}) as Record<string, string>
  const tx = db.transaction('places', 'readwrite')
  const local = await tx.store.getAll()
  const localByKey = new Map<string, Place>()
  for (const place of local) {
    const key = placeKey(place)
    const seen = localByKey.get(key)
    if (!seen) {
      localByKey.set(key, place)
      continue
    }
    // Two local rows for one place (old data): keep the newer, fold photos in.
    const keep = newer(place, seen) ? place : seen
    const drop = keep === place ? seen : place
    localByKey.set(key, carryPhotos(keep, keep.photos?.length ? keep : drop))
    await tx.store.delete(drop.id)
  }

  const places: Place[] = []
  const dirty: Place[] = []
  const now = Date.now()
  const seenKeys = new Set<string>()

  for (const cloud of remote) {
    const key = placeKey(cloud)
    if (seenKeys.has(key)) continue
    seenKeys.add(key)
    const mine = localByKey.get(key)
    if (!mine) {
      await tx.store.put(cloud)
      places.push(cloud)
      continue
    }
    const mineWins = newer(mine, cloud)
    const base = mineWins ? mine : cloud
    const other = mineWins ? cloud : mine
    // The photos kept on this phone stay with the place whichever copy wins —
    // even under a removal, so an undo on either phone brings them back.
    const next: Place = carryPhotos({ ...base, id: cloud.id, bookId }, mine)
    // If a wish replaces a visit, the visit's date is kept underneath, so
    // marking it visited again brings the date back.
    if (isWish(base) && !base.visitedOn && other.visitedOn) next.visitedOn = other.visitedOn
    if (mine.id !== cloud.id) await tx.store.delete(mine.id)
    await tx.store.put(next)
    places.push(next)
    if (mineWins) dirty.push(next)
  }

  for (const [key, mine] of localByKey) {
    if (seenKeys.has(key)) continue
    if (isRemoved(mine)) {
      // The cloud no longer has it either. Forget old tombstones eventually.
      if (now - Date.parse(mine.updatedAt) > TOMBSTONE_KEEP_MS) await tx.store.delete(mine.id)
      else places.push(mine)
      continue
    }
    const lastSeen = seenBefore[key]
    if (options.hardRemoval && lastSeen && Date.parse(mine.updatedAt) <= Date.parse(lastSeen)) {
      // On a cloud without tombstones a removal is a missing row: the cloud
      // had this place, now it does not, and nothing changed here since.
      const gone: Place = { ...mine, bookId, status: 'removed' }
      await tx.store.put(gone)
      places.push(gone)
      continue
    }
    const next = mine.bookId === bookId
      ? mine
      // Moved here from another map: it needs an id of its own here, and its
      // photos must be uploaded to this map.
      : carryPhotos({ ...mine, id: newId(), bookId }, { photos: mine.photos })
    if (next !== mine) await tx.store.delete(mine.id)
    if (next !== mine) await tx.store.put(next)
    places.push(next)
    dirty.push(next)
  }

  await tx.done
  const seenNow: Record<string, string> = {}
  for (const cloud of remote) seenNow[placeKey(cloud)] = cloud.updatedAt
  await db.put('meta', seenNow, seenKey)
  return { places, dirty }
}

export async function clearAll(): Promise<void> {
  const db = await getDb()
  const tx = db.transaction(['meta', 'places'], 'readwrite')
  await tx.objectStore('meta').clear()
  await tx.objectStore('places').clear()
  await tx.done
  db.close()
  dbPromise = null
}

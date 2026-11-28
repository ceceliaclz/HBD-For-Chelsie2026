import { photoRefs, withPhotos } from '../domain/photos'
import type { Place } from '../domain/types'
import { isRemoved } from '../domain/wishes'
import { newId } from '../lib/id'
import { META_KEYS } from '../storage/keys'
import { changePlace, getMeta, listPlaces, setMeta } from '../storage/localDb'
import { getSupabase } from './supabaseClient'
import type { CloudPhoto } from './syncEngine'

const BUCKET = 'map-photos'
/** Uploads per sync, and how many run side by side. The rest follow on the next sync. */
const UPLOAD_BATCH = 12
const UPLOADS_AT_ONCE = 4
/** Offline copies fetched per sync. Showing a photo never waits for this. */
const KEEP_BATCH = 18
const DOWNLOADS_AT_ONCE = 6
const MAX_BYTES = 1_000_000

function removalsKey(bookId: string): string {
  return `${META_KEYS.photoRemovals}:${bookId}`
}

export async function pendingPhotoRemovals(bookId: string): Promise<string[]> {
  return (await getMeta<string[]>(removalsKey(bookId))) ?? []
}

/** Remember that this phone removed a photo the cloud has, until the cloud is told. */
export async function queuePhotoRemoval(bookId: string, photoId: string): Promise<void> {
  if (!photoId) return
  const pending = await pendingPhotoRemovals(bookId)
  if (!pending.includes(photoId)) await setMeta(removalsKey(bookId), [...pending, photoId])
}

/**
 * An undo brought photos back. Those whose removal has not reached the cloud
 * yet are simply taken off the list and keep their id. The others are already
 * gone from the cloud, so they go up again as new photos ('' ref).
 */
export async function reclaimPhotoRefs(bookId: string, refs: string[], alreadyHere: string[]): Promise<string[]> {
  const pending = await pendingPhotoRemovals(bookId)
  const here = new Set(alreadyHere)
  const kept = new Set<string>()
  const next = refs.map((ref) => {
    if (!ref || here.has(ref)) return ref
    if (pending.includes(ref)) {
      kept.add(ref)
      return ref
    }
    return ''
  })
  if (kept.size) await setMeta(removalsKey(bookId), pending.filter((id) => !kept.has(id)))
  return next
}

async function dataUrlToBlob(dataUrl: string): Promise<Blob> {
  return (await fetch(dataUrl)).blob()
}

async function blobToDataUrl(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer())
  let binary = ''
  for (let offset = 0; offset < bytes.length; offset += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000))
  }
  return `data:image/jpeg;base64,${btoa(binary)}`
}

/**
 * Brings this phone's photos and the cloud's in line, a few at a time:
 * tells the cloud about removals, drops photos the other person removed,
 * uploads photos that are only here, downloads photos that are only there.
 * Returns true while there is more left to do.
 */
export async function syncPhotos(input: {
  bookId: string
  token: string
  cloudPhotos: CloudPhoto[]
}): Promise<boolean> {
  const supabase = getSupabase()
  if (!supabase) return false
  const { bookId, token, cloudPhotos } = input
  const storage = supabase.storage.from(BUCKET)

  /* 1. Removals made here. */
  let pending = await pendingPhotoRemovals(bookId)
  // The cloud's list was read before these removals reached it.
  const removedHere = new Set(pending)
  for (const photoId of pending) {
    const { error } = await supabase.rpc('map_photo_remove', { p_book: bookId, p_token: token, p_id: photoId })
    if (error) throw error
    // Now that it is marked removed, the file itself may be deleted.
    await storage.remove([`${bookId}/${photoId}.jpg`]).catch(() => {})
    pending = pending.filter((id) => id !== photoId)
    await setMeta(removalsKey(bookId), pending)
  }

  const removedInCloud = new Set(cloudPhotos.filter((photo) => photo.removed).map((photo) => photo.id))
  const liveByPlace = new Map<string, CloudPhoto[]>()
  for (const photo of cloudPhotos) {
    if (photo.removed || removedHere.has(photo.id)) continue
    liveByPlace.set(photo.place_id, [...(liveByPlace.get(photo.place_id) ?? []), photo])
  }

  const publicUrl = (path: string) => storage.getPublicUrl(path).data.publicUrl
  const uploads: Array<{ place: Place; dataUrl: string }> = []
  const toKeep: Array<{ place: Place; ref: string; url: string }> = []

  for (const snapshot of await listPlaces()) {
    if (snapshot.bookId !== bookId) continue
    const refs = photoRefs(snapshot)
    const have = new Set(refs.filter(Boolean))
    const arriving = isRemoved(snapshot)
      ? []
      : (liveByPlace.get(snapshot.id) ?? []).filter((photo) => !have.has(photo.id))

    /* 2. In one step, with no waiting: drop what the other person removed and
          show what they added. A new photo appears at once, straight from its
          address; the copy for offline use is fetched afterwards (step 4). */
    let place = snapshot
    if (arriving.length || refs.some((ref) => ref && removedInCloud.has(ref))) {
      const stillPending = new Set(await pendingPhotoRemovals(bookId))
      place = (await changePlace(snapshot, (current) => {
        const currentRefs = photoRefs(current)
        const keep = (current.photos ?? []).map((_, index) => !removedInCloud.has(currentRefs[index]!))
        const photos = (current.photos ?? []).filter((_, index) => keep[index])
        const nextRefs = currentRefs.filter((_, index) => keep[index])
        for (const photo of arriving) {
          // Removed here a moment ago? Then it must not come back.
          if (nextRefs.includes(photo.id) || stillPending.has(photo.id)) continue
          photos.push(publicUrl(photo.path))
          nextRefs.push(photo.id)
        }
        return withPhotos(current, photos, nextRefs)
      })) ?? snapshot
    }
    if (isRemoved(place)) continue

    const photos = place.photos ?? []
    const placeRefs = photoRefs(place)
    photos.forEach((photo, index) => {
      if (!placeRefs[index] && photo.startsWith('data:image/')) uploads.push({ place, dataUrl: photo })
      else if (placeRefs[index] && /^https?:/.test(photo)) toKeep.push({ place, ref: placeRefs[index]!, url: photo })
    })
  }

  /* 3. Photos that are only on this phone go up, a few at a time side by side. */
  await inParallel(uploads.slice(0, UPLOAD_BATCH), UPLOADS_AT_ONCE, async ({ place, dataUrl }) => {
    const id = newId()
    const path = `${bookId}/${id}.jpg`
    try {
      const blob = await dataUrlToBlob(dataUrl)
      // The cloud takes JPEGs up to 1 MB. Anything else stays on this phone.
      if (blob.size > MAX_BYTES || !/^image\/jpe?g$/.test(blob.type)) return
      const { error: uploadError } = await storage.upload(path, blob, {
        contentType: 'image/jpeg',
        cacheControl: '31536000',
      })
      if (uploadError) throw uploadError
      const { error } = await supabase.rpc('map_photo_add', {
        p_book: bookId, p_token: token, p_id: id, p_place_id: place.id, p_path: path,
      })
      if (error) throw error
    } catch {
      // One photo that will not travel must not hold up the others.
      return
    }
    // Find the photo again by its content: the person may have added or
    // removed others while this one was travelling.
    let stillHere = false
    await changePlace(place, (current) => {
      const at = (current.photos ?? []).findIndex((photo, i) => photo === dataUrl && !photoRefs(current)[i])
      if (at < 0) return current
      stillHere = true
      const nextRefs = photoRefs(current)
      nextRefs[at] = id
      return withPhotos(current, current.photos ?? [], nextRefs)
    })
    // Removed here while it was going up: take it back down.
    if (!stillHere) await queuePhotoRemoval(bookId, id)
  })

  /* 4. Photos shown from their address get a copy on this phone, for offline. */
  await inParallel(toKeep.slice(0, KEEP_BATCH), DOWNLOADS_AT_ONCE, async ({ place, ref, url }) => {
    let dataUrl: string
    try {
      const response = await fetch(url)
      if (!response.ok) return
      dataUrl = await blobToDataUrl(await response.blob())
    } catch {
      return
    }
    await changePlace(place, (current) => {
      const at = photoRefs(current).indexOf(ref)
      if (at < 0) return current
      const photos = [...(current.photos ?? [])]
      photos[at] = dataUrl
      return withPhotos(current, photos, photoRefs(current))
    })
  })

  return uploads.length > UPLOAD_BATCH || toKeep.length > KEEP_BATCH
}

async function inParallel<T>(items: T[], atOnce: number, work: (item: T) => Promise<void>): Promise<void> {
  let next = 0
  await Promise.all(Array.from({ length: Math.min(atOnce, items.length) }, async () => {
    while (next < items.length) {
      const item = items[next]!
      next += 1
      await work(item)
    }
  }))
}

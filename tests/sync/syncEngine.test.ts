import 'fake-indexeddb/auto'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { parseProfiles, serializeProfiles, withProfile } from '../../src/domain/profiles'
import type { CoupleBook, Member, Place } from '../../src/domain/types'
import { clearAll, listPlaces, loadBook, saveSession, writePlace } from '../../src/storage/localDb'
import { sharedBookSeed, startCloud, type MockCloud } from '../helpers/cloud'

const holder = vi.hoisted(() => ({ client: null as unknown }))
vi.mock('../../src/sync/supabaseClient', () => ({ getSupabase: () => holder.client }))

import {
  InviteNotFoundError,
  SHARED_BOOK_ID,
  SHARED_INVITE_CODE,
  claimSeat,
  forgetCloudShape,
  inspectInvite,
  swapSeats,
  syncNow,
} from '../../src/sync/syncEngine'

let cloud: MockCloud

beforeAll(async () => {
  const started = await startCloud()
  cloud = started.cloud
  holder.client = started.client
})
afterAll(async () => {
  await cloud.close()
})
describe.each(['open', 'private'] as const)('on the %s cloud', (mode) => {
beforeEach(async () => {
  await clearAll()
  cloud.seed(sharedBookSeed())
  Object.assign(cloud.config, { down: false, statusColumn: true, strictStatus: false, privateApi: mode === 'private', locked: mode === 'private' })
  forgetCloudShape()
})

const book: CoupleBook = {
  id: '11111111-1111-4111-8111-111111111111',
  inviteCode: 'MAP7YK',
  markerPack: serializeProfiles(withProfile(null, 'rabbit', { name: '小满', emoji: '🐱' }, 100)),
  createdAt: '2026-11-01T00:00:00.000Z',
}
const member: Member = {
  id: '22222222-2222-4222-8222-222222222222',
  bookId: book.id,
  role: 'rabbit',
  deviceToken: 'phone-a-token-0000001',
  joinedAt: '2026-11-01T00:00:00.000Z',
}
function place(overrides: Partial<Place> = {}): Place {
  return {
    id: crypto.randomUUID(),
    bookId: book.id,
    placeType: 'city',
    name: '东京',
    countryCode: 'JP',
    lat: 35.68,
    lng: 139.69,
    visitor: 'together',
    updatedAt: '2026-11-02T00:00:00.000Z',
    ...overrides,
  }
}

describe('syncNow', () => {
  it('says no-book when nothing is saved here', async () => {
    expect((await syncNow()).status).toBe('no-book')
  })

  it('puts a map made offline into the cloud on the first sync, with its places and names', async () => {
    await saveSession(book, member)
    await writePlace(place({ visitedOn: '2026-10-04', photos: ['data:local-only'] }))

    const result = await syncNow()

    expect(result.status).toBe('ok')
    expect(result.partnerJoined).toBe(false)
    expect(cloud.db.couple_books.find((row) => row.id === book.id)).toMatchObject({ invite_code: 'MAP7YK' })
    expect(cloud.db.members.find((row) => row.id === member.id)).toMatchObject({ role: 'rabbit' })
    const uploaded = cloud.db.places.find((row) => row.book_id === book.id)
    expect(uploaded).toMatchObject({ name: '东京', visited_on: '2026-10-04', status: 'visited' })
    expect(JSON.stringify(uploaded)).not.toContain('data:local-only')
  })

  it.skipIf(mode === 'private')('uploads only what changed', async () => {
    await saveSession(book, member)
    await writePlace(place())
    await syncNow()
    cloud.log.length = 0
    await syncNow()
    expect(cloud.log.filter((line) => line.startsWith('POST places'))).toHaveLength(0)
  })

  it('never overwrites the names the other person set', async () => {
    await saveSession(book, member)
    await syncNow()
    // The other phone adds its own name.
    const row = cloud.db.couple_books.find((item) => item.id === book.id)!
    row.marker_pack = serializeProfiles(withProfile(parseProfiles(row.marker_pack as string), 'dog', { name: '阿树', emoji: '🐻' }, 200))

    const result = await syncNow()

    expect(parseProfiles(result.book!.markerPack)).toMatchObject({
      rabbit: { name: '小满' },
      dog: { name: '阿树', emoji: '🐻' },
    })
    expect(parseProfiles((await loadBook())!.markerPack)?.dog?.name).toBe('阿树')
    expect(parseProfiles(row.marker_pack as string)?.dog?.name).toBe('阿树')
  })

  it.skipIf(mode === 'private')('writes the names back if an old version of the page reset them', async () => {
    await saveSession(book, member)
    await syncNow()
    cloud.db.couple_books.find((item) => item.id === book.id)!.marker_pack = 'stars'
    await syncNow()
    expect(parseProfiles(cloud.db.couple_books.find((item) => item.id === book.id)!.marker_pack as string)?.rabbit?.name).toBe('小满')
  })

  it.skipIf(mode === 'private')('shows the cloud\'s places even when uploading fails', async () => {
    await saveSession(
      { id: SHARED_BOOK_ID, inviteCode: SHARED_INVITE_CODE, markerPack: 'stars', createdAt: '2026-08-13T11:38:42.613Z' },
      { ...member, id: crypto.randomUUID(), bookId: SHARED_BOOK_ID, role: 'rabbit', deviceToken: 'dog-phone-token-000002' },
    )
    // This phone's token already sits in the other seat, so its own upsert is refused.
    const result = await syncNow()
    expect(result.status).toBe('pulled')
    expect((await listPlaces()).filter((item) => item.status !== 'removed')).toHaveLength(12)
  })

  it('removes a place on the other phone through a tombstone', async () => {
    await saveSession(book, member)
    const tokyo = place()
    await writePlace(tokyo)
    await syncNow()
    await writePlace({ ...tokyo, status: 'removed', updatedAt: '2026-11-03T00:00:00.000Z' })
    await syncNow()
    expect(cloud.db.places.find((row) => row.book_id === book.id)).toMatchObject({ status: 'removed' })

    // The other phone still has the old copy; after its sync the place is gone there too.
    await clearAll()
    await saveSession(book, { ...member, id: crypto.randomUUID(), role: 'dog', deviceToken: 'phone-b-token-0000002' })
    await writePlace({ ...tokyo, id: crypto.randomUUID() })
    await syncNow()
    expect((await listPlaces())[0]?.status).toBe('removed')
    expect(cloud.db.places.find((row) => row.book_id === book.id)).toMatchObject({ status: 'removed' })
  })

  it.skipIf(mode === 'private')('falls back to deleting the row when the cloud refuses tombstones, without blocking other uploads', async () => {
    cloud.config.strictStatus = true
    await saveSession(book, member)
    const tokyo = place()
    await writePlace(tokyo)
    await syncNow()
    await writePlace({ ...tokyo, status: 'removed', updatedAt: '2026-11-03T00:00:00.000Z' })
    await writePlace(place({ name: '京都', lat: 35.01, lng: 135.76, updatedAt: '2026-11-03T00:00:00.000Z' }))

    expect((await syncNow()).status).toBe('ok')

    const rows = cloud.db.places.filter((row) => row.book_id === book.id)
    expect(rows.map((row) => row.name)).toEqual(['京都'])
  })

  it.skipIf(mode === 'private')('still syncs visits on a cloud without the wish columns', async () => {
    cloud.config.statusColumn = false
    await saveSession(book, member)
    await writePlace(place())
    await writePlace(place({ name: '京都', status: 'wish' }))
    expect((await syncNow()).status).toBe('ok')
    expect(cloud.db.places.filter((row) => row.book_id === book.id).map((row) => row.name)).toEqual(['东京'])
    expect(await listPlaces()).toHaveLength(2)
  })

  it('reports offline without touching anything when the cloud is unreachable', async () => {
    await saveSession(book, member)
    await writePlace(place())
    cloud.config.down = true
    await expect(syncNow()).rejects.toBeTruthy()
    expect(await listPlaces()).toHaveLength(1)
  }, 30_000)
})

describe('invites and seats', () => {
  it('describes an invite: who is there and which seat is free', async () => {
    await saveSession(book, member)
    await syncNow()
    const view = await inspectInvite('MAP7YK', 'phone-b-token-0000002')
    expect(view.freeRoles).toEqual(['dog'])
    expect(view.mine).toBeNull()
    expect(view.profiles?.rabbit?.name).toBe('小满')
    expect((await inspectInvite('MAP7YK', 'phone-a-token-0000001')).mine?.role).toBe('rabbit')
  })

  it('says so when the code does not exist', async () => {
    await expect(inspectInvite('ZZZZZZ', 'x')).rejects.toBeInstanceOf(InviteNotFoundError)
  })

  it('gives the free seat to a new phone', async () => {
    await saveSession(book, member)
    await syncNow()
    const seat = await claimSeat({ bookId: book.id, inviteCode: book.inviteCode, role: 'dog', deviceToken: 'phone-b-token-0000002' })
    expect(seat.role).toBe('dog')
    expect(cloud.db.members.filter((row) => row.book_id === book.id)).toHaveLength(2)
  })

  it('hands an occupied seat to a new phone and keeps the member row (the first couple\'s links)', async () => {
    const seat = await claimSeat({ bookId: SHARED_BOOK_ID, inviteCode: SHARED_INVITE_CODE, role: 'rabbit', deviceToken: 'new-phone-token-000003' })
    expect(seat.id).toBe('a149399d-ecd0-4325-9f00-22a91fade8dc')
    expect(cloud.db.members.find((row) => row.role === 'rabbit')).toMatchObject({ device_token: 'new-phone-token-000003' })
    expect(cloud.db.members).toHaveLength(2)
  })

  it('lets one phone switch seats without holding both', async () => {
    const seat = await claimSeat({ bookId: SHARED_BOOK_ID, inviteCode: SHARED_INVITE_CODE, role: 'rabbit', deviceToken: 'dog-phone-token-000002' })
    expect(seat.role).toBe('rabbit')
    const tokens = cloud.db.members.map((row) => row.device_token)
    expect(tokens.filter((token) => token === 'dog-phone-token-000002')).toHaveLength(1)
  })

  it('moves "mine" and "TA\'s" with a person who changes seat', () => {
    const swapped = swapSeats([place({ visitor: 'rabbit' }), place({ visitor: 'dog' }), place({ visitor: 'together' })])
    expect(swapped.map((item) => item.visitor)).toEqual(['dog', 'rabbit', 'together'])
  })
})

  describe.skipIf(mode !== 'private')('a private cloud', () => {
    const jpeg = (label: string) => `data:image/jpeg;base64,${btoa(`\u00ff\u00d8\u00ff\u00e0-${label}`)}`

    it('cannot be read around the functions, and a stranger gets nothing', async () => {
      await saveSession(book, member)
      await writePlace(place())
      await syncNow()
      const direct = await (holder.client as { from: (t: string) => { select: (c: string) => Promise<{ data: unknown; error: unknown }> } })
        .from('places').select('*')
      expect(direct.error).toBeTruthy()
      expect(direct.data).toBeNull()

      await clearAll()
      await saveSession({ ...book, inviteCode: 'WRONG2' }, { ...member, id: crypto.randomUUID(), role: 'dog', deviceToken: 'stranger-token-0000009' })
      await expect(syncNow()).rejects.toBeTruthy()
      expect(await listPlaces()).toHaveLength(0)
    })

    it('carries photos to the other phone, and removals too', async () => {
      // Phone A: a place with two photos.
      await saveSession(book, member)
      const tokyo = place({ photos: [jpeg('one'), jpeg('two')] })
      await writePlace(tokyo)
      expect((await syncNow()).status).toBe('ok')
      const mine = (await listPlaces())[0]!
      expect(mine.photoRefs?.every(Boolean)).toBe(true)
      expect(cloud.files.size).toBe(2)
      expect(cloud.db.place_photos).toHaveLength(2)

      // Phone B joins the same map and receives both.
      await clearAll()
      await saveSession(book, { ...member, id: crypto.randomUUID(), role: 'dog', deviceToken: 'phone-b-token-0000002' })
      await syncNow()
      let theirs = (await listPlaces())[0]!
      expect(theirs.photos).toHaveLength(2)
      expect(theirs.photos![0]!.startsWith('data:image/jpeg')).toBe(true)
      expect(theirs.photoRefs).toEqual(mine.photoRefs)
      // Nothing is uploaded twice.
      await syncNow()
      expect(cloud.files.size).toBe(2)

      // B removes the first photo; the cloud hears about it.
      const { queuePhotoRemoval } = await import('../../src/sync/photoSync')
      await writePlace({ ...theirs, photos: theirs.photos!.slice(1), photoRefs: theirs.photoRefs!.slice(1) })
      await queuePhotoRemoval(book.id, theirs.photoRefs![0]!)
      await syncNow()
      expect(cloud.db.place_photos.filter((row) => row.removed)).toHaveLength(1)
      expect(cloud.files.size).toBe(1)
      theirs = (await listPlaces())[0]!
      expect(theirs.photos).toHaveLength(1)

      // Back on A: the removed photo goes away, the other stays.
      await clearAll()
      await saveSession(book, member)
      await writePlace(mine)
      await syncNow()
      const after = (await listPlaces())[0]!
      expect(after.photoRefs).toEqual([mine.photoRefs![1]])
      expect(after.photos).toEqual([mine.photos![1]])
    })

    it('shows every photo from the other phone after a single sync, however many there are', async () => {
      await saveSession(book, member)
      const tokyo = place({ photos: Array.from({ length: 30 }, (_, index) => jpeg(`many${index}`)) })
      await writePlace(tokyo)
      for (let round = 0; round < 4; round += 1) await syncNow()
      expect(cloud.files.size).toBe(30)

      await clearAll()
      await saveSession(book, { ...member, id: crypto.randomUUID(), role: 'dog', deviceToken: 'phone-b-token-0000002' })
      const first = await syncNow()
      const seen = (await listPlaces())[0]!
      // All thirty are on the map at once; some are still shown from their
      // address while the offline copies keep arriving.
      expect(seen.photos).toHaveLength(30)
      expect(seen.photos!.filter((photo) => photo.startsWith('http'))).toHaveLength(12)
      expect(first.morePhotos).toBe(true)
      await syncNow()
      expect((await listPlaces())[0]!.photos!.every((photo) => photo.startsWith('data:image/jpeg'))).toBe(true)
      expect(cloud.files.size).toBe(30)
    })

    it('uploads a few photos per sync and says when more are waiting', async () => {
      await saveSession(book, member)
      await writePlace(place({ photos: Array.from({ length: 14 }, (_, index) => jpeg(`p${index}`)) }))
      const first = await syncNow()
      expect(first.morePhotos).toBe(true)
      expect(cloud.files.size).toBe(12)
      const second = await syncNow()
      expect(second.morePhotos).toBe(false)
      expect(cloud.files.size).toBe(14)
    })

    it('moves over by itself when the cloud becomes private while the page is open', async () => {
      Object.assign(cloud.config, { privateApi: false, locked: false })
      forgetCloudShape()
      await saveSession(book, member)
      await writePlace(place({ photos: [jpeg('kept')] }))
      expect((await syncNow()).mode).toBe('open')
      expect(cloud.files.size).toBe(0)
      // supabase/01 and 02 are run. No reload, no waiting.
      Object.assign(cloud.config, { privateApi: true, locked: true })
      const result = await syncNow()
      expect(result).toMatchObject({ status: 'ok', mode: 'private' })
      expect(cloud.files.size).toBe(1)
      expect((await listPlaces())[0]?.photos).toHaveLength(1)
    })

    it('sits a phone back in its seat when the cloud no longer recognises it', async () => {
      await saveSession(book, member)
      await writePlace(place())
      await syncNow()
      // Another device took the seat over.
      cloud.db.members.find((row) => row.id === member.id)!.device_token = 'someone-elses-token-0001'
      cloud.db.members.find((row) => row.id === member.id)!.id = crypto.randomUUID()
      const result = await syncNow()
      expect(result.status).toBe('ok')
      expect(cloud.db.members.filter((row) => row.book_id === book.id && row.device_token === member.deviceToken)).toHaveLength(1)
    })
  })

})

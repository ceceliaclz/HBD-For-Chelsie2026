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
beforeEach(async () => {
  await clearAll()
  cloud.seed(sharedBookSeed())
  Object.assign(cloud.config, { down: false, statusColumn: true, strictStatus: false })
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
  deviceToken: 'phone-a',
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

  it('uploads only what changed', async () => {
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

  it('writes the names back if an old version of the page reset them', async () => {
    await saveSession(book, member)
    await syncNow()
    cloud.db.couple_books.find((item) => item.id === book.id)!.marker_pack = 'stars'
    await syncNow()
    expect(parseProfiles(cloud.db.couple_books.find((item) => item.id === book.id)!.marker_pack as string)?.rabbit?.name).toBe('小满')
  })

  it('shows the cloud\'s places even when uploading fails', async () => {
    await saveSession(
      { id: SHARED_BOOK_ID, inviteCode: SHARED_INVITE_CODE, markerPack: 'stars', createdAt: '2026-08-13T11:38:42.613Z' },
      { ...member, id: crypto.randomUUID(), bookId: SHARED_BOOK_ID, role: 'rabbit', deviceToken: 'dog-phone' },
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
    await saveSession(book, { ...member, id: crypto.randomUUID(), role: 'dog', deviceToken: 'phone-b' })
    await writePlace({ ...tokyo, id: crypto.randomUUID() })
    await syncNow()
    expect((await listPlaces())[0]?.status).toBe('removed')
    expect(cloud.db.places.find((row) => row.book_id === book.id)).toMatchObject({ status: 'removed' })
  })

  it('falls back to deleting the row when the cloud refuses tombstones, without blocking other uploads', async () => {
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

  it('still syncs visits on a cloud without the wish columns', async () => {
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
    const view = await inspectInvite('MAP7YK', 'phone-b')
    expect(view.freeRoles).toEqual(['dog'])
    expect(view.mine).toBeNull()
    expect(view.profiles?.rabbit?.name).toBe('小满')
    expect((await inspectInvite('MAP7YK', 'phone-a')).mine?.role).toBe('rabbit')
  })

  it('says so when the code does not exist', async () => {
    await expect(inspectInvite('ZZZZZZ', 'x')).rejects.toBeInstanceOf(InviteNotFoundError)
  })

  it('gives the free seat to a new phone', async () => {
    await saveSession(book, member)
    await syncNow()
    const seat = await claimSeat({ bookId: book.id, role: 'dog', deviceToken: 'phone-b' })
    expect(seat.role).toBe('dog')
    expect(cloud.db.members.filter((row) => row.book_id === book.id)).toHaveLength(2)
  })

  it('hands an occupied seat to a new phone and keeps the member row (the first couple\'s links)', async () => {
    const seat = await claimSeat({ bookId: SHARED_BOOK_ID, role: 'rabbit', deviceToken: 'new-phone' })
    expect(seat.id).toBe('a149399d-ecd0-4325-9f00-22a91fade8dc')
    expect(cloud.db.members.find((row) => row.role === 'rabbit')).toMatchObject({ device_token: 'new-phone' })
    expect(cloud.db.members).toHaveLength(2)
  })

  it('lets one phone switch seats without holding both', async () => {
    const seat = await claimSeat({ bookId: SHARED_BOOK_ID, role: 'rabbit', deviceToken: 'dog-phone' })
    expect(seat.role).toBe('rabbit')
    const tokens = cloud.db.members.map((row) => row.device_token)
    expect(tokens.filter((token) => token === 'dog-phone')).toHaveLength(1)
  })

  it('moves "mine" and "TA\'s" with a person who changes seat', () => {
    const swapped = swapSeats([place({ visitor: 'rabbit' }), place({ visitor: 'dog' }), place({ visitor: 'together' })])
    expect(swapped.map((item) => item.visitor)).toEqual(['dog', 'rabbit', 'together'])
  })
})

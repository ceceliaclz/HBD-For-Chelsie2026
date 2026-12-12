import 'fake-indexeddb/auto'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { parseProfiles } from '../../src/domain/profiles'
import { clearAll, getDeviceToken, listPlaces, loadBook, loadMember, saveSession, writePlace } from '../../src/storage/localDb'
import { sharedBookSeed, startCloud, type MockCloud } from '../helpers/cloud'

const holder = vi.hoisted(() => ({ client: null as unknown }))
vi.mock('../../src/sync/supabaseClient', () => ({ getSupabase: () => holder.client }))

import { createCoupleBook, enterInvitedBook } from '../../src/state/bookStore'
import {
  ORIGINAL_COUPLE_BOOK_ID,
  SHARED_BOOK_ID,
  forgetCloudShape,
  inspectInvite,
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

const tokyo = {
  placeType: 'city' as const,
  name: '东京',
  countryCode: 'JP',
  lat: 35.68,
  lng: 139.69,
}

describe('creating a map', () => {
  it('opens at once on this phone, even with the cloud down, and uploads later', async () => {
    cloud.config.down = true
    const { book, member } = await createCoupleBook({ name: '小满', emoji: '🐱' })
    expect(member.role).toBe('rabbit')
    expect(await loadBook()).toEqual(book)
    expect(parseProfiles(book.markerPack)?.rabbit).toEqual({ name: '小满', emoji: '🐱' })
    expect(cloud.db.couple_books).toHaveLength(1)

    cloud.config.down = false
    expect((await syncNow()).status).toBe('ok')
    expect(cloud.db.couple_books.some((row) => row.id === book.id)).toBe(true)
  })
})

describe('joining by invite', () => {
  it('takes the free seat, names the joiner, and brings their own places along with seats swapped', async () => {
    // Phone A makes a map.
    const host = await createCoupleBook({ name: '小满', emoji: '🐱' })
    await writePlace({ ...tokyo, id: crypto.randomUUID(), bookId: host.book.id, visitor: 'together', visitedOn: '2026-01-02', updatedAt: '2026-11-01T00:00:00.000Z' })
    await syncNow()

    // Phone B had its own map first, with a place only "I" visited.
    await clearAll()
    const own = await createCoupleBook({ name: '阿树', emoji: '🐻' })
    await writePlace({ ...tokyo, name: '京都', id: crypto.randomUUID(), bookId: own.book.id, visitor: 'rabbit', photos: ['data:mine'], updatedAt: '2026-11-02T00:00:00.000Z' })

    const view = await inspectInvite(host.book.inviteCode, await getDeviceToken())
    const joined = await enterInvitedBook(view, 'dog', { name: '阿树', emoji: '🐻' })
    await syncNow()

    expect(joined.member.role).toBe('dog')
    expect((await loadMember())?.bookId).toBe(host.book.id)
    const places = await listPlaces()
    expect(places.map((place) => place.name).sort()).toEqual(['东京', '京都'])
    // "Mine" stays mine in the new seat, and the photo is still on this phone.
    expect(places.find((place) => place.name === '京都')).toMatchObject({ visitor: 'dog', photos: ['data:mine'], bookId: host.book.id })
    expect(cloud.db.places.filter((row) => row.book_id === host.book.id)).toHaveLength(2)
    const names = parseProfiles(cloud.db.couple_books.find((row) => row.id === host.book.id)!.marker_pack as string)
    expect(names).toMatchObject({ rabbit: { name: '小满' }, dog: { name: '阿树' } })
  })

  it('reports the partner as joined on the host\'s next sync', async () => {
    const host = await createCoupleBook({ name: '小满', emoji: '🐱' })
    expect((await syncNow()).partnerJoined).toBe(false)
    cloud.db.members.push({ id: crypto.randomUUID(), book_id: host.book.id, role: 'dog', device_token: 'b', joined_at: new Date().toISOString() })
    expect((await syncNow()).partnerJoined).toBe(true)
  })
})

/** Entering the first couple's map the way anyone enters a map now: with its invite. */
async function openSharedCoupleBook(role: 'rabbit' | 'dog') {
  const view = await inspectInvite('X5MPHP', await getDeviceToken())
  return enterInvitedBook(view, role)
}

describe('the first couple\'s map', () => {
  it('their invite on a fresh phone opens their shared map with all twelve places and dates', async () => {
    const { book, member } = await openSharedCoupleBook('rabbit')
    const result = await syncNow()

    expect(book.id).toBe(SHARED_BOOK_ID)
    expect(member).toMatchObject({ role: 'rabbit', id: 'a149399d-ecd0-4325-9f00-22a91fade8dc' })
    const places = result.places!
    expect(places).toHaveLength(12)
    expect(places.find((place) => place.name === '洛杉矶')?.visitedOn).toBe('2026-10-04')
    expect(places.find((place) => place.name === '大阪')?.visitedOn).toBe('2025-08-22')
    expect(places.find((place) => place.name === '呼伦贝尔地区')?.visitedOn).toBeUndefined()
    // Nothing in the cloud was changed by just opening it.
    expect(cloud.db.places).toHaveLength(12)
    expect(cloud.db.couple_books[0]!.marker_pack).toBe('stars')
  })

  it.skipIf(mode === 'open')('learns the new invite code after the key to the map is changed, and the old key opens nothing', async () => {
    await openSharedCoupleBook('rabbit')
    await syncNow()
    cloud.db.couple_books[0]!.invite_code = 'NEWKEY'

    const result = await syncNow()

    expect(result.book?.inviteCode).toBe('NEWKEY')
    expect((await loadBook())!.inviteCode).toBe('NEWKEY')
    await expect(inspectInvite('X5MPHP', 'a-strangers-phone-token-01')).rejects.toThrow()
    expect(cloud.db.places).toHaveLength(12)
  })

  it('keeps photos already on the phone when the link is opened again', async () => {
    await openSharedCoupleBook('dog')
    await syncNow()
    const la = (await listPlaces()).find((place) => place.name === '洛杉矶')!
    await writePlace({ ...la, photos: ['data:la-1', 'data:la-2'] })

    await openSharedCoupleBook('dog')
    await syncNow()

    const again = (await listPlaces()).find((place) => place.name === '洛杉矶')!
    expect(again.photos).toEqual(['data:la-1', 'data:la-2'])
    expect(again.visitedOn).toBe('2026-10-04')
    expect(cloud.db.places.find((row) => row.name === '洛杉矶')).toMatchObject({ visited_on: '2026-10-04' })
  })

  it('carries a place saved on the map that came before the shared one, date included', async () => {
    await saveSession(
      { id: ORIGINAL_COUPLE_BOOK_ID, inviteCode: 'OLDONE', markerPack: 'stars', createdAt: '2026-08-01T00:00:00.000Z' },
      { id: crypto.randomUUID(), bookId: ORIGINAL_COUPLE_BOOK_ID, role: 'rabbit', deviceToken: await getDeviceToken(), joinedAt: '2026-08-01T00:00:00.000Z' },
    )
    await writePlace({ ...tokyo, name: '黄山', countryCode: 'CN', id: crypto.randomUUID(), bookId: ORIGINAL_COUPLE_BOOK_ID, visitor: 'rabbit', visitedOn: '2026-07-07', updatedAt: '2026-08-02T00:00:00.000Z' })

    await openSharedCoupleBook('rabbit')
    await syncNow()

    expect((await listPlaces()).filter((place) => place.status !== 'removed')).toHaveLength(13)
    expect(cloud.db.places.find((row) => row.name === '黄山')).toMatchObject({
      book_id: SHARED_BOOK_ID, visited_on: '2026-07-07', visitor: 'rabbit',
    })
  })
})

})

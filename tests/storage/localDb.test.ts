import 'fake-indexeddb/auto'
import { describe, it, expect, beforeEach } from 'vitest'
import {
  clearAll,
  listPlaces,
  loadBook,
  loadMember,
  saveBook,
  saveSession,
  upsertPlace,
} from '../../src/storage/localDb'

beforeEach(async () => {
  await clearAll()
  await saveBook({
    id: 'book1',
    inviteCode: 'MAP7YK',
    markerPack: 'stars',
    createdAt: '2026-01-01T00:00:00.000Z',
  })
})

describe('saveSession', () => {
  it('writes the book and member together', async () => {
    const book = {
      id: 'book-session',
      inviteCode: 'PAIR42',
      markerPack: 'stars' as const,
      createdAt: '2026-08-10T00:00:00.000Z',
    }
    const member = {
      id: 'member-session',
      bookId: book.id,
      role: 'rabbit' as const,
      deviceToken: 'device-session',
      joinedAt: '2026-08-10T00:00:00.000Z',
    }

    await saveSession(book, member)

    expect(await loadBook()).toEqual(book)
    expect(await loadMember()).toEqual(member)
  })
})

describe('upsertPlace', () => {
  it('upgrades visitor when same place re-added by other role', async () => {
    await upsertPlace({
      id: 'p1',
      bookId: 'book1',
      placeType: 'city',
      name: 'Tokyo',
      countryCode: 'JP',
      lat: 35.6,
      lng: 139.7,
      visitor: 'rabbit',
      updatedAt: '2026-01-01T00:00:00.000Z',
    })
    const merged = await upsertPlace({
      id: 'p2',
      bookId: 'book1',
      placeType: 'city',
      name: 'Tokyo',
      countryCode: 'JP',
      lat: 35.6,
      lng: 139.7,
      visitor: 'dog',
      updatedAt: '2026-01-02T00:00:00.000Z',
    })
    expect(merged.visitor).toBe('together')
    const all = await listPlaces()
    expect(all).toHaveLength(1)
    expect(all[0]!.visitor).toBe('together')
  })
})

describe('mergeRemotePlaces', () => {
  const base = {
    bookId: 'book1',
    placeType: 'city' as const,
    countryCode: 'JP',
    lat: 35.6,
    lng: 139.7,
    visitor: 'together' as const,
  }

  it('keeps this phone\'s photos and adopts the cloud id when the cloud copy is newer', async () => {
    const { mergeRemotePlaces, writePlace } = await import('../../src/storage/localDb')
    await writePlace({ ...base, id: 'local-id', name: 'Tokyo', photos: ['data:a'], updatedAt: '2026-01-01T00:00:00.000Z' })
    const result = await mergeRemotePlaces('book1', [
      { ...base, id: 'cloud-id', name: 'Tokyo', visitedOn: '2026-10-04', updatedAt: '2026-02-01T00:00:00.000Z' },
    ])
    expect(result.dirty).toHaveLength(0)
    const all = await listPlaces()
    expect(all).toHaveLength(1)
    expect(all[0]).toMatchObject({ id: 'cloud-id', visitedOn: '2026-10-04', photos: ['data:a'] })
  })

  it('marks newer local edits and local-only places for upload', async () => {
    const { mergeRemotePlaces, writePlace } = await import('../../src/storage/localDb')
    await writePlace({ ...base, id: 'a', name: 'Tokyo', visitedOn: '2026-03-03', updatedAt: '2026-03-01T00:00:00.000Z' })
    await writePlace({ ...base, id: 'b', name: 'Kyoto', bookId: 'old-book', updatedAt: '2026-03-01T00:00:00.000Z' })
    const result = await mergeRemotePlaces('book1', [
      { ...base, id: 'cloud-a', name: 'Tokyo', updatedAt: '2026-02-01T00:00:00.000Z' },
    ])
    expect(result.dirty.map((place) => [place.name, place.bookId]).sort()).toEqual([
      ['Kyoto', 'book1'],
      ['Tokyo', 'book1'],
    ])
    expect(result.dirty.find((place) => place.name === 'Tokyo')?.id).toBe('cloud-a')
    // Brought over from another map: a fresh id, so it cannot collide with the row left behind there.
    expect(result.dirty.find((place) => place.name === 'Kyoto')?.id).not.toBe('b')
    expect((await listPlaces()).map((place) => place.name).sort()).toEqual(['Kyoto', 'Tokyo'])
    expect(result.dirty.find((place) => place.name === 'Tokyo')?.visitedOn).toBe('2026-03-03')
  })

  it('lets a removal from the other phone take the place away here', async () => {
    const { mergeRemotePlaces, writePlace } = await import('../../src/storage/localDb')
    await writePlace({ ...base, id: 'a', name: 'Tokyo', photos: ['data:a'], updatedAt: '2026-01-01T00:00:00.000Z' })
    const result = await mergeRemotePlaces('book1', [
      { ...base, id: 'a', name: 'Tokyo', status: 'removed', updatedAt: '2026-02-01T00:00:00.000Z' },
    ])
    expect(result.places[0]?.status).toBe('removed')
    expect(result.dirty).toHaveLength(0)
    // …but the photos stay underneath, so an undo on either phone brings them back.
    const back = await mergeRemotePlaces('book1', [
      { ...base, id: 'a', name: 'Tokyo', updatedAt: '2026-03-01T00:00:00.000Z' },
    ])
    expect(back.places[0]).toMatchObject({ photos: ['data:a'] })
    expect(back.places[0]?.status).toBeUndefined()
  })

  it('on a cloud without tombstones, a row that vanished is a removal — not something to upload again', async () => {
    const { mergeRemotePlaces } = await import('../../src/storage/localDb')
    const tokyo = { ...base, id: 'a', name: 'Tokyo', updatedAt: '2026-01-01T00:00:00.000Z' }
    await mergeRemotePlaces('book1', [tokyo], { hardRemoval: true })
    const result = await mergeRemotePlaces('book1', [], { hardRemoval: true })
    expect(result.dirty).toHaveLength(0)
    expect(result.places[0]?.status).toBe('removed')
  })

  it('…unless it was edited here after the cloud last had it', async () => {
    const { mergeRemotePlaces, writePlace } = await import('../../src/storage/localDb')
    const tokyo = { ...base, id: 'a', name: 'Tokyo', updatedAt: '2026-01-01T00:00:00.000Z' }
    await mergeRemotePlaces('book1', [tokyo], { hardRemoval: true })
    await writePlace({ ...tokyo, visitedOn: '2026-01-05', updatedAt: '2026-02-01T00:00:00.000Z' })
    const result = await mergeRemotePlaces('book1', [], { hardRemoval: true })
    expect(result.dirty).toHaveLength(1)
  })

  it('never treats a missing row as a removal on a normal cloud', async () => {
    const { mergeRemotePlaces } = await import('../../src/storage/localDb')
    const tokyo = { ...base, id: 'a', name: 'Tokyo', updatedAt: '2026-01-01T00:00:00.000Z' }
    await mergeRemotePlaces('book1', [tokyo])
    const result = await mergeRemotePlaces('book1', [])
    expect(result.dirty).toHaveLength(1)
    expect(result.places[0]?.status).toBeUndefined()
  })

  it('keeps a visit\'s date underneath when a newer wish replaces it', async () => {
    const { mergeRemotePlaces, writePlace } = await import('../../src/storage/localDb')
    await writePlace({ ...base, id: 'a', name: 'Tokyo', visitedOn: '2026-01-05', updatedAt: '2026-01-01T00:00:00.000Z' })
    const result = await mergeRemotePlaces('book1', [
      { ...base, id: 'a', name: 'Tokyo', status: 'wish', updatedAt: '2026-02-01T00:00:00.000Z' },
    ])
    expect(result.places[0]).toMatchObject({ status: 'wish', visitedOn: '2026-01-05' })
  })

  it('does not lose a place added while the network was busy', async () => {
    const { mergeRemotePlaces, writePlace } = await import('../../src/storage/localDb')
    // The cloud answer was fetched before this place existed locally.
    const cloudAnswer = [{ ...base, id: 'c', name: 'Osaka', updatedAt: '2026-02-01T00:00:00.000Z' }]
    await writePlace({ ...base, id: 'new', name: 'Nara', updatedAt: '2026-04-01T00:00:00.000Z' })
    await mergeRemotePlaces('book1', cloudAnswer)
    expect((await listPlaces()).map((place) => place.name).sort()).toEqual(['Nara', 'Osaka'])
  })
})

describe('upsertPlace after a removal', () => {
  it('starts the place over instead of bringing the old one back', async () => {
    const { writePlace } = await import('../../src/storage/localDb')
    await writePlace({
      id: 'p1', bookId: 'book1', placeType: 'city', name: 'Tokyo', countryCode: 'JP', lat: 35.6, lng: 139.7,
      visitor: 'rabbit', status: 'removed', visitedOn: '2020-01-01', photos: ['data:old'], updatedAt: '2026-01-01T00:00:00.000Z',
    })
    const next = await upsertPlace({
      id: 'p2', bookId: 'book1', placeType: 'city', name: 'Tokyo', countryCode: 'JP', lat: 35.6, lng: 139.7,
      visitor: 'dog', updatedAt: '2026-02-01T00:00:00.000Z',
    })
    expect(next).toMatchObject({ id: 'p1', visitor: 'dog' })
    expect(next.status).toBeUndefined()
    expect(next.visitedOn).toBeUndefined()
    expect(next.photos).toBeUndefined()
  })
})

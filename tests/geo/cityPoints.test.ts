import { describe, expect, it } from 'vitest'
import {
  cityAuraGeoJson,
  cityPlacesForFilter,
  heartRing,
  placesForPins,
} from '../../src/geo/cityPoints'
import type { Place } from '../../src/domain/types'

function place(partial: Partial<Place> & Pick<Place, 'name' | 'lng' | 'lat'>): Place {
  return {
    id: partial.id ?? 'p1',
    bookId: 'book',
    placeType: 'city',
    countryCode: 'CN',
    visitor: 'together',
    updatedAt: '2026-08-13T00:00:00.000Z',
    ...partial,
  }
}

describe('cityPoints', () => {
  it('filters only city places', () => {
    const places = [
      place({ name: '南京', lng: 118.78, lat: 32.06 }),
      {
        ...place({ name: '中国', lng: 105, lat: 35 }),
        placeType: 'country' as const,
      },
    ]
    expect(cityPlacesForFilter(places, 'all')).toHaveLength(1)
  })

  it('keeps a country pin so its visit date can show', () => {
    const places = [
      place({ name: '南京', lng: 118.78, lat: 32.06 }),
      {
        ...place({ name: '美国', lng: -98.5, lat: 39.8, id: 'us' }),
        placeType: 'country' as const,
        countryCode: 'US',
        visitor: 'dog' as const,
        visitedOn: '2024-07-04',
      },
    ]
    expect(placesForPins(places, 'all').map((item) => item.name)).toEqual(['南京', '美国'])
    expect(placesForPins(places, 'dog').map((item) => item.visitedOn)).toEqual(['2024-07-04'])
  })

  it('shows wishes as pins on the whole map, but never counts them as visited', () => {
    const places = [
      place({ name: '南京', lng: 118.78, lat: 32.06 }),
      place({ name: '京都', lng: 135.76, lat: 35.01, id: 'kyoto', status: 'wish', visitor: 'rabbit' }),
    ]
    expect(placesForPins(places, 'all').map((item) => item.name)).toEqual(['南京', '京都'])
    expect(placesForPins(places, 'rabbit').map((item) => item.name)).toEqual([])
    expect(placesForPins([...places, place({ name: '苏州', id: 'gone', status: 'removed' })], 'all')).toHaveLength(2)
    expect(placesForPins(places, 'wish').map((item) => item.name)).toEqual(['京都'])
    expect(cityPlacesForFilter(places, 'all')).toHaveLength(1)
  })

  it('builds a closed heart ring for city outlines', () => {
    const ring = heartRing(118.78, 32.06, 14, 36)
    expect(ring.length).toBe(37)
    expect(ring[0]?.[0]).toBeCloseTo(ring.at(-1)?.[0] ?? 0, 5)
    expect(ring[0]?.[1]).toBeCloseTo(ring.at(-1)?.[1] ?? 0, 5)

    const lats = ring.map((point) => point[1])
    const lngs = ring.map((point) => point[0])
    // Heart should span both axes around the center (not a tiny blob).
    expect(Math.max(...lats) - Math.min(...lats)).toBeGreaterThan(0.1)
    expect(Math.max(...lngs) - Math.min(...lngs)).toBeGreaterThan(0.1)
  })

  it('exports heart-shaped aura polygons for visited cities', () => {
    const geo = cityAuraGeoJson(
      [place({ name: '南京', lng: 118.78, lat: 32.06 })],
      'all',
    )
    expect(geo.features).toHaveLength(1)
    expect(geo.features[0]?.geometry.type).toBe('Polygon')
    expect(geo.features[0]?.geometry.coordinates[0]?.length).toBeGreaterThan(20)
  })
})

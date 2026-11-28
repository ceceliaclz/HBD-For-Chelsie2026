import { describe, expect, it } from 'vitest'
import { placeMarkerHtml } from '../../src/components/MapView'
import { ORIGINAL_PROFILES } from '../../src/domain/profiles'
import type { Place } from '../../src/domain/types'

const place: Place = {
  id: 'la',
  bookId: 'book',
  placeType: 'city',
  name: '洛杉矶',
  countryCode: 'US',
  lat: 34.05,
  lng: -118.24,
  visitor: 'together',
  updatedAt: '2026-10-04T00:00:00.000Z',
}

describe('placeMarkerHtml', () => {
  it('draws a wish as a light heart, not as a visit', () => {
    const html = placeMarkerHtml({ ...place, status: 'wish' }, ORIGINAL_PROFILES)
    expect(html).toContain('pin--wish')
    expect(html).toContain('都想去')
    expect(html).not.toContain('pin__shot')
  })

  it('stamps a place without photos with the face of whoever went', () => {
    expect(placeMarkerHtml({ ...place, visitor: 'rabbit' }, ORIGINAL_PROFILES)).toContain('🐰')
    expect(placeMarkerHtml({ ...place, visitor: 'dog' }, ORIGINAL_PROFILES)).toContain('🐤')
    expect(placeMarkerHtml(place, ORIGINAL_PROFILES)).not.toContain('待添加')
  })

  it('shows the visit date in a friendly form', () => {
    expect(placeMarkerHtml({ ...place, visitedOn: '2026-10-04' }, ORIGINAL_PROFILES)).toContain('2026.10.4')
  })

  it('shows one photo as a single print', () => {
    const html = placeMarkerHtml({ ...place, photos: ['https://example.test/a.jpg'] }, ORIGINAL_PROFILES)
    expect(html.match(/pin__shot /g)).toHaveLength(1)
  })

  it('fans the newest three photos and counts the rest', () => {
    const html = placeMarkerHtml({
      ...place,
      photos: ['https://example.test/a.jpg', 'https://example.test/b.jpg', 'https://example.test/c.jpg', 'https://example.test/d.jpg'],
    }, ORIGINAL_PROFILES)
    expect(html.match(/pin__shot /g)).toHaveLength(3)
    expect(html).toContain('>4<')
    expect(html).not.toContain('https://example.test/a.jpg')
  })

  it('escapes names so a place cannot inject markup', () => {
    expect(placeMarkerHtml({ ...place, name: '<img src=x>' }, ORIGINAL_PROFILES)).not.toContain('<img')
  })
})

import { describe, expect, it } from 'vitest'
import { codeFromText, readEntryIntent } from '../../src/lib/invite'
import { localToday, prettyDate } from '../../src/lib/dates'
import { exifDateFromBuffer } from '../../src/lib/exifDate'

describe('invite links', () => {
  it('finds the code in a pasted link, an old-style link, a sentence, or alone', () => {
    expect(codeFromText('https://x.github.io/HBD-For-Chelsie2026/?join=MAP7YK')).toBe('MAP7YK')
    expect(codeFromText('来看我们的地图 https://x.io/app/?a=1&join=map7yk 快点')).toBe('MAP7YK')
    expect(codeFromText('https://x.io/join/MAP7YK')).toBe('MAP7YK')
    expect(codeFromText(' map7yk ')).toBe('MAP7YK')
    expect(codeFromText('hello')).toBeNull()
  })

  it('reads how the page was opened', () => {
    expect(readEntryIntent({ search: '?as=rabbit', pathname: '/HBD-For-Chelsie2026/' })).toEqual({ joinCode: null, legacyRole: 'rabbit' })
    expect(readEntryIntent({ search: '?as=dog&qa=1', pathname: '/' }).legacyRole).toBe('dog')
    expect(readEntryIntent({ search: '?as=cat', pathname: '/' }).legacyRole).toBeNull()
    expect(readEntryIntent({ search: '?join=MAP7YK', pathname: '/' }).joinCode).toBe('MAP7YK')
    expect(readEntryIntent({ search: '', pathname: '/HBD-For-Chelsie2026/join/MAP7YK' }).joinCode).toBe('MAP7YK')
    expect(readEntryIntent({ search: '?join=nope', pathname: '/' }).joinCode).toBeNull()
  })
})

describe('dates', () => {
  it('uses the local day, not the UTC one', () => {
    // 00:30 local on Jan 2 is still Jan 1 in UTC for anyone east of Greenwich.
    expect(localToday(new Date(2026, 0, 2, 0, 30))).toBe('2026-01-02')
  })

  it('prints dates the way people write them', () => {
    expect(prettyDate('2026-10-04')).toBe('2026.10.4')
    expect(prettyDate(undefined)).toBe('')
  })
})

function jpegWithExifDate(date: string, littleEndian: boolean): ArrayBuffer {
  const text = `${date}\0`
  const tiff = new DataView(new ArrayBuffer(8 + 2 + 12 + 4 + 2 + 12 + 4 + text.length))
  const le = littleEndian
  tiff.setUint16(0, le ? 0x4949 : 0x4d4d)
  tiff.setUint16(2, 42, le)
  tiff.setUint32(4, 8, le)
  // IFD0: one entry pointing at the Exif IFD.
  tiff.setUint16(8, 1, le)
  tiff.setUint16(10, 0x8769, le)
  tiff.setUint16(12, 4, le)
  tiff.setUint32(14, 1, le)
  tiff.setUint32(18, 26, le)
  // Exif IFD at 26: DateTimeOriginal.
  tiff.setUint16(26, 1, le)
  tiff.setUint16(28, 0x9003, le)
  tiff.setUint16(30, 2, le)
  tiff.setUint32(32, text.length, le)
  tiff.setUint32(36, 44, le)
  for (let i = 0; i < text.length; i += 1) tiff.setUint8(44 + i, text.charCodeAt(i))

  const out = new Uint8Array(2 + 4 + 6 + tiff.byteLength)
  const view = new DataView(out.buffer)
  view.setUint16(0, 0xffd8)
  view.setUint16(2, 0xffe1)
  view.setUint16(4, 2 + 6 + tiff.byteLength)
  out.set([0x45, 0x78, 0x69, 0x66, 0, 0], 6)
  out.set(new Uint8Array(tiff.buffer), 12)
  return out.buffer
}

describe('exifDateFromBuffer', () => {
  it('reads the day a photo was taken, in either byte order', () => {
    expect(exifDateFromBuffer(jpegWithExifDate('2026:10:04 18:22:01', true))).toBe('2026-10-04')
    expect(exifDateFromBuffer(jpegWithExifDate('2025:08:22 09:00:00', false))).toBe('2025-08-22')
  })

  it('returns null for anything else instead of guessing', () => {
    expect(exifDateFromBuffer(new Uint8Array([1, 2, 3]).buffer)).toBeNull()
    expect(exifDateFromBuffer(new Uint8Array([0xff, 0xd8, 0xff, 0xda, 0, 2]).buffer)).toBeNull()
    expect(exifDateFromBuffer(jpegWithExifDate('0000:00:00 00:00:00', true))).toBeNull()
  })
})

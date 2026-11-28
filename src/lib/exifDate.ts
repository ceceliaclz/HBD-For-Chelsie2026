/**
 * Reads the day a JPEG was taken (EXIF DateTimeOriginal) so the visit date
 * can be filled in for the person. Returns YYYY-MM-DD or null.
 */
export function exifDateFromBuffer(buffer: ArrayBuffer): string | null {
  const view = new DataView(buffer)
  if (view.byteLength < 4 || view.getUint16(0) !== 0xffd8) return null
  let offset = 2
  while (offset + 4 <= view.byteLength) {
    const marker = view.getUint16(offset)
    const size = view.getUint16(offset + 2)
    if ((marker & 0xff00) !== 0xff00) return null
    if (marker === 0xffe1 && offset + 10 <= view.byteLength && view.getUint32(offset + 4) === 0x45786966) {
      return readTiff(view, offset + 10)
    }
    if (marker === 0xffda) return null
    offset += 2 + size
  }
  return null
}

function readTiff(view: DataView, start: number): string | null {
  if (start + 8 > view.byteLength) return null
  const little = view.getUint16(start) === 0x4949
  const u16 = (at: number) => view.getUint16(at, little)
  const u32 = (at: number) => view.getUint32(at, little)

  function findTag(ifd: number, tag: number): number | null {
    if (ifd + 2 > view.byteLength) return null
    const count = u16(ifd)
    for (let index = 0; index < count; index += 1) {
      const entry = ifd + 2 + index * 12
      if (entry + 12 > view.byteLength) return null
      if (u16(entry) === tag) return entry
    }
    return null
  }

  function readDate(entry: number | null): string | null {
    if (entry === null) return null
    const at = start + u32(entry + 8)
    if (at + 10 > view.byteLength) return null
    let text = ''
    for (let index = 0; index < 10; index += 1) text += String.fromCharCode(view.getUint8(at + index))
    const match = /^(\d{4}):(\d{2}):(\d{2})$/.exec(text)
    if (!match || match[1] === '0000') return null
    return `${match[1]}-${match[2]}-${match[3]}`
  }

  const ifd0 = start + u32(start + 4)
  const exifPointer = findTag(ifd0, 0x8769)
  if (exifPointer !== null) {
    const exifIfd = start + u32(exifPointer + 8)
    const original = readDate(findTag(exifIfd, 0x9003)) ?? readDate(findTag(exifIfd, 0x9004))
    if (original) return original
  }
  return readDate(findTag(ifd0, 0x0132))
}

/** Earliest day among the photos, or null when none carry one. */
export async function earliestPhotoDate(files: File[], today: string): Promise<string | null> {
  const days: string[] = []
  for (const file of files) {
    try {
      const day = exifDateFromBuffer(await file.slice(0, 256 * 1024).arrayBuffer())
      if (day && day <= today) days.push(day)
    } catch {
      // A photo without a readable date just does not vote.
    }
  }
  days.sort()
  return days[0] ?? null
}

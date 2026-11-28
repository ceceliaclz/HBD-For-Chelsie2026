/** Today in the person's own timezone, as YYYY-MM-DD (for <input type="date">). */
export function localToday(now = new Date()): string {
  const year = now.getFullYear()
  const month = String(now.getMonth() + 1).padStart(2, '0')
  const day = String(now.getDate()).padStart(2, '0')
  return `${year}-${month}-${day}`
}

/** 2026-10-04 → 2026.10.4 */
export function prettyDate(iso: string | undefined): string {
  if (!iso) return ''
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso)
  if (!match) return iso
  return `${match[1]}.${Number(match[2])}.${Number(match[3])}`
}

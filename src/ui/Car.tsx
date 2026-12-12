/**
 * The little car the two of them ride in: along the route on the globe, and
 * along the bars of the progress sheet.
 */

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (char) => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char] ?? char
  ))
}

const BODY = `<svg class="car__body" viewBox="0 0 64 34" aria-hidden="true">
  <path class="car__shell" d="M5 25.5C3.6 20 5.2 15.6 10.8 14.800L17.5 6.300C19 4.4 21 3.5 23.6 3.500L40.2 3.400C43 3.5 45 4.5 46.7 6.800L52 14.300C57.6 15 60.3 18.3 60 24.8 59.8 26.5 59 27.3 57.4 27.400L7.6 27.500C6.2 27.4 5.4 26.8 5 25.500Z"/>
  <path class="car__glass" d="M20.4 8.2 15.8 14.3 30.3 14.3 30.3 7 23.6 7C22.2 7 21.2 7.3 20.4 8.200ZM33.8 7 33.8 14.3 47.6 14.3 43.7 8.600C43 7.5 41.8 7 40.2 7Z"/>
  <path class="car__line" d="M8.5 20.3 12 20.300M54 20.3 57 20.3"/>
  <g class="car__wheel"><circle cx="18" cy="27" r="6.2"/><path d="M18 23.6 18 30.400M14.6 27 21.4 27"/></g>
  <g class="car__wheel"><circle cx="46" cy="27" r="6.2"/><path d="M46 23.6 46 30.400M42.6 27 49.4 27"/></g>
</svg>`

/** As a string, for the globe's own layer. */
export function carHtml(riders: string[], facing: 'left' | 'right' = 'right'): string {
  const heads = riders.map((rider) => `<span>${escapeHtml(rider)}</span>`).join('')
  return `<span class="car car--${facing}"><span class="car__riders">${heads}</span>${BODY}</span>`
}

export function Car({ riders, facing = 'right' }: { riders: string[]; facing?: 'left' | 'right' }) {
  return <span className="car-slot" aria-hidden="true" dangerouslySetInnerHTML={{ __html: carHtml(riders, facing) }} />
}

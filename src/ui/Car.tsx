/**
 * What the two of them ride in: a little plane along the route on the globe,
 * a little car along the bars of the progress sheet.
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

const PLANE = `<svg class="plane__body" viewBox="0 0 76 36" aria-hidden="true">
  <path class="plane__tail" d="M8 17.5 3.5 4.5C3.2 3.3 4 2.6 5.2 2.8L11.5 3.8C12.6 4 13.4 4.6 14 5.6L20.5 16.5Z"/>
  <path class="plane__shell" d="M6.5 22.5C4.6 19.6 6 16.2 10 15.6L50 13.2C59.5 12.8 67.5 16 70.8 21.2 71.8 23 71.4 24.6 69.6 25.6 63 28.8 54 30 44 30L14 29.6C10.6 29.4 8 26.4 6.5 22.5Z"/>
  <path class="plane__stripe" d="M9.5 23.6 68 22.4"/>
  <path class="plane__glass" d="M53.5 16.2C58 16 62 17.2 64.6 19.4L54 19.8Z"/>
  <circle class="plane__port" cx="28" cy="20.3" r="2.5"/><circle class="plane__port" cx="37" cy="20" r="2.5"/><circle class="plane__port" cx="46" cy="19.7" r="2.5"/>
  <path class="plane__wing" d="M30 25.5 44.5 25 34.5 34.2C33.6 35 32.6 35.3 31.4 35.2L25.6 34.8C24.4 34.6 24 33.8 24.6 32.8Z"/>
  <g class="plane__prop"><path d="M72.6 13.5 72.6 30.5"/></g>
  <circle class="plane__nose" cx="72.2" cy="22" r="1.8"/>
</svg>`

/** The little plane that flies the route, both of them on board. */
export function planeHtml(riders: string[], facing: 'left' | 'right' = 'right'): string {
  const heads = riders.map((rider) => `<span>${escapeHtml(rider)}</span>`).join('')
  return `<span class="plane plane--${facing}"><span class="plane__riders">${heads}</span>${PLANE}</span>`
}

export function Car({ riders, facing = 'right' }: { riders: string[]; facing?: 'left' | 'right' }) {
  return <span className="car-slot" aria-hidden="true" dangerouslySetInnerHTML={{ __html: carHtml(riders, facing) }} />
}

export function Plane({ riders }: { riders: string[] }) {
  return <span className="plane-slot" aria-hidden="true" dangerouslySetInnerHTML={{ __html: planeHtml(riders, 'right') }} />
}

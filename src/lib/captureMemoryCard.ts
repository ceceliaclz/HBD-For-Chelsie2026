import type { Map as LeafletMap } from 'leaflet'
import { visitorEmoji, type Profiles } from '../domain/profiles'
import { computeStats } from '../domain/stats'
import type { Place } from '../domain/types'
import { isVisited } from '../domain/wishes'
import { countryWashColor, visitedCountryCodes } from '../geo/countryLookup'
import { placesBoundsPadding } from '../geo/fitPlaces'
import { prettyDate } from './dates'
import countriesGeoJson from '../../public/geo/countries-110m.json'

export function formatCardDate(date = new Date()): string {
  const year = date.getFullYear()
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${year}.${month}.${day}`
}

export interface CardColors {
  paper: string
  ink: string
  muted: string
  accent: string
  ocean: string
  land: string
  border: string
  photoEdge: string
}

type Ring = number[][]
interface CountryFeature {
  properties: { ISO_A2?: string; ISO_A2_EH?: string }
  geometry:
    | { type: 'Polygon'; coordinates: Ring[] }
    | { type: 'MultiPolygon'; coordinates: Ring[][] }
}

const FONTS = '"Hannotate SC", "HanziPen SC", "Wawati SC", "Yuanti SC", "PingFang SC", "Microsoft YaHei", sans-serif'
const VISITOR_COLOR = { rabbit: '#ff6d8f', dog: '#5eb8c8', together: '#e2b656' } as const

function loadImage(src: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const image = new Image()
    // Photos still shown from the cloud must be fetched in a way a canvas may draw.
    if (!src.startsWith('data:')) image.crossOrigin = 'anonymous'
    image.onload = () => resolve(image)
    image.onerror = () => resolve(null)
    image.src = src
  })
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath()
  ctx.moveTo(x + r, y)
  ctx.arcTo(x + w, y, x + w, y + h, r)
  ctx.arcTo(x + w, y + h, x, y + h, r)
  ctx.arcTo(x, y + h, x, y, r)
  ctx.arcTo(x, y, x + w, y, r)
  ctx.closePath()
}

/**
 * Draws the keepsake card straight onto a canvas: the map as it is framed
 * around every visited place, each place's photo or stamp, and a caption.
 * The map on screen is not touched while this happens.
 */
export async function captureMemoryCard(input: {
  map: LeafletMap
  places: Place[]
  profiles: Profiles
  title: string
  colors: CardColors
}): Promise<Blob> {
  const { map, places, profiles, title, colors } = input
  const visited = places.filter(isVisited)
  const size = map.getSize()
  const dpr = Math.min(window.devicePixelRatio || 1, 2)
  const width = Math.max(320, Math.min(size.x, 900))
  const height = Math.max(360, Math.min(size.y, 900))

  // Work out the framing with Leaflet's own maths, without moving the live map.
  const padding = placesBoundsPadding()
  let center = map.getCenter()
  let zoom = map.getZoom()
  if (visited.length === 1) {
    center = { lat: visited[0]!.lat, lng: visited[0]!.lng } as typeof center
    zoom = 4
  } else if (visited.length > 1) {
    const lats = visited.map((place) => place.lat)
    const lngs = visited.map((place) => place.lng)
    const south = Math.min(...lats), north = Math.max(...lats)
    const west = Math.min(...lngs), east = Math.max(...lngs)
    const sw = map.project([south, west], 0)
    const ne = map.project([north, east], 0)
    const spanX = Math.max(1, ne.x - sw.x)
    const spanY = Math.max(1, sw.y - ne.y)
    const fit = Math.min(
      (width - padding.left - padding.right) / spanX,
      (height - 150) / spanY,
    )
    zoom = Math.max(0.3, Math.min(5, Math.log2(fit)))
    center = map.unproject([(sw.x + ne.x) / 2, (sw.y + ne.y) / 2 - 20 / 2 ** zoom], 0)
  }
  const origin = map.project(center, zoom).subtract([width / 2, height / 2])
  const point = (lat: number, lng: number) => {
    const projected = map.project([lat, lng], zoom)
    return { x: projected.x - origin.x, y: projected.y - origin.y }
  }

  const margin = 18
  const headerHeight = 92
  const footerHeight = 84
  const canvas = document.createElement('canvas')
  canvas.width = Math.round((width + margin * 2) * dpr)
  canvas.height = Math.round((height + headerHeight + footerHeight) * dpr)
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('canvas unavailable')
  ctx.scale(dpr, dpr)

  ctx.fillStyle = colors.paper
  ctx.fillRect(0, 0, width + margin * 2, height + headerHeight + footerHeight)

  /* ---- map */
  ctx.save()
  ctx.translate(margin, headerHeight)
  ctx.beginPath()
  ctx.rect(0, 0, width, height)
  ctx.clip()
  ctx.fillStyle = colors.ocean
  ctx.fillRect(0, 0, width, height)

  const lit = visitedCountryCodes(places, 'all')
  ctx.lineJoin = 'round'
  for (const feature of (countriesGeoJson as unknown as { features: CountryFeature[] }).features) {
    const raw = feature.properties.ISO_A2 && feature.properties.ISO_A2 !== '-99'
      ? feature.properties.ISO_A2
      : feature.properties.ISO_A2_EH ?? ''
    const code = raw.toUpperCase()
    const polygons = feature.geometry.type === 'Polygon' ? [feature.geometry.coordinates] : feature.geometry.coordinates
    ctx.beginPath()
    for (const polygon of polygons) {
      for (const ring of polygon) {
        ring.forEach(([lng, lat], index) => {
          const { x, y } = point(lat!, lng!)
          if (index === 0) ctx.moveTo(x, y)
          else ctx.lineTo(x, y)
        })
        ctx.closePath()
      }
    }
    ctx.fillStyle = colors.land
    ctx.fill('evenodd')
    if (lit.has(code)) {
      ctx.globalAlpha = 0.62
      ctx.fillStyle = countryWashColor(code)
      ctx.fill('evenodd')
      ctx.globalAlpha = 1
      ctx.strokeStyle = countryWashColor(code)
      ctx.lineWidth = 1.2
    } else {
      ctx.strokeStyle = colors.border
      ctx.lineWidth = 0.8
    }
    ctx.stroke()
  }

  /* ---- pins: south last, so nearer pins overlap farther ones like on the map */
  const pins = [...visited].sort((a, b) => b.lat - a.lat)
  const images = await Promise.all(pins.map((place) => {
    const last = place.photos?.[place.photos.length - 1]
    return last ? loadImage(last) : Promise.resolve(null)
  }))
  const labels: Array<{ text: string; date: string; x: number; y: number }> = []
  pins.forEach((place, index) => {
    const { x, y } = point(place.lat, place.lng)
    const image = images[index]
    if (image) {
      const w = 44
      const h = 50
      ctx.save()
      ctx.translate(x, y - h / 2 - 2)
      ctx.rotate(((index % 3) - 1) * 0.07)
      ctx.shadowColor = 'rgba(60, 30, 16, 0.25)'
      ctx.shadowBlur = 8
      ctx.shadowOffsetY = 3
      ctx.fillStyle = colors.photoEdge
      ctx.fillRect(-w / 2 - 3, -h / 2 - 3, w + 6, h + 12)
      ctx.shadowColor = 'transparent'
      const scale = Math.max(w / image.width, h / image.height)
      const sw = w / scale
      const sh = h / scale
      ctx.drawImage(image, (image.width - sw) / 2, (image.height - sh) / 2, sw, sh, -w / 2, -h / 2, w, h)
      ctx.restore()
      labels.push({ text: place.name, date: prettyDate(place.visitedOn), x, y: y + 10 })
      return
    }
    ctx.beginPath()
    ctx.arc(x, y, 15, 0, Math.PI * 2)
    ctx.fillStyle = colors.paper
    ctx.fill()
    ctx.lineWidth = 1.5
    ctx.strokeStyle = VISITOR_COLOR[place.visitor]
    ctx.stroke()
    ctx.font = `16px ${FONTS}`
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillStyle = colors.ink
    ctx.fillText(visitorEmoji(profiles, place.visitor), x, y + 1)
    labels.push({ text: place.name, date: prettyDate(place.visitedOn), x, y: y + 18 })
  })

  // Name tags, newest first; a tag that would cover another is left out.
  const kept: Array<{ l: number; t: number; r: number; b: number }> = []
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  for (const label of labels.reverse()) {
    ctx.font = `700 11px ${FONTS}`
    const w = ctx.measureText(label.text).width + 14
    const box = { l: label.x - w / 2, t: label.y, r: label.x + w / 2, b: label.y + 18 }
    if (kept.some((o) => box.l < o.r && box.r > o.l && box.t < o.b && box.b > o.t)) continue
    kept.push(box)
    ctx.fillStyle = colors.paper
    roundRect(ctx, box.l, box.t, w, 18, 9)
    ctx.fill()
    ctx.fillStyle = colors.ink
    ctx.fillText(label.text, label.x, label.y + 9.5)
  }
  ctx.restore()

  ctx.strokeStyle = colors.accent
  ctx.lineWidth = 1.5
  ctx.setLineDash([7, 5])
  ctx.strokeRect(margin, headerHeight, width, height)
  ctx.setLineDash([])

  /* ---- caption */
  ctx.textAlign = 'left'
  ctx.textBaseline = 'alphabetic'
  ctx.fillStyle = colors.ink
  ctx.font = `700 26px ${FONTS}`
  ctx.fillText(title, margin + 6, 46, width - 12)
  ctx.fillStyle = colors.muted
  ctx.font = `14px ${FONTS}`
  ctx.fillText(formatCardDate(), margin + 6, 72)

  const stats = computeStats(places)
  ctx.fillStyle = colors.accent
  ctx.font = `700 16px ${FONTS}`
  ctx.fillText(
    `${stats.countryCount} 国 · ${stats.cityCount} 城 · 一起 ${stats.togetherCount} 处`,
    margin + 6,
    headerHeight + height + 40,
  )
  ctx.fillStyle = colors.muted
  ctx.font = `12px ${FONTS}`
  ctx.fillText('SAME MAP, TWO HEARTS', margin + 6, headerHeight + height + 64)

  const blob = await new Promise<Blob | null>((resolve) => {
    canvas.toBlob((value) => resolve(value), 'image/png')
  })
  if (!blob) throw new Error('export failed')
  return blob
}

export async function saveMemoryCard(blob: Blob, filename: string): Promise<'shared' | 'saved' | 'cancelled'> {
  const file = new File([blob], filename, { type: 'image/png' })
  const nav = navigator as Navigator & {
    canShare?: (data: ShareData) => boolean
  }

  if (typeof nav.share === 'function' && nav.canShare?.({ files: [file] })) {
    try {
      await nav.share({ files: [file], title: '我们的地图' })
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') return 'cancelled'
      // Sharing was not allowed this time; fall through to a plain download.
      return download(blob, filename)
    }
    return 'shared'
  }
  return download(blob, filename)
}

function download(blob: Blob, filename: string): 'saved' {
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  link.style.display = 'none'
  document.body.appendChild(link)
  link.click()
  link.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), 1000)
  return 'saved'
}

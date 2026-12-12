import {
  geoArea,
  geoDistance,
  geoInterpolate,
  geoOrthographic,
  geoPath,
  type GeoPermissibleObjects,
} from 'd3-geo'

/**
 * A small hand-drawn globe: one canvas for sea, land and routes, and a layer
 * of ordinary HTML on top for the pins. Drag to turn it, pinch or scroll to
 * come closer. Nothing here knows about places or people — MapView feeds it.
 */

export type LngLat = [number, number]

export interface GlobeColors {
  ocean: string
  land: string
  border: string
  lit: string
  coast: string
  wave: string
  ink: string
  paper: string
}

export interface GlobeView {
  center: LngLat
  /** 1 = the whole globe fits; larger is closer. */
  k: number
}

interface Leg {
  from: LngLat
  to: LngLat
  /** How much of the leg is drawn, 0..1. */
  t: number
}

interface Pin {
  element: HTMLElement
  at: LngLat
  shown: boolean
}

const MIN_K = 0.85
const MAX_K = 90
const MAX_TILT = 82
const DEG = 180 / Math.PI

const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value))
const easeInOut = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - ((-2 * t + 2) ** 3) / 2)

/** A steady pseudo-random number for a pair of integers. */
function hash(a: number, b: number): number {
  let h = (a * 374761393 + b * 668265263) | 0
  h = (h ^ (h >>> 13)) * 1274126177
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295
}

/** d3 reads rings on a sphere: one wound the wrong way means "everything but". */
export function rewind<T extends GeoJSON.Feature>(feature: T): T {
  const geometry = feature.geometry
  if (!geometry) return feature
  const fix = (rings: GeoJSON.Position[][]) => {
    const area = geoArea({ type: 'Polygon', coordinates: rings })
    return area > 2 * Math.PI ? rings.map((ring) => [...ring].reverse()) : rings
  }
  if (geometry.type === 'Polygon') {
    return { ...feature, geometry: { ...geometry, coordinates: fix(geometry.coordinates) } }
  }
  if (geometry.type === 'MultiPolygon') {
    return { ...feature, geometry: { ...geometry, coordinates: geometry.coordinates.map(fix) } }
  }
  return feature
}

export class Globe {
  readonly container: HTMLElement
  private canvas: HTMLCanvasElement
  private ctx: CanvasRenderingContext2D
  private pinLayer: HTMLElement
  private projection = geoOrthographic().clipAngle(90).precision(0.4)
  private path = geoPath(this.projection)

  private width = 0
  private height = 0
  private cx = 0
  private cy = 0
  private baseRadius = 100
  private center: LngLat = [15, 18]
  private k = 1

  private colors: GlobeColors
  private land: GeoJSON.Feature[] = []
  private lit: GeoJSON.Feature[] = []
  private plain: GeoJSON.Feature[] = []
  private litCodes = new Set<string>()
  private codeOf: (feature: GeoJSON.Feature) => string = () => ''
  private auras: GeoJSON.Feature[] = []
  private auraMinK = 6
  private legs: Leg[] = []
  private pins = new Map<string, Pin>()
  private rider: Pin | null = null

  private frame = 0
  private dirty = false
  private flight = 0
  private flightDone: (() => void) | null = null
  private glide = 0
  private listeners = new Map<string, Set<() => void>>()
  private cleanup: Array<() => void> = []
  private moving = false
  private settleTimer = 0
  /** Set while a finger has dragged; the click that follows is not a tap. */
  dragged = false

  private chrome: () => { top: number; bottom: number }

  constructor(container: HTMLElement, colors: GlobeColors, chrome: () => { top: number; bottom: number }) {
    this.chrome = chrome
    this.container = container
    this.colors = colors
    this.canvas = document.createElement('canvas')
    this.canvas.className = 'globe__canvas'
    this.canvas.setAttribute('aria-hidden', 'true')
    this.pinLayer = document.createElement('div')
    this.pinLayer.className = 'globe__pins'
    container.append(this.canvas, this.pinLayer)
    this.ctx = this.canvas.getContext('2d')!
    this.resize()
    this.bindGestures()
  }

  /* ---------------------------------------------------------------- data */

  setColors(colors: GlobeColors) {
    this.colors = colors
    this.invalidate()
  }

  setLand(features: GeoJSON.Feature[], codeOf: (feature: GeoJSON.Feature) => string) {
    this.land = features.map(rewind)
    this.codeOf = codeOf
    this.splitLand()
  }

  setLit(codes: Set<string>) {
    this.litCodes = codes
    this.splitLand()
  }

  private splitLand() {
    this.lit = []
    this.plain = []
    for (const feature of this.land) {
      const code = this.codeOf(feature)
      if (code && this.litCodes.has(code)) this.lit.push(feature)
      else this.plain.push(feature)
    }
    this.invalidate()
  }

  setAuras(features: GeoJSON.Feature[], minK: number) {
    this.auras = features.map(rewind)
    this.auraMinK = minK
    this.invalidate()
  }

  /* --------------------------------------------------------------- route */

  setRoute(legs: Array<{ from: LngLat; to: LngLat; t?: number }>) {
    this.legs = legs.map((leg) => ({ from: leg.from, to: leg.to, t: leg.t ?? 1 }))
    this.invalidate()
  }

  addLeg(from: LngLat, to: LngLat): (t: number) => void {
    const leg: Leg = { from, to, t: 0 }
    this.legs.push(leg)
    return (t) => {
      leg.t = t
      this.invalidate()
    }
  }

  setRider(html: string | null, at?: LngLat) {
    if (html === null) {
      this.rider?.element.remove()
      this.rider = null
      return
    }
    if (!this.rider) {
      const element = document.createElement('div')
      element.className = 'rider-anchor'
      element.innerHTML = html
      this.pinLayer.appendChild(element)
      this.rider = { element, at: at ?? this.center, shown: true }
    }
    if (at) this.rider.at = at
    this.place(this.rider, 100000)
  }

  /* ---------------------------------------------------------------- pins */

  addPin(id: string, at: LngLat, html: string): HTMLElement {
    this.removePin(id)
    const element = document.createElement('div')
    element.className = 'pin-anchor'
    element.tabIndex = 0
    element.setAttribute('role', 'button')
    element.innerHTML = html
    this.pinLayer.appendChild(element)
    const pin: Pin = { element, at, shown: true }
    this.pins.set(id, pin)
    this.place(pin)
    return element
  }

  removePin(id: string) {
    const pin = this.pins.get(id)
    if (!pin) return
    pin.element.remove()
    this.pins.delete(id)
  }

  pinElement(id: string): HTMLElement | null {
    return this.pins.get(id)?.element ?? null
  }

  private place(pin: Pin, lift = 0) {
    const facing = this.facing(pin.at)
    const shown = facing > 0.2
    if (shown !== pin.shown) {
      pin.shown = shown
      pin.element.classList.toggle('is-behind', !shown)
    }
    if (!shown) return
    const point = this.projection(pin.at)
    if (!point) return
    // From far away the pins are a little smaller, so the globe is not buried under them.
    const far = clamp(0.8 + (0.2 * (this.k - 1)) / 1.6, 0.8, 1)
    // And they shrink and fade as they turn toward the edge.
    const edge = clamp((facing - 0.2) / 0.25, 0, 1)
    const scale = far * (0.7 + 0.3 * edge)
    pin.element.style.transform = `translate3d(${point[0].toFixed(1)}px, ${point[1].toFixed(1)}px, 0) scale(${scale.toFixed(3)})`
    pin.element.style.zIndex = String(Math.round(point[1]) + 2000 + lift)
    pin.element.style.opacity = edge < 1 ? edge.toFixed(2) : ''
  }

  /* ---------------------------------------------------------------- view */

  getView(): GlobeView {
    return { center: [this.center[0], this.center[1]], k: this.k }
  }

  getSize() {
    return { width: this.width, height: this.height }
  }

  get radius() {
    return this.baseRadius * this.k
  }

  /** The same closeness written as a flat web-map zoom level. */
  get mapZoom() {
    return Math.log2((2 * Math.PI * this.radius) / 256)
  }

  kForMapZoom(zoom: number) {
    return (256 * 2 ** zoom) / (2 * Math.PI * this.baseRadius)
  }

  /** How squarely a point faces us: 1 at the middle, 0 on the edge, below 0 behind. */
  facing(at: LngLat): number {
    return Math.cos(geoDistance(at, this.center))
  }

  project(at: LngLat): { x: number; y: number; visible: boolean } {
    const point = this.projection(at)
    return { x: point?.[0] ?? 0, y: point?.[1] ?? 0, visible: this.facing(at) > 0.2 }
  }

  /** The place under a point of the screen, or null when that is off the globe. */
  invert(x: number, y: number): LngLat | null {
    if (Math.hypot(x - this.cx, y - this.cy) > this.radius) return null
    const at = this.projection.invert?.([x, y])
    return at && Number.isFinite(at[0]) && Number.isFinite(at[1]) ? [at[0], at[1]] : null
  }

  setView(center: LngLat, k = this.k) {
    this.stop()
    this.apply(center, k)
    this.settle()
  }

  /** Turns the globe to a place. Resolves when it arrives — or is interrupted. */
  flyTo(center: LngLat, k = this.k, duration = 700): Promise<void> {
    this.stop()
    const from = this.getView()
    const targetK = clamp(k, MIN_K, MAX_K)
    const turn = geoDistance(from.center, center)
    if (duration <= 0 || (turn < 1e-5 && Math.abs(targetK - from.k) < 1e-4)) {
      this.apply(center, targetK)
      this.settle()
      return Promise.resolve()
    }
    const along = geoInterpolate(from.center, center)
    // A long way round is taken from further back, so the turn can be seen.
    const dip = turn > 0.5 ? Math.min(Math.log(Math.min(from.k, targetK) / 1.25), 2.2) : 0
    const started = performance.now()
    return new Promise<void>((resolve) => {
      this.flightDone = resolve
      const step = (now: number) => {
        const raw = clamp((now - started) / duration, 0, 1)
        const t = easeInOut(raw)
        const logK = Math.log(from.k) + (Math.log(targetK) - Math.log(from.k)) * t - Math.max(0, dip) * Math.sin(Math.PI * t)
        const at = along(t)
        this.apply([at[0], at[1]], Math.exp(logK))
        if (raw < 1) {
          this.flight = requestAnimationFrame(step)
        } else {
          this.flight = 0
          this.flightDone = null
          this.settle()
          resolve()
        }
      }
      this.flight = requestAnimationFrame(step)
    })
  }

  /** The closeness at which two places an angle apart both sit inside the view. */
  kToFit(halfAngle: number, margin = 26): number {
    const room = Math.max(60, Math.min(this.cx, this.cy - this.chrome().top, this.height - this.chrome().bottom - this.cy) - margin)
    if (halfAngle > 1.15) return 1
    return clamp(room / (this.baseRadius * Math.sin(Math.max(halfAngle, 0.004))), 1, MAX_K)
  }

  /**
   * Frames a set of places: turned to their middle, as close as still shows
   * them all. Places scattered over more than one face of the globe cannot
   * all be seen at once, so then it turns to `home` — or to wherever most of
   * them are.
   */
  fit(points: LngLat[], options: { animate?: boolean; maxK?: number; home?: LngLat } = {}) {
    if (!points.length) return
    let x = 0
    let y = 0
    let z = 0
    for (const [lng, lat] of points) {
      const phi = lat / DEG
      const lambda = lng / DEG
      x += Math.cos(phi) * Math.cos(lambda)
      y += Math.cos(phi) * Math.sin(lambda)
      z += Math.sin(phi)
    }
    const length = Math.hypot(x, y, z)
    let middle: LngLat = length < 1e-6
      ? points[0]!
      : [Math.atan2(y, x) * DEG, Math.atan2(z, Math.hypot(x, y)) * DEG]
    const spread = Math.max(...points.map((point) => geoDistance(point, middle)))
    let k: number
    if (points.length === 1) {
      k = Math.max(this.k, options.maxK ?? this.kForMapZoom(5))
    } else if (spread > 1.15) {
      let best = options.home ?? points[0]!
      if (!options.home) {
        let most = -1
        for (const point of points) {
          const near = points.filter((other) => geoDistance(point, other) < 0.6).length
          if (near > most) {
            most = near
            best = point
          }
        }
      }
      middle = [best[0], clamp(best[1], -30, 38)]
      k = 1
    } else {
      k = Math.min(this.kToFit(spread, 44), options.maxK ?? this.kForMapZoom(6))
    }
    if (options.animate) void this.flyTo(middle, k, 650)
    else this.setView(middle, k)
  }

  /** Stops any flight or glide where it is. */
  stop() {
    if (this.flight) cancelAnimationFrame(this.flight)
    if (this.glide) cancelAnimationFrame(this.glide)
    this.flight = 0
    this.glide = 0
    const done = this.flightDone
    this.flightDone = null
    done?.()
  }

  private apply(center: LngLat, k: number) {
    let lng = center[0]
    while (lng > 180) lng -= 360
    while (lng < -180) lng += 360
    this.center = [lng, clamp(center[1], -MAX_TILT, MAX_TILT)]
    this.k = clamp(k, MIN_K, MAX_K)
    this.syncProjection()
    if (!this.moving) {
      this.moving = true
      this.emit('movestart')
    }
    this.invalidate()
    this.emit('move')
  }

  private settle() {
    window.clearTimeout(this.settleTimer)
    this.settleTimer = window.setTimeout(() => {
      if (!this.moving) return
      this.moving = false
      this.emit('moveend')
    }, 60)
  }

  on(event: 'move' | 'movestart' | 'moveend', listener: () => void): () => void {
    if (!this.listeners.has(event)) this.listeners.set(event, new Set())
    this.listeners.get(event)!.add(listener)
    return () => this.listeners.get(event)?.delete(listener)
  }

  private emit(event: string) {
    this.listeners.get(event)?.forEach((listener) => listener())
  }

  /* ------------------------------------------------------------ gestures */

  private bindGestures() {
    const el = this.container
    const touches = new Map<number, { x: number; y: number }>()
    let last = { x: 0, y: 0, at: 0 }
    let start = { x: 0, y: 0 }
    let velocity = { x: 0, y: 0 }
    let pinch = 0
    let lastTap = { at: 0, x: 0, y: 0 }

    const local = (event: { clientX: number; clientY: number }) => {
      const box = el.getBoundingClientRect()
      return { x: event.clientX - box.left, y: event.clientY - box.top }
    }
    const turnBy = (dx: number, dy: number) => {
      // Past the globe's own size, a finger moves the surface one for one.
      const perPixel = DEG / this.radius
      const stretch = 1 / Math.max(0.35, Math.cos(this.center[1] / DEG))
      this.apply([this.center[0] - dx * perPixel * stretch, this.center[1] + dy * perPixel], this.k)
    }
    const zoomAt = (factor: number, x: number, y: number) => {
      const before = this.invert(x, y)
      const k = clamp(this.k * factor, MIN_K, MAX_K)
      this.apply(this.center, k)
      // Keep what is under the fingers under the fingers.
      if (!before || k <= 1.05) return
      // Toward the edge the surface is foreshortened, so step until it is there.
      for (let pass = 0; pass < 5; pass += 1) {
        this.syncProjection()
        const after = this.projection(before)
        if (!after || this.facing(before) < 0.15) return
        const dx = x - after[0]
        const dy = y - after[1]
        if (Math.hypot(dx, dy) < 0.5) return
        turnBy(dx, dy)
      }
    }

    const down = (event: PointerEvent) => {
      if (event.pointerType === 'mouse' && event.button !== 0) return
      this.stop()
      const point = local(event)
      touches.set(event.pointerId, point)
      this.dragged = false
      if (touches.size === 1) {
        start = point
        last = { ...point, at: performance.now() }
        velocity = { x: 0, y: 0 }
      } else if (touches.size === 2) {
        const [a, b] = [...touches.values()]
        pinch = Math.hypot(a!.x - b!.x, a!.y - b!.y)
        this.dragged = true
      }
    }
    const move = (event: PointerEvent) => {
      if (!touches.has(event.pointerId)) return
      const point = local(event)
      touches.set(event.pointerId, point)
      if (touches.size === 2) {
        const [a, b] = [...touches.values()]
        const distance = Math.hypot(a!.x - b!.x, a!.y - b!.y)
        if (pinch > 0 && distance > 0) zoomAt(distance / pinch, (a!.x + b!.x) / 2, (a!.y + b!.y) / 2)
        pinch = distance
        return
      }
      if (!this.dragged) {
        if (Math.hypot(point.x - start.x, point.y - start.y) < 6) return
        this.dragged = true
        el.classList.add('is-dragging')
        try { el.setPointerCapture(event.pointerId) } catch { /* the pointer is already gone */ }
        last = { ...point, at: performance.now() }
        return
      }
      const now = performance.now()
      const dx = point.x - last.x
      const dy = point.y - last.y
      const dt = Math.max(1, now - last.at)
      velocity = { x: velocity.x * 0.4 + (dx / dt) * 0.6, y: velocity.y * 0.4 + (dy / dt) * 0.6 }
      last = { ...point, at: now }
      turnBy(dx, dy)
    }
    const up = (event: PointerEvent) => {
      if (!touches.has(event.pointerId)) return
      const point = touches.get(event.pointerId)!
      touches.delete(event.pointerId)
      el.classList.remove('is-dragging')
      if (touches.size === 1) {
        // One finger of a pinch stays down: carry on as a drag from where it is.
        const rest = [...touches.values()][0]!
        last = { ...rest, at: performance.now() }
        velocity = { x: 0, y: 0 }
        return
      }
      if (touches.size > 0) return
      if (!this.dragged) {
        // Two quick taps in one spot come closer.
        const now = performance.now()
        const onPin = (event.target as HTMLElement | null)?.closest?.('.pin')
        if (!onPin && now - lastTap.at < 320 && Math.hypot(point.x - lastTap.x, point.y - lastTap.y) < 28) {
          lastTap.at = 0
          const at = this.invert(point.x, point.y)
          if (at) void this.flyTo(at, this.k * 2.2, 380)
        } else {
          lastTap = { at: now, x: point.x, y: point.y }
        }
        this.settle()
        return
      }
      const idle = performance.now() - last.at
      const speed = Math.hypot(velocity.x, velocity.y)
      if (idle < 60 && speed > 0.12 && !window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
        // Let go while moving and the globe coasts to a stop.
        let previous = performance.now()
        const coast = (now: number) => {
          const dt = Math.min(34, now - previous)
          previous = now
          velocity = { x: velocity.x * 0.94 ** (dt / 16), y: velocity.y * 0.94 ** (dt / 16) }
          turnBy(velocity.x * dt, velocity.y * dt)
          if (Math.hypot(velocity.x, velocity.y) > 0.015) this.glide = requestAnimationFrame(coast)
          else {
            this.glide = 0
            this.settle()
          }
        }
        this.glide = requestAnimationFrame(coast)
      } else {
        this.settle()
      }
    }
    const wheel = (event: WheelEvent) => {
      event.preventDefault()
      this.stop()
      const point = local(event)
      const delta = event.deltaY * (event.deltaMode === 1 ? 16 : 1)
      zoomAt(Math.exp(-delta * (event.ctrlKey ? 0.012 : 0.0022)), point.x, point.y)
      this.settle()
    }
    const key = (event: KeyboardEvent) => {
      if (event.target !== el) return
      const step = 36
      const moves: Record<string, () => void> = {
        ArrowLeft: () => turnBy(step, 0),
        ArrowRight: () => turnBy(-step, 0),
        ArrowUp: () => turnBy(0, step),
        ArrowDown: () => turnBy(0, -step),
        '+': () => this.apply(this.center, this.k * 1.4),
        '=': () => this.apply(this.center, this.k * 1.4),
        '-': () => this.apply(this.center, this.k / 1.4),
      }
      const act = moves[event.key]
      if (!act) return
      event.preventDefault()
      this.stop()
      act()
      this.settle()
    }
    // A click that ends a drag is not a tap on whatever lies beneath.
    const click = (event: MouseEvent) => {
      if (!this.dragged) return
      event.stopPropagation()
      event.preventDefault()
    }

    el.addEventListener('pointerdown', down)
    el.addEventListener('pointermove', move)
    el.addEventListener('pointerup', up)
    el.addEventListener('pointercancel', up)
    el.addEventListener('wheel', wheel, { passive: false })
    el.addEventListener('keydown', key)
    el.addEventListener('click', click, true)
    this.cleanup.push(() => {
      el.removeEventListener('pointerdown', down)
      el.removeEventListener('pointermove', move)
      el.removeEventListener('pointerup', up)
      el.removeEventListener('pointercancel', up)
      el.removeEventListener('wheel', wheel)
      el.removeEventListener('keydown', key)
      el.removeEventListener('click', click, true)
    })
  }

  /* -------------------------------------------------------------- drawing */

  resize() {
    const box = this.container.getBoundingClientRect()
    this.width = Math.max(1, box.width)
    this.height = Math.max(1, box.height)
    const ratio = Math.min(2, window.devicePixelRatio || 1)
    this.canvas.width = Math.round(this.width * ratio)
    this.canvas.height = Math.round(this.height * ratio)
    this.canvas.style.width = `${this.width}px`
    this.canvas.style.height = `${this.height}px`
    this.ctx.setTransform(ratio, 0, 0, ratio, 0, 0)
    const { top, bottom } = this.chrome()
    const room = Math.max(160, this.height - top - bottom)
    this.cx = this.width / 2
    this.cy = top + room / 2
    this.baseRadius = Math.max(90, Math.min(this.width / 2 - 14, room / 2 - 4))
    this.syncProjection()
    this.invalidate()
  }

  invalidate() {
    if (this.dirty) return
    this.dirty = true
    this.frame = requestAnimationFrame(() => {
      this.dirty = false
      this.draw()
    })
  }

  private syncProjection() {
    this.projection
      .translate([this.cx, this.cy])
      .scale(this.radius)
      .rotate([-this.center[0], -this.center[1], 0])
  }

  private draw() {
    const { ctx, colors } = this
    const R = this.radius
    this.syncProjection()
    const path = this.path.context(ctx)
    const whole = R < Math.hypot(this.width, this.height)

    ctx.clearRect(0, 0, this.width, this.height)

    // Sea
    ctx.beginPath()
    if (whole) ctx.arc(this.cx, this.cy, R, 0, Math.PI * 2)
    else ctx.rect(0, 0, this.width, this.height)
    ctx.fillStyle = colors.ocean
    ctx.fill()
    this.drawWaves()

    // Land
    ctx.lineJoin = 'round'
    ctx.lineCap = 'round'
    ctx.beginPath()
    path({ type: 'FeatureCollection', features: this.plain } as GeoPermissibleObjects)
    ctx.fillStyle = colors.land
    ctx.fill()
    ctx.strokeStyle = colors.border
    ctx.lineWidth = 0.9
    ctx.stroke()

    if (this.lit.length) {
      ctx.beginPath()
      path({ type: 'FeatureCollection', features: this.lit } as GeoPermissibleObjects)
      ctx.fillStyle = colors.lit
      ctx.fill()
      ctx.strokeStyle = colors.coast
      ctx.lineWidth = 1.3
      ctx.stroke()
    }

    if (this.auras.length && this.k >= this.auraMinK) {
      ctx.beginPath()
      path({ type: 'FeatureCollection', features: this.auras } as GeoPermissibleObjects)
      ctx.fillStyle = 'rgba(246, 223, 120, 0.28)'
      ctx.fill()
      ctx.setLineDash([2, 5])
      ctx.strokeStyle = colors.ink
      ctx.globalAlpha = 0.7
      ctx.lineWidth = 1.2
      ctx.stroke()
      ctx.globalAlpha = 1
      ctx.setLineDash([])
    }

    this.drawRoute()
    if (whole) this.drawRim()

    for (const pin of this.pins.values()) this.place(pin)
    if (this.rider) this.place(this.rider, 100000)
  }

  /** Little pencil waves, pinned to the sea so they turn with it. */
  private drawWaves() {
    const { ctx } = this
    // Finer cells as we come closer, so there are always a few in view.
    const level = Math.max(0, Math.floor(Math.log2(this.k)))
    const step = 15 / 2 ** level
    const reach = Math.min(88, (Math.asin(Math.min(1, Math.hypot(this.width, this.height) / 2 / this.radius)) * DEG) + step)
    const [lng0, lat0] = this.center
    const latLow = Math.max(-78, Math.floor((lat0 - reach) / step) * step)
    const latHigh = Math.min(78, lat0 + reach)
    ctx.beginPath()
    for (let lat = latLow; lat <= latHigh; lat += step) {
      const row = Math.round(lat / step)
      // Fewer cells per row toward the poles, so waves stay evenly scattered.
      const cells = Math.max(1, Math.round((360 * Math.max(0.2, Math.cos(lat / DEG))) / step))
      const span = 360 / cells
      const lngReach = Math.min(180, reach / Math.max(0.2, Math.cos(lat / DEG)))
      const first = Math.floor((lng0 - lngReach) / span)
      const lastCell = Math.ceil((lng0 + lngReach) / span)
      for (let cell = first; cell <= lastCell; cell += 1) {
        const column = ((cell % cells) + cells) % cells
        const seed = hash(row * 31 + level * 7919, column)
        if (seed > 0.42) continue
        const at: LngLat = [
          (column + hash(column, row + level)) * span,
          lat + hash(row, column + 17 + level) * step,
        ]
        const facing = this.facing(at)
        if (facing < 0.2) continue
        const point = this.projection(at)
        if (!point) continue
        const [x, y] = point
        if (x < -20 || y < -20 || x > this.width + 20 || y > this.height + 20) continue
        const size = (seed < 0.14 ? 7 : 5) * Math.min(1, 0.5 + facing)
        const humps = seed < 0.2 ? 2 : 1
        ctx.moveTo(x - size * humps, y)
        for (let hump = 0; hump < humps; hump += 1) {
          const left = x - size * humps + hump * size * 2
          ctx.quadraticCurveTo(left + size * 0.5, y - size * 0.75, left + size, y)
          ctx.quadraticCurveTo(left + size * 1.5, y + size * 0.75, left + size * 2, y)
        }
      }
    }
    ctx.strokeStyle = this.colors.wave
    ctx.globalAlpha = 0.55
    ctx.lineWidth = 1.1
    ctx.stroke()
    ctx.globalAlpha = 1
  }

  private drawRoute() {
    if (!this.legs.length) return
    const { ctx } = this
    const lines: GeoJSON.Position[][] = []
    for (const leg of this.legs) {
      if (leg.t <= 0) continue
      const along = geoInterpolate(leg.from, leg.to)
      const steps = Math.max(2, Math.ceil(48 * leg.t))
      const line: GeoJSON.Position[] = []
      for (let index = 0; index <= steps; index += 1) line.push(along((index / steps) * leg.t))
      lines.push(line)
    }
    if (!lines.length) return
    const shape: GeoPermissibleObjects = { type: 'MultiLineString', coordinates: lines }
    const path = this.path.context(ctx)
    ctx.beginPath()
    path(shape)
    ctx.strokeStyle = this.colors.paper
    ctx.globalAlpha = 0.95
    ctx.lineWidth = 6
    ctx.stroke()
    ctx.globalAlpha = 1
    ctx.beginPath()
    path(shape)
    ctx.setLineDash([1, 8])
    ctx.strokeStyle = this.colors.ink
    ctx.lineWidth = 2.4
    ctx.stroke()
    ctx.setLineDash([])
  }

  /** The outline of the globe, drawn like a circle done by hand: not quite round, not quite closed. */
  private drawRim() {
    const { ctx } = this
    const R = this.radius
    const stroke = (offset: number, from: number, to: number, width: number, alpha: number) => {
      ctx.beginPath()
      const steps = 96
      for (let index = 0; index <= steps; index += 1) {
        const angle = from + ((to - from) * index) / steps
        const wobble = 1 + 0.004 * Math.sin(angle * 3 + offset) + 0.003 * Math.sin(angle * 7 + offset * 2)
        const x = this.cx + Math.cos(angle) * (R + 0.5) * wobble
        const y = this.cy + Math.sin(angle) * (R + 0.5) * wobble
        if (index === 0) ctx.moveTo(x, y)
        else ctx.lineTo(x, y)
      }
      ctx.strokeStyle = this.colors.ink
      ctx.globalAlpha = alpha
      ctx.lineWidth = width
      ctx.stroke()
      ctx.globalAlpha = 1
    }
    stroke(0.6, -1.9, 4.25, 1.7, 1)
    stroke(2.1, 0.5, 2.6, 1.1, 0.55)
  }

  destroy() {
    this.stop()
    cancelAnimationFrame(this.frame)
    window.clearTimeout(this.settleTimer)
    this.cleanup.forEach((undo) => undo())
    this.listeners.clear()
    this.canvas.remove()
    this.pinLayer.remove()
    this.pins.clear()
    this.rider = null
  }
}

import { useEffect, useRef, useState } from 'react'
import { prefersReducedMotion, tick } from './motion'

export interface Cheer {
  id: number
  /** The big line, e.g. the place's name. */
  title: string
  /** Small lines under it: 第 13 城, 新国家…  */
  lines: string[]
  emoji: string
  /** For the stamp in the corner: the country's flag. */
  stamp: string
  /** Who the card is addressed to. */
  to: string
  /** The date on the postmark. */
  date: string
}

const COLORS = ['#f6df78', '#e8766a', '#6fb0bd', '#e58fa2', '#c6dbdc', '#35362c']
const LIFE = 1900

interface Bit {
  x: number
  y: number
  vx: number
  vy: number
  spin: number
  turn: number
  size: number
  color: string
  shape: 'dot' | 'strip' | 'heart' | 'star'
}

function drawHeart(ctx: CanvasRenderingContext2D, size: number) {
  ctx.beginPath()
  ctx.moveTo(0, size * 0.35)
  ctx.bezierCurveTo(-size, -size * 0.3, -size * 0.45, -size, 0, -size * 0.4)
  ctx.bezierCurveTo(size * 0.45, -size, size, -size * 0.3, 0, size * 0.35)
  ctx.fill()
}

function drawStar(ctx: CanvasRenderingContext2D, size: number) {
  ctx.beginPath()
  for (let point = 0; point < 10; point += 1) {
    const radius = point % 2 ? size * 0.45 : size
    const angle = (Math.PI * point) / 5 - Math.PI / 2
    ctx.lineTo(Math.cos(angle) * radius, Math.sin(angle) * radius)
  }
  ctx.closePath()
  ctx.fill()
}

/**
 * A small party for a newly lit place: paper bits burst up and fall, and a
 * stamp pops in the middle. It never takes a touch and clears itself.
 */
export function Celebration({ cheer }: { cheer: Cheer | null }) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const [shown, setShown] = useState<Cheer | null>(null)

  useEffect(() => {
    if (!cheer) return
    setShown(cheer)
    tick(12)
    const done = window.setTimeout(() => setShown((current) => (current?.id === cheer.id ? null : current)), LIFE + 500)
    return () => window.clearTimeout(done)
  }, [cheer])

  useEffect(() => {
    const canvas = canvasRef.current
    if (!shown || !canvas || prefersReducedMotion()) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    const ratio = Math.min(2, window.devicePixelRatio || 1)
    const width = window.innerWidth
    const height = window.innerHeight
    canvas.width = width * ratio
    canvas.height = height * ratio
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0)
    const shapes: Bit['shape'][] = ['dot', 'strip', 'strip', 'heart', 'star']
    const bits: Bit[] = Array.from({ length: 84 }, (_, index) => {
      // Two poppers, one from each lower corner, aimed at the middle.
      const left = index % 2 === 0
      const angle = (left ? -1.05 : -2.09) + (Math.random() - 0.5) * 0.9
      const speed = 0.55 + Math.random() * 0.75
      return {
        x: left ? -10 : width + 10,
        y: height * 0.72,
        vx: Math.cos(angle) * speed * (width / 390 > 1.6 ? 1.7 : 1),
        vy: Math.sin(angle) * speed * 1.25,
        spin: Math.random() * Math.PI,
        turn: (Math.random() - 0.5) * 0.02,
        size: 4 + Math.random() * 5,
        color: COLORS[index % COLORS.length]!,
        shape: shapes[index % shapes.length]!,
      }
    })
    let frame = 0
    const started = performance.now()
    let previous = started
    const step = (now: number) => {
      const dt = Math.min(34, now - previous)
      previous = now
      const age = now - started
      ctx.clearRect(0, 0, width, height)
      ctx.globalAlpha = age > LIFE - 500 ? Math.max(0, (LIFE - age) / 500) : 1
      for (const bit of bits) {
        bit.vy += 0.0011 * dt
        bit.vx *= 0.995
        bit.x += bit.vx * dt
        bit.y += bit.vy * dt
        bit.spin += bit.turn * dt
        ctx.save()
        ctx.translate(bit.x, bit.y)
        ctx.rotate(bit.spin)
        ctx.fillStyle = bit.color
        if (bit.shape === 'dot') {
          ctx.beginPath()
          ctx.arc(0, 0, bit.size * 0.5, 0, Math.PI * 2)
          ctx.fill()
        } else if (bit.shape === 'strip') {
          // A strip of paper seen edge-on now and then, as it tumbles.
          ctx.scale(1, Math.cos(bit.spin * 2.3))
          ctx.fillRect(-bit.size, -bit.size * 0.3, bit.size * 2, bit.size * 0.6)
        } else if (bit.shape === 'heart') drawHeart(ctx, bit.size)
        else drawStar(ctx, bit.size * 0.9)
        ctx.restore()
      }
      if (age < LIFE) frame = requestAnimationFrame(step)
      else ctx.clearRect(0, 0, width, height)
    }
    frame = requestAnimationFrame(step)
    return () => {
      cancelAnimationFrame(frame)
      ctx.clearRect(0, 0, width, height)
    }
  }, [shown])

  if (!shown) return null
  return (
    <div className="cheer" aria-hidden="true">
      <canvas ref={canvasRef} className="cheer__bits" />
      <div key={shown.id} className="postcard">
        <div className="postcard__face">
          <div className="postcard__left">
            <span className="postcard__emoji">{shown.emoji}</span>
            <span className="postcard__hello">点亮啦！</span>
            <b className="postcard__place">{shown.title}</b>
          </div>
          <div className="postcard__right">
            <span className="postcard__stamp">{shown.stamp}</span>
            <span className="postcard__mark"><i>{shown.date}</i></span>
            <p className="postcard__to">To：{shown.to}</p>
            {shown.lines.map((line) => <p key={line} className="postcard__line">{line}</p>)}
          </div>
        </div>
      </div>
    </div>
  )
}

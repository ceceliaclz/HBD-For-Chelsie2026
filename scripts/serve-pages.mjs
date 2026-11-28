// Serves a build the way GitHub Pages does: under the project path, with
// 404.html for anything that is not a file.
// Usage: node scripts/serve-pages.mjs <dir> [port]
import http from 'node:http'
import { readFile } from 'node:fs/promises'
import { extname, join, normalize } from 'node:path'

export const BASE = '/HBD-For-Chelsie2026/'
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png', '.geojson': 'application/json', '.webmanifest': 'application/manifest+json' }

export function servePages(dir, port = 0) {
  const server = http.createServer(async (request, response) => {
    const { pathname } = new URL(request.url, 'http://localhost')
    const inside = pathname.startsWith(BASE) ? pathname.slice(BASE.length) : null
    const file = inside === null ? null : normalize(inside === '' ? 'index.html' : inside)
    try {
      if (file === null || file.startsWith('..')) throw new Error('outside')
      const data = await readFile(join(dir, file))
      response.writeHead(200, { 'Content-Type': TYPES[extname(file)] ?? 'application/octet-stream', 'Cache-Control': 'no-cache' })
      response.end(data)
    } catch {
      const fallback = await readFile(join(dir, '404.html')).catch(() => Buffer.from('not found'))
      response.writeHead(404, { 'Content-Type': 'text/html; charset=utf-8' })
      response.end(fallback)
    }
  })
  return new Promise((resolve) => {
    server.listen(port, '127.0.0.1', () => resolve({
      url: `http://127.0.0.1:${server.address().port}${BASE}`,
      close: () => new Promise((done) => server.close(() => done())),
    }))
  })
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const { url } = await servePages(process.argv[2] ?? 'dist', Number(process.argv[3] ?? 4173))
  console.log(`pages on ${url}`)
}

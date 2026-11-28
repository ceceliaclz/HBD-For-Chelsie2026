// A tiny in-memory stand-in for the Supabase REST API (PostgREST), with the
// same tables and constraints as src/sync/schema.sql. For local end-to-end
// runs and unit tests only — it never touches the real cloud.
import http from 'node:http'

const SHARED_BOOK_ID = 'f2ff5404-a824-466d-920e-052a6368fd1f'

export function sharedBookSeed() {
  const place = (name, country, lat, lng, visitedOn, updated) => ({
    id: crypto.randomUUID(), book_id: SHARED_BOOK_ID, place_type: 'city', name, country_code: country,
    lat, lng, visitor: 'together', visited_on: visitedOn, status: 'visited', wish_note: null,
    updated_at: `${updated}T08:00:00+00:00`,
  })
  return {
    couple_books: [{ id: SHARED_BOOK_ID, invite_code: 'X5MPHP', marker_pack: 'stars', created_at: '2026-08-13T11:38:42.613+00:00' }],
    members: [
      { id: 'a149399d-ecd0-4325-9f00-22a91fade8dc', book_id: SHARED_BOOK_ID, role: 'rabbit', device_token: 'rabbit-phone', joined_at: '2026-08-19T11:13:14.389+00:00' },
      { id: '803a85b8-d098-4bc0-b8b1-a058d7f48a33', book_id: SHARED_BOOK_ID, role: 'dog', device_token: 'dog-phone', joined_at: '2026-08-19T12:01:34.87+00:00' },
    ],
    places: [
      place('洛杉矶', 'US', 34.0522, -118.2437, '2026-10-04', '2026-10-31'),
      place('旧金山', 'US', 37.7749, -122.4194, '2026-09-25', '2026-10-12'),
      place('阿鲁沙', 'TZ', -3.3869, 36.683, '2026-05-01', '2026-10-31'),
      place('贵阳', 'CN', 26.647, 106.6302, null, '2026-08-13'),
      place('大阪', 'JP', 34.6937, 135.5023, '2025-08-22', '2026-10-31'),
      place('呼伦贝尔地区', 'CN', 49.2122, 119.7658, null, '2026-09-10'),
      place('拉斯维加斯', 'US', 36.1699, -115.1398, '2026-10-01', '2026-10-12'),
      place('马尼拉', 'PH', 14.5995, 120.9842, null, '2026-08-13'),
      place('北京', 'CN', 39.9042, 116.4074, null, '2026-08-19'),
      place('张家口', 'CN', 40.8244, 114.8875, null, '2026-08-19'),
      place('乌鲁木齐', 'CN', 43.8256, 87.6168, null, '2026-08-19'),
      place('南京', 'CN', 32.0603, 118.7969, null, '2026-08-18'),
    ],
  }
}

const UNIQUES = {
  couple_books: [['id'], ['invite_code']],
  members: [['id'], ['book_id', 'role'], ['book_id', 'device_token']],
  places: [['id'], ['book_id', 'place_type', 'country_code', 'name']],
}

export function createMockCloud(options = {}) {
  const db = { couple_books: [], members: [], places: [] }
  const config = {
    down: false,
    statusColumn: true,
    /** When true the cloud only accepts visited / wish, like a strict check constraint. */
    strictStatus: false,
    ...options,
  }
  const log = []

  function fail(status, code, message) {
    const error = new Error(message)
    error.status = status
    error.body = { code, message, details: null, hint: null }
    return error
  }

  function check(table, row) {
    if (table === 'members' && !['rabbit', 'dog'].includes(row.role)) throw fail(400, '23514', 'violates check constraint "members_role_check"')
    if (table === 'places') {
      if (!['rabbit', 'dog', 'together'].includes(row.visitor)) throw fail(400, '23514', 'violates check constraint "places_visitor_check"')
      if (!['country', 'city'].includes(row.place_type)) throw fail(400, '23514', 'violates check constraint "places_place_type_check"')
      if (!config.statusColumn && ('status' in row || 'wish_note' in row)) throw fail(400, 'PGRST204', "Could not find the 'status' column of 'places'")
      if (config.strictStatus && row.status && !['visited', 'wish'].includes(row.status)) throw fail(400, '23514', 'violates check constraint "places_status_check"')
    }
    if (table === 'couple_books' && String(row.invite_code).length !== 6) throw fail(400, '23514', 'violates check constraint "couple_books_invite_code_check"')
    if (table !== 'couple_books' && !db.couple_books.some((book) => book.id === row.book_id)) throw fail(409, '23503', 'violates foreign key constraint')
  }

  function conflict(table, row, self) {
    for (const columns of UNIQUES[table]) {
      const clash = db[table].find((other) => other !== self && columns.every((column) => other[column] === row[column]))
      if (clash) return { clash, name: `${table}_${columns.join('_')}_key`, columns }
    }
    return null
  }

  function filterRows(table, params) {
    let rows = db[table]
    for (const [key, raw] of params) {
      if (['select', 'on_conflict', 'limit', 'columns', 'order', 'offset'].includes(key)) continue
      if (raw.startsWith('eq.')) {
        const value = raw.slice(3)
        rows = rows.filter((row) => String(row[key]) === value)
      } else {
        throw fail(400, 'PGRST100', `unsupported filter ${key}=${raw}`)
      }
    }
    return rows
  }

  function project(table, rows, params) {
    const select = params.get('select')
    const limit = params.get('limit')
    let out = rows
    if (select && select !== '*') {
      const columns = select.split(',')
      for (const column of columns) {
        const known = table === 'places' && !config.statusColumn
          ? !['status', 'wish_note'].includes(column)
          : true
        if (!known) throw fail(400, '42703', `column places.${column} does not exist`)
      }
      out = rows.map((row) => Object.fromEntries(columns.map((column) => [column, row[column] ?? null])))
    } else if (table === 'places' && !config.statusColumn) {
      out = rows.map(({ status: _s, wish_note: _w, ...rest }) => rest)
    }
    return limit ? out.slice(0, Number(limit)) : out
  }

  function handle(method, table, params, body, prefer) {
    if (!db[table]) throw fail(404, 'PGRST205', `no table ${table}`)
    if (method === 'GET') return { status: 200, body: project(table, filterRows(table, params), params) }

    if (method === 'POST') {
      const rows = Array.isArray(body) ? body : [body]
      const upsert = /resolution=(merge|ignore)-duplicates/.exec(prefer)?.[1]
      const onConflict = params.get('on_conflict')?.split(',') ?? UNIQUES[table][0]
      const staged = []
      for (const incoming of rows) {
        const row = { ...incoming }
        if (table === 'couple_books' && row.marker_pack === undefined) row.marker_pack = 'stars'
        if (table === 'places' && config.statusColumn && row.status === undefined) row.status = 'visited'
        check(table, row)
        const target = upsert
          ? db[table].find((other) => onConflict.every((column) => other[column] === row[column]))
          : null
        if (target) {
          if (upsert === 'ignore') continue
          const merged = { ...target, ...row }
          const clash = conflict(table, merged, target)
          if (clash) throw fail(409, '23505', `duplicate key value violates unique constraint "${clash.name}"`)
          staged.push(() => Object.assign(target, merged))
          continue
        }
        const clash = conflict(table, row, null)
        if (clash) throw fail(409, '23505', `duplicate key value violates unique constraint "${clash.name}"`)
        staged.push(() => db[table].push(row))
      }
      staged.forEach((apply) => apply())
      return { status: 201, body: null }
    }

    if (method === 'PATCH') {
      const targets = filterRows(table, params)
      for (const target of targets) {
        const merged = { ...target, ...body }
        check(table, merged)
        const clash = conflict(table, merged, target)
        if (clash) throw fail(409, '23505', `duplicate key value violates unique constraint "${clash.name}"`)
      }
      targets.forEach((target) => Object.assign(target, body))
      return { status: 204, body: null }
    }

    if (method === 'DELETE') {
      const targets = new Set(filterRows(table, params))
      db[table] = db[table].filter((row) => !targets.has(row))
      if (table === 'couple_books') {
        const gone = new Set([...targets].map((row) => row.id))
        db.members = db.members.filter((row) => !gone.has(row.book_id))
        db.places = db.places.filter((row) => !gone.has(row.book_id))
      }
      return { status: 204, body: null }
    }
    throw fail(405, 'PGRST000', 'method not allowed')
  }

  const server = http.createServer((request, response) => {
    const url = new URL(request.url, 'http://localhost')
    const cors = {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Headers': '*',
      'Access-Control-Allow-Methods': 'GET,POST,PATCH,DELETE,OPTIONS',
      'Access-Control-Expose-Headers': '*',
    }
    if (request.method === 'OPTIONS') {
      response.writeHead(204, cors)
      response.end()
      return
    }
    const chunks = []
    request.on('data', (chunk) => chunks.push(chunk))
    request.on('end', () => {
      const text = Buffer.concat(chunks).toString('utf8')
      const send = (status, body) => {
        response.writeHead(status, { ...cors, 'Content-Type': 'application/json' })
        response.end(body === null || body === undefined ? '' : JSON.stringify(body))
      }
      try {
        if (url.pathname === '/__dump') return send(200, { db, log })
        if (url.pathname === '/__config') {
          Object.assign(config, JSON.parse(text || '{}'))
          return send(200, config)
        }
        if (url.pathname === '/__seed') {
          const seed = JSON.parse(text || '{}')
          for (const table of Object.keys(db)) db[table] = seed[table] ?? []
          return send(200, { ok: true })
        }
        const match = /^\/rest\/v1\/([a-z_]+)$/.exec(url.pathname)
        if (!match) return send(404, { message: 'not found' })
        if (config.down) return send(503, { code: '503', message: 'service unavailable' })
        const body = text ? JSON.parse(text) : null
        log.push(`${request.method} ${match[1]}${url.search}`)
        const result = handle(request.method, match[1], url.searchParams, body, request.headers.prefer ?? '')
        const accept = request.headers.accept ?? ''
        if (request.method === 'GET' && accept.includes('vnd.pgrst.object')) {
          if (result.body.length !== 1) return send(406, { code: 'PGRST116', message: 'JSON object requested, multiple (or no) rows returned', details: `The result contains ${result.body.length} rows` })
          return send(200, result.body[0])
        }
        send(result.status, result.body)
      } catch (error) {
        if (error.status) send(error.status, error.body)
        else send(500, { message: String(error) })
      }
    })
  })

  return {
    db,
    config,
    log,
    seed(seed) {
      for (const table of Object.keys(db)) db[table] = structuredClone(seed[table] ?? [])
    },
    listen(port = 0) {
      return new Promise((resolve) => {
        server.listen(port, '127.0.0.1', () => resolve(server.address().port))
      })
    },
    close() {
      return new Promise((resolve) => server.close(() => resolve()))
    },
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const cloud = createMockCloud()
  if (process.argv.includes('--shared')) cloud.seed(sharedBookSeed())
  const port = await cloud.listen(Number(process.env.PORT ?? 54329))
  console.log(`mock cloud on http://127.0.0.1:${port}`)
}

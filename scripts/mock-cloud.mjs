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
      { id: 'a149399d-ecd0-4325-9f00-22a91fade8dc', book_id: SHARED_BOOK_ID, role: 'rabbit', device_token: 'rabbit-phone-token-0001', joined_at: '2026-08-19T11:13:14.389+00:00' },
      { id: '803a85b8-d098-4bc0-b8b1-a058d7f48a33', book_id: SHARED_BOOK_ID, role: 'dog', device_token: 'dog-phone-token-000002', joined_at: '2026-08-19T12:01:34.87+00:00' },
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
  const db = { couple_books: [], members: [], places: [], place_photos: [] }
  /** Stored photo files: path → Buffer. */
  const files = new Map()
  const config = {
    down: false,
    statusColumn: true,
    /** When true the cloud only accepts visited / wish, like a strict check constraint. */
    strictStatus: false,
    /** supabase/01-private-maps-add.sql has been run: the map_* functions exist. */
    privateApi: false,
    /** supabase/04-place-words.sql has been run. */
    words: true,
    /** supabase/02-private-maps-lock.sql has been run: the tables cannot be read directly. */
    locked: false,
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

  /* The map_* functions of supabase/01-private-maps-add.sql, in JavaScript. */
  function memberOf(bookId, token) {
    const member = db.members.find((row) => row.book_id === bookId && row.device_token === token)
    if (!member || !token || token.length < 16) throw fail(403, '42501', 'not a member of this map')
    return member
  }
  const memberJson = (member, token) => ({
    id: member.id, book_id: member.book_id, role: member.role, joined_at: member.joined_at,
    device_token: member.device_token === token ? member.device_token : '',
  })
  const rpc = {
    map_api_version: () => 1,
    map_open({ p_code, p_token }) {
      const book = db.couple_books.find((row) => row.invite_code === String(p_code).toUpperCase())
      if (!book) return null
      return { book, members: db.members.filter((row) => row.book_id === book.id).map((row) => memberJson(row, p_token)) }
    },
    map_claim({ p_code, p_role, p_token, p_member_id }) {
      if (!p_token || p_token.length < 16) throw fail(400, '22023', 'a device token is required')
      const book = db.couple_books.find((row) => row.invite_code === String(p_code).toUpperCase())
      if (!book) throw fail(404, 'P0002', 'invite not found')
      let seat = db.members.find((row) => row.book_id === book.id && row.role === p_role)
      if (seat && seat.device_token === p_token) return memberJson(seat, p_token)
      const elsewhere = db.members.find((row) => row.book_id === book.id && row.device_token === p_token && row !== seat)
      if (!seat) {
        if (elsewhere) {
          elsewhere.role = p_role
          return memberJson(elsewhere, p_token)
        }
        seat = { id: p_member_id, book_id: book.id, role: p_role, device_token: p_token, joined_at: new Date().toISOString() }
        check('members', seat)
        db.members.push(seat)
        return memberJson(seat, p_token)
      }
      if (elsewhere) elsewhere.device_token = crypto.randomUUID()
      seat.device_token = p_token
      return memberJson(seat, p_token)
    },
    map_ensure({ p_book_id, p_code, p_marker_pack, p_created_at, p_member_id, p_role, p_token, p_joined_at }) {
      if (!p_token || p_token.length < 16) throw fail(400, '22023', 'a device token is required')
      const book = db.couple_books.find((row) => row.id === p_book_id)
      const member = { id: p_member_id, book_id: p_book_id, role: p_role, device_token: p_token, joined_at: p_joined_at ?? new Date().toISOString() }
      const insertMember = () => {
        check('members', member)
        const clash = conflict('members', member, null)
        if (clash) throw fail(409, '23505', `duplicate key value violates unique constraint "${clash.name}"`)
        db.members.push(member)
      }
      if (!book) {
        const row = { id: p_book_id, invite_code: String(p_code).toUpperCase(), marker_pack: p_marker_pack ?? 'stars', created_at: p_created_at ?? new Date().toISOString() }
        check('couple_books', row)
        const clash = conflict('couple_books', row, null)
        if (clash) throw fail(409, '23505', `duplicate key value violates unique constraint "${clash.name}"`)
        db.couple_books.push(row)
        insertMember()
        return null
      }
      const mine = db.members.find((row) => row.id === p_member_id && row.book_id === p_book_id)
      if (mine) {
        if (mine.device_token !== p_token) {
          if (String(p_code).toUpperCase() !== book.invite_code) throw fail(403, '42501', 'not a member of this map')
          const clash = conflict('members', { ...mine, device_token: p_token }, mine)
          if (clash) throw fail(409, '23505', `duplicate key value violates unique constraint "${clash.name}"`)
          mine.device_token = p_token
        }
        return null
      }
      if (String(p_code).toUpperCase() !== book.invite_code) throw fail(403, '42501', 'not a member of this map')
      insertMember()
      return null
    },
    map_pull({ p_book, p_token }) {
      memberOf(p_book, p_token)
      return {
        book: db.couple_books.find((row) => row.id === p_book),
        members: db.members.filter((row) => row.book_id === p_book).map((row) => memberJson(row, p_token)),
        places: db.places.filter((row) => row.book_id === p_book),
        photos: db.place_photos.filter((row) => row.book_id === p_book).map(({ id, place_id, path, removed }) => ({ id, place_id, path, removed })),
      }
    },
    map_push({ p_book, p_token, p_places }) {
      memberOf(p_book, p_token)
      let touched = 0
      for (const incoming of p_places) {
        const row = { wish_note: null, visited_on: null, ...incoming, status: incoming.status ?? 'visited', book_id: p_book }
        check('places', row)
        const existing = db.places.find((other) => other.book_id === p_book && other.place_type === row.place_type
          && other.country_code === row.country_code && other.name === row.name)
        if (!existing) {
          if (db.places.some((other) => other.id === row.id)) throw fail(409, '23505', 'duplicate key value violates unique constraint "places_pkey"')
          db.places.push(row)
          touched += 1
        } else if (Date.parse(row.updated_at) >= Date.parse(existing.updated_at)) {
          Object.assign(existing, row, { id: existing.id })
          touched += 1
        }
      }
      return touched
    },
    map_set_names({ p_book, p_token, p_marker_pack }) {
      memberOf(p_book, p_token)
      db.couple_books.find((row) => row.id === p_book).marker_pack = p_marker_pack
      return null
    },
    map_set_word({ p_book, p_token, p_place, p_text }) {
      if (!config.words) throw fail(404, 'PGRST202', 'Could not find the function public.map_set_word in the schema cache')
      const member = memberOf(p_book, p_token)
      const row = db.places.find((place) => place.id === p_place && place.book_id === p_book)
      const line = String(p_text ?? '').trim().slice(0, 80) || null
      if (row) row[member.role === 'rabbit' ? 'word_rabbit' : 'word_dog'] = line
      return null
    },
    map_photo_add({ p_book, p_token, p_id, p_place_id, p_path }) {
      memberOf(p_book, p_token)
      if (!db.places.some((row) => row.id === p_place_id && row.book_id === p_book)) throw fail(409, '23503', 'that place is not on this map')
      if (p_path !== `${p_book}/${p_id}.jpg`) throw fail(400, '22023', 'unexpected photo path')
      if (!db.place_photos.some((row) => row.id === p_id)) {
        db.place_photos.push({ id: p_id, book_id: p_book, place_id: p_place_id, path: p_path, removed: false, created_at: new Date().toISOString() })
      }
      return null
    },
    map_photo_remove({ p_book, p_token, p_id }) {
      memberOf(p_book, p_token)
      const photo = db.place_photos.find((row) => row.id === p_id && row.book_id === p_book)
      if (photo) photo.removed = true
      return null
    },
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
      const raw = Buffer.concat(chunks)
      const text = /^\/storage\//.test(url.pathname) ? '' : raw.toString('utf8')
      const send = (status, body) => {
        response.writeHead(status, { ...cors, 'Content-Type': 'application/json' })
        response.end(body === null || body === undefined ? '' : JSON.stringify(body))
      }
      try {
        if (url.pathname === '/__dump') return send(200, { db, log, files: [...files.keys()] })
        if (url.pathname === '/__config') {
          Object.assign(config, JSON.parse(text || '{}'))
          return send(200, config)
        }
        if (url.pathname === '/__seed') {
          const seed = JSON.parse(text || '{}')
          for (const table of Object.keys(db)) db[table] = seed[table] ?? []
          files.clear()
          return send(200, { ok: true })
        }

        /* Storage: upload into a map's folder, open by exact address, never list. */
        if (url.pathname === '/storage/v1/object/map-photos' && request.method === 'DELETE') {
          // Only files of photos already marked removed can be seen, and so deleted.
          const { prefixes = [] } = JSON.parse(raw.toString('utf8') || '{}')
          const gone = prefixes.filter((path) => files.has(path) && db.place_photos.some((row) => row.path === path && row.removed))
          gone.forEach((path) => files.delete(path))
          return send(200, gone.map((name) => ({ name, bucket_id: 'map-photos' })))
        }
        const upload = /^\/storage\/v1\/object\/map-photos\/(.+)$/.exec(url.pathname)
        const open = /^\/storage\/v1\/object\/public\/map-photos\/(.+)$/.exec(url.pathname)
        if (upload || open) {
          if (config.down) return send(503, { message: 'service unavailable' })
          if (!config.privateApi) return send(400, { statusCode: '404', error: 'Bucket not found', message: 'Bucket not found' })
          if (open && request.method === 'GET') {
            const file = files.get(decodeURIComponent(open[1]))
            if (!file) return send(400, { statusCode: '404', error: 'not_found', message: 'Object not found' })
            response.writeHead(200, { ...cors, 'Content-Type': 'image/jpeg' })
            return response.end(file)
          }
          if (upload && request.method === 'POST') {
            const path = decodeURIComponent(upload[1])
            const folder = path.split('/')[0]
            const allowed = /^[0-9a-f-]{36}\/[0-9a-f-]{36}\.jpg$/.test(path) && db.couple_books.some((book) => book.id === folder)
            if (!allowed) return send(400, { statusCode: '403', error: 'Unauthorized', message: 'new row violates row-level security policy' })
            if (raw.length > 1048576) return send(400, { statusCode: '413', error: 'Payload too large', message: 'too large' })
            if (files.has(path)) return send(400, { statusCode: '409', error: 'Duplicate', message: 'The resource already exists' })
            files.set(path, raw)
            log.push(`UPLOAD ${path}`)
            return send(200, { Key: `map-photos/${path}`, Id: crypto.randomUUID() })
          }
          return send(400, { statusCode: '403', error: 'Unauthorized', message: 'not allowed' })
        }

        const call = /^\/rest\/v1\/rpc\/([a-z_]+)$/.exec(url.pathname)
        if (call) {
          if (config.down) return send(503, { code: '503', message: 'service unavailable' })
          if (!config.privateApi || !rpc[call[1]]) {
            return send(404, { code: 'PGRST202', message: `Could not find the function public.${call[1]} in the schema cache`, details: null, hint: null })
          }
          log.push(`RPC ${call[1]}`)
          return send(200, rpc[call[1]](text ? JSON.parse(text) : {}))
        }
        const match = /^\/rest\/v1\/([a-z_]+)$/.exec(url.pathname)
        if (!match) return send(404, { message: 'not found' })
        if (config.down) return send(503, { code: '503', message: 'service unavailable' })
        if (config.locked) return send(403, { code: '42501', message: `permission denied for table ${match[1]}`, details: null, hint: null })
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
    files,
    seed(seed) {
      for (const table of Object.keys(db)) db[table] = structuredClone(seed[table] ?? [])
      files.clear()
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

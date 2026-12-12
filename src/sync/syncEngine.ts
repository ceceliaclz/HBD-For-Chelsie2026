import type { CoupleBook, Member, Place, Role, WordsByPlace } from '../domain/types'
import { generateInviteCode } from '../domain/inviteCode'
import {
  mergeProfiles,
  parseProfiles,
  serializeProfiles,
  type StoredProfiles,
} from '../domain/profiles'
import { isRemoved } from '../domain/wishes'
import { newId } from '../lib/id'
import { META_KEYS } from '../storage/keys'
import {
  getMeta,
  loadBook,
  loadMember,
  mergeRemotePlaces,
  saveBook,
  saveMember,
  setMeta,
} from '../storage/localDb'
import { syncPhotos } from './photoSync'
import { getSupabase } from './supabaseClient'

interface BookRow {
  id: string
  invite_code: string
  marker_pack: string | null
  created_at: string
}

interface MemberRow {
  id: string
  book_id: string
  role: Role
  device_token: string
  joined_at: string
}

interface PlaceRow {
  id: string
  book_id: string
  place_type: Place['placeType']
  name: string
  country_code: string
  lat: number
  lng: number
  visitor: Place['visitor']
  visited_on: string | null
  status?: string | null
  wish_note?: string | null
  word_rabbit?: string | null
  word_dog?: string | null
  updated_at: string
}

/** The map this site was first made for. Its old links must keep opening it. */
export const SHARED_BOOK_ID = 'f2ff5404-a824-466d-920e-052a6368fd1f'
export const ORIGINAL_COUPLE_BOOK_ID = 'e5913c24-8892-45e9-a134-1951e064ea12'

export function isOriginalBook(book: Pick<CoupleBook, 'id' | 'inviteCode'> | null | undefined): boolean {
  return Boolean(book) && book!.id === SHARED_BOOK_ID
}

export class InviteNotFoundError extends Error {
  constructor() {
    super('Invite not found')
    this.name = 'InviteNotFoundError'
  }
}

export class CloudUnavailableError extends Error {
  constructor() {
    super('Cloud is not reachable')
    this.name = 'CloudUnavailableError'
  }
}

function cloud() {
  const supabase = getSupabase()
  if (!supabase) throw new CloudUnavailableError()
  return supabase
}

/**
 * Two generations of cloud. `private`: the map_* functions exist
 * (supabase/01-private-maps-add.sql) and a phone only ever reaches its own
 * map through them. `open`: the first version, tables read directly.
 * The page works with either, and moves to `private` by itself once it is there.
 */
export type CloudMode = 'private' | 'open'

let knownMode: CloudMode | null = null
let openCheckedAt = 0
/** While the cloud is still the old kind, look again this often for the new one. */
const RECHECK_OPEN_MS = 60_000

export async function cloudMode(): Promise<CloudMode> {
  if (knownMode === 'private') return 'private'
  if (knownMode === 'open' && Date.now() - openCheckedAt < RECHECK_OPEN_MS) return 'open'
  const { data, error } = await cloud().rpc('map_api_version')
  if (!error && typeof data === 'number' && data >= 1) {
    knownMode = 'private'
    return 'private'
  }
  const code = (error as SupabaseErrorLike | null)?.code ?? ''
  // Only "there is no such function" means the old cloud. Anything else
  // (offline, a hiccup) is an error, not a reason to use the open door.
  if (code === 'PGRST202' || code === '42883' || code === '404') {
    knownMode = 'open'
    openCheckedAt = Date.now()
    return 'open'
  }
  if (knownMode) return knownMode
  throw error ?? new CloudUnavailableError()
}

interface SupabaseErrorLike {
  code?: string
  message?: string
  details?: string
}

interface PullPayload {
  book: BookRow | null
  members: MemberRow[]
  places: PlaceRow[]
  photos: CloudPhoto[]
}

export interface CloudPhoto {
  id: string
  place_id: string
  path: string
  removed: boolean
}

async function call<T>(name: string, args: Record<string, unknown>): Promise<T> {
  const { data, error } = await cloud().rpc(name, args)
  if (error) throw error
  return data as T
}

function toBook(row: BookRow): CoupleBook {
  return {
    id: row.id,
    inviteCode: row.invite_code,
    markerPack: row.marker_pack ?? 'stars',
    createdAt: row.created_at,
  }
}

function toMember(row: MemberRow): Member {
  return {
    id: row.id,
    bookId: row.book_id,
    role: row.role,
    deviceToken: row.device_token,
    joinedAt: row.joined_at,
  }
}

function toPlace(row: PlaceRow): Place {
  return {
    id: row.id,
    bookId: row.book_id,
    placeType: row.place_type,
    name: row.name,
    countryCode: row.country_code,
    lat: row.lat,
    lng: row.lng,
    visitor: row.visitor,
    ...(row.status === 'wish' ? { status: 'wish' as const } : {}),
    ...(row.status === 'removed' ? { status: 'removed' as const } : {}),
    ...(row.wish_note ? { wishNote: row.wish_note } : {}),
    ...(row.visited_on ? { visitedOn: row.visited_on } : {}),
    updatedAt: row.updated_at,
  }
}

function memberRow(member: Member) {
  return {
    id: member.id,
    book_id: member.bookId,
    role: member.role,
    device_token: member.deviceToken,
    joined_at: member.joinedAt,
  }
}

/** Moves places into another map. Their photos have to be uploaded there afresh. */
export function rebindPlacesToBook(places: Place[], bookId: string): Place[] {
  return places.map((place) => {
    if (place.bookId === bookId) return place
    // A new id too: the old one still belongs to the row in the map it came from.
    const next = { ...place, id: newId(), bookId }
    if (next.photos?.length) next.photoRefs = next.photos.map(() => '')
    else delete next.photoRefs
    return next
  })
}

/** When someone moves to the other seat, "mine" and "TA's" places move with them. */
export function swapSeats(places: Place[]): Place[] {
  return places.map((place) => (
    place.visitor === 'together'
      ? place
      : { ...place, visitor: place.visitor === 'rabbit' ? 'dog' as const : 'rabbit' as const }
  ))
}

/* ------------------------------------------------------------------ books */

export interface InviteView {
  book: CoupleBook
  members: Member[]
  profiles: StoredProfiles | null
  /** This phone's own seat, if it already has one. */
  mine: Member | null
  freeRoles: Role[]
}

async function loadMembers(bookId: string): Promise<Member[]> {
  const { data, error } = await cloud().from('members').select('*').eq('book_id', bookId)
  if (error) throw error
  return (data as MemberRow[]).map(toMember)
}

function inviteView(book: CoupleBook, members: Member[], deviceToken: string): InviteView {
  const taken = new Set(members.map((member) => member.role))
  return {
    book,
    members,
    profiles: parseProfiles(book.markerPack),
    mine: members.find((member) => member.deviceToken === deviceToken) ?? null,
    freeRoles: (['rabbit', 'dog'] as const).filter((role) => !taken.has(role)),
  }
}

export async function inspectInvite(inviteCode: string, deviceToken: string): Promise<InviteView> {
  if ((await cloudMode()) === 'private') {
    const found = await call<{ book: BookRow; members: MemberRow[] } | null>('map_open', {
      p_code: inviteCode,
      p_token: deviceToken,
    })
    if (!found) throw new InviteNotFoundError()
    return inviteView(toBook(found.book), found.members.map(toMember), deviceToken)
  }
  const { data, error } = await cloud()
    .from('couple_books')
    .select('*')
    .eq('invite_code', inviteCode)
    .maybeSingle()
  if (error) throw error
  if (!data) throw new InviteNotFoundError()

  const book = toBook(data as BookRow)
  return inviteView(book, await loadMembers(book.id), deviceToken)
}

/**
 * Sits this phone in a seat. An empty seat is simply taken; an occupied one
 * is handed over (a new phone, or cleared browser data).
 */
export async function claimSeat(input: {
  bookId: string
  inviteCode: string
  role: Role
  deviceToken: string
}): Promise<Member> {
  if ((await cloudMode()) === 'private') {
    return toMember(await call<MemberRow>('map_claim', {
      p_code: input.inviteCode,
      p_role: input.role,
      p_token: input.deviceToken,
      p_member_id: newId(),
    }))
  }
  const supabase = cloud()
  const members = await loadMembers(input.bookId)
  const seat = members.find((member) => member.role === input.role)
  const elsewhere = members.find((member) => (
    member.deviceToken === input.deviceToken && member.id !== seat?.id
  ))

  if (!seat) {
    if (elsewhere) {
      const { error } = await supabase
        .from('members')
        .update({ role: input.role })
        .eq('id', elsewhere.id)
      if (error) throw error
      return { ...elsewhere, role: input.role }
    }
    const member: Member = {
      id: newId(),
      bookId: input.bookId,
      role: input.role,
      deviceToken: input.deviceToken,
      joinedAt: new Date().toISOString(),
    }
    const { error } = await supabase.from('members').insert(memberRow(member))
    if (error) {
      // Someone sat down in the same instant; take the seat over instead.
      const again = (await loadMembers(input.bookId)).find((m) => m.role === input.role)
      if (!again) throw error
      return claimSeat(input)
    }
    return member
  }

  if (seat.deviceToken === input.deviceToken) return seat
  if (elsewhere) {
    // One phone cannot hold both seats; free the other one first.
    const { error } = await supabase
      .from('members')
      .update({ device_token: newId() })
      .eq('id', elsewhere.id)
    if (error) throw error
  }
  const { error } = await supabase
    .from('members')
    .update({ device_token: input.deviceToken })
    .eq('id', seat.id)
  if (error) throw error
  return { ...seat, deviceToken: input.deviceToken }
}

/** Makes sure the cloud knows this map and this phone's seat. Never overwrites names. */
export async function ensureSessionRemote(input: {
  book: CoupleBook
  member: Member
}): Promise<void> {
  const { book, member } = input
  if ((await cloudMode()) === 'private') {
    await call('map_ensure', {
      p_book_id: book.id,
      p_code: book.inviteCode,
      p_marker_pack: book.markerPack,
      p_created_at: book.createdAt,
      p_member_id: member.id,
      p_role: member.role,
      p_token: member.deviceToken,
      p_joined_at: member.joinedAt,
    })
    return
  }
  const supabase = cloud()
  const { error: bookError } = await supabase.from('couple_books').upsert({
    id: book.id,
    invite_code: book.inviteCode,
    marker_pack: book.markerPack,
    created_at: book.createdAt,
  }, { onConflict: 'id', ignoreDuplicates: true })
  if (bookError) throw bookError

  const { error: memberError } = await supabase
    .from('members')
    .upsert(memberRow({ ...member, bookId: book.id }), { onConflict: 'id' })
  if (memberError) throw memberError
}

/* ----------------------------------------------------------------- places */

export async function pullPlaces(bookId: string): Promise<Place[]> {
  const { data, error } = await cloud().from('places').select('*').eq('book_id', bookId)
  if (error) throw error
  return (data as PlaceRow[]).map(toPlace)
}

let wishColumnsKnown: boolean | null = null

async function wishColumnsReady(): Promise<boolean> {
  if (wishColumnsKnown !== null) return wishColumnsKnown
  try {
    const { error } = await cloud().from('places').select('status').limit(1)
    wishColumnsKnown = !error
  } catch {
    return false
  }
  return wishColumnsKnown
}

/** Test hook. */
export function forgetCloudShape(): void {
  wishColumnsKnown = null
  knownMode = null
  openCheckedAt = 0
}

function placeRow(bookId: string, place: Place, withStatus: boolean) {
  return {
    id: place.id,
    book_id: bookId,
    place_type: place.placeType,
    name: place.name,
    country_code: place.countryCode,
    lat: place.lat,
    lng: place.lng,
    visitor: place.visitor,
    visited_on: place.visitedOn ?? null,
    ...(withStatus ? {
      status: place.status ?? 'visited',
      wish_note: place.wishNote ?? null,
    } : {}),
    updated_at: place.updatedAt,
  }
}

const PLACE_CONFLICT = 'book_id,place_type,country_code,name'

async function deleteRemotePlaces(bookId: string, places: Place[]): Promise<void> {
  const supabase = cloud()
  for (const place of places) {
    const { error } = await supabase
      .from('places')
      .delete()
      .eq('book_id', bookId)
      .eq('place_type', place.placeType)
      .eq('country_code', place.countryCode)
      .eq('name', place.name)
    if (error) throw error
  }
}

/**
 * Uploads what changed. Removed places travel as tombstones so the other
 * phone drops them too; if this cloud cannot store a tombstone, the rows are
 * deleted outright instead and the phone remembers that.
 */
export async function pushPlaces(bookId: string, places: Place[], deviceToken = ''): Promise<void> {
  if (places.length === 0) return
  if ((await cloudMode()) === 'private') {
    // Tombstones are always welcome here, and the cloud keeps the newest copy.
    await call('map_push', {
      p_book: bookId,
      p_token: deviceToken,
      p_places: places.map((place) => placeRow(bookId, place, true)),
    })
    return
  }
  const supabase = cloud()
  const withStatus = await wishColumnsReady()
  const hardMode = !withStatus || (await getMeta<string>(META_KEYS.removalMode)) === 'hard'
  const removed = places.filter(isRemoved)
  const kept = places.filter((place) => !isRemoved(place) && (withStatus || place.status !== 'wish'))

  const upsert = async (list: Place[]) => {
    if (list.length === 0) return null
    const { error } = await supabase
      .from('places')
      .upsert(list.map((place) => placeRow(bookId, place, withStatus)), { onConflict: PLACE_CONFLICT })
    return error
  }

  if (hardMode) {
    const error = await upsert(kept)
    if (error) throw error
    await deleteRemotePlaces(bookId, removed)
    return
  }

  const error = await upsert([...kept, ...removed])
  if (!error) return
  if (removed.length === 0) throw error
  // The tombstones may be what the cloud refuses. Send the rest, delete those.
  const keptError = await upsert(kept)
  if (keptError) throw keptError
  await deleteRemotePlaces(bookId, removed)
  await setMeta(META_KEYS.removalMode, 'hard')
}

/* --------------------------------------------------------------- profiles */

/** Writes the names to the cloud, folded together with whatever is there now. */
export async function pushProfiles(bookId: string, mine: StoredProfiles, deviceToken = ''): Promise<string> {
  if ((await cloudMode()) === 'private') {
    const pulled = await call<PullPayload>('map_pull', { p_book: bookId, p_token: deviceToken })
    const markerPack = serializeProfiles(mergeProfiles(mine, parseProfiles(pulled.book?.marker_pack))!)
    await call('map_set_names', { p_book: bookId, p_token: deviceToken, p_marker_pack: markerPack })
    return markerPack
  }
  const supabase = cloud()
  const { data, error } = await supabase
    .from('couple_books')
    .select('marker_pack')
    .eq('id', bookId)
    .maybeSingle()
  if (error) throw error
  const theirs = parseProfiles((data as { marker_pack: string | null } | null)?.marker_pack)
  const markerPack = serializeProfiles(mergeProfiles(mine, theirs)!)
  const { error: writeError } = await supabase
    .from('couple_books')
    .update({ marker_pack: markerPack })
    .eq('id', bookId)
  if (writeError) throw writeError
  return markerPack
}

/* ------------------------------------------------------------------- sync */

export interface SyncResult {
  status: 'ok' | 'offline' | 'no-book' | 'pulled'
  places?: Place[]
  book?: CoupleBook
  partnerJoined?: boolean
  /** Photos are still waiting to go up or come down; sync again soon. */
  morePhotos?: boolean
  mode?: CloudMode
  words?: WordsByPlace
}

export function wordsKey(bookId: string): string {
  return `${META_KEYS.words}:${bookId}`
}
export function wordEditsKey(bookId: string): string {
  return `${META_KEYS.wordEdits}:${bookId}`
}

/**
 * "一句想说的话". Sends the lines written on this phone, then works out what
 * every place says now: the cloud's lines, with this phone's own unsent
 * lines on top. A cloud that does not know about lines yet simply keeps
 * them waiting here.
 */
async function syncWords(input: {
  bookId: string
  token: string
  role: Role
  rows: PlaceRow[]
}): Promise<WordsByPlace> {
  const { bookId, token, role, rows } = input
  const known = new Set(rows.map((row) => row.id))
  const pending = (await getMeta<Record<string, string>>(wordEditsKey(bookId))) ?? {}
  const sent: Record<string, string> = {}
  for (const [placeId, text] of Object.entries(pending)) {
    if (!known.has(placeId)) continue
    const { error } = await cloud().rpc('map_set_word', { p_book: bookId, p_token: token, p_place: placeId, p_text: text })
    if (error) break
    sent[placeId] = text
  }
  if (Object.keys(sent).length) {
    // Only what was sent is forgotten; a line typed meanwhile stays queued.
    const latest = (await getMeta<Record<string, string>>(wordEditsKey(bookId))) ?? {}
    for (const [placeId, text] of Object.entries(sent)) {
      if (latest[placeId] === text) delete latest[placeId]
    }
    await setMeta(wordEditsKey(bookId), latest)
  }
  const stillPending = (await getMeta<Record<string, string>>(wordEditsKey(bookId))) ?? {}
  const words: WordsByPlace = {}
  for (const row of rows) {
    const mine = stillPending[row.id] ?? sent[row.id]
    const entry = {
      ...(row.word_rabbit ? { rabbit: row.word_rabbit } : {}),
      ...(row.word_dog ? { dog: row.word_dog } : {}),
    }
    if (mine !== undefined) {
      if (mine) entry[role] = mine
      else delete entry[role]
    }
    if (entry.rabbit || entry.dog) words[row.id] = entry
  }
  // A line written on a place the cloud has not met yet (it was lit a moment
  // ago) is still this phone's to show; it goes up once the place has.
  for (const [placeId, text] of Object.entries(stillPending)) {
    if (!known.has(placeId) && text) words[placeId] = { [role]: text }
  }
  await setMeta(wordsKey(bookId), words)
  return words
}

let queue: Promise<unknown> = Promise.resolve()

/** Syncs and map switches take turns, so one never works on the other's half-finished state. */
export function runExclusive<T>(task: () => Promise<T>): Promise<T> {
  const next = queue.catch(() => null).then(task)
  queue = next.catch(() => null)
  return next
}

export function syncNow(): Promise<SyncResult> {
  return runExclusive(runSync)
}

function isInviteCodeClash(error: unknown): boolean {
  const e = error as { code?: string; message?: string; details?: string } | null
  return e?.code === '23505' && `${e.message ?? ''} ${e.details ?? ''}`.includes('invite_code')
}

async function runSync(): Promise<SyncResult> {
  try {
    return await runSyncOnce()
  } catch (error) {
    // The tables were just made private while this page was open: the old
    // door is shut. Look for the new one right away instead of in a minute.
    if (knownMode === 'open' && (error as SupabaseErrorLike | null)?.code === '42501') {
      openCheckedAt = 0
      if ((await cloudMode()) === 'private') return runSyncOnce()
    }
    throw error
  }
}

async function runSyncOnce(): Promise<SyncResult> {
  if (typeof navigator !== 'undefined' && !navigator.onLine) return { status: 'offline' }

  let [book, member] = await Promise.all([loadBook(), loadMember()])
  if (!book || !member) return { status: 'no-book' }
  if (!getSupabase()) return { status: 'offline' }
  const supabase = cloud()
  const mode = await cloudMode()
  const token = member.deviceToken

  /** Introduce this map and this phone's seat to the cloud; a clash of invite codes gets a new code. */
  const ensure = async () => {
    try {
      await ensureSessionRemote({ book: book!, member: member! })
    } catch (error) {
      if (!isInviteCodeClash(error)) throw error
      // Another map already uses this code (one in a billion). Take a new one.
      book = { ...book!, inviteCode: generateInviteCode() }
      await ensureSessionRemote({ book, member: member! })
      const current = await loadBook()
      if (current?.id === book.id) await saveBook({ ...current, inviteCode: book.inviteCode })
    }
  }

  let ensured = true
  let pulled: PullPayload | null = null
  let remotePlaces: Place[]
  if (mode === 'private') {
    // Here the phone must be known before it may read anything.
    try {
      await ensure()
    } catch {
      ensured = false
    }
    try {
      pulled = await call<PullPayload>('map_pull', { p_book: book.id, p_token: token })
      // The cloud knows this phone, whatever happened to the introduction.
      ensured = true
    } catch (error) {
      if ((error as SupabaseErrorLike).code !== '42501') throw error
      // The cloud does not recognise this phone in its seat (another device
      // sat there meanwhile). The invite code is the key: sit back down.
      const seat = await claimSeat({ bookId: book.id, inviteCode: book.inviteCode, role: member.role, deviceToken: token })
      if (seat.id !== member.id) {
        member = { ...member, id: seat.id, joinedAt: seat.joinedAt }
        const current = await loadMember()
        if (current?.bookId === book.id) await saveMember(member)
      }
      pulled = await call<PullPayload>('map_pull', { p_book: book.id, p_token: token })
      ensured = true
    }
    remotePlaces = pulled.places.map(toPlace)
    // The key to a map can be changed (to lock out an old link). A phone the
    // cloud still knows simply learns the new one, so its invite link stays right.
    const cloudCode = pulled.book?.invite_code
    if (cloudCode && cloudCode !== book.inviteCode) {
      book = { ...book, inviteCode: cloudCode }
      const current = await loadBook()
      if (current?.id === book.id) await saveBook({ ...current, inviteCode: cloudCode })
    }
  } else {
    remotePlaces = await pullPlaces(book.id)
  }

  const knownHard = mode === 'open' && (
    (await getMeta<string>(META_KEYS.removalMode)) === 'hard'
    || parseProfiles(book.markerPack)?.hard === true
  )
  // Show the cloud's places even when this phone cannot upload.
  const { places, dirty } = await mergeRemotePlaces(book.id, remotePlaces, { hardRemoval: knownHard })

  let partnerJoined: boolean | undefined
  let morePhotos = false
  let words: WordsByPlace | undefined
  const startedWith = book.markerPack
  try {
    if (mode === 'open') await ensure()
    else if (!ensured) throw new Error('seat not confirmed')
    await pushPlaces(book.id, dirty, token)

    let theirsRaw: string | null
    let members: Member[]
    if (pulled) {
      theirsRaw = pulled.book?.marker_pack ?? null
      members = pulled.members.map(toMember)
    } else {
      const [{ data: bookData }, loaded] = await Promise.all([
        supabase.from('couple_books').select('*').eq('id', book.id).maybeSingle(),
        loadMembers(book.id),
      ])
      theirsRaw = (bookData as BookRow | null)?.marker_pack ?? null
      members = loaded
    }
    partnerJoined = members.some((other) => other.role !== member!.role)
    await setMeta(META_KEYS.partnerJoined, partnerJoined)

    let mine = parseProfiles(book.markerPack)
    const theirs = parseProfiles(theirsRaw)
    if (mode === 'open') {
      const hardNow = (await getMeta<string>(META_KEYS.removalMode)) === 'hard'
      // Tell the other phone, through the map itself, that removals here are deletions.
      if (hardNow && !mine?.hard) mine = { ...(mine ?? { at: 0 }), hard: true }
      if (theirs?.hard && !hardNow) await setMeta(META_KEYS.removalMode, 'hard')
    }
    const merged = mergeProfiles(mine, theirs)
    if (merged) {
      let markerPack = serializeProfiles(merged)
      // The cloud is missing something we know (or an old page version wiped it).
      if (markerPack !== (theirs ? serializeProfiles(theirs) : null)) {
        markerPack = await pushProfiles(book.id, merged, token)
      }
      book = { ...book, markerPack }
    }
    if (book.markerPack !== startedWith) {
      // Only if nothing changed on this phone while the network was busy.
      const current = await loadBook()
      if (current?.id === book.id && current.markerPack === startedWith) {
        await saveBook({ ...current, markerPack: book.markerPack })
      } else if (current?.id === book.id) {
        book = current
      }
    }

    if (pulled) {
      words = await syncWords({ bookId: book.id, token, role: member.role, rows: pulled.places })
      // Photos travel last, a few at a time, so places are never kept waiting.
      try {
        morePhotos = await syncPhotos({ bookId: book.id, token, cloudPhotos: pulled.photos })
      } catch {
        // A photo that would not travel must not hold up places and dates;
        // it is tried again on the next sync.
      }
    }
  } catch {
    return { status: 'pulled', places, book, partnerJoined, mode, words }
  }
  return { status: 'ok', places, book, partnerJoined, morePhotos, mode, words }
}

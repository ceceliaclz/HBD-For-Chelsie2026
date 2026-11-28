import type { CoupleBook, Member, Place, Role } from '../domain/types'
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
  setMeta,
} from '../storage/localDb'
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
  updated_at: string
}

/** The map this site was first made for. Its old links must keep opening it. */
export const SHARED_INVITE_CODE = 'X5MPHP'
export const SHARED_BOOK_ID = 'f2ff5404-a824-466d-920e-052a6368fd1f'
export const ORIGINAL_COUPLE_BOOK_ID = 'e5913c24-8892-45e9-a134-1951e064ea12'

export function isOriginalBook(book: Pick<CoupleBook, 'id' | 'inviteCode'> | null | undefined): boolean {
  return Boolean(book) && (book!.id === SHARED_BOOK_ID || book!.inviteCode === SHARED_INVITE_CODE)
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

export function rebindPlacesToBook(places: Place[], bookId: string): Place[] {
  return places.map((place) => ({ ...place, bookId }))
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

export async function inspectInvite(inviteCode: string, deviceToken: string): Promise<InviteView> {
  const { data, error } = await cloud()
    .from('couple_books')
    .select('*')
    .eq('invite_code', inviteCode)
    .maybeSingle()
  if (error) throw error
  if (!data) throw new InviteNotFoundError()

  const book = toBook(data as BookRow)
  const members = await loadMembers(book.id)
  const taken = new Set(members.map((member) => member.role))
  return {
    book,
    members,
    profiles: parseProfiles(book.markerPack),
    mine: members.find((member) => member.deviceToken === deviceToken) ?? null,
    freeRoles: (['rabbit', 'dog'] as const).filter((role) => !taken.has(role)),
  }
}

/**
 * Sits this phone in a seat. An empty seat is simply taken; an occupied one
 * is handed over (a new phone, or cleared browser data).
 */
export async function claimSeat(input: {
  bookId: string
  role: Role
  deviceToken: string
}): Promise<Member> {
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
  const supabase = cloud()
  const { book, member } = input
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
export async function pushPlaces(bookId: string, places: Place[]): Promise<void> {
  if (places.length === 0) return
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
export async function pushProfiles(bookId: string, mine: StoredProfiles): Promise<string> {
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
  if (typeof navigator !== 'undefined' && !navigator.onLine) return { status: 'offline' }

  let [book, member] = await Promise.all([loadBook(), loadMember()])
  if (!book || !member) return { status: 'no-book' }
  if (!getSupabase()) return { status: 'offline' }
  const supabase = cloud()

  const knownHard = (await getMeta<string>(META_KEYS.removalMode)) === 'hard'
    || parseProfiles(book.markerPack)?.hard === true
  const remotePlaces = await pullPlaces(book.id)
  // Show the cloud's places even when this phone cannot upload.
  const { places, dirty } = await mergeRemotePlaces(book.id, remotePlaces, { hardRemoval: knownHard })

  let partnerJoined: boolean | undefined
  const startedWith = book.markerPack
  try {
    try {
      await ensureSessionRemote({ book, member })
    } catch (error) {
      if (!isInviteCodeClash(error)) throw error
      // Another map already uses this code (one in a billion). Take a new one.
      book = { ...book, inviteCode: generateInviteCode() }
      await ensureSessionRemote({ book, member })
      const current = await loadBook()
      if (current?.id === book.id) await saveBook({ ...current, inviteCode: book.inviteCode })
    }
    await pushPlaces(book.id, dirty)

    const [{ data: bookData }, members] = await Promise.all([
      supabase.from('couple_books').select('*').eq('id', book.id).maybeSingle(),
      loadMembers(book.id),
    ])
    partnerJoined = members.some((other) => other.role !== member!.role)
    await setMeta(META_KEYS.partnerJoined, partnerJoined)

    let mine = parseProfiles(book.markerPack)
    const hardNow = (await getMeta<string>(META_KEYS.removalMode)) === 'hard'
    // Tell the other phone, through the map itself, that removals here are deletions.
    if (hardNow && !mine?.hard) mine = { ...(mine ?? { at: 0 }), hard: true }
    const theirsRaw = (bookData as BookRow | null)?.marker_pack ?? null
    const theirs = parseProfiles(theirsRaw)
    if (theirs?.hard && !hardNow) await setMeta(META_KEYS.removalMode, 'hard')
    const merged = mergeProfiles(mine, theirs)
    if (merged) {
      let markerPack = serializeProfiles(merged)
      // The cloud is missing something we know (or an old page version wiped it).
      if (markerPack !== (theirs ? serializeProfiles(theirs) : null)) {
        markerPack = await pushProfiles(book.id, merged)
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
  } catch {
    return { status: 'pulled', places, book, partnerJoined }
  }
  return { status: 'ok', places, book, partnerJoined }
}

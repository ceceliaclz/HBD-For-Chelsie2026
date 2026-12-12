import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { generateInviteCode } from '../domain/inviteCode'
import {
  parseProfiles,
  resolveProfiles,
  serializeProfiles,
  withProfile,
  type Profile,
  type Profiles,
} from '../domain/profiles'
import { WORD_MAX, type CoupleBook, type Member, type Place, type Role, type Visitor, type WordsByPlace } from '../domain/types'
import { livePlaces } from '../domain/wishes'
import { photoRefs, withPhotos } from '../domain/photos'
import type { CityHit } from '../geo/citySearch'
import { newId } from '../lib/id'
import { META_KEYS, placeKey } from '../storage/keys'
import {
  changePlace,
  getDeviceToken,
  getMeta,
  listPlaces,
  loadBook,
  loadMember,
  replaceAllPlaces,
  saveBook,
  saveSession,
  setMeta,
  upsertPlace,
  writePlace,
} from '../storage/localDb'
import {
  claimSeat,
  inspectInvite,
  isOriginalBook,
  pushProfiles,
  rebindPlacesToBook,
  runExclusive,
  swapSeats,
  syncNow,
  ORIGINAL_COUPLE_BOOK_ID,
  SHARED_INVITE_CODE,
  wordEditsKey,
  wordsKey,
  type InviteView,
} from '../sync/syncEngine'
import { queuePhotoRemoval, reclaimPhotoRefs } from '../sync/photoSync'

export interface BookSession {
  book: CoupleBook
  member: Member
}

/** `idle` until the first sync answers, so nothing claims "offline" on open. */
export type SyncStatus = 'idle' | 'synced' | 'offline' | 'failed'

export interface PlaceInput extends CityHit {
  placeType: Place['placeType']
}

/* ---------------------------------------------------------------- actions */

export async function createCoupleBook(profile: Profile): Promise<BookSession> {
  const now = new Date()
  const book: CoupleBook = {
    id: newId(),
    inviteCode: generateInviteCode(),
    markerPack: serializeProfiles(withProfile(null, 'rabbit', profile, now.getTime())),
    createdAt: now.toISOString(),
  }
  const member: Member = {
    id: newId(),
    bookId: book.id,
    role: 'rabbit',
    deviceToken: await getDeviceToken(),
    joinedAt: now.toISOString(),
  }

  // The map opens on this phone right away; the cloud catches up on the next sync.
  await saveSession(book, member)
  await setMeta(META_KEYS.partnerJoined, false)
  return { book, member }
}

/**
 * Sits this phone in `role` of the invited map and brings along whatever was
 * already saved here, so nothing a person lit up is ever left behind.
 */
export function enterInvitedBook(
  view: InviteView,
  role: Role,
  profile?: Profile,
): Promise<BookSession> {
  // Not while a sync of the previous map is still writing.
  return runExclusive(() => enterInvitedBookNow(view, role, profile))
}

async function enterInvitedBookNow(
  view: InviteView,
  role: Role,
  profile?: Profile,
): Promise<BookSession> {
  const [localBook, localMember, localPlaces] = await Promise.all([
    loadBook(),
    loadMember(),
    listPlaces(),
  ])
  const member = await claimSeat({
    bookId: view.book.id,
    inviteCode: view.book.inviteCode,
    role,
    deviceToken: await getDeviceToken(),
  })

  let book = view.book
  if (profile) {
    const stored = withProfile(view.profiles, role, profile)
    book = { ...book, markerPack: serializeProfiles(stored) }
    try {
      book = { ...book, markerPack: await pushProfiles(book.id, stored, member.deviceToken) }
    } catch {
      // Saved on this phone; the next sync writes the name to the cloud.
    }
  }

  const sameBook = localBook?.id === book.id
  const movedSeat = !sameBook && localMember !== null && localMember.role !== role
    && localBook?.id !== ORIGINAL_COUPLE_BOOK_ID
  const carried = rebindPlacesToBook(
    movedSeat ? swapSeats(localPlaces) : localPlaces,
    book.id,
  )
  await saveSession(book, member)
  await replaceAllPlaces(carried)
  await setMeta(META_KEYS.partnerJoined, view.members.some((other) => other.role !== role))
  return { book, member }
}

/** The first couple's old links: ?as=rabbit / ?as=dog open their shared map. */
export async function openSharedCoupleBook(role: Role): Promise<BookSession> {
  const view = await inspectInvite(SHARED_INVITE_CODE, await getDeviceToken())
  return enterInvitedBook(view, role)
}

/* ------------------------------------------------------------------ store */

function placesSignature(places: Place[]): string {
  return places
    .map((place) => `${place.id}|${place.updatedAt}|${place.status ?? ''}|${place.visitor}|${place.photos?.length ?? 0}`)
    .sort()
    .join('\n')
}

export interface RemoteNews {
  /** Places that arrived from the other phone since the last look. */
  places: Place[]
  at: number
}

export function useBookStore() {
  const [allPlaces, setAllPlaces] = useState<Place[]>([])
  const [book, setBook] = useState<CoupleBook | null>(null)
  const [member, setMember] = useState<Member | null>(null)
  const [ready, setReady] = useState(false)
  const [partnerJoined, setPartnerJoined] = useState(false)
  const [syncStatus, setSyncStatus] = useState<SyncStatus>('idle')
  const [news, setNews] = useState<RemoteNews | null>(null)
  /** True once this cloud carries photos to the other phone. */
  const [photosTravel, setPhotosTravel] = useState(false)
  const [words, setWords] = useState<WordsByPlace>({})
  const signatureRef = useRef('')
  const knownKeysRef = useRef<Set<string> | null>(null)
  const sessionRef = useRef<string | null>(null)
  /** After joining, the whole map arrives at once — that is not "news". */
  const quietRef = useRef(false)
  const syncTimer = useRef<number | undefined>(undefined)

  const showPlaces = useCallback((next: Place[], fromCloud = false) => {
    const signature = placesSignature(next)
    const live = livePlaces(next)
    if (fromCloud && quietRef.current) {
      quietRef.current = false
    } else if (fromCloud && knownKeysRef.current) {
      const fresh = live.filter((place) => !knownKeysRef.current!.has(placeKey(place)))
      if (fresh.length) setNews({ places: fresh, at: Date.now() })
    }
    knownKeysRef.current = new Set(live.map(placeKey))
    if (signature === signatureRef.current) return
    signatureRef.current = signature
    setAllPlaces(next)
  }, [])

  const reload = useCallback(async () => {
    showPlaces(await listPlaces())
  }, [showPlaces])

  useEffect(() => {
    let active = true
    void Promise.all([
      listPlaces(),
      loadBook(),
      loadMember(),
      getMeta<boolean>(META_KEYS.partnerJoined),
      getMeta<boolean>(META_KEYS.photosTravel),
    ]).then(([savedPlaces, savedBook, savedMember, savedPartner, savedTravel]) => {
      if (!active) return
      showPlaces(savedPlaces)
      setBook(savedBook)
      setMember(savedMember)
      // Unknown on an old install: assume yes rather than nag for an invite.
      setPartnerJoined(savedPartner ?? Boolean(savedBook))
      setPhotosTravel(savedTravel ?? false)
      if (savedBook) void getMeta<WordsByPlace>(wordsKey(savedBook.id)).then((saved) => { if (active && saved) setWords(saved) })
      sessionRef.current = savedBook?.id ?? null
      setReady(true)
    })
    return () => {
      active = false
    }
  }, [showPlaces])

  const sync = useCallback(async (): Promise<SyncStatus> => {
    const startedFor = sessionRef.current
    try {
      const result = await syncNow()
      if (sessionRef.current !== startedFor) return 'idle'
      // Read again rather than trust the merge's snapshot: the person may have
      // edited something while the network was busy, and their edit is newer.
      if (result.places) showPlaces(await listPlaces(), true)
      if (result.book) {
        setBook((current) => (
          current && current.id === result.book!.id && current.markerPack !== result.book!.markerPack
            ? { ...current, markerPack: result.book!.markerPack }
            : current
        ))
      }
      if (result.words) setWords(result.words)
      if (result.partnerJoined !== undefined) setPartnerJoined(result.partnerJoined)
      if (result.mode) {
        setPhotosTravel(result.mode === 'private')
        void setMeta(META_KEYS.photosTravel, result.mode === 'private')
      }
      if (result.status === 'no-book') return 'idle'
      const status: SyncStatus = result.status === 'ok' ? 'synced' : result.status === 'pulled' ? 'failed' : 'offline'
      setSyncStatus(status)
      if (result.morePhotos) window.setTimeout(() => { void syncRef.current() }, 200)
      return status
    } catch {
      if (sessionRef.current === startedFor) setSyncStatus('failed')
      return 'failed'
    }
  }, [showPlaces])

  const syncRef = useRef(sync)
  syncRef.current = sync

  /** Local change is already on screen; let the cloud know shortly after. */
  const syncSoon = useCallback(() => {
    window.clearTimeout(syncTimer.current)
    syncTimer.current = window.setTimeout(() => { void sync() }, 500)
  }, [sync])

  const hasSession = ready && book !== null && member !== null
  useEffect(() => {
    if (!hasSession) return
    void sync()
    const onFocus = () => { void sync() }
    const onVisible = () => {
      if (document.visibilityState === 'visible') void sync()
    }
    const intervalId = window.setInterval(() => {
      if (document.visibilityState === 'visible') void sync()
    }, 10_000)
    window.addEventListener('focus', onFocus)
    window.addEventListener('online', onFocus)
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      window.removeEventListener('focus', onFocus)
      window.removeEventListener('online', onFocus)
      document.removeEventListener('visibilitychange', onVisible)
      window.clearInterval(intervalId)
      window.clearTimeout(syncTimer.current)
    }
  }, [hasSession, sync, book?.id])

  const adopt = useCallback(async (session: BookSession) => {
    sessionRef.current = session.book.id
    knownKeysRef.current = null
    quietRef.current = true
    signatureRef.current = ''
    setSyncStatus('idle')
    setNews(null)
    setWords((await getMeta<WordsByPlace>(wordsKey(session.book.id))) ?? {})
    setBook(session.book)
    setMember(session.member)
    setPartnerJoined((await getMeta<boolean>(META_KEYS.partnerJoined)) ?? false)
    showPlaces(await listPlaces())
  }, [showPlaces])

  const createBook = useCallback(async (profile: Profile) => {
    const session = await createCoupleBook(profile)
    await adopt(session)
    return session
  }, [adopt])

  const enterInvite = useCallback(async (view: InviteView, role: Role, profile?: Profile) => {
    const session = await enterInvitedBook(view, role, profile)
    await adopt(session)
    return session
  }, [adopt])

  const openShared = useCallback(async (role: Role) => {
    const session = await openSharedCoupleBook(role)
    await adopt(session)
    return session
  }, [adopt])

  const addPlace = useCallback(async (
    hit: PlaceInput,
    visitor: Visitor,
    options: { visitedOn?: string; wish?: boolean; note?: string } = {},
  ): Promise<Place> => {
    const current = await loadBook()
    const note = options.note?.trim()
    const saved = await upsertPlace({
      id: newId(),
      bookId: current?.id ?? '',
      placeType: hit.placeType,
      // Prefer the Chinese label on the map when there is one.
      name: hit.nameZh ?? hit.name,
      countryCode: hit.countryCode,
      lat: hit.lat,
      lng: hit.lng,
      visitor,
      ...(options.wish ? { status: 'wish' as const } : {}),
      ...(note ? { wishNote: note } : {}),
      ...(!options.wish && options.visitedOn ? { visitedOn: options.visitedOn } : {}),
      updatedAt: new Date().toISOString(),
    })
    await reload()
    syncSoon()
    return saved
  }, [reload, syncSoon])

  /** Edits one place. Returns the place as it was, so the change can be undone. */
  const editPlace = useCallback(async (
    target: Place,
    change: (place: Place) => Place,
    options: { cloud?: boolean } = {},
  ): Promise<Place | null> => {
    let before: Place | null = null
    await changePlace(target, (current) => {
      before = current
      const next = change({ ...current })
      // Photos stay on this phone, so adding one is not news for the cloud.
      return options.cloud === false ? next : { ...next, updatedAt: new Date().toISOString() }
    })
    await reload()
    if (options.cloud !== false) syncSoon()
    return before
  }, [reload, syncSoon])

  /** Puts a place back exactly as it was (undo). */
  const restorePlace = useCallback(async (snapshot: Place, options: { cloud?: boolean } = {}) => {
    // Photos coming back with the undo keep their place in the cloud if it
    // has not heard of the removal yet; otherwise they go up again.
    const here = (await listPlaces()).find((place) => place.id === snapshot.id || placeKey(place) === placeKey(snapshot))
    const refs = await reclaimPhotoRefs(snapshot.bookId, photoRefs(snapshot), here ? photoRefs(here) : [])
    snapshot = withPhotos(snapshot, snapshot.photos ?? [], refs)
    // Photos added after the snapshot go away with the undo — in the cloud too.
    for (const ref of here ? photoRefs(here) : []) {
      if (ref && !refs.includes(ref)) await queuePhotoRemoval(snapshot.bookId, ref)
    }
    const restored = await changePlace(snapshot, (current) => ({
      ...snapshot,
      id: current.id,
      bookId: current.bookId,
      updatedAt: options.cloud === false ? current.updatedAt : new Date().toISOString(),
    }))
    if (!restored) {
      await writePlace(options.cloud === false
        ? snapshot
        : { ...snapshot, updatedAt: new Date().toISOString() })
    }
    await reload()
    // Photos are synced too, so even a photo-only undo is worth a sync.
    syncSoon()
  }, [reload, syncSoon])

  const addPhotos = useCallback(async (target: Place, urls: string[], visitedOn?: string | null) => {
    const before = await editPlace(target, (place) => ({
      ...withPhotos(place, [...(place.photos ?? []), ...urls], [...photoRefs(place), ...urls.map(() => '')]),
      // The photos know when you were there, so you do not have to type it.
      ...(visitedOn && !place.visitedOn ? { visitedOn } : {}),
    }), { cloud: Boolean(visitedOn) })
    syncSoon()
    return before
  }, [editPlace, syncSoon])

  const removePhoto = useCallback(async (target: Place, index: number) => {
    let removedRef = ''
    const before = await editPlace(target, (place) => {
      const refs = photoRefs(place)
      removedRef = refs[index] ?? ''
      return withPhotos(
        place,
        (place.photos ?? []).filter((_, at) => at !== index),
        refs.filter((_, at) => at !== index),
      )
    }, { cloud: false })
    if (before && removedRef) await queuePhotoRemoval(before.bookId, removedRef)
    syncSoon()
    return before
  }, [editPlace, syncSoon])

  /** Writes (or clears) my one line about a place. Shown at once, sent on the next sync. */
  const setWord = useCallback(async (target: Place, text: string) => {
    const [current, me] = await Promise.all([loadBook(), loadMember()])
    if (!current || !me) return
    const line = [...text.trim()].slice(0, WORD_MAX).join('')
    const edits = (await getMeta<Record<string, string>>(wordEditsKey(current.id))) ?? {}
    edits[target.id] = line
    await setMeta(wordEditsKey(current.id), edits)
    setWords((all) => {
      const entry = { ...(all[target.id] ?? {}) }
      if (line) entry[me.role] = line
      else delete entry[me.role]
      const next = { ...all, [target.id]: entry }
      void setMeta(wordsKey(current.id), next)
      return next
    })
    syncSoon()
  }, [syncSoon])

  const removePlace = useCallback((target: Place) => (
    editPlace(target, (place) => ({ ...place, status: 'removed' as const }))
  ), [editPlace])

  const updateProfile = useCallback(async (profile: Profile) => {
    const [current, me] = await Promise.all([loadBook(), loadMember()])
    if (!current || !me) return
    const stored = withProfile(parseProfiles(current.markerPack), me.role, profile)
    const next = { ...current, markerPack: serializeProfiles(stored) }
    await saveBook(next)
    setBook(next)
    syncSoon()
  }, [syncSoon])

  const places = useMemo(() => livePlaces(allPlaces), [allPlaces])
  const profiles: Profiles = useMemo(
    () => resolveProfiles(book, { original: isOriginalBook(book), me: member?.role }),
    [book, member?.role],
  )

  return {
    ready,
    book,
    member,
    places,
    profiles,
    partnerJoined,
    photosTravel,
    syncStatus,
    news,
    sync,
    createBook,
    enterInvite,
    openShared,
    addPlace,
    editPlace,
    restorePlace,
    removePlace,
    addPhotos,
    removePhoto,
    words,
    setWord,
    updateProfile,
  }
}

export type BookStore = ReturnType<typeof useBookStore>

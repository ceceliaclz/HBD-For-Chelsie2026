import type { CoupleBook, Role, Visitor } from './types'

export interface Profile {
  name: string
  emoji: string
}

export type Profiles = Record<Role, Profile>

export const AVATARS: Profile[] = [
  { emoji: '🐰', name: '兔兔' },
  { emoji: '🐤', name: '啾啾' },
  { emoji: '🐱', name: '咪咪' },
  { emoji: '🐶', name: '汪汪' },
  { emoji: '🐻', name: '熊熊' },
  { emoji: '🐼', name: '团团' },
  { emoji: '🦊', name: '狐狐' },
  { emoji: '🐧', name: '鹅鹅' },
  { emoji: '🐹', name: '仓仓' },
  { emoji: '🐨', name: '考拉' },
  { emoji: '🦦', name: '獭獭' },
  { emoji: '🐳', name: '鲸鲸' },
]

/** The map this site was first made for keeps its two names. */
export const ORIGINAL_PROFILES: Profiles = {
  rabbit: { name: '兔子', emoji: '🐰' },
  dog: { name: '啾啾', emoji: '🐤' },
}

/** Shown for a seat nobody has filled in yet. */
export const EMPTY_SEAT: Profile = { name: 'TA', emoji: '💌' }

export const NAME_MAX = 8

export function otherRole(role: Role): Role {
  return role === 'rabbit' ? 'dog' : 'rabbit'
}

export function cleanName(raw: string): string {
  return [...raw.replace(/\s+/g, ' ').trim()].slice(0, NAME_MAX).join('')
}

function validProfile(value: unknown): Profile | null {
  if (!Array.isArray(value)) return null
  const [name, emoji] = value as unknown[]
  if (typeof name !== 'string' || typeof emoji !== 'string') return null
  const cleaned = cleanName(name)
  if (!cleaned || !emoji || emoji.length > 16) return null
  return { name: cleaned, emoji }
}

export interface StoredProfiles {
  rabbit?: Profile
  dog?: Profile
  /** When each person last changed their own entry (ms). Newer wins, per person. */
  rabbitAt?: number
  dogAt?: number
  /** Newest change of any kind (ms). */
  at: number
  /** This cloud cannot store tombstones; both phones need to know. */
  hard?: boolean
}

/** `null` for the legacy marker styles ("stars" …) or anything unreadable. */
export function parseProfiles(markerPack: string | null | undefined): StoredProfiles | null {
  if (!markerPack || markerPack[0] !== '{') return null
  try {
    const raw = JSON.parse(markerPack) as { r?: unknown; d?: unknown; t?: unknown; rt?: unknown; dt?: unknown; h?: unknown }
    const rabbit = validProfile(raw.r)
    const dog = validProfile(raw.d)
    const hard = raw.h === 1
    if (!rabbit && !dog && !hard) return null
    const at = typeof raw.t === 'number' ? raw.t : 0
    return {
      ...(rabbit ? { rabbit, rabbitAt: typeof raw.rt === 'number' ? raw.rt : at } : {}),
      ...(dog ? { dog, dogAt: typeof raw.dt === 'number' ? raw.dt : at } : {}),
      at,
      ...(hard ? { hard } : {}),
    }
  } catch {
    return null
  }
}

export function serializeProfiles(stored: StoredProfiles): string {
  return JSON.stringify({
    v: 1,
    t: stored.at,
    ...(stored.rabbit ? { r: [stored.rabbit.name, stored.rabbit.emoji], rt: stored.rabbitAt ?? stored.at } : {}),
    ...(stored.dog ? { d: [stored.dog.name, stored.dog.emoji], dt: stored.dogAt ?? stored.at } : {}),
    ...(stored.hard ? { h: 1 } : {}),
  })
}

export function withProfile(
  stored: StoredProfiles | null,
  role: Role,
  profile: Profile,
  at = Date.now(),
): StoredProfiles {
  return {
    ...(stored ?? {}),
    [role]: { name: cleanName(profile.name) || profile.name, emoji: profile.emoji },
    [`${role}At`]: at,
    at: Math.max(at, stored?.at ?? 0),
  }
}

/** Two copies of the names become one: each person's newest entry is kept. */
export function mergeProfiles(a: StoredProfiles | null, b: StoredProfiles | null): StoredProfiles | null {
  if (!a || !b) return a ?? b
  const pick = (role: Role) => {
    const at = `${role}At` as const
    const fromA = a[role] ? a[at] ?? a.at : -1
    const fromB = b[role] ? b[at] ?? b.at : -1
    const source = fromA >= fromB ? a : b
    return source[role] ? { [role]: source[role], [at]: Math.max(fromA, fromB) } : {}
  }
  return {
    ...pick('rabbit'),
    ...pick('dog'),
    at: Math.max(a.at, b.at),
    ...(a.hard || b.hard ? { hard: true } : {}),
  }
}

export function resolveProfiles(
  book: Pick<CoupleBook, 'markerPack'> | null | undefined,
  options: { original?: boolean; me?: Role } = {},
): Profiles {
  const stored = parseProfiles(book?.markerPack)
  const fallback: Profiles = options.original
    ? { ...ORIGINAL_PROFILES }
    : { rabbit: EMPTY_SEAT, dog: EMPTY_SEAT }
  // A map made before names existed: I am never "TA" to myself.
  if (!options.original && options.me) {
    fallback[options.me] = options.me === 'rabbit' ? AVATARS[0]! : AVATARS[1]!
  }
  return {
    rabbit: stored?.rabbit ?? fallback.rabbit,
    dog: stored?.dog ?? fallback.dog,
  }
}

export function visitorName(profiles: Profiles, visitor: Visitor): string {
  return visitor === 'together' ? '一起' : profiles[visitor].name
}

export function visitorEmoji(profiles: Profiles, visitor: Visitor): string {
  return visitor === 'together' ? '💞' : profiles[visitor].emoji
}

/** First avatar the partner is not already using. */
export function suggestAvatar(taken?: string): Profile {
  return AVATARS.find((avatar) => avatar.emoji !== taken) ?? AVATARS[0]!
}

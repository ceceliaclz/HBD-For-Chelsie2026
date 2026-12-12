import { isValidInviteCode, normalizeInviteCode } from '../domain/inviteCode'

/** The link that opens this map on another phone. Works on static hosting. */
export function inviteLink(code: string): string {
  const url = new URL(import.meta.env.BASE_URL, window.location.origin)
  url.searchParams.set('join', code)
  return url.toString()
}

/** Accepts a pasted link, a pasted sentence containing one, or the bare code. */
export function codeFromText(text: string): string | null {
  const fromLink = /[?&]join=([A-Za-z0-9]{6})/.exec(text) ?? /\/join\/([A-Za-z0-9]{6})/.exec(text)
  const candidate = normalizeInviteCode(fromLink ? fromLink[1]! : text)
  return isValidInviteCode(candidate) ? candidate : null
}

export interface EntryIntent {
  joinCode: string | null
}

export function readEntryIntent(location: Pick<Location, 'search' | 'pathname'>): EntryIntent {
  const params = new URLSearchParams(location.search)
  const join = params.get('join') ?? /\/join\/([A-Za-z0-9]{6})\/?$/.exec(location.pathname)?.[1] ?? ''
  const code = normalizeInviteCode(join)
  return {
    // The first couple's ?as=rabbit / ?as=dog shortcuts are retired: a map is
    // only ever entered with its own invite link, or from the phone it lives on.
    joinCode: isValidInviteCode(code) ? code : null,
  }
}

/** Drop ?join= from the address bar once it has been handled. */
export function clearJoinFromUrl(): void {
  const url = new URL(window.location.href)
  if (!url.searchParams.has('join')) return
  url.searchParams.delete('join')
  window.history.replaceState(null, '', url.toString())
}

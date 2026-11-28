import { useCallback, useEffect, useState } from 'react'
import {
  otherRole,
  resolveProfiles,
  suggestAvatar,
  type Profile,
} from '../domain/profiles'
import type { Role } from '../domain/types'
import { getDeviceToken } from '../storage/localDb'
import {
  InviteNotFoundError,
  inspectInvite,
  isOriginalBook,
  type InviteView,
} from '../sync/syncEngine'
import { Collapse } from '../ui/Collapse'
import { AvatarPicker, finishedProfile } from './AvatarPicker'

type Phase =
  | { kind: 'loading' }
  | { kind: 'missing' }
  | { kind: 'offline' }
  | { kind: 'ready'; view: InviteView }

export function JoinView({
  code,
  localPlaceCount,
  hasOwnMap,
  onEnter,
  onCancel,
}: {
  code: string
  /** Places already saved on this phone; they come along. */
  localPlaceCount: number
  hasOwnMap: boolean
  onEnter: (view: InviteView, role: Role, profile?: Profile) => Promise<unknown>
  onCancel: () => void
}) {
  const [phase, setPhase] = useState<Phase>({ kind: 'loading' })
  const [profile, setProfile] = useState<Profile | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const enter = useCallback(async (view: InviteView, role: Role, chosen?: Profile) => {
    setBusy(true)
    setError('')
    try {
      await onEnter(view, role, chosen)
    } catch {
      setError('网络好像在打盹，再试一次？')
      setBusy(false)
    }
  }, [onEnter])

  const load = useCallback(async () => {
    setPhase({ kind: 'loading' })
    try {
      const view = await inspectInvite(code, await getDeviceToken())
      // This phone already has a seat here: nothing to ask, just open it.
      if (view.mine) {
        setPhase({ kind: 'ready', view })
        void enter(view, view.mine.role)
        return
      }
      setPhase({ kind: 'ready', view })
    } catch (reason) {
      setPhase({ kind: reason instanceof InviteNotFoundError ? 'missing' : 'offline' })
    }
  }, [code, enter])

  useEffect(() => {
    void load()
  }, [load])

  if (phase.kind === 'loading' || (phase.kind === 'ready' && phase.view.mine)) {
    return (
      <main className="page page--center" aria-busy="true">
        <Collapse open={Boolean(error)}>
          <p className="form-error" role="alert">{error}</p>
          <button type="button" className="btn btn--primary" onClick={() => void load()}>再试一次</button>
        </Collapse>
        {!error && <p className="loading-line">正在找这张地图…</p>}
      </main>
    )
  }

  if (phase.kind === 'missing' || phase.kind === 'offline') {
    return (
      <main className="page page--center">
        <section className="page__panel page__panel--narrow">
          <p className="page__art" aria-hidden="true">{phase.kind === 'missing' ? '🍃' : '💤'}</p>
          <h1 className="page__title page__title--small">
            {phase.kind === 'missing' ? '这个邀请好像失效了' : '地图暂时打不开'}
          </h1>
          <p className="page__intro">
            {phase.kind === 'missing' ? '找 TA 要个新链接吧。' : '网络好像在打盹。'}
          </p>
          {phase.kind === 'offline' && (
            <button type="button" className="btn btn--primary btn--block" onClick={() => void load()}>再试一次</button>
          )}
          <button type="button" className="btn btn--quiet btn--block" onClick={onCancel}>
            {hasOwnMap ? '回到我的地图' : '自己先开一张地图'}
          </button>
        </section>
      </main>
    )
  }

  const { view } = phase
  const names = resolveProfiles(view.book, { original: isOriginalBook(view.book) })

  if (view.freeRoles.length === 0) {
    return (
      <main className="page page--center">
        <section className="page__panel page__panel--narrow">
          <p className="eyebrow">SAME MAP, TWO HEARTS</p>
          <h1 className="page__title page__title--small">这张地图已经有两个人啦，<br />你是哪一位？</h1>
          <p className="page__intro">换了手机或浏览器时，在这里认领回自己。</p>
          <div className="seat-choices">
            {(['rabbit', 'dog'] as const).map((role) => (
              <button
                key={role}
                type="button"
                className="seat"
                data-visitor={role}
                disabled={busy}
                onClick={() => void enter(view, role)}
              >
                <span className="seat__emoji" aria-hidden="true">{names[role].emoji}</span>
                <span>我是 {names[role].name}</span>
              </button>
            ))}
          </div>
          {localPlaceCount > 0 && (
            <p className="page__note">你在这台设备上点亮的 {localPlaceCount} 个地方也会一起带过去。</p>
          )}
          <Collapse open={Boolean(error)}>
            <p className="form-error" role="alert">{error}</p>
          </Collapse>
          <button type="button" className="btn btn--quiet btn--block" disabled={busy} onClick={onCancel}>
            都不是，{hasOwnMap ? '回到我的地图' : '我自己开一张'}
          </button>
        </section>
      </main>
    )
  }

  const role: Role = view.freeRoles.includes('dog') && view.members.some((m) => m.role === 'rabbit')
    ? 'dog'
    : view.freeRoles[0]!
  const hostRole = otherRole(role)
  const hasHost = view.members.some((m) => m.role === hostRole)
  const host = names[hostRole]
  const chosen = profile ?? suggestAvatar(hasHost ? host.emoji : undefined)

  return (
    <main className="page">
      <section className="page__panel">
        {hasHost && (
          <div className="hero" aria-hidden="true">
            <span className="hero__pin hero__pin--a">{host.emoji}</span>
            <svg className="hero__path" viewBox="0 0 200 60" fill="none">
              <path d="M14 44 C 60 4, 140 4, 186 44" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeDasharray="0.1 9" />
            </svg>
            <span className="hero__heart">♥</span>
            <span className="hero__pin hero__pin--b">{chosen.emoji}</span>
          </div>
        )}
        <p className="eyebrow">SAME MAP, TWO HEARTS</p>
        {hasHost ? (
          <h1 className="page__title page__title--small">
            {host.name} 邀请你<br />一起点亮地图
          </h1>
        ) : (
          <h1 className="page__title page__title--small">加入这张地图</h1>
        )}
        <p className="page__intro">挑一只代表你的小动物。</p>

        <AvatarPicker
          value={chosen}
          onChange={setProfile}
          taken={hasHost ? host.emoji : undefined}
          disabled={busy}
        />

        {localPlaceCount > 0 && (
          <p className="page__note">你已点亮的 {localPlaceCount} 个地方也会一起带过来。</p>
        )}
        <Collapse open={Boolean(error)}>
          <p className="form-error" role="alert">{error}</p>
        </Collapse>
        <button
          type="button"
          className="btn btn--primary btn--block btn--big"
          disabled={busy}
          onClick={() => void enter(view, role, finishedProfile(chosen))}
        >
          {busy ? '正在汇合…' : '加入'}
        </button>
        <button type="button" className="btn btn--quiet btn--block" disabled={busy} onClick={onCancel}>
          {hasOwnMap ? '先不加入，回到我的地图' : '先不加入，自己开一张'}
        </button>
      </section>
    </main>
  )
}

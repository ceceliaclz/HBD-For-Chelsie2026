import { useEffect, useState } from 'react'
import { otherRole, type Profile, type Profiles } from '../domain/profiles'
import type { CoupleBook, Member } from '../domain/types'
import type { SyncStatus } from '../state/bookStore'
import { inviteLink } from '../lib/invite'
import { Sheet } from '../ui/Sheet'
import { AvatarPicker, finishedProfile } from './AvatarPicker'
import { IconShare } from './icons'

export function SettingsSheet({
  open,
  book,
  member,
  profiles,
  partnerJoined,
  photosTravel,
  syncStatus,
  inviting,
  onClose,
  onProfile,
  onInvite,
  onCopyLink,
}: {
  open: boolean
  book: CoupleBook
  member: Member
  profiles: Profiles
  partnerJoined: boolean
  photosTravel: boolean
  syncStatus: SyncStatus
  inviting: boolean
  onClose: () => void
  onProfile: (profile: Profile) => void
  onInvite: () => void
  onCopyLink: () => void
}) {
  const mine = profiles[member.role]
  const partner = profiles[otherRole(member.role)]
  const [draft, setDraft] = useState<Profile>(mine)

  useEffect(() => {
    if (open) setDraft(mine)
    // Only when the sheet opens: typing must not be reset by a background sync.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])

  function commit(next: Profile) {
    const finished = finishedProfile(next)
    if (finished.name !== mine.name || finished.emoji !== mine.emoji) onProfile(finished)
  }

  return (
    <Sheet
      open={open}
      onClose={() => {
        commit(draft)
        onClose()
      }}
      eyebrow="我们的地图"
      title="设置"
    >
      <div className="form">
        <section className="card">
          <h3 className="card__title">
            <span className="card__avatar" data-visitor={member.role} aria-hidden="true">{draft.emoji}</span>
            你在地图上的样子
          </h3>
          <div onBlur={(event) => {
            if (!event.currentTarget.contains(event.relatedTarget)) commit(draft)
          }}>
            <AvatarPicker
              value={draft}
              taken={partnerJoined ? partner.emoji : undefined}
              onChange={(next) => {
                setDraft(next)
                // A new animal shows on the map at once; a name waits until typing ends.
                if (next.emoji !== draft.emoji) commit(next)
              }}
            />
          </div>
        </section>

        <section className="card">
          {partnerJoined ? (
            <>
              <h3 className="card__title">
                <span className="card__avatar" data-visitor={otherRole(member.role)} aria-hidden="true">{partner.emoji}</span>
                {partner.name} 已经在地图上了
              </h3>
              <p className="card__text">换手机时，打开这条链接就能找回你们的地图。</p>
              <button type="button" className="btn btn--soft btn--block" onClick={onCopyLink}>
                复制地图链接
              </button>
            </>
          ) : (
            <>
              <h3 className="card__title">
                <span className="card__avatar" aria-hidden="true">💌</span>
                TA 还没来
              </h3>
              <p className="card__text">把链接发给 TA，打开就能一起点亮同一张地图。</p>
              <button type="button" className="btn btn--primary btn--block" disabled={inviting} onClick={onInvite}>
                <IconShare size={18} />
                {inviting ? '正在准备链接…' : '邀请 TA'}
              </button>
            </>
          )}
          {(syncStatus === 'synced' || partnerJoined) && (
            <p className="card__link" aria-label="地图链接">{inviteLink(book.inviteCode)}</p>
          )}
        </section>

        <p className="form__foot">
          {syncStatus === 'offline'
            ? '离线中 · 先存在这台设备上，联网后自动同步'
            : syncStatus === 'failed'
              ? '暂时没连上云端，稍后自动再试'
              : photosTravel
                ? '地点、日期和照片都会自动同步给 TA'
                : '地点和日期会自动同步给 TA · 照片只存在各自的设备上'}
        </p>
      </div>
    </Sheet>
  )
}

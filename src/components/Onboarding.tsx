import { useState } from 'react'
import { AVATARS, type Profile } from '../domain/profiles'
import { codeFromText } from '../lib/invite'
import { Collapse } from '../ui/Collapse'
import { AvatarPicker, finishedProfile } from './AvatarPicker'

export function Onboarding({
  onCreate,
  onJoinCode,
}: {
  onCreate: (profile: Profile) => Promise<unknown>
  onJoinCode: (code: string) => void
}) {
  const [profile, setProfile] = useState<Profile>(AVATARS[0]!)
  const [creating, setCreating] = useState(false)
  const [error, setError] = useState('')
  const [joining, setJoining] = useState(false)
  const [pasted, setPasted] = useState('')

  async function create() {
    setCreating(true)
    setError('')
    try {
      await onCreate(finishedProfile(profile))
    } catch {
      setError('地图没铺开，再试一次？')
      setCreating(false)
    }
  }

  const typedEnough = pasted.trim().length >= 6
  const pastedCode = codeFromText(pasted)

  return (
    <main className="page">
      <section className="page__panel">
        <div className="hero" aria-hidden="true">
          <span className="hero__pin hero__pin--a">{profile.emoji}</span>
          <svg className="hero__path" viewBox="0 0 200 60" fill="none">
            <path d="M14 44 C 60 4, 140 4, 186 44" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeDasharray="0.1 9" />
          </svg>
          <span className="hero__heart">♥</span>
          <span className="hero__pin hero__pin--b">💌</span>
        </div>
        <p className="eyebrow">COUPLE TRAVEL ATLAS</p>
        <h1 className="page__title">把我们去过的地方，<br />画成一张地图。</h1>
        <p className="page__intro">每一次出发，都在我们的小世界里点亮一处。<br />先挑一只代表你的小动物吧。</p>

        <AvatarPicker value={profile} onChange={setProfile} disabled={creating} />

        <Collapse open={Boolean(error)}>
          <p className="form-error" role="alert">{error}</p>
        </Collapse>
        <button type="button" className="btn btn--primary btn--block btn--big" disabled={creating} onClick={() => void create()}>
          {creating ? '正在铺开地图…' : '开始点亮'}
        </button>

        <button
          type="button"
          className="btn btn--quiet btn--block"
          aria-expanded={joining}
          onClick={() => setJoining((on) => !on)}
        >
          TA 已经有地图了？用邀请链接加入
        </button>
        <Collapse open={joining}>
          <label className="form__group">
            <span className="form__label">把 TA 发来的链接或 6 位邀请码贴在这里</span>
            <input
              className="field"
              type="text"
              value={pasted}
              autoCapitalize="characters"
              autoCorrect="off"
              spellCheck={false}
              placeholder="粘贴链接"
              onChange={(event) => {
                const text = event.target.value
                setPasted(text)
                // A recognisable link or code is all we need — go straight in.
                const code = codeFromText(text)
                if (code) onJoinCode(code)
              }}
            />
          </label>
          <Collapse open={typedEnough && !pastedCode}>
            <p className="form-error" role="alert">没认出邀请码，让 TA 再发一次链接吧</p>
          </Collapse>
        </Collapse>
      </section>
    </main>
  )
}

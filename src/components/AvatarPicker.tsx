import { AVATARS, cleanName, type Profile } from '../domain/profiles'

/**
 * Pick a little animal; its name comes along and can be changed. Nothing has
 * to be typed to continue.
 */
export function AvatarPicker({
  value,
  onChange,
  taken,
  disabled = false,
}: {
  value: Profile
  onChange: (profile: Profile) => void
  /** The other person's avatar — shown as theirs, not selectable. */
  taken?: string
  disabled?: boolean
}) {
  const nameIsDefault = AVATARS.some((avatar) => avatar.name === value.name) || value.name === ''
  return (
    <fieldset className="avatar-picker" disabled={disabled}>
      <legend className="visually-hidden">挑一只代表你的小动物</legend>
      <div className="avatar-picker__grid" role="radiogroup" aria-label="头像">
        {AVATARS.map((avatar) => {
          const isTaken = avatar.emoji === taken
          return (
            <button
              key={avatar.emoji}
              type="button"
              role="radio"
              aria-checked={value.emoji === avatar.emoji}
              aria-label={isTaken ? `${avatar.name}（TA 在用）` : avatar.name}
              disabled={isTaken}
              className="avatar"
              onClick={() => onChange({
                emoji: avatar.emoji,
                // Keep a name the person typed; follow the animal otherwise.
                name: nameIsDefault ? avatar.name : value.name,
              })}
            >
              <span aria-hidden="true">{avatar.emoji}</span>
            </button>
          )
        })}
      </div>
      <label className="form__group">
        <span className="form__label">你的名字</span>
        <input
          className="field"
          type="text"
          value={value.name}
          autoComplete="nickname"
          placeholder={AVATARS.find((avatar) => avatar.emoji === value.emoji)?.name ?? '昵称'}
          onChange={(event) => onChange({ ...value, name: event.target.value })}
        />
      </label>
    </fieldset>
  )
}

/** An empty name falls back to the animal's own. */
export function finishedProfile(profile: Profile): Profile {
  // Trimmed here rather than while typing, so pinyin input is never cut off.
  const name = cleanName(profile.name)
  return {
    emoji: profile.emoji,
    name: name || (AVATARS.find((avatar) => avatar.emoji === profile.emoji)?.name ?? '我'),
  }
}

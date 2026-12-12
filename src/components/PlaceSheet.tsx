import { useState } from 'react'
import type { Profiles } from '../domain/profiles'
import { WORD_MAX, type Place, type PlaceWords, type Role, type Visitor } from '../domain/types'
import { otherRole } from '../domain/profiles'
import { isWish } from '../domain/wishes'
import { placeLabel } from '../geo/placeLabel'
import { localToday } from '../lib/dates'
import { Collapse } from '../ui/Collapse'
import { Segmented } from '../ui/Segmented'
import { Sheet } from '../ui/Sheet'
import { IconClose, IconPlus } from './icons'
import { visitorOptions } from './visitorOptions'

export interface PlaceSheetProps {
  open: boolean
  place: Place | null
  countryName?: string
  profiles: Profiles
  myRole: Role
  /** Photos reach the other phone (true) or stay on this one (false). */
  photosTravel: boolean
  /** The line each person left here. */
  words?: PlaceWords
  onWord: (text: string) => void
  onClose: () => void
  onVisitor: (visitor: Visitor) => void
  onVisitedOn: (visitedOn: string) => void
  onNote: (note: string) => void
  onAddPhotos: (files: File[]) => void
  onRemovePhoto: (index: number) => void
  onMakeVisited: () => void
  onRemove: () => void
}

export function PlaceSheet({
  open,
  place,
  countryName,
  profiles,
  myRole,
  photosTravel,
  words,
  onWord,
  onClose,
  onVisitor,
  onVisitedOn,
  onNote,
  onAddPhotos,
  onRemovePhoto,
  onMakeVisited,
  onRemove,
}: PlaceSheetProps) {
  const [noteDraft, setNoteDraft] = useState<{ id: string; text: string } | null>(null)
  const [wordDraft, setWordDraft] = useState<{ id: string; text: string } | null>(null)
  if (!place) return null
  const wish = isWish(place)
  const photos = place.photos ?? []
  const note = noteDraft?.id === place.id ? noteDraft.text : place.wishNote ?? ''
  const myWord = wordDraft?.id === place.id ? wordDraft.text : words?.[myRole] ?? ''
  const theirRole = otherRole(myRole)
  const theirWord = words?.[theirRole] ?? ''
  const commitWord = () => {
    if (wordDraft && wordDraft.id === place.id && wordDraft.text.trim() !== (words?.[myRole] ?? '')) onWord(wordDraft.text)
    setWordDraft(null)
  }

  return (
    <Sheet
      open={open}
      onClose={onClose}
      eyebrow={wish ? '想去的地方' : countryName || '点亮的地方'}
      title={placeLabel(place)}
      className="place-sheet"
    >
      <div className="form">
        <section className="says" aria-label="想说的话">
          <label className="say say--mine" data-visitor={myRole}>
            <span className="say__face" aria-hidden="true">{profiles[myRole].emoji}</span>
            <span className="visually-hidden">{profiles[myRole].name} 想说的话</span>
            <input
              type="text"
              value={myWord}
              maxLength={WORD_MAX}
              placeholder="想对这里说点什么…"
              enterKeyHint="done"
              onChange={(event) => setWordDraft({ id: place.id, text: event.target.value })}
              onBlur={commitWord}
              onKeyDown={(event) => {
                if (event.key === 'Enter') event.currentTarget.blur()
              }}
            />
          </label>
          <p className={`say say--theirs${theirWord ? '' : ' is-empty'}`} data-visitor={theirRole}>
            <span className="say__text">{theirWord || `${profiles[theirRole].name} 还没写`}</span>
            <span className="say__face" aria-hidden="true">{profiles[theirRole].emoji}</span>
          </p>
        </section>

        <div className="form__group">
          <span className="form__label">{wish ? '谁想去' : '谁去过'}</span>
          <Segmented
            label={wish ? '谁想去' : '谁去过'}
            value={place.visitor}
            onChange={onVisitor}
            options={visitorOptions(profiles, myRole)}
          />
        </div>

        <div className="swap">
          <Collapse open={wish}>
            <label className="form__group">
              <span className="form__label">为什么想去</span>
              <input
                className="field"
                type="text"
                value={note}
                maxLength={80}
                placeholder="一句话就好"
                onChange={(event) => setNoteDraft({ id: place.id, text: event.target.value })}
                onBlur={() => {
                  if (noteDraft && noteDraft.id === place.id && noteDraft.text.trim() !== (place.wishNote ?? '')) {
                    onNote(noteDraft.text.trim())
                  }
                  setNoteDraft(null)
                }}
              />
            </label>
            <button type="button" className="btn btn--primary btn--block" onClick={onMakeVisited}>
              我们去过了
            </button>
          </Collapse>

          <Collapse open={!wish}>
            {place.wishNote?.trim() && (
              <p className="place-sheet__note">“{place.wishNote.trim()}”</p>
            )}
            <label className="form__group">
              <span className="form__label">哪天去的</span>
              <input
                className="field"
                type="date"
                value={place.visitedOn ?? ''}
                max={localToday()}
                onChange={(event) => onVisitedOn(event.target.value)}
              />
            </label>
            <div className="form__group">
              <span className="form__label">
                照片{photos.length > 0 ? ` · ${photos.length} 张` : ''}
                <small>{photosTravel ? 'TA 也能看到' : '只存在这台设备上'}</small>
              </span>
              <div className="photos">
                <label className="photos__add btn-like">
                  <IconPlus size={22} />
                  <span>{photos.length ? '再加几张' : '添加照片'}</span>
                  <input
                    type="file"
                    accept="image/*"
                    multiple
                    className="visually-hidden"
                    onChange={(event) => {
                      const files = [...(event.target.files ?? [])]
                      event.target.value = ''
                      if (files.length) onAddPhotos(files)
                    }}
                  />
                </label>
                {photos.map((photo, index) => (
                  <figure key={`${photos.length - index}-${photo.slice(-32)}`} className="photos__item">
                    <img src={photo} alt={`${place.name} 的第 ${index + 1} 张照片`} loading="lazy" decoding="async" />
                    <button
                      type="button"
                      className="photos__remove"
                      aria-label={`移除第 ${index + 1} 张照片`}
                      onClick={() => onRemovePhoto(index)}
                    >
                      <IconClose size={14} />
                    </button>
                  </figure>
                ))}
              </div>
            </div>
          </Collapse>
        </div>

        {!wish && (
          <button type="button" className="btn btn--primary btn--block place-sheet__done" onClick={onClose}>
            {photos.length ? '传好啦' : '好啦'}
          </button>
        )}
        <button type="button" className="btn btn--quiet btn--block place-sheet__remove" onClick={onRemove}>
          {wish ? '从心愿单移除' : '从地图上移除'}
        </button>
      </div>
    </Sheet>
  )
}

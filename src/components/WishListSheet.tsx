import type { Profiles } from '../domain/profiles'
import { visitorEmoji } from '../domain/profiles'
import type { Place } from '../domain/types'
import { isWish, wishMark } from '../domain/wishes'
import { placeLabel } from '../geo/placeLabel'
import { Sheet } from '../ui/Sheet'
import { IconChevron, IconPlus } from './icons'

export function WishListSheet({
  open,
  places,
  profiles,
  onClose,
  onAdd,
  onOpen,
}: {
  open: boolean
  places: Place[]
  profiles: Profiles
  onClose: () => void
  onAdd: () => void
  onOpen: (place: Place) => void
}) {
  const wishes = places
    .filter(isWish)
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))

  return (
    <Sheet open={open} onClose={onClose} eyebrow="想去的地方" title="心愿单" className="classic">
      <div className="form">
        {wishes.length === 0 ? (
          <div className="empty">
            <span className="empty__art" aria-hidden="true">♡</span>
            <p>还没有想去的地方</p>
            <small>刷到心动的城市，就先放进来</small>
          </div>
        ) : (
          <div className="results results--tall">
            {wishes.map((place) => (
              <button type="button" key={place.id} className="result" onClick={() => onOpen(place)}>
                <span className="result__avatar" data-visitor={place.visitor} aria-hidden="true">
                  {visitorEmoji(profiles, place.visitor)}
                </span>
                <span className="result__text">
                  <strong>{placeLabel(place)}</strong>
                  <small>
                    {wishMark(place)}
                    {place.wishNote?.trim() ? ` · ${place.wishNote.trim()}` : ''}
                  </small>
                </span>
                <span className="result__chevron" aria-hidden="true"><IconChevron size={18} /></span>
              </button>
            ))}
          </div>
        )}
        <button type="button" className="btn btn--primary btn--block" onClick={onAdd}>
          <IconPlus size={18} />
          添加想去的地方
        </button>
      </div>
    </Sheet>
  )
}

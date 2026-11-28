import { visitorEmoji, visitorName, type Profiles } from '../domain/profiles'
import type { Role, Visitor } from '../domain/types'
import type { SegmentedOption } from '../ui/Segmented'

/** Together first, then me, then the other person — the same order everywhere. */
export function visitorOrder(myRole: Role): Visitor[] {
  return ['together', myRole, myRole === 'rabbit' ? 'dog' : 'rabbit']
}

export function visitorOptions(profiles: Profiles, myRole: Role): Array<SegmentedOption<Visitor>> {
  return visitorOrder(myRole).map((visitor) => ({
    value: visitor,
    tone: visitor,
    label: (
      <>
        <span className="segmented__emoji" aria-hidden="true">{visitorEmoji(profiles, visitor)}</span>
        <span className="segmented__text">{visitorName(profiles, visitor)}</span>
      </>
    ),
  }))
}

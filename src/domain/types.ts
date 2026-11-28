/** The two seats of a map. The names are historical: they are seat A and seat B. */
export type Role = 'rabbit' | 'dog'

export type Visitor = 'rabbit' | 'dog' | 'together'

/** `removed` is a tombstone so a deleted place stays deleted on the other phone. */
export type PlaceStatus = 'visited' | 'wish' | 'removed'

export type PlaceFilter = Visitor | 'all' | 'wish'

export interface CoupleBook {
  id: string
  inviteCode: string
  /**
   * Legacy column. It used to hold a marker style ("stars"); it now carries
   * the two people's names and avatars (see domain/profiles.ts).
   */
  markerPack: string
  createdAt: string
}

export interface Member {
  id: string
  bookId: string
  role: Role
  deviceToken: string
  joinedAt: string
}

export interface Place {
  id: string
  bookId: string
  placeType: 'country' | 'city'
  name: string
  countryCode: string
  lat: number
  lng: number
  visitor: Visitor
  /** Missing means already visited. Wishes do not fill the map or count as progress. */
  status?: PlaceStatus
  /** One line about why this place is a wish. Kept after it becomes a visit. */
  wishNote?: string
  visitedOn?: string
  /** Local photo data URLs. Not synced. */
  photos?: string[]
  updatedAt: string
}

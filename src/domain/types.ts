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
  /**
   * Photos. Normally data URLs kept on this phone so the map works offline;
   * a photo that has just arrived from the other phone is its web address
   * until the offline copy has been fetched.
   */
  photos?: string[]
  /**
   * For each photo, its id in the cloud — or '' while it has not been
   * uploaded yet. Same length and order as `photos`.
   */
  photoRefs?: string[]
  updatedAt: string
}

/** One line from each of the two people about a place. */
export interface PlaceWords {
  rabbit?: string
  dog?: string
}

export type WordsByPlace = Record<string, PlaceWords>

export const WORD_MAX = 80

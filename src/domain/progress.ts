import type { Place } from './types'
import { isVisited } from './wishes'
import countriesGeoJson from '../../public/geo/countries-110m.json'

/** The five inhabited continents, as on the Olympic rings. */
export type ContinentKey = 'asia' | 'europe' | 'africa' | 'americas' | 'oceania'

export const CONTINENTS: Array<{ key: ContinentKey; name: string; emoji: string; total: number }> = [
  { key: 'asia', name: '亚洲', emoji: '🐼', total: 48 },
  { key: 'europe', name: '欧洲', emoji: '🏰', total: 44 },
  { key: 'africa', name: '非洲', emoji: '🦒', total: 54 },
  { key: 'americas', name: '美洲', emoji: '🗽', total: 35 },
  { key: 'oceania', name: '大洋洲', emoji: '🐨', total: 14 },
]

/** Every country there is to light: the UN's members and its two observers. */
export const COUNTRY_TOTAL = 195

/** City goals: each one reached makes the next appear. */
const CITY_GOALS = [5, 10, 20, 30, 50, 80, 100, 150, 200, 300, 500]

const ATLAS_NAMES: Record<string, ContinentKey> = {
  Asia: 'asia',
  Europe: 'europe',
  Africa: 'africa',
  'North America': 'americas',
  'South America': 'americas',
  Oceania: 'oceania',
}

/** Small places the coarse atlas has no shape for. */
const SMALL: Record<ContinentKey, string> = {
  asia: 'SG HK MO BH MV TW PS',
  europe: 'MT MC SM VA AD LI GI FO JE GG IM XK',
  africa: 'MU SC CV KM ST RE',
  americas: 'BB AG DM GD KN LC VC AW CW BM KY VG VI GP MQ PR TC AI MS SX BQ GF',
  oceania: 'FJ WS TO TV KI NR PW FM MH GU PF NC CK NU AS MP',
}

const continentByCode = new Map<string, ContinentKey>()
for (const feature of (countriesGeoJson as unknown as { features: Array<{ properties: Record<string, unknown> }> }).features) {
  const props = feature.properties
  let code = String(props.ISO_A2 ?? '').trim().toUpperCase()
  if (code === '-99') code = String(props.ISO_A2_EH ?? '').trim().toUpperCase()
  const continent = ATLAS_NAMES[String(props.CONTINENT ?? '')]
  if (code && code !== '-99' && continent) continentByCode.set(code, continent)
}
for (const [continent, codes] of Object.entries(SMALL) as Array<[ContinentKey, string]>) {
  for (const code of codes.split(' ')) if (!continentByCode.has(code)) continentByCode.set(code, continent)
}
// Russia spans two; the atlas files it under Europe, as most lists do.

export function continentOf(countryCode: string): ContinentKey | null {
  return continentByCode.get(countryCode.trim().toUpperCase()) ?? null
}

export interface Progress {
  continents: Array<{ key: ContinentKey; name: string; emoji: string; total: number; countries: string[] }>
  continentCount: number
  /** Country codes, in the order they were first lit. */
  countries: string[]
  cities: Place[]
  /** The goal being worked toward, and the one before it. */
  cityGoal: number
  cityFrom: number
}

export function computeProgress(places: Place[]): Progress {
  const visited = places
    .filter(isVisited)
    .sort((a, b) => (a.visitedOn ?? a.updatedAt).localeCompare(b.visitedOn ?? b.updatedAt))
  const countries: string[] = []
  for (const place of visited) {
    const code = place.countryCode.trim().toUpperCase()
    if (code && !countries.includes(code)) countries.push(code)
  }
  const continents = CONTINENTS.map((continent) => ({
    ...continent,
    countries: countries.filter((code) => continentOf(code) === continent.key),
  }))
  const cities = visited.filter((place) => place.placeType === 'city')
  const goalIndex = CITY_GOALS.findIndex((goal) => goal > cities.length)
  const cityGoal = goalIndex === -1 ? Math.ceil((cities.length + 1) / 100) * 100 : CITY_GOALS[goalIndex]!
  const cityFrom = goalIndex <= 0 ? (goalIndex === 0 ? 0 : CITY_GOALS[CITY_GOALS.length - 1]!) : CITY_GOALS[goalIndex - 1]!
  return {
    continents,
    continentCount: continents.filter((continent) => continent.countries.length > 0).length,
    countries,
    cities,
    cityGoal,
    cityFrom,
  }
}

/** What a newly lit place adds, for the little celebration. */
export function milestones(before: Place[], after: Place[], place: Place): { city: number; country: number | null; continent: string | null } {
  const was = computeProgress(before)
  const now = computeProgress(after)
  const code = place.countryCode.trim().toUpperCase()
  const key = continentOf(code)
  const continentWas = was.continents.find((continent) => continent.key === key)
  return {
    city: now.cities.length,
    country: was.countries.includes(code) ? null : now.countries.length,
    continent: key && continentWas && continentWas.countries.length === 0
      ? CONTINENTS.find((continent) => continent.key === key)!.name
      : null,
  }
}

export function flagOf(countryCode: string): string {
  const code = countryCode.trim().toUpperCase()
  if (!/^[A-Z]{2}$/.test(code)) return '🏳️'
  return String.fromCodePoint(...[...code].map((letter) => 0x1f1e6 + letter.charCodeAt(0) - 65))
}

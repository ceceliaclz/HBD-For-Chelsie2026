import citySeed from '../data/cities-seed.json'
import countriesGeoJson from '../../public/geo/countries-110m.json'
import { COUNTRY_ZH } from './countryNames'

export interface CityHit {
  name: string
  countryCode: string
  countryName: string
  lat: number
  lng: number
  nameZh?: string
  aliases?: string[]
}

interface SeedCity {
  name: string
  countryCode: string
  countryName: string
  lat: number
  lng: number
  nameZh?: string
  aliases?: string[]
}

interface CountryProperties {
  NAME?: string
  ADMIN?: string
  ISO_A2?: string
  ISO_A2_EH?: string
}

type Ring = number[][]

interface CountryGeoJson {
  features: Array<{
    properties: CountryProperties
    geometry:
      | { type: 'Polygon'; coordinates: Ring[] }
      | { type: 'MultiPolygon'; coordinates: Ring[][] }
  }>
}

const countryFeatures = (countriesGeoJson as unknown as CountryGeoJson).features
const countryProperties = countryFeatures

const COUNTRY_NAMES = Object.fromEntries(
  countryProperties.flatMap(({ properties }) => {
    const code = properties.ISO_A2 !== '-99'
      ? properties.ISO_A2
      : properties.ISO_A2_EH
    const name = properties.NAME ?? properties.ADMIN
    return code && name ? [[code, name]] : []
  }),
) as Record<string, string>

const COUNTRY_ENGLISH_ALIASES = Object.fromEntries(
  countryProperties.flatMap(({ properties }) => {
    const code = properties.ISO_A2 !== '-99'
      ? properties.ISO_A2
      : properties.ISO_A2_EH
    const aliases = [properties.NAME, properties.ADMIN].filter(
      (value): value is string => Boolean(value),
    )
    return code && aliases.length > 0 ? [[code, aliases]] : []
  }),
) as Record<string, string[]>

const cities: CityHit[] = (citySeed as SeedCity[]).map((city) => ({
  ...city,
  countryName: COUNTRY_NAMES[city.countryCode] ?? city.countryName,
}))

/** Extra Chinese (and common) country aliases for bilingual search. */
const COUNTRY_ALIASES: Record<string, string[]> = {
  AE: ['阿联酋', '阿拉伯联合酋长国'],
  AR: ['阿根廷'],
  AT: ['奥地利'],
  AU: ['澳大利亚', '澳洲'],
  BE: ['比利时'],
  BR: ['巴西'],
  CA: ['加拿大'],
  CH: ['瑞士'],
  CL: ['智利'],
  CN: ['中国', '国内'],
  CO: ['哥伦比亚'],
  CU: ['古巴'],
  CZ: ['捷克'],
  DE: ['德国'],
  DK: ['丹麦'],
  EG: ['埃及'],
  ES: ['西班牙'],
  ET: ['埃塞俄比亚'],
  FI: ['芬兰'],
  FJ: ['斐济'],
  FR: ['法国'],
  GB: ['英国', 'UK'],
  GH: ['加纳'],
  GR: ['希腊'],
  HK: ['香港'],
  HU: ['匈牙利'],
  ID: ['印度尼西亚', '印尼'],
  IE: ['爱尔兰'],
  IL: ['以色列'],
  IN: ['印度'],
  IS: ['冰岛'],
  IT: ['意大利'],
  JP: ['日本'],
  KE: ['肯尼亚'],
  KH: ['柬埔寨'],
  KR: ['韩国', '南韩'],
  LA: ['老挝'],
  LK: ['斯里兰卡'],
  MM: ['缅甸'],
  MO: ['澳门'],
  MV: ['马尔代夫'],
  MX: ['墨西哥'],
  MY: ['马来西亚'],
  NG: ['尼日利亚'],
  NL: ['荷兰'],
  NO: ['挪威'],
  NP: ['尼泊尔'],
  NZ: ['新西兰'],
  PE: ['秘鲁'],
  PH: ['菲律宾'],
  PL: ['波兰'],
  PT: ['葡萄牙'],
  QA: ['卡塔尔'],
  RU: ['俄罗斯'],
  SE: ['瑞典'],
  SG: ['新加坡'],
  TH: ['泰国'],
  TR: ['土耳其'],
  TW: ['台湾', '台灣'],
  TZ: ['坦桑尼亚', '坦桑'],
  US: ['美国', 'USA', '美利坚'],
  VN: ['越南'],
  ZA: ['南非'],
}

function normalize(value: string): string {
  return value
    .normalize('NFKD')
    .replace(/\p{Diacritic}/gu, '')
    .trim()
    .toLocaleLowerCase()
}

export function formatCityLabel(hit: Pick<CityHit, 'name' | 'nameZh'>): string {
  return hit.nameZh ? `${hit.nameZh} · ${hit.name}` : hit.name
}

/** The name to show for a country: Chinese when we have it. */
export function countryLabel(countryCode: string, fallback?: string): string {
  return COUNTRY_ZH[countryCode] ?? fallback ?? COUNTRY_NAMES[countryCode] ?? countryCode
}

// A few characters as written in Japan / Taiwan, folded to the mainland form,
// so 東京 and 东京 find each other.
const VARIANTS: Record<string, string> = {
  東: '东', 廣: '广', 広: '广', 島: '岛', 縣: '县', 區: '区', 灣: '湾', 臺: '台', 濱: '滨', 浜: '滨',
  岡: '冈', 戸: '户', 覇: '霸', 館: '馆', 沢: '泽', 澤: '泽', 長: '长', 児: '儿', 兒: '儿', 門: '门',
  關: '关', 関: '关', 國: '国', 際: '际', 蘭: '兰', 羅: '罗', 馬: '马', 爾: '尔', 亞: '亚', 華: '华',
  陽: '阳', 寧: '宁', 寶: '宝', 縄: '绳', 繩: '绳', 橋: '桥', 龍: '龙', 竜: '龙', 豐: '丰', 豊: '丰',
  蓮: '莲', 義: '义', 雲: '云', 淺: '浅', 浅: '浅', 橫: '横', 嶺: '岭', 慶: '庆', 漢: '汉', 鎮: '镇',
  園: '园', 樂: '乐', 楽: '乐', 業: '业', 萬: '万', 鳥: '鸟', 鹿: '鹿', 崎: '崎', 賀: '贺', 鐵: '铁',
}

function fold(value: string): string {
  let out = ''
  for (const char of normalize(value)) out += VARIANTS[char] ?? char
  return out
}

interface IndexedCity {
  hit: CityHit
  cityNames: string[]
  otherNames: string[]
}

let searchIndex: IndexedCity[] | null = null

/** Built once, on the first search, so typing never re-normalizes every city. */
function getSearchIndex(): IndexedCity[] {
  if (searchIndex) return searchIndex
  searchIndex = cities.map((hit) => ({
    hit,
    cityNames: [hit.name, hit.nameZh, ...(hit.aliases ?? [])]
      .filter((value): value is string => Boolean(value))
      .map(fold),
    otherNames: [
      hit.countryName,
      hit.countryCode,
      COUNTRY_ZH[hit.countryCode],
      ...(COUNTRY_ENGLISH_ALIASES[hit.countryCode] ?? []),
      ...(COUNTRY_ALIASES[hit.countryCode] ?? []),
    ].filter((value): value is string => Boolean(value)).map(fold),
  }))
  return searchIndex
}

export function searchCities(query: string, limit = 8): CityHit[] {
  const needle = fold(query)
  if (!needle || limit <= 0) return []

  const scored: Array<{ hit: CityHit; score: number }> = []
  for (const { hit, cityNames, otherNames } of getSearchIndex()) {
    const score = cityNames.some((value) => value === needle)
      ? -1
      : cityNames.some((value) => value.startsWith(needle))
        ? 0
        : cityNames.some((value) => value.includes(needle))
          ? 1
          : otherNames.some((value) => value.startsWith(needle))
            ? 2
            : otherNames.some((value) => value.includes(needle))
              ? 3
              : -2
    if (score !== -2) scored.push({ hit, score })
  }
  return scored
    .sort((a, b) => a.score - b.score
      // Within a tie, places with a Chinese name first: they are the well-known ones.
      || Number(Boolean(b.hit.nameZh)) - Number(Boolean(a.hit.nameZh))
      || a.hit.name.localeCompare(b.hit.name))
    .slice(0, limit)
    .map(({ hit }) => hit)
}

/** The seed's own entry for a saved place. */
export function findCity(name: string, countryCode: string): CityHit | undefined {
  const needle = fold(name)
  return getSearchIndex().find(({ hit, cityNames }) => (
    hit.countryCode === countryCode && cityNames.includes(needle)
  ))?.hit
}

export interface CountryHit {
  countryCode: string
  /** Chinese when we have it. */
  label: string
  englishName: string
  lat: number
  lng: number
}

let countryIndex: Array<{ hit: CountryHit; names: string[] }> | null = null

function getCountryIndex() {
  if (countryIndex) return countryIndex
  countryIndex = []
  const seen = new Set<string>()
  for (const { properties, geometry } of countryFeatures) {
    const code = properties.ISO_A2 !== '-99' ? properties.ISO_A2 : properties.ISO_A2_EH
    const english = properties.NAME ?? properties.ADMIN
    if (!code || !english || seen.has(code)) continue
    seen.add(code)
    // The pin goes in the middle of the biggest piece of land (not between
    // a mainland and its far-away islands).
    const rings = geometry.type === 'Polygon' ? [geometry.coordinates[0]!] : geometry.coordinates.map((polygon) => polygon[0]!)
    let best = rings[0]!
    let bestArea = -1
    for (const ring of rings) {
      let minX = 180, maxX = -180, minY = 90, maxY = -90
      for (const [x, y] of ring) {
        minX = Math.min(minX, x!); maxX = Math.max(maxX, x!)
        minY = Math.min(minY, y!); maxY = Math.max(maxY, y!)
      }
      const area = (maxX - minX) * (maxY - minY)
      if (area > bestArea) { bestArea = area; best = ring }
    }
    let x = 0
    let y = 0
    for (const point of best) { x += point[0]!; y += point[1]! }
    countryIndex.push({
      hit: {
        countryCode: code,
        label: countryLabel(code, english),
        englishName: english,
        lng: x / best.length,
        lat: y / best.length,
      },
      names: [english, properties.ADMIN, code, COUNTRY_ZH[code], ...(COUNTRY_ALIASES[code] ?? [])]
        .filter((value): value is string => Boolean(value))
        .map(fold),
    })
  }
  return countryIndex
}

/** Countries whose name starts with the query — "日本", "jap", "法". */
export function searchCountries(query: string, limit = 2): CountryHit[] {
  const needle = fold(query)
  if (!needle || limit <= 0) return []
  const ascii = /^[a-z]+$/.test(needle)
  if (ascii && needle.length < 3) return []
  return getCountryIndex()
    .map(({ hit, names }) => ({
      hit,
      score: names.some((name) => name === needle) ? 0 : names.some((name) => name.startsWith(needle)) ? 1 : 9,
    }))
    .filter(({ score }) => score < 9)
    .sort((a, b) => a.score - b.score)
    .slice(0, limit)
    .map(({ hit }) => hit)
}

/** Build the search index while the page is idle, so the first keystroke is instant. */
export function warmSearch(): void {
  const run = () => {
    getSearchIndex()
    getCountryIndex()
  }
  if (typeof window !== 'undefined' && 'requestIdleCallback' in window) {
    window.requestIdleCallback(run, { timeout: 4000 })
  } else {
    setTimeout(run, 1500)
  }
}

import { describe, expect, it } from 'vitest'
import {
  ORIGINAL_PROFILES,
  cleanName,
  parseProfiles,
  resolveProfiles,
  serializeProfiles,
  mergeProfiles,
  suggestAvatar,
  withProfile,
} from '../../src/domain/profiles'

describe('profiles', () => {
  it('treats the old marker styles as "no names yet"', () => {
    for (const legacy of ['stars', 'stamps', 'animals', '', null, undefined, '{broken']) {
      expect(parseProfiles(legacy)).toBeNull()
    }
  })

  it('round-trips both people through the legacy column', () => {
    const stored = withProfile(withProfile(null, 'rabbit', { name: '小满', emoji: '🐱' }, 5), 'dog', { name: '阿树', emoji: '🐻' }, 9)
    const parsed = parseProfiles(serializeProfiles(stored))
    expect(parsed).toEqual({ rabbit: { name: '小满', emoji: '🐱' }, rabbitAt: 5, dog: { name: '阿树', emoji: '🐻' }, dogAt: 9, at: 9 })
  })

  it('keeps 兔子 and 啾啾 on the first couple\'s map until they choose otherwise', () => {
    expect(resolveProfiles({ markerPack: 'stars' }, { original: true })).toEqual(ORIGINAL_PROFILES)
    const renamed = serializeProfiles(withProfile(null, 'rabbit', { name: '兔兔', emoji: '🐰' }))
    const resolved = resolveProfiles({ markerPack: renamed }, { original: true })
    expect(resolved.rabbit.name).toBe('兔兔')
    expect(resolved.dog).toEqual(ORIGINAL_PROFILES.dog)
  })

  it('shows TA for a seat nobody has taken on a new map', () => {
    const book = { markerPack: serializeProfiles(withProfile(null, 'rabbit', { name: '小满', emoji: '🐱' })) }
    expect(resolveProfiles(book).dog.name).toBe('TA')
  })

  it('merges two people renaming themselves at the same moment without losing either', () => {
    const start = withProfile(withProfile(null, 'rabbit', { name: '兔子', emoji: '🐰' }, 1), 'dog', { name: '啾啾', emoji: '🐤' }, 1)
    const onRabbitPhone = withProfile(start, 'rabbit', { name: '兔兔', emoji: '🐰' }, 10)
    const onDogPhone = withProfile(start, 'dog', { name: '小啾', emoji: '🐧' }, 11)
    for (const merged of [mergeProfiles(onRabbitPhone, onDogPhone)!, mergeProfiles(onDogPhone, onRabbitPhone)!]) {
      expect(merged.rabbit?.name).toBe('兔兔')
      expect(merged.dog).toEqual({ name: '小啾', emoji: '🐧' })
    }
  })

  it('trims names and keeps them short', () => {
    expect(cleanName('  小  满  ')).toBe('小 满')
    expect([...cleanName('一二三四五六七八九十')]).toHaveLength(8)
  })

  it('suggests an animal the other person is not using', () => {
    expect(suggestAvatar('🐰').emoji).not.toBe('🐰')
    expect(suggestAvatar().emoji).toBe('🐰')
  })
})

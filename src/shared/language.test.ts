import { describe, expect, it } from 'vitest'
import type { Track } from './contracts'
import { normalizeLanguageFields, preserveLanguageFields, sameLanguageRecording } from './language'

const track: Track = { id: 'a', source: 'vk', title: 'Title', artist: 'Artist', album: '', duration: 180, addedAt: 1, available: true, url: '' }

describe('language evidence normalization and recording identity', () => {
  it('accepts only evidence marked as lyrics and drops arbitrary raw text', () => {
    expect(normalizeLanguageFields({ language: 'en', languageSource: 'lyrics', lyrics: 'not persisted', languageConfidence: .9, languageEnglishShare: .8 })).toEqual({ language: 'en', languageSource: 'lyrics', languageConfidence: .9, languageEnglishShare: .8, languageCheckedAt: undefined, languageReason: undefined })
    expect(normalizeLanguageFields({ language: 'en', languageSource: 'metadata' })).toEqual({})
    expect(normalizeLanguageFields({ language: 'en' })).toEqual({})
  })
  it('rejects invalid ratios and non-fixed reason strings', () => {
    const value = normalizeLanguageFields({ language: 'ru', languageSource: 'lyrics', languageConfidence: 3, languageEnglishShare: NaN, languageCheckedAt: -1, languageReason: '<private url>' })
    expect(value.languageConfidence).toBeUndefined(); expect(value.languageEnglishShare).toBeUndefined(); expect(value.languageCheckedAt).toBeUndefined(); expect(value.languageReason).toBeUndefined()
  })
  it('keeps valid evidence when a sync refreshes only artwork or URL', () => {
    const annotated = { ...track, language: 'en' as const, languageSource: 'lyrics' as const, languageConfidence: .9, languageEnglishShare: .8 }
    expect(preserveLanguageFields(annotated, { ...track, artwork: 'https://example.test/cover', url: 'fresh' }).language).toBe('en')
  })
  it('invalidates evidence on recording metadata changes', () => {
    const annotated = { ...track, language: 'en' as const, languageSource: 'lyrics' as const, languageConfidence: .9, languageEnglishShare: .8 }
    for (const change of [{ title: 'Changed' }, { artist: 'Changed' }, { duration: 181 }, { version: 'live' }]) expect(preserveLanguageFields(annotated, { ...track, ...change }).language).toBeUndefined()
  })
  it('prefers a fresh authoritative unknown instead of retaining an old badge', () => {
    expect(preserveLanguageFields({ ...track, language: 'en', languageSource: 'lyrics' }, { ...track, language: 'unknown', languageSource: 'lyrics' }).language).toBe('unknown')
    expect(sameLanguageRecording(track, { ...track, id: 'other' })).toBe(false)
  })
})

import { describe, expect, it } from 'vitest'
import { filterTracksByVerifiedLanguage, verifiedTrackLanguage } from './language'

describe('verified language presentation', () => {
  it('shows only classifications with lyric provenance', () => {
    expect(verifiedTrackLanguage({ language: 'en', languageSource: 'lyrics', languageConfidence: .9, languageEnglishShare: .8 })).toBe('en')
    expect(verifiedTrackLanguage({ language: 'ru', languageSource: 'lyrics', languageConfidence: .9, languageEnglishShare: .2 })).toBe('ru')
    expect(verifiedTrackLanguage({ language: 'en' })).toBeNull()
    expect(verifiedTrackLanguage({ language: 'unknown', languageSource: 'lyrics' })).toBeNull()
  })

  it('filters a playlist by explicit analysis without guessing from title or artist', () => {
    const tracks = [
      { id: 'ru', language: 'ru' as const, languageSource: 'lyrics' as const, languageConfidence: .9, languageEnglishShare: .2 },
      { id: 'en', language: 'en' as const, languageSource: 'lyrics' as const, languageConfidence: .9, languageEnglishShare: .8 },
      { id: 'metadata', language: 'en' as const },
      { id: 'unknown', title: 'English Love Song', artist: 'Unknown', language: 'unknown' as const },
    ]
    expect(filterTracksByVerifiedLanguage(tracks, 'ru').map(track => track.id)).toEqual(['ru'])
    expect(filterTracksByVerifiedLanguage(tracks, 'en').map(track => track.id)).toEqual(['en'])
  })
})

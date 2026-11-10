import type { Track, TrackLanguage, TrackLanguageSource } from './contracts'

export type LanguageFields = Pick<Track, 'language' | 'languageConfidence' | 'languageEnglishShare' | 'languageSource' | 'languageCheckedAt' | 'languageReason'>

/** Renderer never infers language from title/artist or script. Rust supplies
 * analysis of verified lyrics; unknown labels remain deliberately unbadged. */
export function normalizeLanguageFields(value: unknown): LanguageFields {
  if (!value || typeof value !== 'object') return {}
  const item = value as Record<string, unknown>
  if (item.languageSource !== 'lyrics' || !['en', 'ru', 'unknown'].includes(String(item.language))) return {}
  const number = (value: unknown, min: number, max: number) => typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max ? value : undefined
  const language = item.language as TrackLanguage
  const confidence = number(item.languageConfidence, 0, 1)
  const share = number(item.languageEnglishShare, 0, 1)
  // Native analysis always emits these proof fields. Reject hand-edited or
  // stale metadata that could otherwise render a false language badge.
  if (language !== 'unknown' && (confidence == null || confidence <= 0 || share == null || (language === 'en' ? share < .5 : share >= .5))) return {}
  return {
    language,
    languageSource: 'lyrics',
    languageConfidence: confidence,
    languageEnglishShare: share,
    languageCheckedAt: number(item.languageCheckedAt, 0, Number.MAX_SAFE_INTEGER),
    languageReason: typeof item.languageReason === 'string' && /^[a-z_]{1,100}$/.test(item.languageReason) ? item.languageReason : undefined,
  }
}

/** A correction to recording metadata invalidates older language evidence. */
export function sameLanguageRecording(a: Pick<Track, 'id' | 'source' | 'title' | 'artist' | 'duration' | 'version'>, b: Pick<Track, 'id' | 'source' | 'title' | 'artist' | 'duration' | 'version'>): boolean {
  return a.id === b.id && a.source === b.source && a.title === b.title && a.artist === b.artist && a.duration === b.duration && (a.version || '') === (b.version || '')
}

export function preserveLanguageFields(previous: Track | undefined, incoming: Track): Track {
  const supplied = normalizeLanguageFields(incoming)
  if (supplied.languageSource) return { ...incoming, ...supplied }
  if (!previous || !sameLanguageRecording(previous, incoming)) return incoming
  const saved = normalizeLanguageFields(previous)
  return saved.languageSource ? { ...incoming, ...saved } : incoming
}

export function languageLabel(language: TrackLanguage | undefined): string {
  return language === 'en' ? 'ENG' : language === 'ru' ? 'РУ' : ''
}

export function verifiedTrackLanguage(track: { language?: TrackLanguage; languageSource?: TrackLanguageSource; languageConfidence?: number; languageEnglishShare?: number }): Exclude<TrackLanguage, 'unknown'> | null {
  if (track.languageSource !== 'lyrics' || (track.language !== 'ru' && track.language !== 'en')) return null
  if (!Number.isFinite(track.languageConfidence) || track.languageConfidence! <= 0 || !Number.isFinite(track.languageEnglishShare) || (track.language === 'en' ? track.languageEnglishShare! < .5 : track.languageEnglishShare! >= .5)) return null
  return track.language
}

export function filterTracksByVerifiedLanguage<T extends { language?: TrackLanguage; languageSource?: TrackLanguageSource }>(tracks: readonly T[], language: 'all' | Exclude<TrackLanguage, 'unknown'>): T[] {
  return language === 'all' ? [...tracks] : tracks.filter(track => verifiedTrackLanguage(track) === language)
}

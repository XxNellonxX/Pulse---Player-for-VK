import type { Track } from './shared/contracts'
import { languageLabel, verifiedTrackLanguage } from './shared/language'

/** A deliberately quiet marker: unknown and metadata-only classifications stay hidden. */
export function TrackLanguageBadge({ track }: { track: Pick<Track, 'language' | 'languageSource' | 'languageConfidence'> }) {
  const language = verifiedTrackLanguage(track)
  if (!language) return null
  const label = languageLabel(language)
  return <span className="track-language-badge" title={`Язык определён по тексту песни: ${language === 'ru' ? 'русский' : 'английский'}`} aria-label={`Язык: ${label}`}>{label}</span>
}

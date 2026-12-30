import { useEffect, useRef, useState } from 'react'
import { LoaderCircle, Mic2, RefreshCw, Share2, X } from 'lucide-react'
import type { Track } from './shared/contracts'
import { TrackArtwork } from './TrackArtwork'
import { SoundCloudTrackSource } from './SoundCloudSources'
import { TrackLanguageBadge } from './TrackLanguageBadge'
import { verifiedTrackLanguage } from './shared/language'
import { cleanLyricsText, lyricsProviderLabel } from './shared/lyrics'

export function TrackInfo({ track, onClose, onArtist, onShare, onLyrics, onSourceChanged, sourceLabel, onAnalyzeLanguage, languagePending, languageError }: { track: Track; onClose: () => void; onArtist: () => void; onShare?: () => void; onLyrics?: () => void; onSourceChanged?: () => void; sourceLabel?: string; onAnalyzeLanguage?: () => void; languagePending?: boolean; languageError?: string }) {
  const dialog = useRef<HTMLElement>(null)
  useEffect(() => {
    const element = dialog.current
    if (!element) return
    const trap = (event: KeyboardEvent) => {
      if (event.key !== 'Tab') return
      const buttons = [...element.querySelectorAll<HTMLElement>('button:not(:disabled), a[href], input:not(:disabled), [tabindex="0"]')]
      const first = buttons[0], last = buttons.at(-1)
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus() }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus() }
    }
    element.addEventListener('keydown', trap)
    return () => element.removeEventListener('keydown', trap)
  }, [])
  const language = verifiedTrackLanguage(track)
  const [lyrics, setLyrics] = useState<{ text?: string | null; synced?: string | null; source?: string; reason?: string | null } | null>(null)
  const [lyricsPending, setLyricsPending] = useState(false)
  const lyricsGeneration = useRef(0)
  useEffect(() => { lyricsGeneration.current += 1; setLyrics(null); setLyricsPending(false) }, [track.id, track.title, track.artist, track.duration])
  const loadLyrics = async () => {
    if (!window.desktop?.getTrackLyrics || lyricsPending) return
    const generation = lyricsGeneration.current
    setLyricsPending(true)
    try { const result = await window.desktop.getTrackLyrics(track.id); if (generation === lyricsGeneration.current) setLyrics(result) } catch { if (generation === lyricsGeneration.current) setLyrics({ reason: 'lyrics_unavailable' }) }
    finally { if (generation === lyricsGeneration.current) setLyricsPending(false) }
  }
  const languageDescription = language
    ? `${language === 'ru' ? 'Русский' : 'English'} по тексту песни${track.languageEnglishShare == null ? '' : `; английских слов: ${Math.round(track.languageEnglishShare * 100)}%`}`
    : track.languageReason === 'instrumental' ? 'Инструментальная композиция — язык не назначен.'
      : track.languageReason === 'too_short' ? 'Текста недостаточно для надёжной отметки.'
        : track.languageSource === 'lyrics' ? 'Подтверждённого текста на русском или английском пока нет. Отметка не назначена.'
          : 'Язык появится после проверки текста песни. Название и исполнитель не используются для догадок.'
  return <div className="modal-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) onClose() }}><section ref={dialog} className="modal-card track-info-card" role="dialog" aria-modal="true" aria-labelledby="track-info-title"><div className="modal-header"><div><p className="eyebrow">ИНФОРМАЦИЯ О ТРЕКЕ</p><h2 id="track-info-title">{track.title} <TrackLanguageBadge track={track} /></h2></div><button autoFocus className="icon-button" onClick={onClose} aria-label="Закрыть информацию о треке"><X size={19} /></button></div><div className="track-info-main"><TrackArtwork track={track} className="track-info-art" /><dl><dt>Исполнитель</dt><dd><button className="artist-link" onClick={onArtist}>{track.artist}</button></dd>{track.album && track.album !== 'Без альбома' && <><dt>Альбом</dt><dd>{track.album}</dd></>}<dt>Длительность</dt><dd>{Math.floor(track.duration / 60)}:{Math.floor(track.duration % 60).toString().padStart(2, '0')}</dd>{language && <><dt>Язык</dt><dd>{language === 'ru' ? 'Русский' : 'English'} (по тексту песни)</dd></>}<dt>Источник</dt><dd>{sourceLabel || (track.source === 'vk' ? 'VK' : track.source === 'soundcloud' ? 'SoundCloud' : track.source === 'yandex' ? 'Яндекс Музыка' : 'Локальный файл')}</dd><dt>Доступность</dt><dd>{track.available ? 'Доступен' : track.source === 'vk' ? 'VK ограничил воспроизведение' : track.source === 'soundcloud' ? 'SoundCloud ограничил воспроизведение' : track.source === 'yandex' ? 'Яндекс Музыка ограничила воспроизведение' : 'Файл недоступен'}</dd></dl></div><p className="page-description">{track.source === 'vk' ? 'Данные получены из VK при последнем обновлении.' : track.source === 'soundcloud' ? 'Данные получены из публичного каталога SoundCloud.' : track.source === 'yandex' ? 'Данные получены из поиска Яндекс Музыки. Поток открывается через официальную сессию.' : 'Данные прочитаны из файла.'}</p>{track.version && <p className="page-description">Версия: {track.version}</p>}<div className="track-language-status"><div><strong>Язык текста</strong><p role="status">{languagePending ? 'Проверяем текст песни…' : languageError || languageDescription}</p></div>{onAnalyzeLanguage && <button className="secondary-button" disabled={languagePending} onClick={onAnalyzeLanguage}>{languagePending ? <LoaderCircle size={14} className="spin" /> : <RefreshCw size={14} />}{languagePending ? 'Проверка…' : track.languageSource ? 'Проверить снова' : 'Определить язык'}</button>}</div><div className="track-lyrics-status"><div><strong>Текст песни</strong><p>{lyrics?.text ? `Источник: ${lyricsProviderLabel(lyrics.source)}` : lyrics?.reason ? 'Текст не найден или не совпал с записью.' : 'Текст загружается по запросу и кэшируется локально до 7 дней.'}</p></div><button className="secondary-button" onClick={loadLyrics} disabled={lyricsPending}>{lyricsPending ? <LoaderCircle size={14} className="spin" /> : <RefreshCw size={14} />}{lyricsPending ? 'Загрузка…' : lyrics?.text ? 'Обновить текст' : 'Показать текст'}</button></div>{lyrics?.text && <pre className="track-lyrics-text">{cleanLyricsText(lyrics.text)}</pre>}{track.source === 'vk' && <SoundCloudTrackSource track={track} onChanged={onSourceChanged} />}<div className="modal-actions">{onShare && <button className="secondary-button" onClick={onShare}><Share2 size={16} /> Поделиться</button>}<button className="secondary-button" onClick={onArtist}><Mic2 size={16} /> Открыть исполнителя</button><button className="primary-button" onClick={onClose}>Готово</button></div></section></div>
}

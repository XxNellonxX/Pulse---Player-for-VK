import { useEffect, useState } from 'react'
import { Music2, RefreshCw, SkipForward, X } from 'lucide-react'
import type { Track } from './shared/contracts'
import './SkipFeedback.css'

/** The automatic skip is deliberately quiet. Replacements require an explicit choice. */
export function SkipFeedback({ enabled, currentId, onSelect }: { enabled: boolean; currentId: string; onSelect: (track: Track, failedTrackId?: string) => void }) {
  const [notice, setNotice] = useState(''), [query, setQuery] = useState(''), [results, setResults] = useState<Track[]>([]), [busy, setBusy] = useState(false), [message, setMessage] = useState(''), [failedTrackId, setFailedTrackId] = useState('')
  useEffect(() => {
    const update = (event: Event) => {
      const detail = (event as CustomEvent<string | { message: string; query?: string; trackId?: string }>).detail
      setNotice((typeof detail === 'string' ? detail : detail?.message) || 'Трек не загружается.')
      setQuery(typeof detail === 'string' ? '' : detail?.query || '')
      setFailedTrackId(typeof detail === 'string' ? '' : detail?.trackId || '')
      setResults([]); setMessage('')
    }
    window.addEventListener('pulse:playback-skip', update)
    return () => window.removeEventListener('pulse:playback-skip', update)
  }, [])
  if (!enabled || !notice) return null
  const find = async () => {
    const q=query.trim(); if(!q) return
    setBusy(true); setMessage(''); setResults([])
    try {
      const tracks=await window.desktop?.searchSoundCloudEditions?.(q)
      if (!tracks) { setMessage('Поиск SoundCloud доступен в desktop-версии.'); return }
      setResults(tracks.slice(0,4))
      if (!tracks.length) setMessage('Других версий не нашлось. Можно открыть поиск на SoundCloud.')
    } catch { setResults([]); setMessage('Поиск SoundCloud сейчас недоступен.') } finally { setBusy(false) }
  }
  const play = async (track: Track, noticeText: string) => {
    setBusy(true); setMessage('Проверяем выбранную версию…')
    try {
      const saved = track.source === 'soundcloud' ? await window.desktop?.saveSoundCloudTrack?.(track.id) : track
      if (saved?.id) {
        setResults([]); setMessage('')
        onSelect({ ...saved, title: saved.title || track.title, artist: saved.artist || track.artist }, failedTrackId || undefined)
        // Keep a dismissed recovery card available for a late skip event.
        setNotice(current => current === noticeText ? '' : current)
      } else setMessage('Эта версия не сохранилась. Попробуйте другую.')
    } catch { setMessage('Не удалось открыть версию. Попробуйте ещё раз.') } finally { setBusy(false) }
  }
  return <aside className="skip-feedback" aria-label="Пропущенный трек">
    <header><span><SkipForward size={15}/></span><div><strong>Дальше по очереди</strong><small>{notice}</small></div><button aria-label="Скрыть уведомление о пропуске" onClick={()=>{setNotice('');setResults([]);setMessage('');setFailedTrackId('')}}><X size={15}/></button></header>
    {currentId && <p>Следующий уже играет. Другую версию можно найти отдельно.</p>}
    <form onSubmit={e=>{e.preventDefault();void find()}}><Music2 size={15}/><input aria-label="Название пропущенного трека" placeholder="Название и исполнитель" value={query} onChange={e=>setQuery(e.target.value)}/><button disabled={busy||!query.trim()} aria-label="Найти другую версию"><RefreshCw size={15}/></button></form>
    {results.length>0 && <div className="skip-feedback-results">{results.map((track,index)=><button key={track.id} disabled={busy||!track.available} onClick={()=>void play(track,notice)}><span><strong>{track.title}</strong><small>{track.artist}{track.duration>0?` · ${Math.floor(track.duration/60)}:${Math.round(track.duration%60).toString().padStart(2,'0')}`:''}</small></span><span>{index===0?'Попробовать':'Выбрать'}</span></button>)}</div>}
    {message && <p role="status">{message}</p>}
    <button className="skip-feedback-link" onClick={()=>{const q=query.trim(); if(q) void window.desktop?.openExternal?.(`https://soundcloud.com/search/sounds?q=${encodeURIComponent(q)}`)}}>Открыть поиск на SoundCloud</button>
  </aside>
}

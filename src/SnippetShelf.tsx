import { useMemo, useState } from 'react'
import { ArrowRight, Check, ChevronRight, CircleAlert, LoaderCircle, Pause, Play, Plus, Radio, Sparkles } from 'lucide-react'
import type { Track } from './shared/contracts'
import type { ArtistViewProps } from './shared/artists'
import { TrackArtwork } from './TrackArtwork'

const time = (seconds: number) => `${Math.floor(seconds / 60)}:${Math.floor(seconds % 60).toString().padStart(2, '0')}`
const plural = (count: number) => count % 10 === 1 && count % 100 !== 11 ? 'трек' : count % 10 >= 2 && count % 10 <= 4 && (count % 100 < 12 || count % 100 > 14) ? 'трека' : 'треков'

type Props = Pick<ArtistViewProps, 'currentId' | 'playing' | 'onPlay' | 'onAdd' | 'onSnippet' | 'onNavigate'> & {
  tracks: Track[]; pending: string | null; snippetPending: string | null; snippetError: string; saved: (track: Track) => boolean; members: Set<string>; addedTrackIds?: Set<string>; onClipRequest: (track: Track) => void
  openArtist: (artist: NonNullable<Track['artistRefs']>[number]) => void
  refresh: () => void; refreshing: boolean
}

/** VK supplies the recordings and the clip boundaries. The page only arranges
 * those real rows; an unavailable preview is reported by the same request. */
export function SnippetShelf({ tracks, currentId, playing, pending, snippetPending, snippetError, saved, members, addedTrackIds, onPlay, onAdd, onSnippet, onClipRequest, onNavigate, openArtist, refresh, refreshing }: Props) {
  const [visible, setVisible] = useState(12)
  const [round, setRound] = useState(0)
  const [shelf, setShelf] = useState<'all' | 'unheard'>('all')
  const isSaved = (track: Track) => members.has(track.id) || addedTrackIds?.has(track.id) === true
  const ordered = useMemo(() => {
    const source = shelf === 'unheard' ? tracks.filter(track => !isSaved(track)) : tracks
    if (!round) return source
    // A new sequence for the listener. Each recording and its original ID stay intact.
    const next = [...source]
    for (let i = next.length - 1; i > 0; i--) { const j = (i * 7919 + round * 97) % (i + 1); [next[i], next[j]] = [next[j], next[i]] }
    return next
  }, [tracks, round, shelf, members])
  const first = ordered[0]
  const artists = useMemo(() => {
    const unique = new Map<string, NonNullable<Track['artistRefs']>[number]>()
    tracks.forEach(track => track.artistRefs?.forEach(ref => unique.set(ref.id, ref)))
    return [...unique.values()].slice(0, 12)
  }, [tracks])
  const openTrackArtist = (track: Track) => { const ref = track.artistRefs?.[0]; onNavigate(ref ? { action: 'artist', artistId: ref.id.replace(/^sc-/, ''), provider: ref.provider || 'vk' } : { action: 'resolve', query: track.artist, provider: track.source === 'soundcloud' ? 'soundcloud' : 'vk' }) }
  return <>
    <header className="snippet-hero">
      <div className="snippet-hero-art">{first ? <TrackArtwork track={first} /> : <Radio size={64} strokeWidth={.85} />}<span className="snippet-hero-seal" aria-hidden="true"><i /><i /><i /></span></div>
      <div className="snippet-hero-copy"><span className="snippet-kicker"><Sparkles size={14} />Открыть для себя</span><h1>Сниппеты</h1><p>Короткие фрагменты из подборки VK. Послушайте начало, сохраните трек или сразу включите полную версию.</p><div className="snippet-hero-meta"><span>{tracks.length ? `${tracks.length} ${plural(tracks.length)} в подборке` : 'Новая музыка'}</span>{first && <span>{first.artist}</span>}</div><div className="snippet-hero-actions">{first && <button className="snippet-hero-play" disabled={Boolean(snippetPending)} onClick={() => onClipRequest(first)}>{snippetPending === first.id ? <LoaderCircle className="spin" size={20} /> : <Play size={20} fill="currentColor" />} Слушать фрагмент</button>}<button className="snippet-hero-next" disabled={Boolean(snippetPending) || !first} onClick={() => first && onClipRequest(ordered[1] || first)}><Radio size={17} />Другой фрагмент</button></div></div>
      <div className="snippet-hero-orbit" aria-hidden="true"><i /><i /><i /><i /></div>
    </header>
    {snippetError && <div className="snippet-error" role="alert"><CircleAlert size={18} /><span>{snippetError}</span></div>}
    {artists.length > 1 && <section className="snippet-artists" aria-label="Исполнители из сниппетов"><span className="snippet-section-label">В этой подборке</span><div className="snippet-artists-row">{artists.map(item => <button key={item.id} onClick={() => openArtist(item)}><span aria-hidden="true">{item.name.slice(0, 1)}</span>{item.name}<ChevronRight size={13} /></button>)}</div></section>}
    <section className="snippet-shelf" aria-labelledby="snippet-shelf-title"><header className="snippet-shelf-heading"><div><span className="snippet-section-label">Подборка VK</span><h2 id="snippet-shelf-title">Услышать первым</h2></div><div className="snippet-shelf-tools"><div className="snippet-shelf-filter" role="group" aria-label="Фильтр подборки"><button aria-pressed={shelf === 'all'} onClick={() => { setShelf('all'); setVisible(12) }}>Все фрагменты</button><button aria-pressed={shelf === 'unheard'} onClick={() => { setShelf('unheard'); setVisible(12) }}>Ещё не в моей музыке</button></div><button className="snippet-order" disabled={!tracks.length} onClick={() => { setRound(value => value + 1); setVisible(12); refresh() }}>{refreshing ? <LoaderCircle size={14} className="spin" /> : <Sparkles size={14} />}Другой порядок</button></div></header>
      {ordered.length ? <><div className="snippet-rail">{ordered.slice(0, visible).map((track, index) => { const active = currentId === track.id && playing, loading = snippetPending === track.id; return <article className={`snippet-tile ${currentId === track.id ? 'is-active' : ''}`} key={track.id}>
        <button className="snippet-tile-cover" disabled={Boolean(snippetPending)} aria-label={`${active ? 'Пауза' : 'Сниппет'}: ${track.title}`} onClick={() => active ? onPlay(track, ordered) : onClipRequest(track)}><TrackArtwork track={track} /><span className="snippet-tile-number">{String(index + 1).padStart(2, '0')}</span><span className="snippet-tile-play">{loading ? <LoaderCircle className="spin" /> : active ? <Pause fill="currentColor" /> : <Play fill="currentColor" />}</span><span className="snippet-tile-fade" aria-hidden="true" /></button>
        <div className="snippet-tile-copy"><button onClick={() => openTrackArtist(track)}>{track.title}</button><span>{track.artist}</span></div><div className="snippet-tile-footer"><span>{active ? 'Играет фрагмент' : 'Фрагмент VK'}</span><button className="snippet-full" onClick={() => onPlay(track, ordered, true)}>Полный трек<ArrowRight size={13} /></button><button className={`snippet-save ${isSaved(track) ? 'is-saved' : ''}`} disabled={Boolean(pending) || isSaved(track)} aria-label={isSaved(track) ? `Трек ${track.title} в вашей музыке VK` : `Добавить ${track.title} в VK`} title={isSaved(track) ? 'В вашей музыке VK' : 'Добавить в мою музыку VK'} onClick={() => void onAdd(track)}>{pending === track.id ? <LoaderCircle size={16} className="spin" /> : isSaved(track) ? <Check size={16} /> : <Plus size={16} />}</button></div>
      </article> })}</div>{ordered.length > visible && <button className="snippet-show-more" onClick={() => setVisible(count => count + 12)}>Показать ещё <span>{Math.min(12, ordered.length - visible)}</span></button>}</> : <div className="snippet-shelf-empty"><Radio size={32} strokeWidth={1.1} /><strong>{tracks.length ? 'Все фрагменты уже в вашей музыке' : 'VK пока не подобрал сниппеты'}</strong><p>{tracks.length ? 'Здесь остались только треки, которых ещё нет в вашей музыке.' : 'Попробуйте обновить подборку позже. Уже сохранённая музыка остаётся в библиотеке.'}</p>{tracks.length > 0 && <button onClick={() => setShelf('all')}>Показать все фрагменты</button>}</div>}
    </section>
  </>
}

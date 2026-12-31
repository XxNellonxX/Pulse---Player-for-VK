import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import {
  Archive, ArrowLeft, Bookmark, Check, Clock, Flower2, History, Leaf, Moon, Pause, Pin, Play, Plus,
  RefreshCw, Search, Snowflake, Sparkles, Sun, Sunrise, Sunset, Waves, X, Zap,
} from 'lucide-react'
import type { PersistedState, Track } from './shared/contracts'
import { useTasteProfiles, type MoodProfiles } from './moodProfile'
import { canAttemptPlayback, isOwnLibraryTrack } from './shuffle'
import { TrackArtwork } from './TrackArtwork'
import { TrackRow } from './TrackRow'
import {
  buildCapsules, isCapsulePinned, readVibePins, saveVibePins, similarTracks, toggleCapsulePin,
  type VibeCapsule, type VibeCapsuleKind, type VibeIcon, type VibeMatch, type VibeReason, type VibeTone,
} from './vibe'
import './VibeView.css'

const CAPSULE_ICONS: Record<VibeIcon, typeof Sun> = {
  sunrise: Sunrise, sun: Sun, sunset: Sunset, moon: Moon, winter: Snowflake, spring: Flower2, summer: Sun,
  autumn: Leaf, bolt: Zap, calm: Waves, dark: Moon, repeat: History, archive: Archive, fresh: Sparkles, pin: Bookmark,
}

const TONES: Record<VibeTone, { hex: string; rgb: string }> = {
  dawn: { hex: '#f4a261', rgb: '244, 162, 97' }, day: { hex: '#f0cf65', rgb: '240, 207, 101' }, dusk: { hex: '#ef7f9f', rgb: '239, 127, 159' },
  night: { hex: '#8794ff', rgb: '135, 148, 255' }, winter: { hex: '#7fc8ff', rgb: '127, 200, 255' }, spring: { hex: '#7dde9c', rgb: '125, 222, 156' },
  summer: { hex: '#ffd166', rgb: '255, 209, 102' }, autumn: { hex: '#e59a61', rgb: '229, 154, 97' }, energy: { hex: '#ff7d6e', rgb: '255, 125, 110' },
  calm: { hex: '#72d8d0', rgb: '114, 216, 208' }, dark: { hex: '#a48bff', rgb: '164, 139, 255' }, repeat: { hex: '#62c8ff', rgb: '98, 200, 255' },
  forgotten: { hex: '#b7a0ff', rgb: '183, 160, 255' }, fresh: { hex: '#8fe389', rgb: '143, 227, 137' }, pin: { hex: '#f4c454', rgb: '244, 196, 84' },
}

const KIND_LABELS: Record<VibeCapsuleKind, string> = {
  moment: 'КАПСУЛА МОМЕНТА', season: 'КАПСУЛА СЕЗОНА', energy: 'ЗАМЕР ЗВУЧАНИЯ', repeat: 'ИЗ ИСТОРИИ',
  forgotten: 'ИЗ БИБЛИОТЕКИ', fresh: 'НОВОЕ В БИБЛИОТЕКЕ', pinned: 'ЗАКРЕПЛЕНО ВАМИ',
}

const REASON_LABELS: Record<VibeReason, string> = {
  mood: 'Похоже по настроению', genre: 'Тот же жанр', artist: 'Тот же исполнитель', year: 'Рядом по времени',
  liked: 'Уже в любимых', close: 'Рядом по звучанию', library: 'Из вашей библиотеки',
}

type Props = {
  state: PersistedState
  moods: MoodProfiles
  playing: boolean
  currentId: string | null
  addedTrackIds?: Set<string>
  connected: boolean
  onPlay: (track: Track, context: Track[], resume?: boolean, resetQueue?: string[]) => void
  onToggle: () => void
  onArtist: (track: Track) => void
  onQueue: (track: Track) => void
  onInfo: (track: Track) => void
  onShare?: (track: Track) => void
  onConnect: () => void
}

function trackCount(count: number): string {
  const mod10 = count % 10, mod100 = count % 100
  if (mod10 === 1 && mod100 !== 11) return count + ' трек'
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return count + ' трека'
  return count + ' треков'
}

function toneStyle(tone: VibeTone): CSSProperties {
  const color = TONES[tone] || TONES.pin
  return { '--vibe-tint': color.hex, '--vibe-rgb': color.rgb } as CSSProperties
}

/** A local discovery surface. Capsules are assembled from listening history,
 * time, season and measured sound. Nothing here uploads the listener's taste. */
export function VibeView(props: Props) {
  const { state, moods, playing, currentId, addedTrackIds, connected, onPlay, onToggle, onArtist, onQueue, onInfo, onShare, onConnect } = props
  const tastes = useTasteProfiles(state.tracks, moods)
  const [now, setNow] = useState(() => Date.now())
  const [seed, setSeed] = useState(1)
  // Capsules stay still while a track adds itself to history. A new visit or
  // «Пересобрать» takes a fresh history snapshot, so a playing list never
  // reshuffles under the listener's fingers.
  const [capsuleHistory, setCapsuleHistory] = useState(() => state.history)
  const [capsuleNow, setCapsuleNow] = useState(() => Date.now())
  const [pins, setPins] = useState(() => readVibePins())
  const [pinError, setPinError] = useState('')
  const [selectedId, setSelectedId] = useState('')
  const [query, setQuery] = useState('')
  const [seedIds, setSeedIds] = useState<string[]>([])
  const [matched, setMatched] = useState<VibeMatch[] | null>(null)
  const [matchSeed, setMatchSeed] = useState(1)
  const resultsRef = useRef<HTMLElement>(null)
  const pinOrdinal = useRef(0)

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 60_000)
    return () => window.clearInterval(timer)
  }, [])

  const ownedTracks = useMemo(() => [...new Map(state.tracks.filter(track => isOwnLibraryTrack(track) && canAttemptPlayback(track, state.settings)).map(track => [track.id, track])).values()], [state.tracks, state.settings])
  const trackById = useMemo(() => new Map(ownedTracks.map(track => [track.id, track])), [ownedTracks])
  const capsules = useMemo(() => buildCapsules({ tracks: ownedTracks, history: capsuleHistory, moods, tastes, pins, now: capsuleNow, seed }), [ownedTracks, capsuleHistory, moods, tastes, pins, capsuleNow, seed])
  const measuredCount = useMemo(() => ownedTracks.filter(track => (moods.get(track.id)?.confidence || 0) >= .35).length, [ownedTracks, moods])
  const selectedCapsule = capsules.find(capsule => capsule.id === selectedId) || capsules[0] || null
  const selectedTracks = useMemo(() => (selectedCapsule?.trackIds || []).map(id => trackById.get(id)).filter((track): track is Track => Boolean(track)), [selectedCapsule, trackById])
  const seedTracks = useMemo(() => seedIds.map(id => trackById.get(id)).filter((track): track is Track => Boolean(track)), [seedIds, trackById])
  const matchedTracks = useMemo(() => (matched || []).map(row => row.track), [matched])
  const selectedPinned = selectedCapsule ? isCapsulePinned(pins, selectedCapsule) : false
  const selectedIsCurrent = Boolean(currentId && selectedCapsule?.trackIds.includes(currentId))
  const matchedIsCurrent = Boolean(currentId && matchedTracks.some(track => track.id === currentId))
  const seedPhrase = seedTracks.length === 1 ? 'по вашему ориентиру' : seedTracks.length === 2 ? 'по двум ориентирам' : 'по трём ориентирам'

  const normalizedQuery = query.trim().toLowerCase().replace(/ё/g, 'е')
  const searchResults = useMemo(() => {
    if (!normalizedQuery) return []
    const chosen = new Set(seedIds)
    return ownedTracks.flatMap(track => {
      if (chosen.has(track.id)) return []
      const text = (track.title + ' ' + track.artist).toLowerCase().replace(/ё/g, 'е')
      const at = text.indexOf(normalizedQuery)
      return at >= 0 ? [{ track, at }] : []
    }).sort((left, right) => left.at - right.at || left.track.title.localeCompare(right.track.title, 'ru')).slice(0, 6).map(row => row.track)
  }, [normalizedQuery, ownedTracks, seedIds])

  const suggestions = useMemo(() => {
    const rows: Array<{ track: Track; hint: string }> = []
    const used = new Set(seedIds)
    const add = (track: Track | undefined, hint: string) => {
      if (!track || used.has(track.id) || rows.length >= 6) return
      used.add(track.id); rows.push({ track, hint })
    }
    if (currentId) add(trackById.get(currentId), 'Сейчас играет')
    for (const id of state.history.slice(0, 80)) add(trackById.get(id), 'Из недавних')
    for (const [id, taste] of tastes) if (taste.verdict === 'like') add(trackById.get(id), 'Нравится вам')
    for (const track of ownedTracks) add(track, 'Из библиотеки')
    return rows.slice(0, 6)
  }, [currentId, state.history, tastes, trackById, ownedTracks, seedIds])

  const chooseCapsule = (id: string) => { setSelectedId(id); setMatched(null) }
  const toggleSeed = (id: string) => {
    setSeedIds(previous => previous.includes(id) ? previous.filter(item => item !== id) : previous.length >= 3 ? previous : [...previous, id])
    setMatched(null)
  }
  const persistPins = (next: ReturnType<typeof readVibePins>) => {
    setPins(next)
    setPinError(saveVibePins(next) ? '' : 'Не удалось сохранить закреплённую капсулу: хранилище недоступно.')
  }
  const togglePin = (capsule: VibeCapsule) => persistPins(toggleCapsulePin(pins, capsule, Date.now(), ++pinOrdinal.current))
  const scrollToResults = () => {
    const smooth = !window.matchMedia('(prefers-reduced-motion: reduce)').matches
    window.setTimeout(() => resultsRef.current?.scrollIntoView({ behavior: smooth ? 'smooth' : 'auto', block: 'start' }), 40)
  }
  const findSimilar = (nextSeed: number) => {
    if (!seedTracks.length) return
    setMatchSeed(nextSeed)
    setMatched(similarTracks(seedTracks, ownedTracks, moods, tastes, state.history, 40, nextSeed))
    scrollToResults()
  }
  const playList = (tracks: Track[]) => {
    if (!tracks.length) return
    if (currentId && tracks.some(track => track.id === currentId)) { onToggle(); return }
    onPlay(tracks[0], [tracks[0], ...tracks.slice(1)])
  }
  const playFromList = (track: Track, list: Track[]) => {
    if (currentId === track.id) { onToggle(); return }
    onPlay(track, [track, ...list.filter(item => item.id !== track.id)])
  }
  const renderTracks = (list: Track[]) => <div className="track-list" role="list">{list.map((track, index) => <div className="mix-entry vibe-track-entry" key={track.id}><TrackRow
    track={track} index={index} active={currentId === track.id} playing={currentId === track.id && playing}
    added={addedTrackIds?.has(track.id) || isOwnLibraryTrack(track)} onPlay={() => playFromList(track, list)}
    onArtist={() => onArtist(track)} onInfo={() => onInfo(track)} onQueue={() => onQueue(track)}
    onShare={onShare ? () => onShare(track) : undefined} /></div>)}</div>

  const nowDate = new Date(now)
  const rawDay = nowDate.toLocaleDateString('ru-RU', { weekday: 'long', day: 'numeric', month: 'long' })
  const dayLabel = rawDay.charAt(0).toUpperCase() + rawDay.slice(1)
  const heading = <div className="page-heading"><div><p className="eyebrow">PULSE VIBE</p><h1>Вайб</h1><p className="page-description">Капсулы момента из вашей музыки и поиск похожего по звучанию. Всё считается на устройстве.</p></div><button className="secondary-button" onClick={() => { setSeed(value => value + 1); setCapsuleHistory(state.history); setCapsuleNow(Date.now()); setMatched(null) }}><RefreshCw size={16} /> Пересобрать</button></div>

  if (!ownedTracks.length) return <section className="vibe-view">{heading}<div className="vibe-empty-state"><span className="vibe-empty-orb"><Sparkles size={28} /></span><h2>Пока не из чего собрать вайб</h2><p>Добавьте музыку в библиотеку — Pulse соберёт капсулы по времени, истории и звучанию. Похожие треки тоже ищутся только среди вашей музыки.</p>{!connected && <button className="primary-button" onClick={onConnect}>Подключить VK</button>}</div></section>

  const winnerIndex = Math.max(0, capsules.findIndex(capsule => capsule.id === selectedCapsule?.id))
  return <section className="vibe-view">
    {heading}
    <div className="vibe-dayline"><span className="vibe-dayline-dot" aria-hidden="true" /><Clock size={14} /><span>{dayLabel}</span><small>{trackCount(ownedTracks.length)} в основе капсул</small></div>
    {pinError && <p className="vibe-pin-error" role="status">{pinError}</p>}

    <section className="vibe-capsules" aria-label="Капсулы момента">
      <div className="vibe-section-head"><div><p className="eyebrow">КАПСУЛЫ МОМЕНТА</p><h2>Выберите настроение прямо сейчас</h2></div><span className="vibe-rail-hint">{capsules.length ? capsules.length + ' ' + (capsules.length === 1 ? 'капсула' : capsules.length >= 2 && capsules.length <= 4 ? 'капсулы' : 'капсул') + ' · листайте вбок' : 'пока пусто'}</span></div>
      {capsules.length ? <div className="vibe-capsule-rail" role="list">
        {capsules.map(capsule => {
          const Icon = CAPSULE_ICONS[capsule.icon] || Sparkles
          const active = capsule.id === selectedCapsule?.id, pinned = isCapsulePinned(pins, capsule)
          return <div key={capsule.id} role="listitem" data-capsule-id={capsule.id} data-kind={capsule.kind} className={'vibe-capsule-card' + (active ? ' is-active' : '') + (capsule.pinned ? ' is-pinned' : '')} style={toneStyle(capsule.tone)}>
            <button type="button" className="vibe-capsule-main" aria-pressed={active} onClick={() => chooseCapsule(capsule.id)}>
              <span className="vibe-capsule-art" aria-hidden="true"><i className="vibe-orb vibe-orb-a" /><i className="vibe-orb vibe-orb-b" /><span className="vibe-capsule-icon"><Icon size={22} /></span></span>
              <span className="vibe-capsule-copy"><strong>{capsule.title}</strong><small>{capsule.subtitle}</small></span>
              <span className="vibe-capsule-foot"><span>{trackCount(capsule.trackIds.length)}</span>{capsule.pinned && <em><Bookmark size={11} /> Закреплено</em>}</span>
            </button>
            <button type="button" className="vibe-capsule-pin" aria-pressed={pinned} aria-label={pinned ? 'Открепить капсулу ' + capsule.title : 'Закрепить капсулу ' + capsule.title} title={pinned ? 'Открепить' : 'Закрепить подборку'} onClick={() => togglePin(capsule)}><Pin size={14} fill={pinned ? 'currentColor' : 'none'} /></button>
          </div>
        })}
      </div> : <div className="vibe-empty-inline vibe-capsule-empty"><span className="vibe-empty-orb is-small"><Waves size={22} /></span><strong>Для капсул пока нет доступных треков</strong><span>Верните хотя бы один трек из скрытых в миксах или добавьте музыку в библиотеку.</span></div>}
      {measuredCount < 6 && <p className="vibe-measure-hint"><Sparkles size={14} /><span>Замеры энергии накопятся во время прослушивания. После этого появятся капсулы «Максимум энергии», «Тихий берег» и «Тёмная сторона».</span></p>}
    </section>

    <div className="vibe-workspace">
      <aside className="vibe-seed-panel" aria-label="Поиск похожих треков">
        <div className="vibe-seed-intro"><span className="vibe-mini-icon"><Sparkles size={18} /></span><div><p className="eyebrow">ПО ВАШЕМУ ВАЙБУ</p><h2>Что зацепило?</h2><p>Укажите до трёх треков — Pulse найдёт похожие по звучанию, жанру и настроению.</p></div></div>
        <div className="vibe-seed-count"><span>Ваши ориентиры</span><b>{seedIds.length}/3</b></div>
        {seedTracks.length > 0 && <div className="vibe-seed-chosen">{seedTracks.map(track => <div className="vibe-seed-chip" key={track.id}><span className="vibe-seed-chip-art"><TrackArtwork track={track} /></span><span className="vibe-seed-chip-copy"><strong>{track.title}</strong><small>{track.artist}</small></span><button type="button" onClick={() => toggleSeed(track.id)} aria-label={'Убрать трек ' + track.title}><X size={15} /></button></div>)}</div>}
        <label className="vibe-seed-search"><Search size={17} /><input value={query} onChange={event => setQuery(event.target.value)} placeholder="Найти трек в своей музыке" autoComplete="off" enterKeyHint="search" aria-label="Найти трек для поиска похожих" />{query && <button type="button" onClick={() => setQuery('')} aria-label="Очистить поиск"><X size={14} /></button>}</label>
        {normalizedQuery ? <div className="vibe-seed-options">
          <p className="vibe-seed-list-title">Совпадения в библиотеке</p>
          {searchResults.length ? searchResults.map(track => <button type="button" key={track.id} className="vibe-seed-suggestion" disabled={seedIds.length >= 3} onClick={() => { toggleSeed(track.id); setQuery('') }}><span className="vibe-seed-art"><TrackArtwork track={track} /></span><span className="vibe-seed-copy"><strong>{track.title}</strong><small>{track.artist}</small></span><span className="vibe-seed-plus"><Plus size={15} /></span></button>) : <p className="vibe-seed-empty">В вашей музыке ничего не нашлось. Попробуйте другое название или исполнителя.</p>}
        </div> : <div className="vibe-seed-options">
          <p className="vibe-seed-list-title">Можно начать с этих треков</p>
          {suggestions.map(({ track, hint }) => <button type="button" key={track.id} className="vibe-seed-suggestion" disabled={seedIds.length >= 3} onClick={() => toggleSeed(track.id)}><span className="vibe-seed-art"><TrackArtwork track={track} /></span><span className="vibe-seed-copy"><strong>{track.title}</strong><small>{track.artist}</small></span><span className="vibe-seed-hint">{hint}</span><span className="vibe-seed-plus"><Plus size={15} /></span></button>)}
        </div>}
        {seedIds.length >= 3 && <p className="vibe-seed-limit">Выбраны три ориентира. Уберите один, чтобы добавить другой.</p>}
        <button type="button" className="primary-button vibe-match-button" disabled={!seedTracks.length} onClick={() => findSimilar(matchSeed + 1)}><Sparkles size={17} /> Найти похожее</button>
        <p className="vibe-seed-note">Pulse сравнит настроение, жанр, исполнителя и годы. Оценки и история не отправляются в сеть.</p>
      </aside>

      {matched !== null ? <section className="vibe-main-panel vibe-results-panel" data-vibe-panel="results" ref={resultsRef} aria-label="Похожие треки">
        <header className="vibe-main-header"><div className="vibe-main-title"><span className="vibe-main-emblem" style={toneStyle('pin')}><Sparkles size={23} /></span><div><p className="eyebrow">ПОХОЖЕ НА ВАШ ВЫБОР</p><h2>Ваш вайб рядом</h2><p role="status">{matched.length ? 'Найдено ' + trackCount(matched.length) + ' ' + seedPhrase + ' и вашей библиотеке.' : 'Пока не удалось найти похожие треки.'}</p></div></div><div className="vibe-main-actions"><button type="button" className="secondary-button" onClick={() => setMatched(null)}><ArrowLeft size={16} /> К капсуле</button><button type="button" className="secondary-button" onClick={() => findSimilar(matchSeed + 1)} disabled={!seedTracks.length}><RefreshCw size={16} /> Ещё вариант</button><button type="button" className="primary-button" disabled={!matchedTracks.length} onClick={() => playList(matchedTracks)}>{matchedIsCurrent && playing ? <Pause size={16} /> : <Play size={16} />} {matchedIsCurrent ? (playing ? 'Пауза' : 'Продолжить') : 'Слушать похожее'}</button></div></header>
        <div className="vibe-result-seeds" aria-label="Ориентиры поиска">{seedTracks.map(track => <span key={track.id}><TrackArtwork track={track} /><b>{track.title}</b></span>)}</div>
        {matched.length ? <div className="vibe-results-list">{matched.map((row, index) => <div className="mix-entry vibe-result-row" key={row.track.id}><TrackRow track={row.track} index={index} active={currentId === row.track.id} playing={currentId === row.track.id && playing} added={addedTrackIds?.has(row.track.id) || isOwnLibraryTrack(row.track)} onPlay={() => playFromList(row.track, matchedTracks)} onArtist={() => onArtist(row.track)} onInfo={() => onInfo(row.track)} onQueue={() => onQueue(row.track)} onShare={onShare ? () => onShare(row.track) : undefined} /><div className="vibe-reasons">{row.reasons.slice(0, 2).map((reason, reasonIndex) => <span key={reason + reasonIndex} className={'vibe-reason vibe-reason-' + reason}>{reason === 'genre' && row.track.genre ? 'Жанр · ' + row.track.genre : REASON_LABELS[reason]}</span>)}</div></div>)}</div> : <div className="vibe-empty-inline"><span className="vibe-empty-orb is-small"><Waves size={22} /></span><strong>Похожего пока нет</strong><span>Попробуйте другой трек-ориентир или уберите один из выбранных. Pulse ищет только по вашей музыке.</span><button type="button" className="secondary-button" onClick={() => { setSeedIds([]); setMatched(null) }}>Сбросить выбор</button></div>}
      </section> : selectedCapsule ? <section className="vibe-main-panel" data-vibe-panel={selectedCapsule.kind} data-vibe-capsule={selectedCapsule.id} aria-label={'Капсула ' + selectedCapsule.title}>
        <header className="vibe-main-header"><div className="vibe-main-title"><span className="vibe-main-emblem" style={toneStyle(selectedCapsule.tone)}>{(() => { const Icon = CAPSULE_ICONS[selectedCapsule.icon] || Sparkles; return <Icon size={24} /> })()}</span><div><p className="eyebrow">{KIND_LABELS[selectedCapsule.kind]}</p><h2>{selectedCapsule.title}</h2><p>{selectedCapsule.description}</p></div></div><div className="vibe-main-actions"><button type="button" className="secondary-button vibe-pin-toggle" onClick={() => togglePin(selectedCapsule)} aria-pressed={selectedPinned}><Pin size={16} fill={selectedPinned ? 'currentColor' : 'none'} /> {selectedPinned ? 'Открепить' : 'Закрепить'}</button><button type="button" className="primary-button" disabled={!selectedTracks.length} onClick={() => playList(selectedTracks)}>{selectedIsCurrent && playing ? <Pause size={16} /> : <Play size={16} />} {selectedIsCurrent ? (playing ? 'Пауза' : 'Продолжить капсулу') : 'Слушать капсулу'}</button></div></header>
        <div className="vibe-main-meta"><span><Clock size={14} /> {trackCount(selectedTracks.length)}</span><span>Капсула №{winnerIndex + 1} из {capsules.length}</span>{selectedCapsule.kind === 'pinned' && <span className="vibe-pinned-note"><Check size={13} /> Снимок сохранён и не изменится со временем</span>}</div>
        {selectedTracks.length ? renderTracks(selectedTracks) : <div className="vibe-empty-inline"><span className="vibe-empty-orb is-small"><Sparkles size={22} /></span><strong>В этой капсуле пока нет доступных треков</strong><span>Треки могли пропасть из библиотеки. Открепите капсулу или выберите другую.</span><button type="button" className="secondary-button" onClick={() => togglePin(selectedCapsule)}>Открепить</button></div>}
      </section> : null}
    </div>
    <p className="vibe-footnote">Капсулы собираются на этом устройстве по истории, времени суток, сезону и замерам звучания. Капсулы с пометкой «Реальный замер» появляются только после накопленных измерений. Закреплённые капсулы хранятся как снимок выбранных треков.</p>
  </section>
}

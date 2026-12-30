import { useEffect, useMemo, useRef, useState } from 'react'
import { Disc3, LoaderCircle, Pause, Play, Plus, Radio, RefreshCw, Sparkles, Star, ThumbsDown, UserRound } from 'lucide-react'
import type { PersistedState, Track } from './shared/contracts'
// Explicit .ts avoids the case-insensitive collision with ./Recommendations.
import { pulseMix, type MixSource } from './recommendations'
import { ownMusicContext } from './mixSource'
import { canAttemptPlayback, isOwnLibraryTrack, ownMusicIds, ownMusicQueue } from './shuffle'
import { useTasteProfiles, voteGenre, type MoodProfiles, type TasteProfiles } from './moodProfile'
import './MixView.css'
import './MixRefresh.css'
import { activeMixFor, playbackSignature, type PreparedMix } from './mixQueue'
import { PulseDialControl } from './useDialControl'
import { RangeSlider } from './RangeSlider'
import { TrackRow } from './TrackRow'

const MIX_SOURCE_KEY = 'pulse.mix.source.v1'
const readSource = (): MixSource => {  try { const source = localStorage.getItem(MIX_SOURCE_KEY); return ['own','new','extended'].includes(source || '') ? source as MixSource : 'extended' } catch { return 'extended' } }
const SEED_KEY = 'pulse.mix.chapter.v1'
const readSeed = () => { try { const n = Number(localStorage.getItem(SEED_KEY)); return Number.isInteger(n) && n > 0 && n < 1_000_000 ? n : 1 } catch { return 1 } }
const isSimplifiedLike = (id: string, vote: ReturnType<TasteProfiles['get']>, tastes: TasteProfiles) => vote?.verdict === 'like' || tastes.get(id)?.verdict === 'like' || vote?.exposure === 0
const uniquePlayable = (tracks: readonly Track[]) => [...new Map(tracks.map(track => [track.id, track])).values()]
function findTrack(snapshot: import('./shared/contracts').VkSnapshot, id: string): Track | undefined {
  return snapshot.tracks.find(track => track.id === id && isOwnLibraryTrack(track))
}
async function saveCandidates(rows: readonly { track: Track }[], settings: Pick<PersistedState['settings'], 'preferSoundCloud'>): Promise<Track[]> {
  const api = window.desktop, owned = new Map<string, Track>()
  for (const { track } of rows) {
    if (isOwnLibraryTrack(track) || track.source === 'local') { owned.set(track.id, track); continue }
    try {
      const saved = track.source === 'vk' && api?.addVkTrack ? (await api.addVkTrack(track)).addedTrack : track.source === 'soundcloud' && api?.saveSoundCloudTrack ? await api.saveSoundCloudTrack(track.id) : undefined
      if (saved && 'id' in saved && (isOwnLibraryTrack(saved) || saved.id !== track.id) && (canAttemptPlayback(saved, settings) || (saved.source === 'vk' && saved.remote))) owned.set(track.id, saved)
    } catch { /* a source failure must not change the playing queue */ }
  }
  return [...owned.values()]
}
type Props = {
  addedTrackIds?: Set<string>; addingTrackIds?: Set<string>; state: PersistedState; accountId?: number; connected: boolean
  scConnected: boolean; playing: boolean; currentId: string | null; moods: MoodProfiles
  onPlay: (track: Track, context: Track[], resume?: boolean, resetQueue?: string[]) => void; onToggle: () => void
  onArtist: (track: Track) => void; onAdd: (track: Track) => Promise<unknown>; onQueue: (track: Track) => void
  onInfo: (track: Track) => void; onConnect: () => void
  onShare?: (track: Track) => void
  scSearch?: (query: string, cursor?: string) => Promise<{ items: Track[]; nextHref?: string }>
  dial: import("./recommendations").PulseDial; onDialChange: (value: import("./recommendations").PulseDial) => void
}

/** Universe refresh is on demand. Personal rows never authorize an outside request. */
export function MixView(props: Props) {
  const { addedTrackIds, addingTrackIds, state, accountId, connected, scConnected, playing, currentId, moods, onPlay, onToggle, onArtist, onAdd, onQueue, onInfo, onShare, onConnect, scSearch, dial, onDialChange: setDial } = props

  const [mode, setMode] = useState<'vk' | 'pulse'>('pulse'), [discovery, setDiscovery] = useState<Track[]>([])
  const [inspiredVk, setInspiredVk] = useState<{ id: string; tracks: Track[] }[]>([])
  const [inspiredSc, setInspiredSc] = useState<{ id: string; tracks: Track[] }[]>([])
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), [seed, setSeed] = useState(readSeed)
  const [newBusy, setNewBusy]=useState(false)
  const [source, setSource] = useState<MixSource>(() => readSource())
  const tastes = useTasteProfiles(state.tracks, moods)
  const activeDialRef = useRef<{ key: string; dial: PreparedMix['dial'] }>({key: '', dial: {energy: 0, dark: 0, novelty: 0}})
  const activeDialValue = activeDialRef.current.dial
  const [mixDeck, setMixDeck] = useState<PreparedMix | null>(null)
  const [deckData, setDeckData] = useState<{ tracks: Track[]; ids: string[]; order: string[] }>({ tracks: [], ids: [], order: [] })
  const [deckNudge, setDeckNudge] = useState(0)
  const [playingMix, setPlayingMix] = useState(false)
  const [preparedDial, setPreparedDial] = useState<PreparedMix['dial'] | null>(null)
  const ignored = useRef(new Set<string>())
  const [focus, setFocus] = useState<'all' | 'unrated' | 'disliked' | 'liked'>('all')
  const [fallbackSave, setFallbackSave] = useState(false)
  const [allocation, setAllocation] = useState(0)
  const dialKey = JSON.stringify(dial) + source + allocation
  const returnedFocus = useRef(false)
  const generation = useRef(0), pending = useRef(false), latest = useRef({ state, connected, source, scSearch, accountId, mode })
  latest.current = { state, connected, source, scSearch, accountId, mode }
  useEffect(() => () => { generation.current++ }, [])
  useEffect(() => { setSeed(value => value + 1) }, [accountId, connected])
  useEffect(() => { try { localStorage.setItem(SEED_KEY, String(seed)) } catch { /* best effort */ } }, [seed])
  useEffect(() => { if (mixDeck && mixDeck.dial !== dial && !returnedFocus.current) { returnedFocus.current = true; setFocus('all') } }, [dial, mixDeck])
  const history = state.history
  useEffect(() => { if (activeDialRef.current.key !== dialKey) activeDialRef.current.dial = {energy: 0, dark: 0, novelty: 0} }, [dialKey])
  useEffect(() => {
    try { localStorage.setItem(MIX_SOURCE_KEY, source) } catch { /* private mode: keep for this window */ }
  }, [source])

  /** Refresh external sources only. A failed refresh retains prior results. */
  const fill = async () => {
    if (pending.current) return
    const api = window.desktop, ticket = ++generation.current
    const chosen = latest.current.source, personal = latest.current.state.tracks
    if (chosen === 'extended' && !api?.artistMusic && !latest.current.scSearch) { setError('Добавьте настроенные каталоги, чтобы пополнить подборку. Ваша музыка уже доступна.'); return }
    pending.current = true; setBusy(true); setError('')
    let failures = 0
    try {
      if (latest.current.connected && api?.artistMusic && (chosen === 'new' || chosen === 'extended' || latest.current.mode === 'vk')) {
        try {
          const result = await api.artistMusic({ action: 'recommendations', force: true })
      if (ticket === generation.current) setDiscovery(previous => uniquePlayable([...(result.tracks || []), ...previous]).slice(0, 200))
        } catch { failures++ }
      } else if (ticket === generation.current) setDiscovery([])
      if (ticket !== generation.current) return
      for (const artist of chosen === 'own' ? [] : relatedVkArtists(personal)) {
        try {
          if (!api?.artistMusic) continue
          const result = await api.artistMusic({ action: 'artist', provider: 'vk', artistId: artist.id, force: true })
          if (ticket !== generation.current) return
          const tracks = uniquePlayable((result.tracks || []).filter(track => track.source === 'vk' && track.remote?.inLibrary === false)).slice(0, 12)
          if (tracks.length) setInspiredVk(previous => [...previous.filter(row => row.id !== artist.id), { id: artist.id, tracks }])
        } catch { failures++ }
      }
      if (ticket !== generation.current) return
      for (const name of chosen === 'own' ? [] : relatedScArtists(personal)) {
        const search = latest.current.scSearch
        if (!search) continue
        try {
          const result = await search(name)
          if (ticket !== generation.current) return
          const tracks = uniquePlayable(result.items).filter(track => track.source === 'soundcloud' && track.soundcloud?.inLibrary !== true).slice(0, 12)
          if (tracks.length) setInspiredSc(previous => [...previous.filter(row => row.id !== 'sc:' + name), { id: 'sc:' + name, tracks }])
        } catch { failures++ }
      }
      if (failures && (latest.current.connected || latest.current.scSearch)) setError('Не все источники сейчас ответили. В миксе останется музыка, которую удалось получить.')
    } finally {
      if (ticket === generation.current) { pending.current = false; setBusy(false) }
    }
  }

  const initialSource = useRef(source)
  useEffect(() => { if (initialSource.current === 'extended') void fill() }, [])
  const candidates = useMemo(() => uniquePlayable([...inspiredVk, ...inspiredSc].flatMap(row => row.tracks)), [inspiredVk, inspiredSc])
  const own = useMemo(() => ownMusicContext(state.tracks, source === 'extended' ? discovery : [], [], source === 'extended' ? candidates : []), [state.tracks, source, discovery, candidates])
  const ownCount = own.filter(track => ownMusicIds([track], state.settings).length).length
  const ownIds = useMemo(() => new Set(state.tracks.filter(isOwnLibraryTrack).map(track => track.id)), [state.tracks])
  const externalTracks = useMemo(() => source === 'extended' ? [...candidates, ...discovery].filter(track => canAttemptPlayback(track, state.settings) && !ownIds.has(track.id)) : [], [source, discovery, candidates, ownIds, state.settings])
  const newTracks = useMemo(() => uniquePlayable([...candidates, ...discovery]).filter(track => canAttemptPlayback(track, state.settings) && !ownIds.has(track.id) && !(track.source === 'vk' && track.remote?.inLibrary === true) && !(track.source === 'vk' && !track.remote) && !(track.source === 'soundcloud' && track.soundcloud?.inLibrary === true) && isOwnLibraryTrack(track) === false), [candidates, discovery, ownIds, state.settings])
  const currentDial = useMemo(() => ({ ...dial, novelty: source === 'extended' ? allocation / 100 : dial.novelty }), [source, allocation, dial])
  const activeDial = preparedDial || currentDial

  const pulseRows = useMemo(() => pulseMix(own, [], history, state.settings, seed, 100, activeDial, moods, source, source === 'new' ? newTracks : externalTracks, tastes).filter(row => { const vote = tastes.get(row.track.id); return focus === 'all' || (focus === 'liked' ? vote?.verdict === 'like' || (!vote?.verdict && isSimplifiedLike(row.track.id, vote, tastes)) : focus === 'disliked' ? vote?.verdict === 'dislike' || vote?.exposure === 0 : !vote?.verdict) }), [own, state.settings, seed, activeDial, moods, source, externalTracks, newTracks, history, tastes, focus])
  const rows = useMemo(() => mode === 'vk' ? discovery.map(track => ({ track, discovery: true, reason: '' })) : pulseRows, [mode, discovery, pulseRows])
  const profileCount = useMemo(() => state.tracks.filter(track => moods.has(track.id)).length, [state.tracks, moods])
  const currentMixSignature = playbackSignature(history.slice(0, 8), history.slice(-8))
  const deckMetadataMatches = Boolean(mixDeck && preparedDial && mixDeck.source === source && mixDeck.seed === seed && mixDeck.dial.energy === preparedDial.energy && mixDeck.dial.dark === preparedDial.dark && mixDeck.dial.novelty === preparedDial.novelty)
  // Starting a mix appends its first track to history. A played deck stays
  // frozen; history changes only invalidate a deck that has not started yet.
  const activeDeck = playingMix && deckMetadataMatches && mixDeck ? { ...mixDeck, signature: currentMixSignature } : mixDeck
  const deckTracks: Track[] = activeMixFor(activeDeck, source, seed, preparedDial || activeDialValue, history, deckData, ignored.current)
  const mixPlaying = playingMix && playing && Boolean(currentId) && deckTracks.some(track => track.id === currentId)
  const isPrepared = Boolean(deckMetadataMatches && mixDeck && (playingMix || mixDeck.signature === currentMixSignature))
  const ownedIds = useMemo(() => new Set(state.tracks.filter(track => track.source === 'vk' && track.remote?.inLibrary === true || track.source === 'soundcloud' && track.soundcloud?.inLibrary === true || track.source === 'yandex' && track.yandex?.inLibrary === true).map(track => track.id)), [state.tracks])
  const play = (track: Track, context: Track[], resume = false) => onPlay(track, context, resume && mode === 'pulse' && source === 'own' && currentId === track.id, context.map(item => item.id))
  const errors = new Set(rows.filter(row => { const taste = tastes.get(row.track.id); return taste?.verdict === 'dislike' || (!taste?.verdict && taste?.exposure === 0) }).map(row => row.track.id))
  const deckIds = deckTracks.map(track => track.id)
  const prepareDeck = () => {
    const ids = rows.map(row => row.track.id)
    const next = currentDial
    const deckTracksData = ids.map(id => rows.find(row => row.track.id === id)?.track).filter((track): track is Track => Boolean(track))
    const data = { tracks: deckTracksData, ids, order: deckTracksData.map(track => track.id) }
    setDeckData(data); setDeckNudge(n => n + 1)
    setMixDeck({ version: 1, source, ids, seed, dial: next, signature: playbackSignature(history.slice(0, 8), history.slice(-8)) })
    setPlayingMix(currentId ? Boolean(ids.includes(currentId)) : false)
    setPreparedDial({ ...next }); activeDialRef.current = {key: dialKey, dial: {...next}}
    ignored.current = new Set<string>()
  }
  const listen = async () => {
    // Pause and resume the exact same queue. Passing a fresh queue here would
    // start playback again at the first track (and reshuffle it).
    if (playingMix && currentId && deckIds.includes(currentId)) { onToggle(); return }
    if (!rows.length) return
    if (source === 'new') {
      let api = window.desktop
      const cached = window.localStorage.getItem('pulse.mix.new.v1')
      let usable: Track[] = []
      try {
        const old = JSON.parse(cached || 'null')
        if (old?.v === 1 && old.signature === JSON.stringify([source,seed,currentDial,own.length,own[0]?.id,own.at(-1)?.id])) usable = old.rows.map((t: Track) => t).filter((t: Track) => isOwnLibraryTrack(t) && canAttemptPlayback(t, state.settings) && !addedTrackIds?.has(t.id))
      } catch { /* warm the new tracks again */ }
      if (!usable.length) {
        setNewBusy(true); setError('')
        try {
          const candidates = fallbackSave ? rows : rows.filter(row => !tastes.get(row.track.id)?.verdict)
          usable = await saveCandidates(candidates, latest.current.state.settings)
          if (usable.length) { try { window.localStorage.setItem('pulse.mix.new.v1', JSON.stringify({ v: 1, signature: JSON.stringify([source,seed,currentDial,own.length,own[0]?.id,own.at(-1)?.id]), rows: usable })) } catch { /* warmed stream works this session */ } }
          else { usable = []; setError('Плеер не получил доступ к новым трекам. Уже играющий плейлист не изменён. Попробуйте другой источник или вернитесь к своей музыке.') }
        } catch { setError('Не удалось открыть источник. Текущая очередь осталась на месте.') } finally { setNewBusy(false) }
      }
      if (!usable.length) return
      const data = {tracks: usable, ids: usable.map(track=>track.id), order: usable.map(track=>track.id)}; setDeckData(data); setDeckNudge(n => n + 1); setPreparedDial(currentDial); activeDialRef.current = {key: dialKey, dial:{...currentDial}}; ignored.current = new Set([...ignored.current, ...rows.filter(row => !usable.some(track => track.id === row.track.id)).map(row => row.track.id)]); setMixDeck({version:1,source,ids:usable.map(t=>t.id),seed,dial:currentDial,signature:playbackSignature(history.slice(0, 8), history.slice(-8))}); setPlayingMix(true); play(usable[0], usable)
    } else {
      const prepared = deckTracks.length ? deckTracks : rows.map(row => row.track)
      if (!deckTracks.length) prepareDeck()
      setPlayingMix(true); play(prepared[0], prepared)
    }
  }
  const displayRows = deckTracks.length ? deckTracks.map(track => rows.find(row => row.track.id === track.id) || { track, discovery: source !== 'own', reason: '' }) : rows
  const displayTracks = displayRows.map(row => row.track)
  const other = state.playlists.find(item => item.id === state.queueSource?.join('|')) || state.playlists.find(item => state.queueSource?.length && item.trackIds.length === state.queueSource.length && item.trackIds.every((id, index) => id === state.queueSource![index]))
  const refreshVk = () => { if (source !== 'extended') setSource('extended'); queueMicrotask(() => { void fill() }) }
  const choose = (next: MixSource) => {
    if (next === source) return
    const ticket = ++generation.current
    if (pending.current) { pending.current = false; setBusy(false) }
    setSource(next); setSeed(value => value + 1); setError('')
    // Leaving the extended mode cancels any in-flight lookup from the catalogue.
    if (next === 'extended') { queueMicrotask(() => { if (ticket === generation.current) void fill() }) }
  }
  const unavailable = !connected && !scConnected
  return <section className="mix-view"><div className="page-heading"><div><p className="eyebrow">PULSE MIX</p><h1>Миксы</h1><p className="page-description">Ваши песни рядом с музыкой, которую ещё стоит услышать.</p></div><button className="secondary-button" disabled={busy || (mode === 'pulse' ? source === 'own' : !connected)} onClick={() => void fill()}>{busy ? <LoaderCircle className="spin" size={16} /> : <RefreshCw size={16} />} {mode === 'vk' ? 'Обновить рекомендации VK' : 'Пополнить подборку'}</button></div>
    <div className="mix-modes"><button className={mode === 'pulse' ? 'active' : ''} aria-pressed={mode === 'pulse'} onClick={() => setMode('pulse')}><Sparkles size={21} /><strong>Pulse Mix</strong><span>Собран по вашему вкусу и настроению</span></button><button className={mode === 'vk' ? 'active' : ''} aria-pressed={mode === 'vk'} onClick={() => { setMode('vk'); if (!discovery.length) refreshVk() }}><Radio size={21} /><strong>Для вас от VK</strong><span>Подборка из аккаунта VK</span></button></div>
    {mode === 'pulse' && <><div className="mix-source-field"><div className="mix-source-heading"><span><UserRound size={14} aria-hidden="true" /> Источник музыки</span><small>{source === 'own' ? 'Ваша библиотека' : source === 'new' ? 'Музыка вне библиотеки' : 'Библиотека и каталоги'}</small></div><div className="mix-source-options" role="group" aria-label="Музыка для микса"><button type="button" aria-pressed={source === 'own'} onClick={() => choose('own')}><strong>Из моей музыки</strong><span>Треки из вашей библиотеки</span></button><button type="button" aria-pressed={source === 'extended'} onClick={() => choose('extended')}><strong>Расширенный</strong><span>Добавить треки из VK и SoundCloud</span></button><button type="button" aria-pressed={source === 'new'} onClick={() => choose('new')}><strong>Только новое</strong><span>Музыка вне вашей библиотеки</span></button></div><p>{source === 'own' ? 'Для этого микса используются только ваши треки.' : 'К вашим трекам добавятся новые для вашей библиотеки.'}</p></div>
    <PulseDialControl value={dial} profileCount={profileCount} libraryCount={source === 'own' ? ownCount : ownCount + candidates.length + discovery.length} onChange={setDial} /></>}
    {mode === 'pulse' && source === 'new' && <div className="mix-discover-heading"><div><h2>Только новое</h2><p>Здесь нет музыки из вашей библиотеки. Добавленные треки исчезнут из этой подборки.</p></div></div>}
    {mode === 'pulse' && <div className="mix-taste-bar"><div className="mix-taste-content"><div className="mix-taste-filters" role="group" aria-label="Отбор по вкусу"><button type="button" aria-pressed={focus === 'all'} onClick={() => setFocus('all')}>Все треки</button><button type="button" aria-pressed={focus === 'liked'} onClick={() => setFocus('liked')}>Любимые жанры</button><button type="button" aria-pressed={focus === 'unrated'} onClick={() => setFocus('unrated')}>Без оценки</button><button type="button" aria-pressed={focus === 'disliked'} onClick={() => setFocus('disliked')}>Скрытые</button></div><small className="mix-taste-help">{focus === 'liked' ? 'Треки в жанрах, которые вы отметили звёздочкой.' : focus === 'disliked' ? 'Треки, которые вы попросили больше не предлагать.' : focus === 'unrated' ? 'Музыка, которую вы ещё не оценивали.' : 'Звёздочка под треком помогает лучше подбирать музыку. Крестик скрывает её из подборок.'}</small></div>{source === 'extended' && <MixBalanceControl value={allocation} onCommit={setAllocation} />}</div>}
    {unavailable && <div className="notice"><span>Подключите VK или SoundCloud, чтобы наполнять каталог. Ваша музыка уже доступна для сборки микса.</span><button className="text-button" onClick={onConnect}>Подключить VK</button></div>}
    {error && <p className="mix-message" role="status">{error}</p>}
    <div className="panel-toolbar"><span>{displayTracks.length} {displayTracks.length % 10 === 1 && displayTracks.length % 100 !== 11 ? 'трек' : 'треков'}{mixDeck && !deckIds.length ? ' Настройки изменены' : ''}</span><div className="toolbar-actions">{mode === 'pulse' && <><button className="secondary-button" disabled={!rows.length || (displayTracks.length === rows.length && deckTracks.length > 0)} onClick={prepareDeck}><Plus size={15} /> Подготовить</button><button className="secondary-button" onClick={() => setSeed(value => value + 1)}><RefreshCw size={15} /> Другой микс</button></>}<button className="primary-button" disabled={!deckTracks.length && !rows.length} onClick={listen}>{playing && mixPlaying ? <Pause size={16}/> : <Play size={16} />}{deckTracks.length ? (playing && mixPlaying ? 'Пауза' : 'Продолжить этот микс') : deckIds.length ? 'Слушать этот микс' : 'Создать микс и слушать'}</button></div></div>
    {other && source === 'extended' && !mixPlaying && currentId && other.trackIds.includes(currentId) && <p className="mix-queue-note">Сейчас играет «{other.title}». Подготовка микса не изменит вашу очередь. Чтобы слушать микс, нажмите «Слушать этот микс».</p>}
    {mode === 'pulse' && <p className="mix-queue-note">Подборка закрепляется только после «Слушать этот микс». Изменение круга её не перестраивает: нажмите «Подготовить», затем «Слушать этот микс». Отмеченные «Не нравится» записи исключаются из будущих подборок.</p>}
    {displayTracks.length ? <div className="track-list" role="list">{displayRows.map(({ track, discovery: isDiscovery }, index) => <div className="mix-entry" key={track.id}><TrackRow added={addedTrackIds?.has(track.id) || ownedIds.has(track.id)} adding={addingTrackIds?.has(track.id)} track={track} index={index} active={currentId === track.id} playing={currentId === track.id && playing} onPlay={() => { if (currentId === track.id) { onToggle(); return } if (isPrepared && deckTracks.length) play(track, [track, ...deckTracks.filter(item => item.id !== track.id)], false); else play(track, displayTracks, false) }} onArtist={() => onArtist(track)} onQueue={() => onQueue(track)} onInfo={() => onInfo(track)} onShare={onShare ? () => onShare(track) : undefined} onAddVk={track.source === 'vk' && track.remote?.inLibrary === false ? () => { void onAdd(track) } : undefined} onAddSoundCloud={track.source === 'soundcloud' && isDiscovery && mode === 'pulse' && track.soundcloud?.inLibrary !== true ? () => { void onAdd(track) } : undefined} />{mode === 'pulse' && <div className="mix-row-taste" role="group" aria-label={`Оценка ${track.title}`}><button type="button" aria-pressed={tastes.get(track.id)?.verdict === 'like'} title={tastes.get(track.id)?.verdict === 'like' ? 'Уже нравится' : 'Нравится, показывать больше похожего'} aria-label={`Нравится: ${track.title}`} onClick={() => voteGenre(track.id, track.genre || '', tastes.get(track.id)?.verdict === 'like' ? null : 'like')}><Star size={15} fill={tastes.get(track.id)?.verdict === 'like' ? 'currentColor' : 'none'}/></button><button type="button" aria-pressed={errors.has(track.id)} title={errors.has(track.id) ? 'Вернуть в подборку' : 'Скрыть и не предлагать'} aria-label={`Скрыть трек: ${track.title}`} onClick={() => voteGenre(track.id, track.genre || '', tastes.get(track.id)?.verdict === 'dislike' ? null : 'dislike')}><ThumbsDown size={15}/><span className="sr-only">Скрыть из микса</span></button></div>}</div>)}</div> : <div className="empty-filter"><Disc3 size={26} /><strong>{busy ? 'Пополняем подборку' : source === 'own' && !ownCount ? 'В вашей музыке пока нет треков для микса' : source === 'new' && !newTracks.length ? 'Новых треков пока нет' : mode === 'vk' ? 'Пока нет персональной подборки VK' : 'Микс пока пуст'}</strong><span>{source === 'new' ? 'Подключите каталог и пополните подборку. В неё попадут только треки вне вашей библиотеки.' : source === 'own' ? 'Добавьте музыку в библиотеку или выберите расширенный микс.' : mode === 'vk' ? 'Откройте рекомендации ещё раз или добавьте свою музыку.' : 'Пополните каталог или измените настройки подбора.'}</span></div>}
    <p className="mix-footnote">Pulse Mix собирается на этом компьютере по прослушиваниям, жанрам и звучанию вашей музыки. Для неизвестных треков качество подбора ниже. Ваши оценки и предпочтения не покидают компьютер.</p>
  </section>
}
function MixBalanceControl({ value, onCommit }: { value: number; onCommit: (value: number) => void }) {
  const [draft, setDraft] = useState(value)
  useEffect(() => setDraft(value), [value])
  return <label className="mix-balance"><span>Знакомое</span>
    <RangeSlider className="mix-balance-input" value={draft} min={0} max={100} step={1} label="Баланс нового в миксе" formatText={next => `${next} процентов новых треков`} fillVar="--mix-fill"
      onInput={setDraft} onCommit={next => { setDraft(next); onCommit(next) }} onCancel={setDraft} />
    <span>Новое</span><output>{draft}%</output>
  </label>
}
function relatedVkArtists(library: readonly Track[]) { const map = new Map<string, {id:string;name:string}>(); for (const track of library) { if (track.source !== 'vk' || !track.artist) continue; for (const ref of track.artistRefs || []) { if (ref.provider === 'soundcloud' || !/^vk-\d+$/.test(ref.id)) continue; if (!map.has(ref.id)) map.set(ref.id, {id:ref.id,name:ref.name}); if (map.size >= 3) return [...map.values()] } } return [...map.values()] }
function relatedScArtists(library: readonly Track[]) { const names = new Set<string>(); for (const track of library) { if (track.artist && track.source !== 'local' && track.soundcloud?.inLibrary === true || track.artist && track.source === 'local' || track.artist && track.source === 'yandex' && track.yandex?.inLibrary === true) names.add(track.artist.trim()); if (names.size >= 3) break } return [...names] }

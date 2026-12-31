import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import { ChevronDown, ChevronRight, ListMusic, LoaderCircle, Pause, Play, RefreshCw, Repeat, Repeat1, Share2, Shuffle, SkipBack, SkipForward, TextQuote, X } from 'lucide-react'
import type { Track } from './shared/contracts'
import { activeLyricGroup, lyricsProviderLabel, parseLyrics, type ActiveLyricGroup } from './shared/lyrics'
import { normalizeSpectrum, PulseBeatTracker } from './shared/audioRhythm'
import type { BufferedRange, PlaybackNetwork } from './buffering'
import { TrackArtwork, artworkPalette } from './TrackArtwork'
import { BufferedSeekbar } from './BufferedSeekbar'
import { PulseVisualizer } from './PulseVisualizer'
import './PulseScene.css'

type Props = {
  open: boolean; current?: Track | null; queue: Track[]; playing: boolean; buffering: boolean; position: number; duration: number
  focusLyrics?: boolean; onShare?: () => void;
  buffered?: BufferedRange[]; bufferedAhead?: number; network?: PlaybackNetwork; getSpectrum: () => number[] | null
  shuffle?: boolean; repeat?: 'off' | 'all' | 'one'; onShuffle?: () => void; onRepeat?: () => void; onQueue?: () => void
  onClose: () => void; onToggle: () => void; onPrevious: () => void; onNext: () => void; onSeek: (position: number) => void
  onArtist: () => void; onSelect: (track: Track) => void
}

type LyricsState = { text?: string | null; synced?: string | null; reason?: string | null; source?: string }
const providerLabel = (source?: string) => lyricsProviderLabel(source)
const lyricClock = (seconds: number) => {
  const total = Math.max(0, Math.floor(seconds))
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`
}

export function PulseScene({ open, focusLyrics = false, onShare, current, queue, playing, buffering, position, duration, buffered, bufferedAhead, network, getSpectrum, shuffle = false, repeat = 'off', onShuffle, onRepeat, onQueue, onClose, onToggle, onPrevious, onNext, onSeek, onArtist, onSelect }: Props) {
  const panel = useRef<HTMLElement>(null), closeButton = useRef<HTMLButtonElement>(null)
  const scene = useRef<HTMLDivElement>(null), lyricsScroll = useRef<HTMLDivElement>(null), lyricsPanel = useRef<HTMLElement>(null)
  const lineNodes = useRef<Array<HTMLParagraphElement | null>>([])
  const activeGroup = useRef(-2)
  const anchor = useRef({ base: 0, at: 0, playing: false })
  const playback = useRef({ playing, position, duration })
  const spectrumGetter = useRef(getSpectrum)
  const parsedRef = useRef(parseLyrics(null))
  const [lyrics, setLyrics] = useState<LyricsState | null>(null)
  const [lyricsPending, setLyricsPending] = useState(false)
  const generation = useRef(0)
  const lyricSource = lyrics?.synced || lyrics?.text || ''
  const parsedLyrics = useMemo(() => parseLyrics(lyricSource), [lyricSource])
  const lineSignature = `${current?.id || ''}|${lyricSource.length}|${parsedLyrics.lines.length}`
  playback.current = { playing, position, duration }
  spectrumGetter.current = getSpectrum
  parsedRef.current = parsedLyrics
  const upcoming = useMemo(() => {
    if (!current) return queue.slice(0, 9)
    const index = queue.findIndex(track => track.id === current.id)
    const after = index >= 0 ? [...queue.slice(index + 1), ...queue.slice(0, index)] : queue.filter(track => track.id !== current.id)
    return after.filter(track => track.id !== current.id).slice(0, 9)
  }, [current, queue])

  useEffect(() => {
    if (!open) return
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null
    const previous = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    const focusTimer = setTimeout(() => {
      const candidates = [...(panel.current?.querySelectorAll<HTMLButtonElement>('.scene-mobile-down, .scene-close') || [])]
      ;(candidates.find(node => node.offsetParent !== null) || closeButton.current)?.focus()
    }, 40)
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { event.preventDefault(); onClose(); return }
      if (event.key !== 'Tab' || !panel.current) return
      const focusable = Array.from(panel.current.querySelectorAll<HTMLElement>('button:not(:disabled),input:not(:disabled),[tabindex="0"]')).filter(node => node.offsetParent !== null)
      if (!focusable.length) return
      const first = focusable[0], last = focusable.at(-1)!
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus() }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus() }
    }
    window.addEventListener('keydown', onKey)
    return () => { clearTimeout(focusTimer); document.body.style.overflow = previous; window.removeEventListener('keydown', onKey); if (opener?.isConnected) opener.focus() }
  }, [open, onClose])

  useEffect(() => {
    generation.current += 1; setLyrics(null); setLyricsPending(false)
    if (!open || !current || !window.desktop?.getTrackLyrics) return
    const ticket = generation.current
    setLyricsPending(true)
    void window.desktop.getTrackLyrics(current.id).then(result => { if (ticket === generation.current) setLyrics(result) }, () => { if (ticket === generation.current) setLyrics({ reason: 'lyrics_unavailable' }) }).finally(() => { if (ticket === generation.current) setLyricsPending(false) })
  }, [open, current?.id, current?.title, current?.artist, focusLyrics])

  useEffect(() => { activeGroup.current = -2 }, [lineSignature])
  useEffect(() => {
    anchor.current = { base: Math.max(0, position), at: performance.now(), playing: Boolean(playing) }
  }, [position, playing, current?.id, open])

  // Lyrics follow the real playback clock between sparse position updates.
  // Spectral glow and beats are derived only from the live audio analyser;
  // when it is silent or disabled the frame decays to zero instead of faking motion.
  useEffect(() => {
    if (!open) return
    const root = scene.current
    if (!root) return
    const reduceQuery = window.matchMedia('(prefers-reduced-motion: reduce)')
    let frame = 0, last = performance.now(), lastSample = 0, lastLive = 0
    const tracker = new PulseBeatTracker(24), silent = new Float32Array(24)
    let beat = 0, live = false
    let levelEnv = 0, lowEnv = 0, midEnv = 0, highEnv = 0, targetLevel = 0, targetLow = 0, targetMid = 0, targetHigh = 0
    const setVar = (name: string, value: number) => root.style.setProperty(name, value.toFixed(3))
    const paintGroup = (group: ActiveLyricGroup | null, reduced: boolean) => {
      const nodes = lineNodes.current
      const currentGroup = group?.start ?? -1
      if (currentGroup === activeGroup.current) return
      activeGroup.current = currentGroup
      for (let index = 0; index < nodes.length; index++) {
        const node = nodes[index]
        if (!node) continue
        const active = !!group && index >= group.start && index <= group.end
        node.classList.toggle('is-active', active)
        node.classList.toggle('is-past', !!group && index < group.start)
        node.classList.toggle('is-upcoming', !!group && index > group.end)
        node.style.setProperty('--line-progress', active ? group!.progress.toFixed(3) : group && index < group.start ? '1' : '0')
      }
      if (group) {
        const node = nodes[group.start], box = lyricsScroll.current
        if (node && box) {
          const boxRect = box.getBoundingClientRect(), rect = node.getBoundingClientRect()
          const top = box.scrollTop + rect.top - boxRect.top - (box.clientHeight - rect.height) / 2
          box.scrollTo({ top: Math.max(0, top), behavior: reduced ? 'auto' : 'smooth' })
        }
      }
    }
    const loop = (now: number) => {
      const dt = Math.min(.1, Math.max(0, (now - last) / 1000)); last = now
      const reduced = reduceQuery.matches || document.documentElement.classList.contains('reduced-motion')
      const state = playback.current, parsed = parsedRef.current
      const sampling = state.playing
      if (now - lastSample >= 30) {
        lastSample = now
        let raw: number[] | null = null
        try { raw = spectrumGetter.current?.() || null } catch { raw = null }
        const bands = normalizeSpectrum(raw, 24)
        live = sampling && bands.some(value => value > .004)
        if (live) {
          lastLive = now
          const moment = tracker.sample(now, bands, true)
          targetLevel = moment.level; targetLow = moment.low; targetMid = moment.mid; targetHigh = moment.high
          if (moment.pulse > 0) beat = Math.max(beat, moment.pulse)
          root.dataset.tempo = String(moment.bpm)
        } else {
          tracker.sample(now, silent, false)
          targetLevel = 0; targetLow = 0; targetMid = 0; targetHigh = 0
          root.dataset.tempo = '0'
        }
      }
      if (!sampling || now - lastLive > 340) live = false
      if (!live) { targetLevel = 0; targetLow = 0; targetMid = 0; targetHigh = 0 }
      const follow = (env: number, target: number, up: number, down: number) => env + (target - env) * (1 - Math.exp(-dt / (target > env ? up : down)))
      levelEnv = follow(levelEnv, targetLevel, .045, .18); lowEnv = follow(lowEnv, targetLow, .04, .16)
      midEnv = follow(midEnv, targetMid, .05, .18); highEnv = follow(highEnv, targetHigh, .04, .12)
      beat *= Math.exp(-dt / .185); if (beat < .002) beat = 0
      setVar('--beat', beat); setVar('--level', levelEnv); setVar('--low', lowEnv)
      setVar('--mid', midEnv); setVar('--high', highEnv); setVar('--kick', Math.min(1, lowEnv * .74 + beat * .42))
      root.dataset.beat = beat > .35 ? 'true' : 'false'
      root.dataset.audio = live ? 'true' : 'false'
      if (parsed.synced) {
        const clock = anchor.current
        let time = clock.base + (clock.playing ? (now - clock.at) / 1000 : 0)
        const total = state.duration > 0 ? state.duration : Number.POSITIVE_INFINITY
        time = Math.max(0, Math.min(total, time))
        const group = activeLyricGroup(parsed.lines, time, state.duration)
        paintGroup(group, reduced)
        if (group && group.start === activeGroup.current) {
          for (let index = group.start; index <= group.end; index++) lineNodes.current[index]?.style.setProperty('--line-progress', group.progress.toFixed(3))
        }
      } else paintGroup(null, reduced)
      frame = requestAnimationFrame(loop)
    }
    frame = requestAnimationFrame(loop)
    return () => {
      cancelAnimationFrame(frame); activeGroup.current = -2
      for (const name of ['--beat', '--level', '--low', '--mid', '--high', '--kick']) root.style.setProperty(name, '0')
      delete root.dataset.beat; delete root.dataset.audio; delete root.dataset.tempo
    }
  }, [open])

  if (!open || !current) return null
  const aura = artworkPalette(current.id || `${current.artist}\n${current.title}`)
  const revealLyrics = () => {
    if (!window.desktop?.getTrackLyrics || lyricsPending) return
    const ticket = ++generation.current; setLyricsPending(true)
    void window.desktop.getTrackLyrics(current.id).then(result => { if (ticket === generation.current) setLyrics(result) }, () => { if (ticket === generation.current) setLyrics({ reason: 'lyrics_unavailable' }) }).finally(() => { if (ticket === generation.current) setLyricsPending(false) })
  }
  return <div ref={scene} className={`pulse-scene ${focusLyrics ? 'is-lyrics' : ''}`} data-wow="true" data-lyrics-synced={parsedLyrics.synced ? 'true' : 'false'} data-audio="false" style={{ '--scene-a': aura.first, '--scene-b': aura.second } as CSSProperties} onMouseDown={event => { if (event.target === event.currentTarget) onClose() }}>
    <div className="scene-atmosphere" aria-hidden="true"><span className="scene-atmos-glow" /><span className="scene-atmos-rings" /><span className="scene-atmos-sweep" /><span className="scene-atmos-dust" /></div>
    <div className="scene-aura" aria-hidden="true"><TrackArtwork track={current} /><span /><span /></div>
    <section ref={panel} className="scene-panel" role="dialog" aria-modal="true" aria-labelledby="pulse-scene-title">
      <header className="scene-mobile-header">
        <button type="button" className="scene-mobile-down" onClick={onClose} aria-label="Свернуть плеер"><ChevronDown size={24} /></button>
        <div className="scene-mobile-now"><span>{buffering ? 'Загружаем' : playing ? 'Сейчас играет' : 'Пауза'}</span><strong>{current.artist}</strong></div>
        <div className="scene-mobile-head-actions">{onShare && <button type="button" className="scene-mobile-share" onClick={onShare} aria-label="Поделиться треком"><Share2 size={19} /></button>}</div>
      </header>
      <header className="scene-header">
        <div className="scene-brand"><i className="focus-prism" aria-hidden="true" /><strong>Pulse</strong><span>{focusLyrics ? 'Текст песни' : 'Сцена'}</span></div>
        <div className={`scene-playing ${playing && !buffering ? 'is-playing' : ''}`} role="status" aria-live="polite"><span className="scene-live-bars" aria-hidden="true"><i /><i /><i /></span><span>{buffering ? 'Загружаем' : playing ? 'Играет сейчас' : 'Пауза'}</span></div>
        <div className="scene-header-actions">{onShare && <button type="button" className="scene-share" aria-label="Поделиться треком" onClick={onShare}><Share2 size={15} /><span>Поделиться</span></button>}<button ref={closeButton} className="scene-close" onClick={onClose} aria-label={focusLyrics ? 'Закрыть текст песни' : 'Закрыть сцену'}><X size={19} /></button></div>
      </header>
      <div className="scene-grid">
        <div className="scene-main">
          <div className="scene-art-wrap"><span className="scene-art-aura" aria-hidden="true" /><PulseVisualizer getSpectrum={getSpectrum} active={playing} variant="rings" className="scene-rings" /><TrackArtwork track={current} className="scene-art" /><PulseVisualizer getSpectrum={getSpectrum} active={playing} variant="ribbon" count={36} className="scene-mobile-wave" /></div>
          <div className="scene-track-copy"><p className="eyebrow">{current.album && current.album !== 'Без альбома' ? current.album : 'Сейчас в Pulse'}</p><h1 id="pulse-scene-title">{current.title}</h1><button className="scene-artist" onClick={onArtist}>{current.artist}<ChevronRight size={14} /></button></div>
          <div className="scene-transport">{onShuffle && <button type="button" className={`scene-mode ${shuffle ? 'is-on' : ''}`} onClick={onShuffle} aria-label={shuffle ? 'Случайный порядок включён' : 'Включить случайный порядок'} aria-pressed={shuffle}><Shuffle size={18} /></button>}<button onClick={onPrevious} aria-label="Предыдущий трек"><SkipBack size={22} fill="currentColor" /></button><button className="scene-play" onClick={onToggle} aria-label={playing ? 'Пауза' : 'Воспроизвести'}>{buffering ? <RefreshCw size={24} className="spin" /> : playing ? <Pause size={25} fill="currentColor" /> : <Play size={25} fill="currentColor" />}</button><button onClick={onNext} aria-label="Следующий трек"><SkipForward size={22} fill="currentColor" /></button>{onRepeat && <button type="button" className={`scene-mode ${repeat !== 'off' ? 'is-on' : ''}`} onClick={onRepeat} aria-label={repeat === 'one' ? 'Повтор одного трека' : repeat === 'all' ? 'Повтор очереди' : 'Включить повтор'} aria-pressed={repeat !== 'off'}>{repeat === 'one' ? <Repeat1 size={18} /> : <Repeat size={18} />}</button>}</div>
          <BufferedSeekbar trackId={current.id} position={position} duration={duration} buffered={buffered} bufferedAhead={bufferedAhead} network={network} buffering={buffering} onSeek={onSeek} getSpectrum={getSpectrum} visualizer playing={playing} />
        </div>
        <aside className="scene-side">
          <section ref={lyricsPanel} className="scene-glass scene-lyrics">
            <div className="scene-side-title"><span>Текст песни</span>{parsedLyrics.lines.length > 0 && <small>{providerLabel(lyrics?.source)}</small>}</div>
            {lyricsPending ? <div className="scene-placeholder"><LoaderCircle className="spin" size={19} /><span>Ищем текст…</span></div> : parsedLyrics.lines.length > 0 ? <>
              <div className="scene-lyrics-hint">{!parsedLyrics.synced ? 'Текст без тайм-кодов — свечение следует за звуком' : 'Нажмите на строку, чтобы перемотать трек'}</div>
              <div ref={lyricsScroll} className="scene-lyrics-scroll">
                {parsedLyrics.lines.map((line, index) => {
                  const time = line.time
                  const seek = time === null ? undefined : () => onSeek(time)
                  const timeLabel = time === null ? '' : lyricClock(time)
                  return <p
                    key={`${index}-${line.time ?? 'p'}-${line.text}`}
                    ref={node => { lineNodes.current[index] = node }}
                    className={seek ? 'lyric-line is-seekable' : 'lyric-line'}
                    role={seek ? 'button' : undefined}
                    tabIndex={seek ? 0 : undefined}
                    title={seek ? `Перейти к ${timeLabel}` : undefined}
                    aria-label={seek ? `${timeLabel} — ${line.text}. Перейти к этой строке` : undefined}
                    onClick={seek}
                    onKeyDown={seek ? event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); seek() } } : undefined}
                  ><span className="lyric-line-text">{line.text}</span></p>
                })}
              </div>
            </> : <div className="scene-placeholder"><p>{lyrics?.reason === 'lyrics_unavailable' ? 'Сервис текстов сейчас не ответил.' : 'Для этого трека текста пока нет.'}</p>{window.desktop?.getTrackLyrics && <button onClick={revealLyrics}><RefreshCw size={13} /> Проверить ещё раз</button>}</div>}
          </section>
          <section className="scene-glass scene-queue"><div className="scene-side-title"><span><ListMusic size={14} /> Далее</span><small>{upcoming.length}</small></div>{upcoming.length ? <div className="scene-queue-list">{upcoming.slice(0, 6).map(track => <button key={track.id} onClick={() => onSelect(track)}><TrackArtwork track={track} className="scene-queue-art" /><span><strong>{track.title}</strong><small>{track.artist}</small></span><i>{Math.floor(track.duration / 60)}:{Math.floor(track.duration % 60).toString().padStart(2, '0')}</i></button>)}</div> : <div className="scene-placeholder"><p>Очередь закончилась.</p></div>}</section>
        </aside>
      </div>
      <footer className="scene-mobile-dock">
        <button type="button" onClick={() => lyricsPanel.current?.scrollIntoView({ behavior: 'smooth', block: 'center' })}><TextQuote size={18} /><span>Текст</span></button>
        <div className={`scene-mobile-live ${playing && !buffering ? 'is-playing' : ''}`} role="status"><span className="scene-live-bars" aria-hidden="true"><i /><i /><i /></span><span>{buffering ? 'Загружаем' : playing ? 'Живой звук' : 'Пауза'}</span></div>
        {onQueue ? <button type="button" onClick={onQueue}><ListMusic size={18} /><span>Очередь</span></button> : <span className="scene-mobile-dock-spacer" />}
      </footer>
    </section>
  </div>
}

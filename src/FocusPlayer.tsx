import { useEffect, useRef, useState } from 'react'
import { Maximize2, Minimize2, Pause, PictureInPicture2, Play, RefreshCw, SkipBack, SkipForward, X } from 'lucide-react'
import type { Track } from './shared/contracts'
import type { BufferedRange, PlaybackNetwork } from './buffering'
import { TrackArtwork, artworkPalette } from './TrackArtwork'
import { PulseAura } from './PulseAura'
import './FocusPlayer.css'

export type FocusMode = 'widget' | 'mini'
type PlayerProps = {
  mode: FocusMode; current?: Track | null; nextTrack?: Track | null; playing: boolean; buffering: boolean; position: number; duration: number
  buffered?: BufferedRange[]; bufferedAhead?: number; network?: PlaybackNetwork; getSpectrum: () => number[] | null; visualizerEnabled: boolean
  ambientEffects?: boolean; onToggle: () => void; onPrevious: () => void; onNext: () => void; onSeek: (position: number) => void; onMode: (mode: FocusMode) => void; onExit: () => void
}

function useClock() {
  const [clock, setClock] = useState(() => new Date())
  useEffect(() => { const timer = setInterval(() => setClock(new Date()), 20_000); return () => clearInterval(timer) }, [])
  return clock.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' })
}

export function FocusPlayer({ mode, current, nextTrack, playing, buffering, position, duration, buffered, bufferedAhead, network, getSpectrum, visualizerEnabled, ambientEffects = true, onToggle, onPrevious, onNext, onSeek, onMode, onExit }: PlayerProps) {
  const clock = useClock()
  const root = useRef<HTMLDivElement>(null)
  const positionRef = useRef(position); positionRef.current = position
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.repeat || event.ctrlKey || event.metaKey || event.altKey) return
      const tag = (event.target as HTMLElement | null)?.tagName
      if (event.key === 'Escape') { event.preventDefault(); onExit(); return }
      if (['INPUT', 'TEXTAREA', 'SELECT'].includes(tag || '')) return
      if (event.key === ' ' && tag !== 'BUTTON') { event.preventDefault(); onToggle() }
      else if (event.key === 'ArrowLeft') { event.preventDefault(); onSeek(Math.max(0, positionRef.current - 5)) }
      else if (event.key === 'ArrowRight') { event.preventDefault(); onSeek(Math.min(duration, positionRef.current + 5)) }
      else if (event.key.toLowerCase() === 'n') onNext()
      else if (event.key.toLowerCase() === 'p') onPrevious()
    }
    window.addEventListener('keydown', onKey)
    root.current?.focus()
    return () => window.removeEventListener('keydown', onKey)
  }, [duration, onExit, onNext, onPrevious, onSeek, onToggle])
  const artwork = current ? <TrackArtwork track={current} className={mode === 'widget' ? 'widget-art' : 'mini-art'} /> : <div className={mode === 'widget' ? 'widget-art empty-art' : 'mini-art empty-art'} />
  const auraPalette = artworkPalette(current ? current.id || (current.artist + String.fromCharCode(10) + current.title) : '')
  const tooltip = buffering ? 'Загружаем трек' : playing ? 'Пауза' : 'Воспроизвести'
  if (mode === 'widget') return <div ref={root} tabIndex={-1} className="focus-scene focus-widget" data-effects={ambientEffects ? 'glow' : 'calm'} aria-label="Виджет Pulse">
    {current && <div className="focus-aura" aria-hidden="true"><TrackArtwork track={current} /></div>}
    <div className="widget-drag" data-tauri-drag-region><span className="focus-mark"><i className="focus-prism" aria-hidden="true" />PULSE</span><time>{clock}</time></div>
    <div className="widget-body"><div className="widget-cover" data-tauri-drag-region>{artwork}<PulseAura getSpectrum={getSpectrum} active={visualizerEnabled && playing} toneA={auraPalette.first} toneB={auraPalette.second} artwork={current?.artwork} className="focus-aura-canvas widget-aura" /></div><div className="widget-copy" data-tauri-drag-region>{current ? <><strong>{current.title}</strong><span>{current.artist}</span></> : <><strong>Тишина</strong><span>Включите трек в Pulse</span></>}</div></div>
    <div className="widget-controls"><button onClick={onMode.bind(null, 'mini')} aria-label="Открыть компактное окно" title="Компактное окно"><Maximize2 size={13} /></button><button onClick={onPrevious} disabled={!current} aria-label="Предыдущий трек"><SkipBack size={14} fill="currentColor" /></button><button className="widget-play" onClick={onToggle} disabled={!current} aria-label={tooltip} title={tooltip}>{buffering ? <RefreshCw size={15} className="spin" /> : playing ? <Pause size={15} fill="currentColor" /> : <Play size={15} fill="currentColor" />}</button><button onClick={onNext} disabled={!current} aria-label="Следующий трек"><SkipForward size={14} fill="currentColor" /></button><button onClick={onExit} aria-label="Вернуть окно Pulse" title="Выйти из виджета (Esc)"><X size={13} /></button></div>
    <div className="widget-progress"><span style={{ width: `${duration > 0 ? Math.min(100, position / duration * 100) : 0}%` }} /></div>
  </div>
  return <div ref={root} tabIndex={-1} className="focus-scene focus-mini" data-effects={ambientEffects ? 'glow' : 'calm'} aria-label="Компактное окно Pulse">
    {current && <div className="focus-aura" aria-hidden="true"><TrackArtwork track={current} /></div>}
    <header data-tauri-drag-region><div className="focus-mark"><i className="focus-prism" aria-hidden="true" />PULSE</div><div className="mini-header-right"><time>{clock}</time><div className="focus-mode-tabs"><button onClick={() => onMode('widget')} aria-label="Режим виджета" title="Виджет на рабочем столе"><PictureInPicture2 size={14} /></button><button className="active" onClick={() => onMode('mini')} aria-label="Компактное окно" title="Компактное окно"><Maximize2 size={14} /></button></div><button className="focus-exit" onClick={onExit} aria-label="Выйти из компактного режима" title="Вернуть Pulse (Esc)"><X size={15} /></button></div></header>
    <main><div className="mini-art-wrap">{artwork}<div className="mini-live"><PulseAura getSpectrum={getSpectrum} active={visualizerEnabled && playing} toneA={auraPalette.first} toneB={auraPalette.second} artwork={current?.artwork} className="focus-aura-canvas mini-aura" /></div></div><div className="mini-copy"><p className="eyebrow">СЕЙЧАС ИГРАЕТ</p><h1>{current?.title || 'Ничего не играет'}</h1><span>{current?.artist || 'Выберите трек в основном окне'}</span>{nextTrack && <small><span className="mini-next-label">Далее</span> {nextTrack.title} — {nextTrack.artist}</small>}</div></main>
    {current && <div className="mini-seek"><div className="mini-seek-times"><span>{clockTime(position)}</span><span>{clockTime(duration)}</span></div><input type="range" aria-label="Позиция воспроизведения" min={0} max={Math.max(1,duration)} step={.1} value={miniRange(position,duration)} disabled={!duration} onChange={event => { const value = Number(event.currentTarget.value); positionRef.current = value; event.currentTarget.style.setProperty('--seek-position', (duration > 0 ? Math.min(100, value / duration * 100) : 0) + '%') }} onPointerUp={event => onSeek(Number(event.currentTarget.value))} onKeyUp={event => { if (['ArrowLeft','ArrowRight','Home','End','PageUp','PageDown'].includes(event.key)) onSeek(Number(event.currentTarget.value)) }} onBlur={event => onSeek(Number(event.currentTarget.value))} style={{'--seek-position':`${duration>0?Math.min(100,position/duration*100):0}%`} as import('react').CSSProperties} /><span className="mini-seek-rail" aria-hidden="true">{(buffered?.length ? buffered : [[Math.max(0,position), position+(bufferedAhead||0)] as BufferedRange]).map(([start,end]) => <i key={`${start}-${end}`} style={{left:`${duration>0?Math.min(100,start/duration*100):0}%`,width:`${duration>0?Math.max(0,Math.min(100,(end-start)/duration*100)):0}%`}} />)}</span></div>}
    <div className="mini-transport"><button onClick={onPrevious} disabled={!current} aria-label="Предыдущий трек"><SkipBack size={20} fill="currentColor" /></button><button className="mini-play" onClick={onToggle} disabled={!current} aria-label={tooltip}>{buffering ? <RefreshCw size={22} className="spin" /> : playing ? <Pause size={22} fill="currentColor" /> : <Play size={22} fill="currentColor" />}</button><button onClick={onNext} disabled={!current} aria-label="Следующий трек"><SkipForward size={20} fill="currentColor" /></button><span className="mini-shortcuts"><span>Space: пауза</span><span>← →: 5 сек</span><span>P / N: трек</span></span></div>
  </div>
}

const clockTime = (seconds:number) => `${Math.floor(Math.max(0,seconds)/60)}:${Math.floor(Math.max(0,seconds)%60).toString().padStart(2,'0')}`

const miniRange = (value:number, max:number) => Math.min(value, Math.max(1,max))

export function FocusChooser({ current, onChoose, onClose }: { current?: Track | null; onChoose: (mode: FocusMode) => void; onClose: () => void }) {
  const close = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null
    const timer = setTimeout(() => close.current?.focus(), 30)
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') onClose() }
    window.addEventListener('keydown', onKey)
    return () => { clearTimeout(timer); window.removeEventListener('keydown', onKey); if (opener?.isConnected) opener.focus() }
  }, [onClose])
  const preview = current ? <TrackArtwork track={current} /> : <span className="chooser-art-fallback" />
  return <div className="focus-chooser-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) onClose() }}><section className="focus-chooser" role="dialog" aria-modal="true" aria-labelledby="focus-chooser-title"><header><div><p className="eyebrow">PULSE НА ЭКРАНЕ</p><h2 id="focus-chooser-title">Оставить музыку рядом</h2><p>Выберите вид. Трек продолжит играть с того же места.</p></div><button ref={close} className="icon-button" onClick={onClose} aria-label="Закрыть выбор режима"><X size={18} /></button></header><div className="focus-options"><button onClick={() => onChoose('widget')}><div className="focus-preview preview-widget"><span className="preview-brand">PULSE</span><div className="preview-widget-art">{preview}</div><div><i /><b /><b /></div><em><span /><span /><span /></em></div><span className="focus-option-copy"><strong>Виджет</strong><span>Маленькая карточка поверх других окон. Обложка, название и управление всегда перед глазами.</span><small><PictureInPicture2 size={13} /> 360 × 150, без рамки</small></span></button><button onClick={() => onChoose('mini')}><div className="focus-preview preview-mini"><span className="preview-brand">PULSE</span><div className="preview-mini-art">{preview}</div><div><i /><i /><i /></div><em><span /><span /><span /></em></div><span className="focus-option-copy"><strong>Компактное окно</strong><span>Отдельный маленький плеер: больше места для обложки, очереди и точной перемотки.</span><small><Maximize2 size={13} /> 560 × 380, можно растянуть</small></span></button></div><footer><span className="focus-free-note">Оба режима сейчас доступны бесплатно</span><span>Esc — выход из сцены</span></footer></section></div>
}

import { useEffect, useRef, useState } from 'react'
import { AudioWaveform, ListMusic, Music2, Pause, PictureInPicture2, Play, RefreshCw, Repeat, Repeat1, Shuffle, SkipBack, SkipForward, TextQuote, Volume1, Volume2, VolumeX, X } from 'lucide-react'
import type { AppSettings, Track } from './shared/contracts'
import { TrackArtwork } from './TrackArtwork'
import { BufferedSeekbar } from './BufferedSeekbar'
import { RangeSlider } from './RangeSlider'
import './VolumeControl.css'
import type { BufferedRange, PlaybackNetwork } from './buffering'

type Props = { current?: Track | null; playing: boolean; buffering: boolean; advertising: boolean; position: number; duration: number; buffered?: BufferedRange[]; bufferedAhead?: number; network?: PlaybackNetwork; volume: number; queueCount: number; canShuffle: boolean; shuffle: boolean; repeat: AppSettings['repeat']; visualizerEnabled?: boolean; visualizerError?: string; getSpectrum?: () => number[] | null; onToggleVisualizer?: () => void; onScene?: () => void; onLyrics?: () => void; onFocus?: () => void; onToggle: () => void; onPrevious: () => void; onNext: () => void; onSeek: (position: number) => void; onVolume: (volume: number, commit?: boolean) => void; onQueue: () => void; onShuffle: () => void; onRepeat: () => void; onArtist: () => void; onInfo: () => void; error: string; onRetry: () => void; onDismissError?: () => void }

/** Owns the transient volume preview so dragging never rerenders the seek bar
 * or transport controls. The parent receives a commit signal at release. */
function VolumeControl({ volume, onVolume }: { volume: number; onVolume: (volume: number, commit?: boolean) => void }) {
  const [previewVolume, setPreviewVolume] = useState<number | null>(null)
  const lastAudible = useRef(volume > 0 ? volume : .5)
  const shownVolume = previewVolume ?? volume
  useEffect(() => { if (volume > 0) lastAudible.current = volume }, [volume])
  useEffect(() => {
    if (previewVolume !== null && Math.abs(volume - previewVolume) < .0001) setPreviewVolume(null)
  }, [volume, previewVolume])

  const changeVolume = (value: number, commit = false) => { setPreviewVolume(value); onVolume(value, commit) }
  const muted = shownVolume === 0
  const VolumeIcon = muted ? VolumeX : shownVolume < .5 ? Volume1 : Volume2
  const toggleMute = () => {
    if (muted) changeVolume(lastAudible.current, true)
    else { lastAudible.current = shownVolume; changeVolume(0, true) }
  }
  return <div className={`volume-control ${muted ? 'is-muted' : ''}`}>
    <button className="player-button volume-button" aria-label={muted ? 'Включить звук' : 'Выключить звук'} aria-pressed={muted} onClick={toggleMute} title={muted ? `Включить звук — ${Math.round(lastAudible.current * 100)}%` : `Выключить звук — ${Math.round(shownVolume * 100)}%`}><VolumeIcon size={17} /></button>
    <div className="volume-slider"><div className="volume-slider-row">
      <RangeSlider className="volume-input" value={shownVolume} min={0} max={1} step={.01} label="Громкость" formatText={value => `${Math.round(value * 100)} процентов`} fillVar="--volume"
        onInput={value => changeVolume(value, false)} onCommit={value => changeVolume(value, true)} onCancel={value => changeVolume(value, true)} />
    </div></div>
  </div>
}

export function PlayerBar({ current, playing, buffering, advertising, position, duration, buffered, bufferedAhead, network, volume, queueCount, canShuffle, shuffle, repeat, visualizerEnabled = false, visualizerError, getSpectrum, onToggleVisualizer, onScene, onLyrics, onFocus, onToggle, onPrevious, onNext, onSeek, onVolume, onQueue, onShuffle, onRepeat, onArtist, onInfo, error, onRetry, onDismissError }: Props) {
  const repeatLabel = repeat === 'off' ? 'Повтор выключен' : repeat === 'all' ? 'Повтор всей очереди' : 'Повтор одного трека'
  return <div className="player-wrap">
    {advertising && <div className="player-info" role="status">VK воспроизводит рекламную вставку в официальном плеере.</div>}{!error && visualizerError && visualizerEnabled && <div className="player-info visualizer-info" role="status">{visualizerError}</div>}{error && <div className="player-error" role="alert"><span>{error}</span><button onClick={onRetry}>Повторить</button>{current?.source === 'vk' && <button onClick={onInfo}>Выбрать источник</button>}{onDismissError && <button className="player-error-dismiss" onClick={onDismissError} aria-label="Закрыть ошибку воспроизведения"><X size={14} /></button>}</div>}
    <div className="player-bar"><div className="now-playing">{current ? <><button className="now-cover-button" onClick={onScene} disabled={!onScene} aria-label={`Открыть сцену Pulse: ${current.title}`} title="Открыть сцену Pulse"><TrackArtwork track={current} className="now-cover" /></button><div className="now-meta"><button className="track-title-button" onClick={onInfo} title="Информация о треке"><strong>{current.title}</strong></button><button className="artist-link" onClick={onArtist} title={`Открыть исполнителя: ${current.artist}`}>{current.artist}</button></div></> : <div className="no-track"><div className="now-cover"><Music2 size={17} /></div><span>Выберите трек</span></div>}</div>
      <div className="player-controls"><div className="transport">
        <button className={`player-button ${shuffle ? 'active' : ''}`} onClick={onShuffle} disabled={!canShuffle} aria-label="Перемешать текущую подборку" aria-pressed={shuffle} title="Перемешать текущую подборку"><Shuffle size={16} /></button>
        <button className="player-button" onClick={onPrevious} disabled={!current} aria-label="Предыдущий трек"><SkipBack size={18} fill="currentColor" /></button>
        <button className="play-button" onClick={onToggle} disabled={!current && !queueCount} aria-label={playing ? 'Пауза' : 'Воспроизвести'}>{buffering ? <RefreshCw size={19} className="spin" /> : playing ? <Pause size={19} fill="currentColor" /> : <Play size={19} fill="currentColor" />}</button>
        <button className="player-button" onClick={onNext} disabled={!current} aria-label="Следующий трек"><SkipForward size={18} fill="currentColor" /></button>
        <button className={`player-button ${repeat !== 'off' ? 'active' : ''}`} onClick={onRepeat} aria-label={repeatLabel} aria-pressed={repeat !== 'off'} title={`${repeatLabel}. Нажмите, чтобы изменить`}>{repeat === 'one' ? <Repeat1 size={16} /> : <Repeat size={16} />}</button>
      </div><BufferedSeekbar trackId={current?.id} position={position} duration={duration} buffered={buffered} bufferedAhead={bufferedAhead} network={network} buffering={buffering} onSeek={onSeek} getSpectrum={getSpectrum} visualizer={visualizerEnabled} playing={playing} /></div>
      <div className="player-options">{onLyrics && <button className="player-button lyrics-button" disabled={!current} onClick={onLyrics} aria-label="Смотреть текст песни" title="Смотреть текст песни"><TextQuote size={17} /></button>}{onToggleVisualizer && <button className={`player-button visualizer-button ${visualizerEnabled ? 'active' : ''}`} onClick={onToggleVisualizer} aria-label={visualizerEnabled ? 'Выключить живой визуализатор' : 'Включить живой визуализатор'} aria-pressed={visualizerEnabled} title={visualizerEnabled ? 'Живой звук включён' : 'Живой звук: реагировать на аудио'}><AudioWaveform size={17} /></button>}{onFocus && <button className="player-button focus-button" onClick={onFocus} aria-label="Режимы фокуса: виджет или компактное окно" title="Оставить Pulse на экране"><PictureInPicture2 size={17} /></button>}<VolumeControl volume={volume} onVolume={onVolume} /><button className="queue-button" onClick={onQueue} aria-label={`Открыть очередь, ${queueCount} треков`}><ListMusic size={18} /><span>Очередь</span>{queueCount > 0 && <b>{queueCount}</b>}</button></div>
    </div>
  </div>
}

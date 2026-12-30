import { useEffect, useId, useRef, useState, type CSSProperties, type PointerEvent } from 'react'
import { normalizeBufferedRanges, type BufferedRange, type PlaybackNetwork } from './buffering'
import { PulseVisualizer } from './PulseVisualizer'
import './BufferedSeekbar.css'

const clock = (seconds: number) => `${Math.floor(Math.max(0, seconds) / 60)}:${Math.floor(Math.max(0, seconds) % 60).toString().padStart(2, '0')}`
type Props = { trackId?: string; position: number; duration: number; buffered?: BufferedRange[]; bufferedAhead?: number; network?: PlaybackNetwork; buffering: boolean; onSeek: (position: number) => void; getSpectrum?: () => number[] | null; visualizer?: boolean; playing?: boolean }

export function BufferedSeekbar({ trackId, position, duration, buffered = [], bufferedAhead = 0, network = 'idle', buffering, onSeek, getSpectrum, visualizer = false, playing = false }: Props) {
  const [preview, setPreview] = useState<number | null>(null)
  const [hover, setHover] = useState<number | null>(null)
  const [focused, setFocused] = useState(false)
  const dragging = useRef(false)
  const suppressPointer = useRef(false)
  const previewRef = useRef<number | null>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const original = useRef(0)
  const currentValue = useRef(0)
  const detachWindow = useRef<(() => void) | null>(null)
  const hintId = useId()
  const total = Number.isFinite(duration) && duration > 0 ? duration : 0
  const safePosition = Number.isFinite(position) ? Math.max(0, Math.min(position, total)) : 0
  const shown = preview ?? safePosition
  currentValue.current = Math.min(safePosition, total || .1)
  const ranges = normalizeBufferedRanges(buffered, total)
  const percent = total > 0 ? Math.min(100, shown / total * 100) : 0
  const stalled = buffering || network === 'stalled' || network === 'recovering' || network === 'offline'
  const label = network === 'offline' ? 'Нет подключения' : network === 'recovering' ? 'Восстанавливаем поток' : buffering || network === 'stalled' ? 'Ожидаем аудио' : network === 'error' ? 'Ошибка загрузки' : bufferedAhead >= 1 ? `В буфере ${clock(bufferedAhead)}` : network === 'loading' ? 'Загружаем аудио' : ranges.length ? 'Аудио загружено' : 'Буфер пока пуст'
  const stagePreview = (value: number) => { previewRef.current = value; setPreview(value) }
  const commit = (value: number) => { const safe = Math.max(0, Math.min(total, value)); stagePreview(safe); onSeek(safe) }
  const releaseWindow = () => { detachWindow.current?.(); detachWindow.current = null }
  const restoreOriginal = () => {
    const element = inputRef.current
    if (element) element.value = String(original.current)
    previewRef.current = null
    setPreview(null)
    setHover(null)
  }
  const resetDrag = () => {
    dragging.current = false
    suppressPointer.current = false
    releaseWindow()
    previewRef.current = null
    setPreview(null)
    setHover(null)
  }
  const finish = (apply: boolean, keepPointerSuppressed = false) => {
    if (!dragging.current) return
    dragging.current = false
    if (apply) {
      suppressPointer.current = false
      releaseWindow()
      commit(Number(inputRef.current?.value ?? original.current))
    } else {
      restoreOriginal()
      suppressPointer.current = keepPointerSuppressed
      if (!keepPointerSuppressed) releaseWindow()
    }
  }
  const point = (event: PointerEvent<HTMLInputElement>) => {
    const rect = event.currentTarget.getBoundingClientRect()
    return Math.max(0, Math.min(total, (event.clientX - rect.left) / Math.max(1, rect.width) * total))
  }
  useEffect(() => {
    if (dragging.current || suppressPointer.current) {
      // The captured pointer still belongs to the previous track. Keep its
      // release listener alive and ignore input until that pointer is lifted.
      dragging.current = false
      suppressPointer.current = true
      original.current = currentValue.current
      previewRef.current = null
      setPreview(null)
      setHover(null)
    } else resetDrag()
  }, [trackId])
  useEffect(() => () => releaseWindow(), [])
  useEffect(() => {
    if (preview === null || dragging.current) return
    if (Math.abs(position - preview) < .5) { previewRef.current = null; setPreview(null); return }
    const timer = setTimeout(() => { previewRef.current = null; setPreview(null) }, 2000)
    return () => clearTimeout(timer)
  }, [preview, position])
  return <div className={`buffered-progress ${visualizer ? 'has-visualizer' : ''} ${stalled ? 'is-waiting' : ''} network-${network}`}>
    <div className="progress-wrap buffered-progress-row"><span className="seek-clock">{clock(shown)}</span>
      <div className={`buffered-seekbar ${focused || hover !== null || preview !== null ? 'is-engaged' : ''}`} style={{ '--seek-position': `${percent}%` } as CSSProperties}>
        {visualizer && <PulseVisualizer getSpectrum={getSpectrum} active={playing && !stalled} variant="ribbon" count={36} className="seek-visualizer" />}
        <div className="seek-rail" aria-hidden="true"><div className="seek-buffer-ranges">{ranges.map(([start, end], index) => <i key={index} className="seek-buffer-segment" style={{ left: `${start / total * 100}%`, width: `${(end - start) / total * 100}%` }} />)}</div><div className="seek-played" /><div className="seek-playhead" /></div>
        {(hover !== null || focused || preview !== null) && total > 0 && <span className="seek-preview" aria-hidden="true" style={{ left: `${Math.max(0, Math.min(100, (preview ?? hover ?? shown) / total * 100))}%` }}>{clock(preview ?? hover ?? shown)}</span>}
        <input ref={inputRef} className="seek-input" aria-label="Позиция воспроизведения" aria-describedby={hintId} aria-valuetext={`${clock(shown)} из ${clock(total)}`} type="range" min={0} max={total || .1} step="0.1" value={Math.min(shown, total || .1)} disabled={!total}
          onFocus={() => setFocused(true)} onBlur={() => setFocused(false)}
          onPointerMove={event => { if (!suppressPointer.current) setHover(point(event)) }} onPointerLeave={() => setHover(null)}
          onPointerDown={event => {
            if (event.button !== 0 || !total) return
            if (dragging.current) finish(true)
            if (suppressPointer.current) { suppressPointer.current = false; releaseWindow(); restoreOriginal() }
            dragging.current = true
            original.current = previewRef.current = Number(event.currentTarget.value)
            const id = event.pointerId
            event.currentTarget.setPointerCapture?.(id)
            const onPointerEnd = (end: globalThis.PointerEvent) => {
              if (end.pointerId !== id) return
              if (dragging.current) finish(end.type === 'pointerup')
              else if (suppressPointer.current) { suppressPointer.current = false; releaseWindow(); restoreOriginal() }
            }
            const onEscape = (key: KeyboardEvent) => {
              if (key.key !== 'Escape' || (!dragging.current && !suppressPointer.current)) return
              key.preventDefault(); key.stopPropagation()
              if (dragging.current) finish(false, true)
            }
            window.addEventListener('pointerup', onPointerEnd, true)
            window.addEventListener('pointercancel', onPointerEnd, true)
            window.addEventListener('keydown', onEscape, true)
            detachWindow.current = () => {
              window.removeEventListener('pointerup', onPointerEnd, true)
              window.removeEventListener('pointercancel', onPointerEnd, true)
              window.removeEventListener('keydown', onEscape, true)
            }
          }}
          onChange={event => {
            if (suppressPointer.current) { event.currentTarget.value = String(original.current); return }
            const value = Number(event.target.value)
            stagePreview(value)
            if (!dragging.current) onSeek(value)
          }}
          onKeyDown={event => {
            if (event.key === 'Escape' && dragging.current) { event.preventDefault(); finish(false); return }
            const delta = event.key === 'ArrowRight' || event.key === 'ArrowUp' ? 5 : event.key === 'ArrowLeft' || event.key === 'ArrowDown' ? -5 : event.key === 'PageUp' ? 30 : event.key === 'PageDown' ? -30 : 0
            if (delta || event.key === 'Home' || event.key === 'End') { event.preventDefault(); commit(event.key === 'Home' ? 0 : event.key === 'End' ? total : shown + delta) }
          }} />
      </div><span className="seek-clock">{total > 0 ? clock(total) : '—:—'}</span>
    </div>
    <span className="sr-only" id={hintId} title={`${label}. Светлая полоса — уже загруженные участки. Стрелки изменяют позицию на пять секунд.`}>{label}</span>
  </div>
}

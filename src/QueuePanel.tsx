import { useLayoutEffect, useRef, useState } from 'react'
import { ArrowDown, ArrowUp, ListMusic, Trash2, X } from 'lucide-react'
import type { Track } from './shared/contracts'
import { TrackArtwork } from './TrackArtwork'
import './QueuePanel.css'

const ROW_HEIGHT = 52
const OVERSCAN = 5

type Props = {
  open: boolean; tracks: Track[]; currentIndex: number; currentId: string | null; playing: boolean
  onClose: () => void; onPlay: (track: Track) => void; onRemove: (id: string) => void
  onMove: (index: number, direction: -1 | 1) => void; onClear: () => void
}

export function QueuePanel({ open, tracks, currentIndex, currentId, playing, onClose, onPlay, onRemove, onMove, onClear }: Props) {
  const list = useRef<HTMLDivElement>(null)
  const panel = useRef<HTMLElement>(null)
  const [viewport, setViewport] = useState({ top: 0, height: 500 })
  const hasTracks = tracks.length > 0

  useLayoutEffect(() => {
    const element = panel.current
    const player = document.querySelector<HTMLElement>('.player-wrap')
    if (!element || !player) return
    const update = () => {
      const gap = window.matchMedia('(max-width: 700px)').matches ? 8 : 12
      const top = player.getBoundingClientRect().top
      element.style.setProperty('--queue-panel-bottom', Math.max(gap, window.innerHeight - top + gap) + 'px')
    }
    update()
    const observer = new ResizeObserver(update)
    observer.observe(player)
    window.addEventListener('resize', update)
    return () => { observer.disconnect(); window.removeEventListener('resize', update) }
  }, [open])

  useLayoutEffect(() => {
    const element = list.current
    if (!open || !element) return
    // Reopening starts beside the current track, even in a large collection.
    // While open, queue edits preserve the user's own scroll position.
    element.scrollTop = currentIndex >= 0 ? Math.max(0, (currentIndex + .5) * ROW_HEIGHT - element.clientHeight / 2) : 0
    const measure = () => setViewport({ top: element.scrollTop, height: element.clientHeight })
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    return () => observer.disconnect()
  }, [open, hasTracks])

  useLayoutEffect(() => {
    const element = list.current
    if (open && element) setViewport({ top: element.scrollTop, height: element.clientHeight })
  }, [open, tracks.length])

  if (!open) return <aside ref={panel} className="queue-panel" aria-hidden="true" />
  const start = Math.max(0, Math.min(tracks.length - 1, Math.floor(viewport.top / ROW_HEIGHT) - OVERSCAN))
  const end = Math.min(tracks.length, Math.ceil((viewport.top + viewport.height) / ROW_HEIGHT) + OVERSCAN)

  return <aside ref={panel} className="queue-panel open queue-panel-virtual" aria-hidden="false">
    <div className="queue-header"><div className="queue-heading"><span className="queue-heading-icon" aria-hidden="true"><ListMusic size={18} /></span><div><p className="eyebrow">Следующая музыка</p><h2>Очередь <span className="queue-count">{tracks.length}</span></h2></div></div><button className="icon-button queue-close" onClick={onClose} aria-label="Закрыть очередь" title="Закрыть очередь"><X size={18} /></button></div>
    {tracks.length ? <>
      <div ref={list} className="queue-list queue-list-virtual" role="list" aria-label="Треки в очереди" tabIndex={0} onScroll={event => setViewport({ top: event.currentTarget.scrollTop, height: event.currentTarget.clientHeight })}>
        <div className="queue-virtual-space" style={{ height: tracks.length * ROW_HEIGHT }}>
          {tracks.slice(start, end).map((track, offset) => {
            const index = start + offset
            return <div className={`queue-row ${track.id === currentId ? 'active' : ''}`} key={track.id} role="listitem" aria-posinset={index + 1} aria-setsize={tracks.length} style={{ top: index * ROW_HEIGHT, height: ROW_HEIGHT }}>
              <span className="queue-number">{index === currentIndex && playing ? <span className="equalizer"><i /><i /><i /></span> : String(index + 1).padStart(2, '0')}</span>
              <TrackArtwork track={track} className="queue-cover" />
              <button className="queue-track" onClick={() => onPlay(track)}><strong>{track.title}</strong><span>{track.artist}</span></button>
              <div className="queue-row-actions"><button className="icon-button tiny-action" disabled={index === 0} onClick={() => onMove(index, -1)} aria-label="Выше" title="Переместить выше"><ArrowUp size={14} /></button><button className="icon-button tiny-action" disabled={index === tracks.length - 1} onClick={() => onMove(index, 1)} aria-label="Ниже" title="Переместить ниже"><ArrowDown size={14} /></button><button className="icon-button tiny-action" onClick={() => onRemove(track.id)} aria-label="Удалить" title="Убрать из очереди"><X size={14} /></button></div>
            </div>
          })}
        </div>
      </div>
      <button className="clear-queue" onClick={onClear}><Trash2 size={15} /> Очистить очередь</button>
    </> : <div className="queue-empty"><ListMusic size={28} /><strong>Очередь пуста</strong><span>Добавьте треки из библиотеки, чтобы начать.</span></div>}
  </aside>
}

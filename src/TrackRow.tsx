import { useCallback, useRef, useState, type KeyboardEvent, type MouseEvent } from 'react'
import { Check, Cloud, FileAudio, HardDrive, Info, ListMusic, LoaderCircle, Mic2, MoreHorizontal, Pause, Play, Plus, Share2, Trash2, Upload } from 'lucide-react'
import type { Track } from './shared/contracts'
import { TrackArtwork } from './TrackArtwork'
import { TrackLanguageBadge } from './TrackLanguageBadge'
import { PulseMenu, type PulseMenuItem } from './PulseMenu'

type Props = { track: Track; index: number; active: boolean; playing: boolean; onPlay: () => void; onArtist: () => void; onInfo: () => void; onQueue: () => void; onShare?: () => void; onRemove?: () => void; removeDisabled?: boolean; removeLabel?: string; onAttachSource?: () => void; onAddPlaylist?: () => void; onAddVk?: () => void; onAddSoundCloud?: () => void; onAddYandex?: () => void; adding?: boolean; added?: boolean }
export function TrackRow({ track, active, playing, onPlay, onArtist, onInfo, onQueue, onShare, onRemove, removeDisabled, removeLabel, onAttachSource, onAddPlaylist, onAddVk, onAddSoundCloud, onAddYandex, adding, added }: Props) {
  const [menu, setMenu] = useState<{ x: number; y: number } | { anchor: DOMRect } | null>(null)
  const more = useRef<HTMLButtonElement>(null), row = useRef<HTMLDivElement>(null)
  const duration = Math.floor(track.duration / 60) + ':' + Math.floor(track.duration % 60).toString().padStart(2, '0')
  const saved = added || track.source === 'vk' && track.remote?.inLibrary !== false || track.source === 'soundcloud' && track.soundcloud?.inLibrary === true || track.source === 'yandex' && track.remote?.inLibrary === true
  const saveAction = onAddSoundCloud || onAddVk || onAddYandex
  const saveLabel = track.source === 'local' ? 'Загрузить в VK' : track.source === 'soundcloud' || track.source === 'yandex' ? 'Сохранить в мою музыку Pulse' : 'Добавить в мою музыку VK'
  const items: PulseMenuItem[] = [
    { id: 'play', label: playing ? 'Пауза' : 'Воспроизвести', icon: playing ? Pause : Play, hint: 'Enter', onSelect: onPlay },
    { id: 'queue', label: 'Добавить в очередь', icon: ListMusic, onSelect: onQueue },
    { id: 'info', label: 'О треке', icon: Info, onSelect: onInfo, separatorBefore: true },
    { id: 'artist', label: 'Открыть исполнителя', icon: Mic2, onSelect: onArtist },
    ...(onShare ? [{ id: 'share', label: 'Поделиться', icon: Share2, onSelect: onShare }] : []),
    ...(onAddPlaylist ? [{ id: 'playlist', label: 'Добавить в плейлист', icon: Plus, onSelect: onAddPlaylist }] : []),
    ...(saveAction && !saved ? [{ id: 'save', label: saveLabel, icon: Upload, disabled: adding, onSelect: saveAction, separatorBefore: true }] : []),
    ...(onAttachSource ? [{ id: 'source', label: 'Выбрать исходный файл', icon: FileAudio, onSelect: onAttachSource }] : []),
    ...(onRemove ? [{ id: 'remove', label: removeLabel || 'Удалить трек', icon: Trash2, danger: true, disabled: removeDisabled, onSelect: onRemove, separatorBefore: true }] : []),
  ]
  const close = useCallback(() => setMenu(null), [])
  const openAt = (x: number, y: number) => setMenu({ x, y })
  const keyboard = (event: KeyboardEvent<HTMLDivElement>) => {
    // Split button semantics stay intact: Enter on a button invokes that button.
    if (event.target !== event.currentTarget || !['ContextMenu', 'F10'].includes(event.key) && !(event.shiftKey && event.key === 'F10')) return
    event.preventDefault()
    const rect = row.current?.getBoundingClientRect()
    if (rect) openAt(rect.left + Math.min(190, rect.width / 3), Math.min(rect.bottom - 8, window.innerHeight - 75))
  }
  return <div ref={row} className={`track-row ${active ? 'active' : ''} ${menu ? 'menu-open' : ''}`} role="listitem" data-track-id={track.id} data-source={track.source} aria-current={active ? 'true' : undefined} onKeyDown={keyboard} onContextMenu={(event: MouseEvent<HTMLDivElement>) => { event.preventDefault(); event.stopPropagation(); openAt(event.clientX, event.clientY) }}>
    <button className="track-index" onClick={onPlay} aria-label={`${playing ? 'Пауза' : 'Воспроизвести'} ${track.title}`}>
      <TrackArtwork track={track}><span className={`track-cover-overlay ${active ? 'is-active' : ''}`}>{playing ? <Pause size={16} fill="currentColor" /> : <Play size={16} fill="currentColor" />}</span></TrackArtwork>
    </button>
    <div className="track-meta"><div className="track-title-line"><button className="track-title-button" onClick={onPlay} title={track.title}><strong>{track.title}</strong></button><TrackLanguageBadge track={track} /></div><span className="track-details"><button className="artist-link" onClick={onArtist} title={`Открыть исполнителя: ${track.artist}`}>{track.artist}</button>{track.album && track.album !== 'Без альбома' && <span className="track-album">{track.album}</span>}</span></div>
    <span className="track-source" title={{ vk: 'Трек из VK', soundcloud: 'Трек из SoundCloud', yandex: 'Трек из Яндекс Музыки', local: 'Локальный файл' }[track.source]}>{track.source === 'vk' ? <span className="source-mark">VK</span> : track.source === 'soundcloud' ? <span className="source-mark">SC</span> : track.source === 'yandex' ? <span className="source-mark">Я</span> : <><HardDrive size={12} aria-hidden="true" /><span>Файл</span></>}</span><span className="track-duration">{duration}</span>
    <div className="track-actions">{adding ? <button className="icon-button track-add" disabled aria-label="Сохраняем трек"><LoaderCircle size={17} className="spin" /></button> : saved ? <span className="track-saved" title={track.source === 'soundcloud' || track.source === 'yandex' ? 'В вашей музыке Pulse' : 'В вашей музыке VK'} aria-label={track.source === 'soundcloud' || track.source === 'yandex' ? 'В вашей музыке Pulse' : 'В вашей музыке VK'}><Check size={15} /></span> : saveAction ? <button className="icon-button track-add" onClick={saveAction} aria-label={saveLabel} title={saveLabel}><Plus size={17} /></button> : null}
      {onRemove && <button className="icon-button track-delete" onClick={onRemove} disabled={removeDisabled} aria-label={removeLabel || 'Удалить трек'} title={removeDisabled ? 'Подключите VK и дождитесь окончания операции' : removeLabel || 'Удалить трек'}><Trash2 size={16} /></button>}
      <div className="more-wrap"><button ref={more} type="button" className="icon-button row-action" onClick={() => setMenu(menu ? null : { anchor: more.current!.getBoundingClientRect() })} aria-label="Дополнительные действия" aria-haspopup="menu" aria-expanded={Boolean(menu)}><MoreHorizontal size={18} /></button>{menu && <PulseMenu items={items} position={menu} label={`Действия с треком «${track.title}»`} onClose={close} restoreFocus={() => more.current?.focus({ preventScroll: true })}/>}</div>
    </div>
  </div>
}

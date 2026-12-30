import { useEffect, useState } from 'react'
import { getCurrentWindow } from '@tauri-apps/api/window'
import { Copy, Minus, Square, X } from 'lucide-react'
import type { Track } from './shared/contracts'
import './PulseTitlebar.css'

type Props = { current?: Track | null; playing: boolean; onOpenScene?: () => void }

/** Pulse-owned title bar for the undecorated Windows window. Browser previews
 * and Android keep their regular shell; macOS keeps the native traffic lights. */
export function PulseTitlebar({ current, playing, onOpenScene }: Props) {
  const [native] = useState(() => typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window && /Windows/i.test(navigator.userAgent) && document.documentElement.dataset.platform !== 'android')
  const [maximized, setMaximized] = useState(false)
  useEffect(() => {
    if (!native) return
    const appWindow = getCurrentWindow()
    let disposed = false
    let unlisten: (() => void) | undefined
    void appWindow.isMaximized().then(value => { if (!disposed) setMaximized(value) }).catch(() => {})
    void appWindow.onResized(() => { void appWindow.isMaximized().then(value => { if (!disposed) setMaximized(value) }).catch(() => {}) }).then(stop => { if (disposed) stop(); else unlisten = stop }).catch(() => {})
    return () => { disposed = true; unlisten?.() }
  }, [native])
  if (!native) return null
  const appWindow = getCurrentWindow()
  const toggleMaximize = () => { void appWindow.toggleMaximize().then(() => appWindow.isMaximized()).then(setMaximized).catch(() => {}) }
  return <header className="pulse-titlebar" data-tauri-drag-region onContextMenu={event => event.stopPropagation()} onDoubleClick={event => { if ((event.target as HTMLElement).closest('button')) return; toggleMaximize() }}>
    <div className="pulse-titlebar-brand" data-tauri-drag-region>
      <span className="pulse-titlebar-mark" aria-hidden="true"><i /><i /><i /></span>
      <strong>PULSE</strong>
      <span className="pulse-titlebar-version">1.0</span>
    </div>
    <div className="pulse-titlebar-center" data-tauri-drag-region>
      {current ? <button type="button" className={`pulse-titlebar-track ${playing ? 'is-playing' : ''}`} onClick={onOpenScene} title="Открыть сцену Pulse" aria-label={`Сейчас ${playing ? 'играет' : 'на паузе'}: ${current.title} — ${current.artist}. Открыть сцену Pulse`}>
        <span className="pulse-titlebar-dot" aria-hidden="true" />
        <span className="pulse-titlebar-kicker">{playing ? 'Играет' : 'Пауза'}</span>
        <strong>{current.title}</strong>
        <span className="pulse-titlebar-sep" aria-hidden="true">·</span>
        <em>{current.artist}</em>
      </button> : <span className="pulse-titlebar-idle" data-tauri-drag-region><i aria-hidden="true" />Pulse готов к музыке</span>}
    </div>
    <div className="pulse-titlebar-controls">
      <button type="button" className="pulse-titlebar-button" onClick={() => void appWindow.minimize().catch(() => {})} aria-label="Свернуть окно" title="Свернуть"><Minus size={13} strokeWidth={1.7} /></button>
      <button type="button" className="pulse-titlebar-button" onClick={toggleMaximize} aria-label={maximized ? 'Восстановить окно' : 'Развернуть окно'} title={maximized ? 'Восстановить' : 'Развернуть'}>{maximized ? <Copy size={12} strokeWidth={1.7} /> : <Square size={11} strokeWidth={1.7} />}</button>
      <button type="button" className="pulse-titlebar-button pulse-titlebar-close" onClick={() => void appWindow.close().catch(() => {})} aria-label="Закрыть окно" title="Закрыть"><X size={14} strokeWidth={1.7} /></button>
    </div>
  </header>
}

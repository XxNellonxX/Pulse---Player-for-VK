import { useEffect, useRef } from 'react'
import type { Track } from './shared/contracts'

const TRAY_BANDS = 5
const TRAY_FRAME_MS = 240
const IDLE_SHAPE = [0.28, 0.52, 0.82, 0.52, 0.28]

/** Fold the 24-band spectrum into five chunky bands for the tiny tray icon. */
export function foldTrayBands(spectrum: number[] | null, previous?: number[]): number[] {
  if (!spectrum || !spectrum.length) return IDLE_SHAPE.slice()
  const next = IDLE_SHAPE.map((_, band) => {
    const start = Math.floor((band * spectrum.length) / TRAY_BANDS)
    const end = Math.max(start + 1, Math.floor(((band + 1) * spectrum.length) / TRAY_BANDS))
    const slice = spectrum.slice(start, end).map(value => (Number.isFinite(value) ? Math.max(0, Math.min(1, value)) : 0))
    const peak = Math.max(...slice)
    const mean = slice.reduce((sum, value) => sum + value, 0) / slice.length
    return peak * 0.62 + mean * 0.38
  })
  if (!previous || previous.length !== next.length) return next
  // Quick attack, calm release: the icon jumps on beats and settles gently.
  return next.map((value, index) => {
    const before = previous[index] || 0
    const rate = value > before ? 0.72 : 0.34
    return before + (value - before) * rate
  })
}

/** True when the desktop shell exposes the tray and taskbar bridges. */
export function desktopIndicatorsAvailable() {
  return typeof window !== 'undefined' && Boolean(window.desktop?.setTrayVisualizer)
}

type IndicatorInput = {
  enabled: boolean
  current: Track | null
  playing: boolean
  position: number
  duration: number
  getSpectrum: () => number[] | null
}

/**
 * Drives the Windows tray mini-visualizer (about four frames per second,
 * only while music is playing) and the taskbar progress indicator (at most
 * once a second, or immediately when play state or percent bucket changes).
 */
export function useDesktopIndicators({ enabled, current, playing, position, duration, getSpectrum }: IndicatorInput) {
  const smoothed = useRef<number[] | null>(null)
  const progressRef = useRef({ currentId: current?.id || '', position, duration, playing })
  progressRef.current = { currentId: current?.id || '', position, duration, playing }
  const spectrumRef = useRef(getSpectrum)
  spectrumRef.current = getSpectrum

  const trackKey = current ? current.id : ''
  const trackTitle = current?.title || ''
  const trackArtist = current?.artist || ''

  useEffect(() => {
    if (!enabled) return
    const api = window.desktop
    if (!api?.setTrayVisualizer) return
    let disposed = false
    let lastTooltip = ''
    const tooltip = trackKey ? 'Pulse · ' + trackTitle + (trackArtist ? ' — ' + trackArtist : '') : 'Pulse'
    const send = (levels: number[], active: boolean, text: string | null) => {
      const result = api.setTrayVisualizer?.(levels, active, text)
      if (result && typeof (result as Promise<void>).catch === 'function') void (result as Promise<void>).catch(() => {})
    }
    const tick = () => {
      if (disposed) return
      if (!playing || !trackKey) return
      let raw: number[] | null = null
      try { raw = spectrumRef.current?.() || null } catch { raw = null }
      smoothed.current = foldTrayBands(raw, smoothed.current || undefined)
      const text = tooltip !== lastTooltip ? tooltip : null
      lastTooltip = tooltip
      send(smoothed.current, true, text)
    }
    if (playing && trackKey) {
      send(IDLE_SHAPE.slice(), true, tooltip)
      lastTooltip = tooltip
    } else {
      send([], false, tooltip)
      lastTooltip = tooltip
    }
    const timer = window.setInterval(tick, TRAY_FRAME_MS)
    return () => {
      disposed = true
      window.clearInterval(timer)
      smoothed.current = null
      send([], false, tooltip)
    }
  }, [enabled, playing, trackKey, trackTitle, trackArtist])

  useEffect(() => {
    if (!enabled) return
    const api = window.desktop
    if (!api?.setTaskbarProgress) return
    let lastKey = ''
    const tick = () => {
      const snapshot = progressRef.current
      const usable = Boolean(snapshot.currentId) && Number.isFinite(snapshot.duration) && snapshot.duration > 0
      const percent = usable ? Math.max(0, Math.min(100, (snapshot.position / snapshot.duration) * 100)) : null
      const key = percent == null ? 'off' : (snapshot.playing ? 'play' : 'pause') + ':' + Math.round(percent)
      if (key === lastKey) return
      lastKey = key
      const result = api.setTaskbarProgress?.(percent, snapshot.playing)
      if (result && typeof (result as Promise<void>).catch === 'function') void (result as Promise<void>).catch(() => {})
    }
    tick()
    const timer = window.setInterval(tick, 500)
    return () => {
      window.clearInterval(timer)
      const result = api.setTaskbarProgress?.(null, false)
      if (result && typeof (result as Promise<void>).catch === 'function') void (result as Promise<void>).catch(() => {})
    }
  }, [enabled])
}

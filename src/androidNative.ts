export type AndroidMediaCommand = 'play' | 'pause' | 'next' | 'previous' | 'seek'

export type AndroidMediaState = {
  title: string
  artist: string
  album: string
  artworkUrl: string
  playing: boolean
  positionMs: number
  durationMs: number
}

declare global {
  interface Window {
    PulseAndroid?: {
      updatePlayback(payload: string): void
      shareText(text: string, title: string): void
      getInsets?(): string
      setLockscreenControls?(enabled: boolean): void
    }
    __pulseNativeMedia?: (command: AndroidMediaCommand, positionMs?: number) => void
    __pulseAndroidBack?: () => boolean
    __pulseApplyInsets?: (payload: string) => void
  }
}

export const isPulseAndroid = () => typeof document !== 'undefined' && document.documentElement.dataset.platform === 'android'

let lastSent = ''
let lastPosition = -1
let lastSentAt = 0
let pending: AndroidMediaState | null = null
let timer: ReturnType<typeof setTimeout> | null = null

function send(state: AndroidMediaState) {
  if (!isPulseAndroid() || !window.PulseAndroid || !state.title) return
  lastSent = JSON.stringify(state)
  lastPosition = state.positionMs
  lastSentAt = Date.now()
  try { window.PulseAndroid.updatePlayback(lastSent) } catch { /* Native controls are optional in browser previews. */ }
}

/** Publishes current media state to the Android MediaSession and notification. */
export function syncAndroidMedia(state: AndroidMediaState) {
  if (!isPulseAndroid() || !window.PulseAndroid || !state.title) return
  const normalized: AndroidMediaState = {
    ...state,
    title: state.title.slice(0, 300), artist: state.artist.slice(0, 300), album: state.album.slice(0, 300),
    artworkUrl: state.artworkUrl.startsWith('https://') ? state.artworkUrl.slice(0, 2048) : '',
    positionMs: Math.max(0, Math.round(state.positionMs)), durationMs: Math.max(0, Math.round(state.durationMs)),
  }
  const signature = JSON.stringify({ ...normalized, positionMs: 0, durationMs: 0 })
  const previousSignature = lastSent ? JSON.stringify({ ...JSON.parse(lastSent), positionMs: 0, durationMs: 0 }) : ''
  const elapsed = Date.now() - lastSentAt
  if (signature !== previousSignature || elapsed >= 1000 || Math.abs(normalized.positionMs - lastPosition) >= 10000) {
    if (timer) { clearTimeout(timer); timer = null }
    pending = null
    send(normalized)
    return
  }
  pending = normalized
  if (!timer) timer = setTimeout(() => {
    timer = null
    if (pending) { const next = pending; pending = null; send(next) }
  }, Math.max(200, 1000 - elapsed))
}

export function initAndroidBridge() {
  if (!isPulseAndroid()) return
  const applyInsets = (payload?: string) => {
    if (!payload) return
    try {
      const value = JSON.parse(payload) as { top?: number; bottom?: number; left?: number; right?: number }
      const root = document.documentElement.style
      const px = (input: unknown) => `${Math.max(0, Number.isFinite(Number(input)) ? Number(input) : 0).toFixed(1)}px`
      root.setProperty('--pulse-inset-top', px(value.top))
      root.setProperty('--pulse-inset-bottom', px(value.bottom))
      root.setProperty('--pulse-inset-left', px(value.left))
      root.setProperty('--pulse-inset-right', px(value.right))
    } catch { /* Native insets are optional in browser previews. */ }
  }
  window.__pulseApplyInsets = applyInsets
  try { applyInsets(window.PulseAndroid?.getInsets?.()) } catch { /* Keep CSS env() fallbacks. */ }
  window.__pulseNativeMedia = (command, positionMs = 0) => {
    window.dispatchEvent(new CustomEvent('pulse-android-media', { detail: { command, positionMs } }))
  }
}

/** Android: show or hide the player controls on the lock screen. */
export function applyAndroidLockscreen(enabled: boolean) {
  if (!isPulseAndroid() || !window.PulseAndroid?.setLockscreenControls) return
  try { window.PulseAndroid.setLockscreenControls(enabled) } catch { /* Native controls are optional in browser previews. */ }
}

export function shareTextAndroid(text: string, title: string) {
  if (!isPulseAndroid() || !window.PulseAndroid) return false
  try { window.PulseAndroid.shareText(text, title); return true } catch { return false }
}

import { useCallback, useEffect, useRef, useState } from 'react'
import type { AppSettings, PersistedState, SoundCloudTrackRef, Track, VkSnapshot, YandexTrackRef } from './shared/contracts'
import { normalizeEqualizer } from './shared/equalizer'
import { normalizeCollections } from './shared/collectionImports'
import { normalizeLanguageFields, preserveLanguageFields } from './shared/language'

export const defaultSettings: AppSettings = {
  theme: 'dark', style: 'minimal', accent: '#bdff62', density: 'comfortable', textScale: 1,
  reducedMotion: false, volume: 0.7, repeat: 'off', shuffle: false, closeToTray: false,
  autoplay: false, autoSkip: true, equalizer: normalizeEqualizer(undefined), visualizerEnabled: true, ambientEffects: true, lockscreenControls: true, preferSoundCloud: true, preferExplicit: false,
  displayName: '',
  networkBypass: false,
}
export const initialState: PersistedState = {
  version: 1, tracks: [], playlists: [], history: [], queue: [], currentTrackId: null,
  position: 0, settings: defaultSettings,
}
export function normalizeSettings(value: unknown): AppSettings {
  const input = value && typeof value === 'object' ? value as Partial<AppSettings> : {}
  const number = (value: unknown, fallback: number, min: number, max: number) => typeof value === 'number' && Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : fallback
  return {
    ...defaultSettings,
    theme: ['dark', 'light', 'system', 'high-contrast'].includes(input.theme || '') ? input.theme! : defaultSettings.theme,
    style: ['minimal', 'compact', 'soft'].includes(input.style || '') ? input.style! : defaultSettings.style,
    ...(typeof input.palette === 'string' && /^[a-z0-9-]{1,40}$/.test(input.palette) ? { palette: input.palette } : {}),
    accent: typeof input.accent === 'string' && /^#[\da-f]{6}$/i.test(input.accent) ? input.accent : defaultSettings.accent,
    density: input.density === 'compact' ? 'compact' : 'comfortable',
    textScale: number(input.textScale, 1, .85, 1.3), volume: number(input.volume, .7, 0, 1),
    repeat: input.repeat === 'all' || input.repeat === 'one' ? input.repeat : 'off',
    reducedMotion: input.reducedMotion === true, shuffle: input.shuffle === true,
    closeToTray: input.closeToTray === true, autoplay: input.autoplay === true,
    autoSkip: typeof input.autoSkip === 'boolean' ? input.autoSkip : defaultSettings.autoSkip,
    equalizer: normalizeEqualizer(input.equalizer),
    // Живой звук is part of the player now: keep it on for every saved profile.
    visualizerEnabled: true,
    ambientEffects: input.ambientEffects !== false,
    lockscreenControls: input.lockscreenControls !== false,
    displayName: typeof input.displayName === 'string' ? input.displayName.replace(/\s+/g, ' ').trim().slice(0, 48) : '',
    // Retain the legacy field for profile compatibility, but do not restore
    // the removed uncensored mode from an older saved profile.
    preferSoundCloud: input.preferSoundCloud !== false, preferExplicit: false,
    networkBypass: input.networkBypass === true,
  }
}
function normalizeTrack(value: unknown): Track | null {
  if (!value || typeof value !== 'object') return null
  const item = value as Partial<Track>
  if (typeof item.id !== 'string' || !item.id) return null
  const source = item.source === 'vk' ? 'vk' : item.source === 'soundcloud' ? 'soundcloud' : item.source === 'yandex' ? 'yandex' : 'local'
  let soundcloud: SoundCloudTrackRef | undefined
  if (source === 'soundcloud') {
    const ref = item.soundcloud
    const uploader = ref?.uploader
    if (!ref || typeof ref.id !== 'string' || !/^[1-9]\d{0,19}$/.test(ref.id) || item.id !== `sc-${ref.id}`) return null
    if (uploader && (typeof uploader.id !== 'string' || !/^[1-9]\d{0,19}$/.test(uploader.id) || typeof uploader.username !== 'string' || !uploader.username.trim())) return null
    soundcloud = {
      id: ref.id,
      permalinkUrl: typeof ref.permalinkUrl === 'string' && /^https:\/\/(?:(?:www|m)\.)?soundcloud\.com\//i.test(ref.permalinkUrl) ? ref.permalinkUrl : undefined,
      uploader: uploader ? {
        id: uploader.id, username: uploader.username.slice(0, 200),
        permalinkUrl: typeof uploader.permalinkUrl === 'string' && /^https:\/\/(?:(?:www|m)\.)?soundcloud\.com\//i.test(uploader.permalinkUrl) ? uploader.permalinkUrl : undefined,
        avatarUrl: typeof uploader.avatarUrl === 'string' && /^https:\/\//i.test(uploader.avatarUrl) ? uploader.avatarUrl : undefined,
        fullName: typeof uploader.fullName === 'string' ? uploader.fullName.slice(0, 200) : undefined,
        followers: Number.isFinite(Number(uploader.followers)) ? Math.max(0, Number(uploader.followers)) : undefined,
        trackCount: Number.isFinite(Number(uploader.trackCount)) ? Math.max(0, Number(uploader.trackCount)) : undefined,
        description: typeof uploader.description === 'string' ? uploader.description.slice(0, 2000) : undefined,
        verified: uploader.verified === true,
      } : undefined,
      streamable: ref.streamable === true,
      searchResult: ref.searchResult === true,
      inLibrary: ref.inLibrary === true,
    }
  }
  let yandex: YandexTrackRef | undefined
  if (source === 'yandex') {
    const ref = item.yandex
    const rawId = ref?.id || item.id.replace(/^ya-/, '')
    if (!/^[1-9]\d{0,18}$/.test(rawId) || item.id !== `ya-${rawId}`) return null
    yandex = {
      id: rawId,
      albumId: typeof ref?.albumId === 'string' && /^[1-9]\d{0,18}$/.test(ref.albumId) ? ref.albumId : undefined,
      webUrl: typeof ref?.webUrl === 'string' && /^https:\/\/music\.yandex\.(?:ru|com|kz|by|uz)\//.test(ref.webUrl) ? ref.webUrl : undefined,
      inLibrary: ref?.inLibrary === true,
      previewOnly: ref?.previewOnly === true,
      previewDuration: Number.isFinite(Number(ref?.previewDuration)) ? Math.max(0, Number(ref?.previewDuration)) : undefined,
    }
  }
  return {
    id: item.id, title: typeof item.title === 'string' && item.title.trim() ? item.title : 'Без названия',
    artist: typeof item.artist === 'string' && item.artist.trim() ? item.artist : 'Неизвестный исполнитель',
    album: typeof item.album === 'string' ? item.album : '', duration: Number.isFinite(Number(item.duration)) ? Number(item.duration) : 0,
    artwork: typeof item.artwork === 'string' ? item.artwork : undefined, url: typeof item.url === 'string' ? item.url : '',
    source, addedAt: Number.isFinite(Number(item.addedAt)) ? Number(item.addedAt) : Date.now(),
    available: source === 'soundcloud' ? soundcloud?.streamable === true : item.available !== false, remote: item.remote,
    soundcloud, yandex,
    version: typeof item.version === 'string' ? item.version.slice(0, 200) : undefined,
    isrc: typeof item.isrc === 'string' ? item.isrc : undefined,
    explicit: typeof item.explicit === 'boolean' ? item.explicit : undefined,
    artistCard: item.artistCard === 'present' || item.artistCard === 'absent' ? item.artistCard : 'unknown',
    ...normalizeLanguageFields(item),
    artistRefs: Array.isArray(item.artistRefs) ? item.artistRefs.filter(ref => ref && typeof ref.id === 'string' && /^[\w-]{1,100}$/.test(ref.id) && typeof ref.name === 'string').slice(0, 20).map(ref => ({ id: ref.id, name: ref.name, ...(ref.provider === 'soundcloud' ? { provider: 'soundcloud' as const } : {}) })) : undefined,
  }
}
export function hydrateState(value: unknown): PersistedState {
  if (!value || typeof value !== 'object') return initialState
  const candidate = value as Partial<PersistedState>
  const tracks = Array.isArray(candidate.tracks) ? candidate.tracks.map(normalizeTrack).filter((track): track is Track => Boolean(track)) : []
  const ids = new Set(tracks.map(track => track.id))
  const queue = Array.isArray(candidate.queue) ? [...new Set(candidate.queue.filter(id => typeof id === 'string' && ids.has(id)))] : []
  const queueIds = new Set(queue)
  const queueSource = Array.isArray(candidate.queueSource) ? [...new Set(candidate.queueSource.filter(id => typeof id === 'string' && queueIds.has(id)))].slice(0, 100_000) : []
  const playlists = Array.isArray(candidate.playlists) ? candidate.playlists.filter(item => item && typeof item.id === 'string' && typeof item.title === 'string').map(item => ({ ...item, id: item.id, title: item.title.trim() || 'Без названия', trackIds: Array.isArray(item.trackIds) ? item.trackIds.filter(id => typeof id === 'string' && ids.has(id)) : [], createdAt: Number(item.createdAt) || Date.now() })) : []
  return { ...initialState, ...candidate, tracks, playlists, serviceImports: normalizeCollections(candidate.serviceImports, ids), history: Array.isArray(candidate.history) ? candidate.history.filter(id => typeof id === 'string' && ids.has(id)) : [], queue, queueSource, currentTrackId: typeof candidate.currentTrackId === 'string' && ids.has(candidate.currentTrackId) ? candidate.currentTrackId : null, position: Number.isFinite(Number(candidate.position)) ? Math.max(0, Number(candidate.position)) : 0, settings: normalizeSettings(candidate.settings) }
}
export function mergeTracks(existing: Track[], incoming: Track[]): Track[] {
  const known = new Map(existing.map(track => [track.id, track]))
  for (const track of incoming) known.set(track.id, preserveLanguageFields(known.get(track.id), track))
  return [...known.values()]
}
export function applyVkSnapshot(previous: PersistedState, snapshot: VkSnapshot): PersistedState {
  if (snapshot.complete !== true || !Array.isArray(snapshot.playlists) || !Array.isArray(snapshot.tracks)) return previous
  const known = new Map(previous.tracks.map(track => [track.id, track]))
  const incoming = new Set(snapshot.tracks.map(track => track.id))
  const pinned = new Set([...previous.queue, ...previous.history, ...(previous.currentTrackId ? [previous.currentTrackId] : []), ...previous.playlists.filter(playlist => !playlist.remote).flatMap(playlist => playlist.trackIds)])
  const transient = previous.tracks.filter(track => track.source === 'vk' && track.remote?.inLibrary === false && (snapshot.mode !== 'web' || track.remote?.searchResult === true) && pinned.has(track.id) && !incoming.has(track.id))
  const tracks = [...previous.tracks.filter(track => track.source !== 'vk'), ...snapshot.tracks.map(track => {
    const old = known.get(track.id)
    const next = preserveLanguageFields(old, { ...track, artistCard: track.artistCard || 'unknown' as const, addedAt: old?.addedAt ?? track.addedAt })
    return old && old.title === next.title && old.artist === next.artist && old.album === next.album && old.duration === next.duration && old.artwork === next.artwork && old.url === next.url && old.available === next.available && old.source === next.source && old.version === next.version && old.isrc === next.isrc && old.explicit === next.explicit && old.artistCard === next.artistCard && old.language === next.language && old.languageSource === next.languageSource && old.languageConfidence === next.languageConfidence && old.languageEnglishShare === next.languageEnglishShare && old.languageCheckedAt === next.languageCheckedAt && old.languageReason === next.languageReason && old.remote?.ownerId === next.remote?.ownerId && old.remote?.audioId === next.remote?.audioId && old.remote?.accessKey === next.remote?.accessKey && old.remote?.inLibrary === next.remote?.inLibrary && old.remote?.searchResult === next.remote?.searchResult && JSON.stringify(old.artistRefs || []) === JSON.stringify(next.artistRefs || []) ? old : next
  }), ...transient]
  const previousPlaylists = new Map(previous.playlists.map(playlist => [playlist.id, playlist]))
  const playlists = [...previous.playlists.filter(playlist => !playlist.remote), ...snapshot.playlists.map(playlist => {
    const old = previousPlaylists.get(playlist.id)
    return old && old.title === playlist.title && old.artwork === playlist.artwork && old.description === playlist.description && old.contentUnavailable === playlist.contentUnavailable && old.remoteTrackCount === playlist.remoteTrackCount && old.remote?.ownerId === playlist.remote?.ownerId && old.remote?.playlistId === playlist.remote?.playlistId && old.remote?.accessKey === playlist.remote?.accessKey && old.trackIds.length === playlist.trackIds.length && old.trackIds.every((id, index) => id === playlist.trackIds[index]) ? old : playlist
  })]
  if (tracks.length === previous.tracks.length && tracks.every((track, index) => track === previous.tracks[index]) && playlists.length === previous.playlists.length && playlists.every((playlist, index) => playlist === previous.playlists[index])) return previous
  return hydrateState({ ...previous, tracks, playlists })
}
export function stripVkState(previous: PersistedState): PersistedState {
  return hydrateState({ ...previous, tracks: previous.tracks.filter(track => track.source !== 'vk'), playlists: previous.playlists.filter(playlist => !playlist.remote) })
}
export function useLibraryState(getCloseSnapshot?: () => PersistedState | null) {
  const [state, setState] = useState<PersistedState>(initialState)
  const [ready, setReady] = useState(false)
  const [storageError, setStorageError] = useState('')
  const saved = useRef<PersistedState | null>(null)
  const observed = useRef<PersistedState | null>(null)
  const pending = useRef<PersistedState | null>(null)
  const saving = useRef<Promise<void> | null>(null)
  const latest = useRef(state)
  const canSave = useRef(ready)
  const equalizerTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const positionTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const lastPersistAt = useRef(0)
  latest.current = state
  canSave.current = ready
  const persist = useCallback((snapshotOverride?: PersistedState): Promise<void> => {
    if (!canSave.current) return Promise.resolve()
    if (equalizerTimer.current) clearTimeout(equalizerTimer.current)
    if (positionTimer.current) clearTimeout(positionTimer.current)
    equalizerTimer.current = positionTimer.current = null
    lastPersistAt.current = Date.now()
    pending.current = snapshotOverride ?? latest.current
    if (saving.current) return saving.current
    saving.current = Promise.resolve().then(async () => {
      // The bridge is asynchronous: an older write must finish before the next
      // snapshot starts. Keep only the latest waiting snapshot during slow I/O.
      while (pending.current) {
        const snapshot = pending.current
        pending.current = null
        if (snapshot === saved.current) continue
        try {
          if (window.desktop) await window.desktop.saveState(snapshot)
          else localStorage.setItem('pulse-preview', JSON.stringify(snapshot))
          saved.current = snapshot
          setStorageError('')
        } catch { setStorageError('Изменения пока не сохранены. Проверьте свободное место на диске.') }
      }
    }).finally(() => { saving.current = null })
    return saving.current
  }, [])
  useEffect(() => {
    let active = true
    const restore = async () => {
      try {
        const value = window.desktop ? await window.desktop.getState() : JSON.parse(localStorage.getItem('pulse-preview') || 'null')
        if (active && value?.version === 1) {
          const restored = hydrateState(value)
          saved.current = observed.current = latest.current = restored
          setState(restored)
        }
      } catch { if (active) setStorageError('Не удалось восстановить библиотеку. Исходные данные сохранены на диске.') }
      finally { if (active) setReady(true) }
    }
    void restore()
    return () => { active = false }
  }, [])
  useEffect(() => {
    if (!ready) return
    const previous = observed.current
    observed.current = state
    if (state === saved.current) return
    const sameCatalog = previous && previous.version === state.version && previous.tracks === state.tracks && previous.playlists === state.playlists && previous.history === state.history && previous.queue === state.queue && previous.queueSource === state.queueSource && previous.currentTrackId === state.currentTrackId
    const equalizerOnly = sameCatalog && previous.settings.equalizer !== state.settings.equalizer && Object.keys(previous.settings).every(key => key === 'equalizer' || key === 'volume' || previous.settings[key as keyof AppSettings] === state.settings[key as keyof AppSettings])
    if (equalizerOnly) {
      // A slider updates audio immediately. Coalesce disk writes while it is
      // dragged so large libraries are not serialized for every pointer event.
      if (positionTimer.current) { clearTimeout(positionTimer.current); positionTimer.current = null }
      if (!equalizerTimer.current) equalizerTimer.current = setTimeout(() => { equalizerTimer.current = null; void persist() }, 250)
      return
    }
    const positionOnly = sameCatalog && previous.settings === state.settings
    if (!positionOnly) { void persist(); return }
    // Checkpoint progress without repeatedly serializing and writing the whole
    // catalog. Pause, hide and close still drain the latest snapshot immediately.
    // A pending settings write already contains this newer position, so never
    // cancel it in favour of the much later progress checkpoint.
    if (equalizerTimer.current || positionTimer.current) return
    positionTimer.current = setTimeout(() => { positionTimer.current = null; void persist() }, Math.max(0, 15_000 - (Date.now() - lastPersistAt.current)))
  }, [state, ready, persist])
  useEffect(() => () => {
    if (equalizerTimer.current) clearTimeout(equalizerTimer.current)
    if (positionTimer.current) clearTimeout(positionTimer.current)
    equalizerTimer.current = positionTimer.current = null
  }, [])
  useEffect(() => {
    const flush = () => { void persist() }
    const hide = () => { if (document.visibilityState === 'hidden') flush() }
    window.addEventListener('pagehide', flush)
    window.addEventListener('beforeunload', flush)
    document.addEventListener('visibilitychange', hide)
    return () => {
      window.removeEventListener('pagehide', flush)
      window.removeEventListener('beforeunload', flush)
      document.removeEventListener('visibilitychange', hide)
    }
  }, [persist])
  useEffect(() => window.desktop?.onCloseRequest?.(async () => {
    const snapshot = getCloseSnapshot?.()
    await persist(snapshot ?? undefined)
    if (!canSave.current || saved.current !== (snapshot ?? latest.current)) throw new Error('State has not been saved')
  }), [persist, getCloseSnapshot])
  const flushVolume = useCallback((snapshot: PersistedState): Promise<void> => {
    const observedState = observed.current
    return persist(snapshot).finally(() => { if (observed.current === observedState) observed.current = snapshot })
  }, [persist])
  return { state, setState, ready, storageError, flushState: persist, flushVolume }
}

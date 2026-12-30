import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { Dispatch, SetStateAction } from 'react'
import type { PersistedState, Track, VkWebCommand } from './shared/contracts'
import { canAttemptPlayback, nextShuffledCycle, ownMusicIds, playbackQueueIds, shuffledQueue } from './shuffle'
import { normalizeBufferedRanges, readMediaBuffered, sameBufferedRanges, secondsBufferedAhead, type BufferedRange, type PlaybackNetwork } from './buffering'
import './shared/audioEqualizer.js'
import type { EqualizerGraph } from './shared/audioEqualizer'
import type Hls from 'hls.js'
import { releaseSoundCloudSource, soundCloudSource } from './sourceResolution'
import { mergeTracks } from './state'
import { syncAndroidMedia, type AndroidMediaCommand } from './androidNative'

// A missing source must not hold the queue forever. The provider has its own
// bounded lookup budget; this is the final playback watchdog for a stalled
// VK/WebView/native media start.
const WEB_START_TIMEOUT = 30000
const STARTUP_SKIP_TIMEOUT = 30000
const MANAGED_AUDIO_PROGRESS_TIMEOUT = 6000

export function usePlayback(state: PersistedState, setState: Dispatch<SetStateAction<PersistedState>>, audioSettings?: { current: { equalizer: import('./shared/equalizer').EqualizerSettings; visualizer: boolean } }) {
  const audio = useRef<HTMLAudioElement | null>(null)
  const externalHls = useRef<Hls | null>(null)
  const externalUrl = useRef<string | null>(null)
  const externalFormat = useRef('')
  const externalManaged = useRef(false)
  const externalProgressTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const managedFallback = useRef<() => boolean>(() => false)
  const forcedExternalId = useRef<string | null>(null)
  const externalAttempted = useRef(new Set<string>())
  const externalRecovery = useRef<{ id: string | null; renewals: number; bypass: boolean }>({ id: null, renewals: 0, bypass: false })
  const externalFallback = useRef<(id: string) => boolean>(() => false)
  const [sourceLabel, setSourceLabel] = useState('')
  const equalizerGraph = useRef<EqualizerGraph | null>(null)
  const localEqualizerSafe = useRef(false)
  const stateRef = useRef(state)
  stateRef.current = state
  const [playing, setPlaying] = useState(false)
  const [position, setPosition] = useState(state.position)
  const [duration, setDuration] = useState(0)
  const [error, setError] = useState('')
  const [equalizerError, setEqualizerError] = useState('')
  const [visualizerError, setVisualizerError] = useState('')
  const [buffering, setBuffering] = useState(false)
  const [advertising, setAdvertising] = useState(false)
  const [buffered, setBuffered] = useState<BufferedRange[]>([])
  const [bufferedAhead, setBufferedAhead] = useState(0)
  const [network, setNetwork] = useState<PlaybackNetwork>('idle')
  const [snippet, setSnippet] = useState<{ id: string; from: number; to: number } | null>(null)
  const snippetRef = useRef<{ id: string; from: number; to: number } | null>(null)
  const snippetReady = useRef(false)
  const [reloadNonce, setReloadNonce] = useState(0)
  const playIntent = useRef(false)
  const autoSkipped = useRef(new Set<string>())
  const startupTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const advanceAfterFailureRef = useRef<(id: string, message: string, fast?: boolean) => boolean>(() => false)
  const loadedId = useRef<string | null>(null)
  // A VK library item can use a verified copy retained by our own upload.
  // Keep its library identity intact and route controls by the loaded source.
  const transport = useRef<{ id: string | null; kind: 'pending' | 'web' | 'local' }>({ id: null, kind: 'pending' })
  const ownedSourceId = useRef<string | null>(null)
  const ownedFailedId = useRef<string | null>(null)
  const sourceVersion = useRef(0)
  const pendingStart = useRef(false)
  const sourceAbort = useRef<AbortController | null>(null)
  const stallTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const selectedQueue = useRef<{ id: string; ids: string[]; at: number } | null>(null)
  const userPaused = useRef(false)
  const localStall = useRef<{ id: string; clock: number; started: number; timer: ReturnType<typeof setTimeout> | null }>({ id: '', clock: 0, started: 0, timer: null })
  const clearLocalStall = useCallback(() => { const s=localStall.current; if (s.timer) clearTimeout(s.timer); localStall.current={id:'',clock:0,started:0,timer:null} }, [])
  const webPlaying = useRef(false)
  const webLoaded = useRef<string | null>(null)
  const webPending = useRef<string | null>(null)
  const webEnded = useRef('')
  const webPosition = useRef(0)
  const webLatestPosition = useRef(0)
  const webPaused = useRef(false)
  const webAtEnd = useRef(false)
  const webStallTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const webStallAd = useRef(false)
  const webRecovering = useRef(false)
  const webStallRecovery = useRef(false)
  const webStartDeadline = useRef(0)
  const webProgress = useRef(0)
  const webSpectrum = useRef<number[] | null>(null)
  const webSpectrumAt = useRef(0)
  const prepareLocalEqualizerRef = useRef<(element: HTMLAudioElement) => Promise<void>>(async () => {})
  const webSeeking = useRef(false)
  const seekSequence = useRef(0)
  const nativeVolume = useRef(.7)
  const webVolumePending = useRef<number | null>(null)
  const webVolumeLatest = useRef<number | null>(null)
  const webVolumeQueue = useRef<Promise<void>>(Promise.resolve())
  const webAudioPending = useRef<{ equalizer: import('./shared/equalizer').EqualizerSettings; visualizer: boolean } | null>(null)
  const webAudioLatest = useRef<{ equalizer: import('./shared/equalizer').EqualizerSettings; visualizer: boolean } | null>(null)
  const webAudioQueue = useRef<Promise<void>>(Promise.resolve())
  const current = useMemo(() => state.tracks.find(track => track.id === state.currentTrackId), [state.tracks, state.currentTrackId])
  const isWebTrack = () => transport.current.id === stateRef.current.currentTrackId && transport.current.kind === 'web'
  const isLocalTrack = () => transport.current.id === stateRef.current.currentTrackId && transport.current.kind === 'local'
  const controlWeb = useCallback(async (command: VkWebCommand) => {
    if (!window.desktop?.vkWebControl) throw new Error('Подключение плеера VK недоступно в этой версии.')
    const result = await window.desktop.vkWebControl(command)
    if (!result.accepted) throw new Error(result.error || 'VK не подтвердил команду плеера.')
    if (command.operation === 'equalizer') { setEqualizerError(result.equalizerError || ''); setVisualizerError(result.visualizerError || '') }
  }, [])
  const queueWebVolume = useCallback((raw: number) => {
    const volume = Number.isFinite(raw) ? Math.min(1, Math.max(0, raw)) : 0
    webVolumePending.current = webVolumeLatest.current = volume
    const version = sourceVersion.current, id = stateRef.current.currentTrackId
    const task = webVolumeQueue.current.catch(() => {}).then(async () => {
      const pending = webVolumePending.current
      if (pending === null) return
      webVolumePending.current = null
      try { await controlWeb({ operation: 'volume', volume: pending }) }
      catch (error) {
        if (webVolumeLatest.current === pending && sourceVersion.current === version && stateRef.current.currentTrackId === id) throw error
      }
    })
    webVolumeQueue.current = task.catch(() => {})
    return task
  }, [controlWeb])
  const queueWebAudioSettings = useCallback((patch: { equalizer?: import('./shared/equalizer').EqualizerSettings; visualizer?: boolean }) => {
    const base = webAudioPending.current || webAudioLatest.current || { equalizer: stateRef.current.settings.equalizer, visualizer: stateRef.current.settings.visualizerEnabled }
    const next = { equalizer: patch.equalizer ?? base.equalizer, visualizer: patch.visualizer ?? base.visualizer }
    webAudioPending.current = webAudioLatest.current = next
    const task = webAudioQueue.current.catch(() => {}).then(async () => {
      const pending = webAudioPending.current
      if (!pending) return
      webAudioPending.current = null
      await controlWeb({ operation: 'equalizer', ...pending })
    })
    webAudioQueue.current = task.catch(() => {})
    return task
  }, [controlWeb])
  const configureWebEqualizer = useCallback(async () => {
    try { await queueWebAudioSettings({ equalizer: stateRef.current.settings.equalizer, visualizer: stateRef.current.settings.visualizerEnabled }) }
    catch {
      setEqualizerError('Эквалайзер VK пока недоступен. Трек продолжит играть без обработки.')
      if (stateRef.current.settings.visualizerEnabled) setVisualizerError('Живой визуализатор недоступен для этого потока.')
    }
  }, [queueWebAudioSettings])
  const previewEqualizer = useCallback((equalizer: import('./shared/equalizer').EqualizerSettings) => {
    if (audioSettings) { audioSettings.current.equalizer = equalizer; stateRef.current = { ...stateRef.current, settings: { ...stateRef.current.settings, equalizer } } }
    if (isWebTrack()) { void queueWebAudioSettings({ equalizer }).catch(() => { setEqualizerError('Эквалайзер VK пока недоступен. Трек продолжит играть без обработки.'); if (stateRef.current.settings.visualizerEnabled) setVisualizerError('Живой визуализатор недоступен для этого потока.') }); return }
    const graph = equalizerGraph.current
    if (audio.current && (equalizer.enabled || stateRef.current.settings.visualizerEnabled) && !graph) void prepareLocalEqualizerRef.current(audio.current)
    if (graph && localEqualizerSafe.current && audio.current) graph.apply({ ...equalizer, visualizer: stateRef.current.settings.visualizerEnabled })
  }, [queueWebAudioSettings, audioSettings])
  const previewVisualizer = useCallback((visualizer: boolean) => {
    if (audioSettings) { audioSettings.current.visualizer = visualizer; stateRef.current = { ...stateRef.current, settings: { ...stateRef.current.settings, visualizerEnabled: visualizer } } }
    if (!visualizer) setVisualizerError('')
    if (isWebTrack()) { void queueWebAudioSettings({ visualizer }).catch(() => { if (visualizer) setVisualizerError('Живой звук для VK пока недоступен. Трек продолжит звучать.') }); return }
    const graph = equalizerGraph.current
    if (audio.current && visualizer && !graph) void prepareLocalEqualizerRef.current(audio.current)
    if (graph && localEqualizerSafe.current && audio.current) graph.apply({ ...stateRef.current.settings.equalizer, visualizer })
  }, [queueWebAudioSettings, audioSettings])
  useLayoutEffect(() => {
    if (!audioSettings) return
    if (audioSettings.current.equalizer !== state.settings.equalizer) previewEqualizer(state.settings.equalizer)
    if (audioSettings.current.visualizer !== state.settings.visualizerEnabled) previewVisualizer(state.settings.visualizerEnabled)
  }, [state.settings.equalizer, state.settings.visualizerEnabled, previewEqualizer, previewVisualizer, audioSettings])
  const prepareLocalEqualizer = useCallback(async (element: HTMLAudioElement) => {
    if (audio.current !== element || !element.getAttribute('src')) return
    const wantsGraph = stateRef.current.settings.equalizer.enabled || stateRef.current.settings.visualizerEnabled
    if (equalizerGraph.current && !localEqualizerSafe.current) return
    if (wantsGraph && !localEqualizerSafe.current && !equalizerGraph.current) { setEqualizerError('Этот источник не разрешает обработку звука. Трек играет без обработки.'); return }
    try {
      if (wantsGraph && !equalizerGraph.current) equalizerGraph.current = globalThis.__PULSE_CREATE_EQUALIZER__(element)
      const graph = equalizerGraph.current
      if (graph && wantsGraph) {
        let timeout: ReturnType<typeof setTimeout> | undefined
        try { await Promise.race([graph.prepare(), new Promise<never>((_, reject) => { timeout = setTimeout(() => reject(new Error('audio-context-timeout')), 1500) })]) }
        finally { if (timeout) clearTimeout(timeout) }
      }
      if (audio.current !== element || graph !== equalizerGraph.current) return
      graph?.apply({ ...(audioSettings?.current.equalizer ?? stateRef.current.settings.equalizer), visualizer: audioSettings?.current.visualizer ?? stateRef.current.settings.visualizerEnabled })
      await graph?.resume()
      if (audio.current === element) setEqualizerError('')
    } catch {
      if (audio.current !== element) return
      const currentGraph = equalizerGraph.current
      if (currentGraph && !currentGraph.connected) { currentGraph.destroy(); equalizerGraph.current = null }
      else if (currentGraph?.connected) { setEqualizerError(''); return }
      // Creating a suspended AudioContext before the first click is expected
      // under stricter autoplay policies. Keep the preload silent and retry
      // on playback; surface the warning only when the user asked for sound
      // processing or playback has already been requested.
      if (playIntent.current || stateRef.current.settings.equalizer.enabled) setEqualizerError('Эквалайзер недоступен для этого источника звука.')
    }
  }, [])
  prepareLocalEqualizerRef.current = prepareLocalEqualizer
  const playLocal = useCallback(async (element: HTMLAudioElement) => {
    externalHls.current?.startLoad(-1)
    await prepareLocalEqualizer(element)
    if (audio.current === element && playIntent.current) await element.play()
  }, [prepareLocalEqualizer, audioSettings])
  const clearWebStall = useCallback(() => {
    if (webStallTimer.current) clearTimeout(webStallTimer.current)
    webStallTimer.current = null
    webStallAd.current = false
    webStallRecovery.current = false
  }, [])
  const clearExternalProgress = useCallback(() => {
    if (externalProgressTimer.current) clearTimeout(externalProgressTimer.current)
    externalProgressTimer.current = null
  }, [])
  const clearStartupTimer = useCallback(() => {
    if (startupTimer.current) clearTimeout(startupTimer.current)
    startupTimer.current = null
    if (localStall.current.timer) clearTimeout(localStall.current.timer)
    localStall.current.timer=null
  }, [])
  const watchExternalProgress = useCallback((id: string, version: number) => {
    clearExternalProgress()
    if (!externalManaged.current || !playIntent.current || stateRef.current.currentTrackId !== id || sourceVersion.current !== version) return
    // A canplay/playing event is not evidence that audio is advancing. This
    // single deadline is renewed only by smooth media-clock progress, or an
    // explicit user seek/resume. It also bounds a pending SoundCloud grant.
    externalProgressTimer.current = setTimeout(() => {
      externalProgressTimer.current = null
      if (!externalManaged.current || !playIntent.current || stateRef.current.currentTrackId !== id || sourceVersion.current !== version || audio.current?.ended) return
      managedFallback.current()
    }, MANAGED_AUDIO_PROGRESS_TIMEOUT)
  }, [clearExternalProgress])
  const recoverExternal = useCallback((_reason: 'failure' | 'expiry' = 'failure') => {
    const id = stateRef.current.currentTrackId
    if (!id || (!externalUrl.current && !externalManaged.current) || !playIntent.current || externalRecovery.current.id !== id || externalRecovery.current.bypass) return false
    const element = audio.current
    const position = element && element.readyState >= HTMLMediaElement.HAVE_METADATA && Number.isFinite(element.currentTime) ? element.currentTime : stateRef.current.position
    // One transient startup/stream failure must not discard a working provider:
    // retry this exact recording once, as a manual Retry already does. The
    // progress deadline stays bounded; a second failure bypasses only this
    // recording. Thirty seconds of healthy progress replenishes the budget.
    if (externalRecovery.current.renewals === 0) externalRecovery.current.renewals = 1
    else {
      externalRecovery.current.bypass = true
      forcedExternalId.current = null
      externalAttempted.current.add(id)
    }
    sourceVersion.current++
    clearExternalProgress()
    transport.current = { id, kind: 'pending' }
    sourceAbort.current?.abort(); externalHls.current?.stopLoad(); element?.pause()
    loadedId.current = null; pendingStart.current = true
    if (stallTimer.current) clearTimeout(stallTimer.current)
    stallTimer.current = null
    setState(previous => previous.currentTrackId === id ? { ...previous, position } : previous)
    setPosition(position); setError(''); setPlaying(false); setBuffering(true); setNetwork('recovering')
    setReloadNonce(value => value + 1)
    return true
  }, [setState, clearExternalProgress])
  managedFallback.current = () => recoverExternal()
  const watchWebStall = useCallback((id: string, advertisement = false, reset = false, recovery = false) => {
    if (reset && webStallTimer.current) { clearTimeout(webStallTimer.current); webStallTimer.current = null }
    if (webStallTimer.current) return
    webStallAd.current = advertisement
    webStallRecovery.current = recovery
    const starting = webStartDeadline.current > 0
    webStallTimer.current = setTimeout(() => {
      webStallTimer.current = null
      if (!playIntent.current || stateRef.current.currentTrackId !== id || !isWebTrack()) return
      if (externalFallback.current(id)) return
      if (advanceAfterFailureRef.current(id, advertisement ? 'VK долго загружает аудио.' : 'Трек не успел запуститься.', !advertisement && stateRef.current.settings.autoSkip)) return
      playIntent.current = false; pendingStart.current = false; webPlaying.current = false; webPaused.current = true
      setPlaying(false); setBuffering(false); setAdvertising(false); setNetwork('error')
      setError(advertisement
        ? 'VK долго загружает аудио. Проверьте соединение и повторите попытку.'
        : starting
          ? 'VK не подтвердил запуск источника. Проверьте соединение и повторите попытку.'
          : 'Загрузка трека прервалась. Проверьте соединение и нажмите «Повторить», чтобы продолжить с места остановки.')
      void controlWeb({ operation: 'pause' }).catch(() => {})
    }, recovery ? (stateRef.current.settings.autoSkip ? 6500 : 150000) : advertisement ? 90000 : stateRef.current.settings.autoSkip ? 6500 : Math.max(15000, webStartDeadline.current - Date.now()))
  }, [controlWeb])
  const clearSnippet = useCallback(() => { snippetRef.current = null; snippetReady.current = false; setSnippet(null) }, [])
  const acceptSnippetStart = useCallback((id: string, start: number) => {
    if (snippetRef.current?.id === id && snippetRef.current.from === start) snippetReady.current = true
  }, [])
  const finishSnippet = useCallback(() => {
    if (!snippetRef.current) return
    const finished = snippetRef.current
    snippetRef.current = null; snippetReady.current = false; setSnippet(null)
    playIntent.current = false; pendingStart.current = false; webPlaying.current = false; webPaused.current = true
    clearWebStall(); clearExternalProgress(); setPlaying(false); setBuffering(false); setPosition(finished.to)
    webLatestPosition.current = finished.to; webPosition.current = finished.to
    if (isWebTrack()) void controlWeb({ operation: 'pause' }).catch(() => {})
    else audio.current?.pause()
    setState(previous => previous.currentTrackId === finished.id ? { ...previous, position: finished.to } : previous)
  }, [clearWebStall, clearExternalProgress, controlWeb, setState])
  const restartWeb = useCallback((startPosition = 0) => {
    const id = stateRef.current.currentTrackId
    if (!id) return
    playIntent.current = true; pendingStart.current = true; webPaused.current = false; webAtEnd.current = false; setBuffering(true)
    const version = sourceVersion.current
    webStartDeadline.current = Date.now() + WEB_START_TIMEOUT
    webProgress.current = startPosition; webLatestPosition.current = startPosition; webSeeking.current = false
    clearWebStall(); watchWebStall(id, false, true)
    webPending.current = id
    void queueWebVolume(nativeVolume.current).then(async () => {
      await configureWebEqualizer()
      if (sourceVersion.current !== version || !playIntent.current) return
      if (nativeVolume.current !== webVolumeLatest.current) await queueWebVolume(nativeVolume.current)
      else await webVolumeQueue.current.catch(() => {})
      if (sourceVersion.current !== version || !playIntent.current) return
      await controlWeb({ operation: 'play', id, position: startPosition })
      if (sourceVersion.current !== version) return
      acceptSnippetStart(id, startPosition)
      webLoaded.current = id; webPending.current = null
    }).catch(error => {
      if (stateRef.current.currentTrackId !== id || sourceVersion.current !== version) return
      if (externalFallback.current(id)) return
      if (advanceAfterFailureRef.current(id, error instanceof Error ? error.message : 'VK не запустил трек.')) return
      clearWebStall(); playIntent.current = false; pendingStart.current = false
      setBuffering(false); setPlaying(false); setNetwork('error'); setError(error.message)
    })
  }, [controlWeb, queueWebVolume, clearWebStall, watchWebStall, acceptSnippetStart, configureWebEqualizer])

  const next = useCallback((direction = 1, auto = false, failedSource = false) => {
    clearSnippet()
    const s = stateRef.current
    const availableIds = new Set(s.tracks.filter(track => canAttemptPlayback(track, s.settings)).map(track => track.id))
    // During an automatic recovery cycle, do not immediately pick a source
    // that already timed out. This lets the queue progress through the
    // remaining recordings while keeping the failed item available for a
    // manual retry or a later session.
    const skipFailed = auto && autoSkipped.current.size > 0
    const allAvailable = s.queue.filter(id => availableIds.has(id))
    const available = allAvailable.filter(id => !skipFailed || !autoSkipped.current.has(id))
    if (!available.length) {
      autoSkipped.current.clear()
      playIntent.current = false; setPlaying(false)
      setError('В очереди не осталось доступных треков.')
      return
    }
    const originalIndex = allAvailable.indexOf(s.currentTrackId || '')
    const index = available.indexOf(s.currentTrackId || '')
    // When the current item has just failed it is deliberately absent from
    // `available`; retain the queue's direction instead of jumping to index 0.
    let failedSelection: string | undefined
    if (skipFailed && originalIndex >= 0 && index < 0) {
      for (let step = 1; step <= allAvailable.length; step++) {
        const candidate = allAvailable[(originalIndex + direction * step + allAvailable.length * 2) % allAvailable.length]
        if (!autoSkipped.current.has(candidate)) { failedSelection = candidate; break }
      }
    }
    let nextIndex = index + direction
    if (auto && s.settings.repeat === 'one' && !failedSource) {
      if (isWebTrack()) restartWeb()
      else if (audio.current) { audio.current.currentTime = 0; void playLocal(audio.current).catch(() => {}) }
      return
    }
    let nextQueue: string[] | undefined
    if (s.settings.shuffle && direction > 0 && nextIndex >= available.length && s.settings.repeat === 'all') {
      // Each complete permutation is stored, so the queue, Previous and restart
      // follow the same order without random re-picks during a cycle.
      nextQueue = nextShuffledCycle(available, s.currentTrackId)
      nextIndex = 0
    }
    if (nextIndex >= available.length || nextIndex < 0) {
      if (s.settings.repeat === 'all') nextIndex = (nextIndex + available.length) % available.length
      else { playIntent.current = false; webPaused.current = true; audio.current?.pause(); if (isWebTrack()) void controlWeb({ operation: 'pause' }).catch(() => {}); setPlaying(false); return }
    }
    playIntent.current = true
    userPaused.current = false
    const selectedId = failedSelection || ((!nextQueue && direction > 0 && selectedQueue.current && selectedQueue.current.id === s.currentTrackId && performance.now() - selectedQueue.current.at < 30000 ? (() => { const fixed = selectedQueue.current!.ids; const at = fixed.indexOf(s.currentTrackId || ''); return at >= 0 && at + 1 < fixed.length && availableIds.has(fixed[at + 1]) ? fixed[at + 1] : null })() : null) || (nextQueue || available)[nextIndex])
    if (selectedId === s.currentTrackId) {
      if (isWebTrack()) restartWeb()
      else if (audio.current) { audio.current.currentTime = 0; void playLocal(audio.current).catch(() => setError('Не удалось перезапустить трек. Попробуйте снова.')) }
      setState(prev => ({ ...prev, position: 0 }))
      return
    }
    setState(prev => ({ ...prev, ...(nextQueue ? { queue: nextQueue } : {}), currentTrackId: selectedId, position: 0, history: [selectedId, ...prev.history.filter(item => item !== selectedId)].slice(0, 300) }))
  }, [setState, restartWeb, controlWeb, clearSnippet, playLocal])

  const advanceAfterFailure = useCallback((id: string, message: string, fast = false) => {
    if (!playIntent.current || stateRef.current.currentTrackId !== id) return false
    clearStartupTimer()
    clearWebStall()
    clearExternalProgress()
    if (!stateRef.current.settings.autoSkip) {
      playIntent.current = false; pendingStart.current = false; setPlaying(false); setBuffering(false); setNetwork('error'); setError(message)
      if (isWebTrack()) void controlWeb({ operation: 'pause' }).catch(() => {})
      else audio.current?.pause()
      return false
    }
    autoSkipped.current.add(id)
    const playable = stateRef.current.queue.filter(candidate => stateRef.current.tracks.some(track => track.id === candidate && canAttemptPlayback(track, stateRef.current.settings)))
    if (!playable.some(candidate => !autoSkipped.current.has(candidate))) {
      autoSkipped.current.clear(); playIntent.current = false; pendingStart.current = false; setPlaying(false); setBuffering(false); setNetwork('error'); setError('Все треки в очереди временно недоступны.')
      if (isWebTrack()) void controlWeb({ operation: 'pause' }).catch(() => {})
      else audio.current?.pause()
      return false
    }
    if (fast) {
      const skipped = stateRef.current.tracks.find(track => track.id === id)
      window.dispatchEvent(new CustomEvent('pulse:playback-skip', { detail: { message, trackId: id, query: skipped ? `${skipped.artist} ${skipped.title}`.trim() : '' } }))
    }
    else setError(message + ' Переходим к следующему.')
    next(1, true, true)
    return true
  }, [clearStartupTimer, clearWebStall, clearExternalProgress, controlWeb, next])
  advanceAfterFailureRef.current = advanceAfterFailure
  useEffect(() => window.desktop?.onVkPlayback?.(status => {
    const s = stateRef.current
    const track = s.tracks.find(item => item.id === s.currentTrackId)
    if (!track || !isWebTrack()) return
    setEqualizerError(status.equalizerError || '')
    setVisualizerError(status.visualizerError || '')
    if (status.error && (status.requestedId === track.id || status.id === track.id)) {
      if (Number.isFinite(status.position) && (status.position > 0 || webLatestPosition.current === 0)) {
        webLatestPosition.current = status.position; webPosition.current = status.position
        setPosition(status.position)
        setState(previous => previous.currentTrackId === track.id ? { ...previous, position: status.position } : previous)
      }
      if (externalFallback.current(track.id)) return
      if (advanceAfterFailureRef.current(track.id, status.error)) return
      clearWebStall(); setError(status.error); setPlaying(false); setBuffering(false); setAdvertising(false); setNetwork('error')
      playIntent.current = false; pendingStart.current = false; webPlaying.current = false; webPaused.current = true
      webLoaded.current = null; webPending.current = null; webRecovering.current = false
      sourceVersion.current++
      return
    }
    if (status.id !== track.id) { webSpectrum.current = null; webSpectrumAt.current = 0; setVisualizerError(''); return }
    webSpectrum.current = Array.isArray(status.spectrum)
      ? status.spectrum.slice(0, 24).map(value => typeof value === 'number' && Number.isFinite(value) ? Math.max(0, Math.min(1, value)) : 0)
      : null
    webSpectrumAt.current = webSpectrum.current ? performance.now() : 0
    // Polling can still contain the previous playback of the same track
    // while a new fragment's source/seek command is awaiting its receipt.
    if (snippetRef.current?.id === track.id && !snippetReady.current) return
    if (snippetReady.current && snippetRef.current?.id === track.id && (status.position >= snippetRef.current.to - .05 || status.ended)) { finishSnippet(); return }
    const nextBuffered = normalizeBufferedRanges(status.buffered, status.duration || track.duration)
    setBuffered(previous => sameBufferedRanges(previous, nextBuffered) ? previous : nextBuffered)
    setBufferedAhead(secondsBufferedAhead(nextBuffered, status.position))
    setNetwork(status.network || (status.recovering ? 'recovering' : status.buffering ? 'loading' : status.playing ? 'ready' : 'idle'))
    if (webPaused.current && status.playing) { webPlaying.current = false; setPlaying(false); setBuffering(false); void controlWeb({ operation: 'pause' }).catch(() => {}); return }
    if (status.ended && pendingStart.current) return
    const adActive = status.advertising === true
    webRecovering.current = status.recovering === true
    const progressed = status.playing && !adActive && !status.seeking && !webSeeking.current && status.position > webProgress.current + 0.01
    webProgress.current = status.position
    if (progressed) { webStartDeadline.current = 0; clearWebStall(); clearStartupTimer() }
    setAdvertising(adActive && playIntent.current)
    webAtEnd.current = status.ended
    webPlaying.current = status.playing || adActive && playIntent.current
    setPlaying(status.playing && !adActive); setBuffering(playIntent.current && (adActive || status.buffering && !progressed || pendingStart.current && !status.playing))
    setDuration(status.duration || track.duration); setPosition(status.position)
    webLatestPosition.current = status.position
    if (status.error) {
      if (!advanceAfterFailureRef.current(track.id, status.error, true)) { setError(status.error); playIntent.current = false }
    }
    else if (status.playing && !adActive) { setError(''); pendingStart.current = false; webLoaded.current = track.id; if (!status.ended) webEnded.current = '' }
    if (webStallTimer.current && (webStallAd.current !== adActive || webStallRecovery.current !== webRecovering.current)) clearWebStall()
    // A false `playing`/`buffering` flag must neither stop an advancing track
    // nor keep a frozen one alive. Only media-clock progress renews the timer.
    if (playIntent.current && !status.ended) watchWebStall(track.id, adActive, false, webRecovering.current)
    else clearWebStall()
    const settledPause = !status.playing && !status.buffering && webLoaded.current === track.id
    if (Math.abs(status.position - webPosition.current) >= 2 || settledPause) { webPosition.current = status.position; setState(previous => previous.currentTrackId === track.id && previous.position !== status.position ? { ...previous, position: status.position } : previous) }
    const endKey = `${status.runId || ''}:${track.id}`
    if (status.ended && playIntent.current && webEnded.current !== endKey) { webEnded.current = endKey; next(1, true) }
  }), [next, setState, clearWebStall, clearStartupTimer, watchWebStall, controlWeb, finishSnippet])


  useEffect(() => {
    const element = new Audio()
    localEqualizerSafe.current = false
    element.preload = 'metadata'
    element.volume = Math.min(1, Math.max(0, nativeVolume.current))
    audio.current = element
    let active = true
    const handlers: Array<[string, EventListener]> = []
    const on = (type: string, handler: () => void) => {
      const listener = () => { if (active && isLocalTrack()) handler() }
      handlers.push([type, listener])
      element.addEventListener(type, listener)
    }
    let lastSaved = 0
    let lastProgress = 0
    let lastClockAt = performance.now()
    let healthyExternalSeconds = 0
    const resetExternalClock = () => { healthyExternalSeconds = 0; lastClockAt = performance.now(); lastProgress = element.currentTime }
    const updateBuffer = () => {
      if (isWebTrack()) return
      const ranges = readMediaBuffered(element)
      setBuffered(previous => sameBufferedRanges(previous, ranges) ? previous : ranges)
      setBufferedAhead(secondsBufferedAhead(ranges, element.currentTime))
      const loadedSource = stateRef.current.tracks.find(track => track.id === stateRef.current.currentTrackId)?.source
      const remote = ownedSourceId.current !== stateRef.current.currentTrackId && (loadedSource === 'vk' || loadedSource === 'soundcloud')
      setNetwork(element.error ? 'error' : remote && navigator.onLine === false ? 'offline' : element.readyState >= 3 ? 'ready' : element.networkState === 2 ? 'loading' : 'idle')
    }
    const update = () => {
      if (isWebTrack()) return
      if (snippetReady.current && snippetRef.current?.id === stateRef.current.currentTrackId && element.currentTime >= snippetRef.current.to - .05) { finishSnippet(); return }
      const elapsed = Math.max(0, (performance.now() - lastClockAt) / 1000)
      const advanced = element.currentTime - lastProgress
      const actualExternalProgress = externalUrl.current && playIntent.current && !element.paused && !element.seeking && advanced > .01 && advanced <= elapsed * 1.5 + .5
      if (actualExternalProgress) {
        // A seek or a long paused clock must not manufacture successful audio.
        healthyExternalSeconds += Math.min(advanced, elapsed)
        if (healthyExternalSeconds >= 30 && externalRecovery.current.id === stateRef.current.currentTrackId) externalRecovery.current.renewals = 0
        const id = stateRef.current.currentTrackId
        if (id) watchExternalProgress(id, sourceVersion.current)
      } else healthyExternalSeconds = 0
      lastClockAt = performance.now()
      if (!element.paused && !element.seeking && element.currentTime > lastProgress + .01) {
        if (stallTimer.current) clearTimeout(stallTimer.current)
        stallTimer.current = null; setBuffering(false)
      }
      lastProgress = element.currentTime
      updateBuffer()
      setPosition(Number.isFinite(element.currentTime) ? element.currentTime : 0)
      if (Math.abs(element.currentTime - lastSaved) >= 2) {
        lastSaved = element.currentTime
        setState(prev => ({ ...prev, position: element.currentTime }))
      }
    }
    const failed = () => {
      if (stallTimer.current) clearTimeout(stallTimer.current)
      stallTimer.current = null
      if (!playIntent.current) return
      if (recoverExternal()) return
      // A removed or unreadable retained copy must still allow the exact VK
      // item to play. Retry through VK once, without skipping the library item.
      if (ownedSourceId.current && ownedSourceId.current === stateRef.current.currentTrackId) {
        ownedFailedId.current = ownedSourceId.current; ownedSourceId.current = null
        transport.current = { id: stateRef.current.currentTrackId, kind: 'pending' }
        sourceAbort.current?.abort(); loadedId.current = null
        setReloadNonce(value => value + 1)
        return
      }
      pendingStart.current = false
      sourceAbort.current?.abort()
      setPlaying(false); setBuffering(false)
      if (!isWebTrack()) setNetwork('error')
      advanceAfterFailureRef.current(stateRef.current.currentTrackId || '', 'Трек недоступен.')
    }
    on('timeupdate', update)
    on('progress', updateBuffer)
    on('durationchange', updateBuffer)
    on('seeking', () => { clearExternalProgress(); resetExternalClock(); updateBuffer(); const id = stateRef.current.currentTrackId; if (id) watchExternalProgress(id, sourceVersion.current) })
    on('seeked', () => { resetExternalClock(); updateBuffer(); const id = stateRef.current.currentTrackId; if (id) watchExternalProgress(id, sourceVersion.current) })
    on('loadedmetadata', () => {
      setDuration(Number.isFinite(element.duration) ? element.duration : 0)
      const savedPosition = stateRef.current.position
      if (savedPosition > 0 && savedPosition < element.duration) element.currentTime = savedPosition
      lastProgress = element.currentTime
      resetExternalClock()
      updateBuffer()
    })
    const recovered = () => { if (stallTimer.current) clearTimeout(stallTimer.current); stallTimer.current = null; pendingStart.current = false; setBuffering(false); updateBuffer() }
    const waiting = () => {
      if (!playIntent.current) return
      resetExternalClock()
      setBuffering(true)
      if (!isWebTrack()) setNetwork(ownedSourceId.current !== stateRef.current.currentTrackId && navigator.onLine === false ? 'offline' : 'stalled')
      if (!stallTimer.current) stallTimer.current = setTimeout(() => { stallTimer.current = null; if (playIntent.current && !element.ended) failed() }, stateRef.current.settings.autoSkip ? 6500 : 15000)
    }
    const checkLocalStall = () => {
      const s=localStall.current
      if (s.timer) clearTimeout(s.timer)
      s.timer=null
      if (!playIntent.current || userPaused.current || element.paused || element.ended || element.error || element.seeking || stateRef.current.currentTrackId!==s.id || sourceVersion.current!==s.started) return
      const progressed=element.currentTime>s.clock+.015
      if (progressed && element.readyState>=3) { clearLocalStall(); return }
      if (progressed) s.clock=element.currentTime
      const stalledFor=performance.now()-s.started
      if (stalledFor>=(stateRef.current.settings.autoSkip?6500:15000)) {
        clearLocalStall()
        if (!recoverExternal()) advanceAfterFailureRef.current(s.id, 'Трек не загружается.', true)
        return
      }
      s.timer=setTimeout(checkLocalStall,Math.max(250,3000-stalledFor))
    }
    const ensureLocalStall = () => {
      if (!isWebTrack() && playIntent.current && !userPaused.current && stateRef.current.currentTrackId===element.dataset.pulseTrack && !localStall.current.timer) {
        localStall.current={id:stateRef.current.currentTrackId!,clock:element.currentTime,started:performance.now(),timer:null}
        checkLocalStall()
      }
    }
    const localClock=setInterval(()=>{if(playIntent.current&&!element.paused&&!isWebTrack())ensureLocalStall()},3000)
    on('playing', () => { if (!playIntent.current) { element.pause(); return }; clearStartupTimer(); resetExternalClock(); recovered(); setPlaying(true); setError('') })
    on('pause', () => {
      if (!playIntent.current) clearExternalProgress()
      resetExternalClock()
      setPlaying(false)
      if (loadedId.current === stateRef.current.currentTrackId && !isWebTrack() && Number.isFinite(element.currentTime)) {
        setState(previous => previous.position === element.currentTime ? previous : { ...previous, position: element.currentTime })
      }
    })
    on('waiting', waiting)
    // `stalled` reports a download pause even while already-buffered audio
    // keeps playing. Do not arm a failure timer for healthy buffered playback.
    on('stalled', () => { updateBuffer(); if (element.readyState < 3) waiting() })
    on('canplay', recovered)
    on('error', failed)
    on('ended', () => { if (!playIntent.current) return; if (snippetRef.current) { if (snippetReady.current) finishSnippet() } else next(1, true) })
    return () => {
      active = false
      clearInterval(localClock); clearLocalStall()
      for (const [type, handler] of handlers) element.removeEventListener(type, handler)
      sourceAbort.current?.abort()
      clearExternalProgress()
      if (stallTimer.current) clearTimeout(stallTimer.current)
      equalizerGraph.current?.destroy(); equalizerGraph.current = null
      externalHls.current?.destroy(); externalHls.current = null
      if (externalUrl.current) { releaseSoundCloudSource(externalUrl.current); externalUrl.current = null }
      externalFormat.current = ''
      element.pause(); element.removeAttribute('src'); element.load(); audio.current = null; loadedId.current = null
    }
  }, [setState, next, state.currentTrackId, reloadNonce, finishSnippet, recoverExternal, clearExternalProgress, watchExternalProgress, clearStartupTimer, clearLocalStall])

  useEffect(() => {
    const element = audio.current
    if (!element) return
    const version = ++sourceVersion.current
    clearLocalStall()
    externalManaged.current = false
    externalFormat.current = ''
    clearExternalProgress()
    if (externalRecovery.current.id !== current?.id) externalRecovery.current = { id: current?.id || null, renewals: 0, bypass: false }
    if (forcedExternalId.current !== current?.id) forcedExternalId.current = null
    if (current?.id) externalAttempted.current = new Set([...externalAttempted.current].filter(id => id === current.id))
    setSourceLabel('')
    transport.current = { id: current?.id || null, kind: 'pending' }
    ownedSourceId.current = null
    if (ownedFailedId.current !== current?.id) ownedFailedId.current = null
    if (snippetRef.current && snippetRef.current.id !== current?.id) clearSnippet()
    setAdvertising(false)
    setBuffered([]); setBufferedAhead(0); setNetwork('idle')
    webSpectrum.current = null
    webSpectrumAt.current = 0
    clearWebStall()
    clearStartupTimer()
    sourceAbort.current?.abort()
    if (stallTimer.current) clearTimeout(stallTimer.current)
    stallTimer.current = null
    pendingStart.current = false
    if (!current) { playIntent.current = false; element.pause(); element.removeAttribute('src'); element.load(); loadedId.current = null; if (webLoaded.current) void controlWeb({ operation: 'stop' }).catch(() => {}); webLoaded.current = null; webPlaying.current = false; setPlaying(false); setPosition(0); setDuration(0); setBuffering(false); return }
    const controller = new AbortController()
    sourceAbort.current = controller
    // Initial pause belongs to source replacement, so it must not overwrite
    // a saved resume/snippet start with the new element's zero clock.
    loadedId.current = null
    element.pause(); loadedId.current = current.id
    element.dataset.pulseTrack=current.id
    setPosition(stateRef.current.position || 0); setDuration(current.duration); setError('')
    pendingStart.current = playIntent.current || stateRef.current.settings.autoplay
    if (pendingStart.current) { playIntent.current = true; setBuffering(true); setNetwork('loading') }
    if (pendingStart.current) {
      startupTimer.current = setTimeout(() => {
        startupTimer.current = null
        // `canplay` may arrive before `HTMLMediaElement.play()` resolves. Do
        // not treat that event as audible playback; the watchdog still owns
        // the request until `playing` or real clock progress is observed.
        if (sourceVersion.current !== version || controller.signal.aborted || !playIntent.current || stateRef.current.currentTrackId !== current.id) return
        if (externalFallback.current(current.id)) return
        if (advanceAfterFailureRef.current(current.id, 'Трек не загрузился вовремя.', true)) return
        playIntent.current=false; setBuffering(false); setError('Трек не загрузился вовремя. Можно попробовать ещё раз.')
      }, stateRef.current.settings.autoSkip ? 8500 : STARTUP_SKIP_TIMEOUT)
    }
    const load = async () => {
      let vkUnavailable = current.source === 'vk' && !current.available
      try {
        let resolved = current
        // A playing replacement is a new audio item, even when the track ID
        // stayed in the queue. Drop the previous playback session before loading.
        clearLocalStall()
        if (current.source === 'vk' && window.desktop?.resolveVkTrack && ownedFailedId.current !== current.id) {
          try { resolved = await window.desktop.resolveVkTrack(current.id) }
          catch (error) { if (!current.url.startsWith('vk-web://')) throw error }
        }
        if (current.source === 'soundcloud' && window.desktop?.resolveSoundCloudTrack && playIntent.current && !/^(?:data:|blob:)/.test(resolved.url)) {
          if (!resolved.available || resolved.soundcloud?.streamable === false) throw new Error('SoundCloud не разрешает воспроизведение этой записи.')
          if (externalRecovery.current.bypass) throw new Error('SoundCloud-источник не ответил. Попробуйте повторить запуск.')
          const source = await window.desktop.resolveSoundCloudTrack(resolved.id)
          if (sourceVersion.current === version && !controller.signal.aborted) clearLocalStall()
          if (sourceVersion.current !== version || controller.signal.aborted) { releaseSoundCloudSource(source.url); return }
          externalUrl.current = source.url
          externalFormat.current = source.format || ''
          externalManaged.current = true
          resolved = { ...resolved, url: source.url, available: true }
          setSourceLabel('SoundCloud')
          watchExternalProgress(current.id, version)
        }
        if (current.source === 'yandex' && window.desktop?.resolveYandexTrack && playIntent.current) {
          if (!resolved.available) throw new Error('Яндекс Музыка не разрешает воспроизведение этого трека.')
          if (externalRecovery.current.bypass) throw new Error('Источник Яндекс Музыки не ответил. Попробуйте повторить запуск.')
          const source = await window.desktop.resolveYandexTrack(resolved.id)
          if (sourceVersion.current !== version || controller.signal.aborted) return
          if (!source?.url || !/^https:\/\//i.test(source.url)) throw new Error('Яндекс Музыка не выдала ссылку на поток.')
          externalUrl.current = source.url
          externalFormat.current = ''
          externalManaged.current = false
          resolved = { ...resolved, url: source.url, available: true }
          setSourceLabel(source.preview ? 'Яндекс Музыка · фрагмент' : 'Яндекс Музыка')
        }
        if (sourceVersion.current !== version || controller.signal.aborted) return
        vkUnavailable = resolved.source === 'vk' && !resolved.available
        if (resolved.source === 'vk' && playIntent.current && window.desktop?.resolveSoundCloud && !externalRecovery.current.bypass) {
          const forced = forcedExternalId.current === current.id
          try {
            const source = await soundCloudSource(resolved, stateRef.current.settings, controller.signal, forced, managed => {
              if (sourceVersion.current !== version || controller.signal.aborted) return
              externalManaged.current = managed
            })
            if (sourceVersion.current !== version || controller.signal.aborted) { if (source) releaseSoundCloudSource(source.url); return }
            if (source) {
              externalUrl.current = source.url
              externalFormat.current = source.format || ''
              resolved = { ...current, url: source.url }
              setSourceLabel('SoundCloud')
              // Start the no-progress watchdog only after a playable grant has
              // actually been obtained. A slow search or token exchange is
              // already bounded by the provider budget and must not consume
              // the stream's single renewal just because it took over 6s.
              if (externalManaged.current) watchExternalProgress(current.id, version)
            } else if (forced || vkUnavailable) throw new Error('VK не запустил трек. SoundCloud ещё не подключён или соответствие не найдено — откройте информацию о треке.')
          } catch (cause) {
            if (controller.signal.aborted) throw cause
            if (vkUnavailable || forced && externalRecovery.current.renewals === 0) throw cause
            externalRecovery.current.bypass = true
            externalAttempted.current.add(current.id)
            forcedExternalId.current = null
            // An optional provider failure leaves the existing VK path usable.
          }
        }
        if (sourceVersion.current !== version || controller.signal.aborted) return
        if (!externalUrl.current) { externalManaged.current = false; clearExternalProgress() }
        if (vkUnavailable && !externalUrl.current) throw new Error('VK ограничил эту запись. Выберите доступный источник SoundCloud в информации о треке.')
        if (resolved.url.startsWith('vk-web://')) {
          setSourceLabel('VK')
          transport.current = { id: current.id, kind: 'web' }
          const startPosition = stateRef.current.position || 0
          webEnded.current = ''; webPosition.current = startPosition; webLatestPosition.current = startPosition; webProgress.current = startPosition; webSeeking.current = false; webPaused.current = !playIntent.current; webAtEnd.current = false
          if (playIntent.current) {
            webStartDeadline.current = Date.now() + WEB_START_TIMEOUT
            watchWebStall(current.id, false, true)
            webPending.current = current.id
            await queueWebVolume(nativeVolume.current)
            await configureWebEqualizer()
            if (sourceVersion.current !== version || controller.signal.aborted || !playIntent.current) return
            if (nativeVolume.current !== webVolumeLatest.current) await queueWebVolume(nativeVolume.current)
            else await webVolumeQueue.current.catch(() => {})
            if (sourceVersion.current !== version || controller.signal.aborted || !playIntent.current) return
            await controlWeb({ operation: 'play', id: current.id, position: startPosition })
            if (sourceVersion.current !== version || controller.signal.aborted) { if (isLocalTrack()) void controlWeb({ operation: 'stop' }).catch(() => {}); return }
            acceptSnippetStart(current.id, startPosition)
            webLoaded.current = current.id
            webPending.current = null
            if (!playIntent.current) await controlWeb({ operation: 'pause' })
          }
          return
        }
        if (webLoaded.current || webPending.current) { void controlWeb({ operation: 'stop' }).catch(() => {}); webLoaded.current = null; webPending.current = null; webPlaying.current = false }
        if ((!resolved.available && !externalUrl.current) || !resolved.url) throw new Error('unavailable')
        transport.current = { id: current.id, kind: 'local' }
        ownedSourceId.current = current.source === 'vk' && resolved.source === 'local' ? current.id : null
        if (!externalUrl.current) setSourceLabel(ownedSourceId.current ? 'Сохранённый оригинал' : 'Локальный файл')
        const resolvedUrl = new URL(resolved.url, location.href)
        // Local Tauri asset responses explicitly permit CORS; browser-local
        // imports are blobs or same-origin URLs. Legacy remote API sources
        // remain native Audio unless a readable CORS request is confirmed.
        let readable = resolvedUrl.origin === location.origin || ['blob:', 'data:', 'asset:'].includes(resolvedUrl.protocol) || ['asset.localhost', 'tauri.localhost'].includes(resolvedUrl.hostname)
        if (!readable && (stateRef.current.settings.equalizer.enabled || stateRef.current.settings.visualizerEnabled)) {
          const probe = new AbortController(), timer = setTimeout(() => probe.abort(), 1500)
          try { const response = await fetch(resolved.url, { mode: 'cors', credentials: 'omit', headers: { Range: 'bytes=0-0' }, signal: probe.signal }); readable = response.ok && response.type !== 'opaque'; void response.body?.cancel() }
          catch { /* leave the ordinary Audio path available */ }
          finally { clearTimeout(timer) }
        }
        if (sourceVersion.current !== version || controller.signal.aborted) return
        localEqualizerSafe.current = readable
        if (readable) element.crossOrigin = 'anonymous'
        const hlsSource = Boolean(externalUrl.current) && (externalFormat.current === 'hls' || (!externalFormat.current && /\.m3u8(?:$|[?#])/i.test(resolved.url)))
        const HlsEngine = hlsSource ? (await import('hls.js')).default : null
        if (sourceVersion.current !== version || controller.signal.aborted) return
        if (HlsEngine?.isSupported()) {
          const engine = new HlsEngine({ enableWorker: false, autoStartLoad: playIntent.current, maxBufferLength: 90, maxMaxBufferLength: 120, backBufferLength: 20, maxBufferSize: 8 * 1024 * 1024 })
          externalHls.current = engine
          engine.on(HlsEngine.Events.ERROR, (_, detail) => {
            // An expired service capability cannot succeed by retrying its old
            // URL. Obtain a fresh grant immediately and keep the saved offset.
            if (externalHls.current !== engine || audio.current !== element || sourceVersion.current !== version || !playIntent.current) return
            if (detail.response?.code === 410) { recoverExternal('expiry'); return }
            const hardGatewayFailure = externalManaged.current && [401, 403, 404, 500, 502, 503, 504].includes(detail.response?.code || 0)
            if (hardGatewayFailure) { recoverExternal(); return }
            if (detail.fatal) element.dispatchEvent(new Event('error'))
          })
          engine.attachMedia(element); engine.loadSource(resolved.url)
        } else { element.src = resolved.url; element.load() }
        const shouldStart = playIntent.current
        if (shouldStart) {
          playIntent.current = true
          if (element.readyState < HTMLMediaElement.HAVE_FUTURE_DATA) await new Promise<void>((resolve, reject) => {
            const cleanup = () => { clearTimeout(timer); element.removeEventListener('canplay', done); element.removeEventListener('error', fail); controller.signal.removeEventListener('abort', fail) }
            const done = () => { cleanup(); resolve() }
            const fail = () => { cleanup(); reject(new Error('unavailable')) }
            const timer = setTimeout(fail, 15000)
            element.addEventListener('canplay', done, { once: true })
            element.addEventListener('error', fail, { once: true })
            controller.signal.addEventListener('abort', fail, { once: true })
            if (element.readyState >= HTMLMediaElement.HAVE_FUTURE_DATA) done()
          })
          if (sourceVersion.current === version && playIntent.current && !controller.signal.aborted) { acceptSnippetStart(current.id, stateRef.current.position || 0); await playLocal(element) }
        }
      } catch (cause) {
        if (sourceVersion.current !== version || controller.signal.aborted) return
        if (isWebTrack() && externalFallback.current(current.id)) return
        // Failed catalog matching is not a failed audio stream. Keep the
        // actionable source error instead of silently restarting rejected VK.
        const failedDiscovery = (forcedExternalId.current === current.id || vkUnavailable) && !externalUrl.current
        if (!failedDiscovery && recoverExternal()) return
        const message = cause instanceof Error && (forcedExternalId.current === current.id || vkUnavailable) ? cause.message : 'Этот трек сейчас недоступен.'
        // A VK-unavailable track with no SoundCloud match is an actionable
        // source-selection error, not evidence that an audio stream failed.
        // Keep it selected so the user can choose another edition without
        // consuming the automatic media-error skip budget. Once an audio route
        // was actually attempted and exhausted, auto-skip still applies.
        const missingSourceSelection = vkUnavailable && !externalUrl.current && !externalRecovery.current.bypass
        if (!missingSourceSelection && advanceAfterFailureRef.current(current.id, message)) return
        clearWebStall(); clearExternalProgress(); pendingStart.current = false; playIntent.current = false
        setPlaying(false); setBuffering(false); setNetwork('error'); setError(message + ' Можно попробовать ещё раз.')
      }
    }
    void load()
    if ('mediaSession' in navigator) navigator.mediaSession.metadata = new MediaMetadata({ title: current.title, artist: current.artist, album: current.album })
    return () => {
      controller.abort(); clearStartupTimer(); clearWebStall(); clearExternalProgress()
      // The native media session is per-track. Release it before loading the
      // next item so switching tracks cannot exhaust the bounded session pool.
      if (externalUrl.current) { releaseSoundCloudSource(externalUrl.current); externalUrl.current = null }
      externalFormat.current = ''
      if (current.url.startsWith('vk-web://') && (webLoaded.current === current.id || webPending.current === current.id)) { void controlWeb({ operation: 'stop' }).catch(() => {}); webLoaded.current = null; webPending.current = null; webPlaying.current = false }
      if (sourceVersion.current === version) sourceVersion.current++
      if (stallTimer.current) clearTimeout(stallTimer.current)
    }
  }, [current?.id, current?.url, reloadNonce, controlWeb, queueWebVolume, clearStartupTimer, clearWebStall, watchWebStall, clearSnippet, acceptSnippetStart, playLocal, configureWebEqualizer, recoverExternal, clearExternalProgress, watchExternalProgress, clearLocalStall])

  externalFallback.current = id => {
    const source = stateRef.current.tracks.find(track => track.id === id)
    if (source?.source === 'soundcloud') {
      if (!playIntent.current || externalRecovery.current.bypass || externalAttempted.current.has(id)) return false
      externalAttempted.current.add(id)
      sourceVersion.current++
      transport.current = { id, kind: 'pending' }
      sourceAbort.current?.abort()
      playIntent.current = true; pendingStart.current = true; loadedId.current = null
      setError(''); setPlaying(false); setBuffering(true); setNetwork('recovering'); setReloadNonce(value => value + 1)
      return true
    }
    if (!playIntent.current || !stateRef.current.settings.preferSoundCloud || !window.desktop?.resolveSoundCloud || externalRecovery.current.bypass || externalAttempted.current.has(id)) return false
    externalAttempted.current.add(id); forcedExternalId.current = id
    // Invalidate VK synchronously. A duplicate status or a late command
    // rejection can arrive before React commits the replacement source.
    sourceVersion.current++
    transport.current = { id, kind: 'pending' }
    sourceAbort.current?.abort()
    clearWebStall(); webPlaying.current = false; webPending.current = null
    void controlWeb({ operation: 'pause' }).catch(() => {})
    playIntent.current = true; pendingStart.current = true; loadedId.current = null
    setError(''); setPlaying(false); setBuffering(true); setNetwork('recovering'); setReloadNonce(value => value + 1)
    return true
  }

  useEffect(() => {
    setEqualizerError(''); setVisualizerError('')
    if (isWebTrack()) void queueWebAudioSettings({ equalizer: state.settings.equalizer, visualizer: state.settings.visualizerEnabled }).catch(() => { setEqualizerError('Эквалайзер VK пока недоступен. Трек продолжит играть без обработки.'); if (state.settings.visualizerEnabled) setVisualizerError('Живой визуализатор недоступен для этого потока.') })
    else if (audio.current) void prepareLocalEqualizer(audio.current)
  }, [state.settings.equalizer, state.settings.visualizerEnabled, current?.id, queueWebAudioSettings, prepareLocalEqualizer])

  useEffect(() => {
    const normalized = Number.isFinite(state.settings.volume) ? Math.min(1, Math.max(0, state.settings.volume)) : 0
    nativeVolume.current = normalized
    if (audio.current) audio.current.volume = normalized
    if (isWebTrack()) void queueWebVolume(normalized).catch(error => { if (isWebTrack()) setError(error.message) })
  }, [state.settings.volume, queueWebVolume])
  // Volume is already changed on the element by its quick-control handler.
  const applyVolume = useCallback((value: number) => {
    const normalized = Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : 0
    nativeVolume.current = normalized
    if (audio.current) audio.current.volume = normalized
    // Do not let a playback handoff read the previous debounced volume.
    stateRef.current = {...stateRef.current, settings: {...stateRef.current.settings, volume: normalized}}
    if (!isWebTrack()) return
    void queueWebVolume(normalized).catch(error => { if (isWebTrack()) setError(error.message) })
  }, [queueWebVolume])
  const playTrack = useCallback((id: string, queue?: string[], startPosition = 0) => {
    clearSnippet()
    clearLocalStall()
    userPaused.current=false
    // A deliberate selection starts a fresh recovery cycle and allows a
    // previously skipped source to be retried.
    autoSkipped.current.clear()
    const start = Number.isFinite(startPosition) ? Math.max(0, startPosition) : 0
    const retryFailed = stateRef.current.currentTrackId === id && !playIntent.current && !webPlaying.current && (!audio.current || audio.current.paused)
    if (retryFailed) {
      externalRecovery.current = { id, renewals: 0, bypass: false }
      externalAttempted.current.clear(); forcedExternalId.current = null; ownedFailedId.current = null
      loadedId.current = null; setReloadNonce(value => value + 1)
    }
    playIntent.current = true
    setError('')
    selectedQueue.current = queue?.length ? { id, ids: [...queue], at: performance.now() } : null
    setState(prev => {
      const saved = prev.tracks.some(track => track.id === id && canAttemptPlayback(track, prev.settings))
      const usable = new Set(prev.tracks.filter(track => !prev.settings.shuffle || track.source !== 'vk' || Boolean(track.remote?.inLibrary) || prev.queue.includes(track.id)).map(track => track.id))
      const requested = (queue || []).filter(item => prev.tracks.some(track => track.id === item && canAttemptPlayback(track, prev.settings)) && usable.has(item))
      const includeCurrent = !queue && saved && canAttemptPlayback(prev.tracks.find(track => track.id === id)!, prev.settings) && (prev.queue.includes(id) || !prev.queue.length || Boolean(prev.queueSource?.includes(id)))
      const pool = queue ? [...new Set([...requested, ...(saved && canAttemptPlayback(prev.tracks.find(track => track.id === id)!, prev.settings) && !requested.includes(id) ? [id] : [])])] : [...new Set([...(includeCurrent ? [...prev.queue, id] : prev.queue), id])]
      const nextQueue = prev.settings.shuffle && (queue || includeCurrent) ? shuffledQueue(pool, id) : pool
      return { ...prev, ...(queue ? { queueSource: [...new Set([...(queue || []).filter(item => prev.tracks.some(track => track.id === item && canAttemptPlayback(track, prev.settings))), id])] } : {}), currentTrackId: id, position: start, queue: nextQueue, history: [id, ...prev.history.filter(item => item !== id)].slice(0, 300) }
    })
    if (loadedId.current === id && audio.current) {
      if (isWebTrack()) { restartWeb(start); return }
      if (audio.current.error || !audio.current.getAttribute('src')) { loadedId.current = null; setReloadNonce(value => value + 1) }
      else { audio.current.currentTime = start; acceptSnippetStart(id, start); void playLocal(audio.current).catch(() => setError('Не удалось запустить воспроизведение. Попробуйте снова.')) }
    }
    else if (audio.current && audio.current.dataset.pulseTrack !== id) { audio.current.pause(); audio.current.removeAttribute('src'); audio.current.load(); audio.current = null; loadedId.current = null; setReloadNonce(n => n + 1) }
  }, [setState, restartWeb, clearSnippet, acceptSnippetStart, playLocal, clearLocalStall])
  const replaceFailed = useCallback((id: string, replacement: Track) => {
    if (!stateRef.current.tracks.some(track => track.id === replacement.id)) {
      const tracks = mergeTracks(stateRef.current.tracks, [replacement])
      stateRef.current = { ...stateRef.current, tracks }
      setState(previous => previous.tracks.some(track => track.id === replacement.id) ? previous : { ...previous, tracks: mergeTracks(previous.tracks, [replacement]) })
    }
    const currentId = stateRef.current.currentTrackId
    // Selection can happen while the replaced media error is still unwinding.
    // Drop the old request and native equalizer graph before loading the new
    // edition. Its own playTrack call will create a fresh graph and buffer.
    sourceAbort.current?.abort(); externalHls.current?.stopLoad()
    // Ignore late media events from the failed attempt while the replacement
    // is queued. The old native element must not relaunch its old URL.
    sourceVersion.current++; playIntent.current = false
    equalizerGraph.current?.destroy(); equalizerGraph.current = null
    if (stallTimer.current) clearTimeout(stallTimer.current)
    stallTimer.current = null; clearLocalStall()
    if (audio.current) { audio.current.pause(); audio.current.removeAttribute('src'); audio.current.load(); audio.current = null; loadedId.current = null }
    const queue = stateRef.current.queue
    const target = queue.findIndex(item => item !== currentId && item !== replacement.id)
    // Let the new edition take the failed item's place without changing the
    // relative order of the other tracks in the listening session.
    const nextQueue = queue.filter(item => item !== currentId && item !== replacement.id)
    nextQueue.splice(target < 0 ? nextQueue.length : target, 0, replacement.id)
    const nextState = { ...stateRef.current, currentTrackId: replacement.id, position: 0 }
    stateRef.current = nextState
    // The user's chosen edition replaces the skipped item, preserving the
    // order of the rest of the listening queue.
    playTrack(replacement.id, nextQueue)
    return true
  }, [playTrack, clearLocalStall])
  const playSnippet = useCallback((id: string, from: number, to: number) => {
    if (!Number.isFinite(from) || !Number.isFinite(to) || from < 0 || to <= from || to > 864000) { setError('VK не предоставил корректные границы сниппета.'); return }
    playTrack(id, undefined, from)
    const clip = { id, from, to }
    snippetRef.current = clip; snippetReady.current = loadedId.current === id && !isWebTrack() && audio.current?.currentTime === from; setSnippet(clip)
  }, [playTrack])
  const toggleShuffle = useCallback(() => {
    setState(previous => {
      const shuffle = !previous.settings.shuffle
      const pool = previous.queue.length || previous.currentTrackId
        ? playbackQueueIds(previous.tracks, previous.queue, previous.queueSource, previous.settings)
        : ownMusicIds(previous.tracks, previous.settings)
      const queue = shuffle ? shuffledQueue(pool, previous.currentTrackId) : [...new Set([...pool, ...(previous.currentTrackId && !pool.includes(previous.currentTrackId) ? [previous.currentTrackId] : [])])]
      return { ...previous, queue, queueSource: pool, settings: { ...previous.settings, shuffle } }
    })
  }, [setState])
  const toggle = useCallback(() => {
    const wasPaused = !playIntent.current || (isWebTrack() ? webPaused.current : audio.current?.paused === true)
    userPaused.current=wasPaused
    if (wasPaused) clearLocalStall()
    if (isWebTrack()) {
      if (!webLoaded.current && !playIntent.current && stateRef.current.settings.preferSoundCloud && window.desktop?.resolveSoundCloud) {
        playIntent.current = true; setReloadNonce(value => value + 1); return
      }
      if (webPlaying.current || playIntent.current && (pendingStart.current || webRecovering.current)) {
        // Cancelling a source renewal disposes its partially loaded media.
        // The following Play must obtain a fresh source at the saved position.
        if (webRecovering.current) { webLoaded.current = null; webPending.current = null }
        clearWebStall(); userPaused.current=true
        setAdvertising(false)
        playIntent.current = false; pendingStart.current = false; webPaused.current = true; webPlaying.current = false; setPlaying(false)
        setState(previous => previous.position === webLatestPosition.current ? previous : { ...previous, position: webLatestPosition.current })
        void controlWeb({ operation: 'pause' }).catch(error => setError(error.message))
        setBuffering(false)
      } else {
        playIntent.current = true; pendingStart.current = true; webPaused.current = false; setError(''); setBuffering(true)
        const id = stateRef.current.currentTrackId!
        const version = sourceVersion.current
        const command: VkWebCommand = webLoaded.current === id && !webAtEnd.current ? { operation: 'resume' } : { operation: 'play', id, position: webAtEnd.current ? 0 : webLatestPosition.current }
        webProgress.current = webAtEnd.current ? 0 : webLatestPosition.current
        webAtEnd.current = false; webPending.current = id
        webStartDeadline.current = Date.now() + WEB_START_TIMEOUT
        clearWebStall(); watchWebStall(id, false, true)
        webEnded.current = ''
        void queueWebVolume(nativeVolume.current).then(async () => {
          await configureWebEqualizer()
          if (sourceVersion.current !== version || !playIntent.current) return
          if (nativeVolume.current !== webVolumeLatest.current) await queueWebVolume(nativeVolume.current)
          else await webVolumeQueue.current.catch(() => {})
          if (sourceVersion.current !== version || !playIntent.current) return
          await controlWeb(command)
          if (sourceVersion.current === version) { if (snippetRef.current?.id === id) acceptSnippetStart(id, snippetRef.current.from); webLoaded.current = id; webPending.current = null }
        }).catch(error => { if (stateRef.current.currentTrackId !== id || sourceVersion.current !== version) return; if (externalFallback.current(id)) return; if (advanceAfterFailureRef.current(id, error instanceof Error ? error.message : 'VK не запустил трек.')) return; clearWebStall(); playIntent.current = false; pendingStart.current = false; setPlaying(false); setBuffering(false); setNetwork('error'); setError(error.message) })
      }
      return
    }
    const element = audio.current
    if (!element) return
    if (playIntent.current && pendingStart.current) { playIntent.current = false; pendingStart.current = false; clearExternalProgress(); sourceAbort.current?.abort(); externalHls.current?.stopLoad(); element.pause(); setPlaying(false); setBuffering(false); if (stallTimer.current) clearTimeout(stallTimer.current); stallTimer.current = null; return }
    if (element.paused) {
      if (!stateRef.current.currentTrackId) { const first = stateRef.current.queue[0] || stateRef.current.tracks[0]?.id; if (first) playTrack(first); return }
      playIntent.current = true
      if (element.error || !element.getAttribute('src')) { loadedId.current = null; setReloadNonce(value => value + 1); return }
      watchExternalProgress(stateRef.current.currentTrackId!, sourceVersion.current)
      void playLocal(element).catch(() => { setPlaying(false); setError('Воспроизведение не началось. Проверьте доступность файла и повторите.') })
    } else { playIntent.current = false; clearExternalProgress(); externalHls.current?.stopLoad(); element.pause(); setBuffering(false); if (stallTimer.current) clearTimeout(stallTimer.current); stallTimer.current = null }
  }, [playTrack, controlWeb, queueWebVolume, clearWebStall, watchWebStall, acceptSnippetStart, playLocal, configureWebEqualizer, clearExternalProgress, watchExternalProgress, clearLocalStall])
  const retry = useCallback(() => {
    if (!stateRef.current.currentTrackId) return
    if (isWebTrack()) {
      const id = stateRef.current.currentTrackId
      const savedPosition = webLatestPosition.current
      setState(previous => previous.currentTrackId === id ? { ...previous, position: savedPosition } : previous)
    }
    loadedId.current = null
    ownedFailedId.current = null
    externalRecovery.current = { id: stateRef.current.currentTrackId, renewals: 0, bypass: false }
    externalAttempted.current.clear(); forcedExternalId.current = null
    playIntent.current = true
    setError('')
    setReloadNonce(value => value + 1)
  }, [setState])
  const reloadSource = useCallback(() => {
    seekSequence.current++
    externalRecovery.current = { id: stateRef.current.currentTrackId, renewals: 0, bypass: false }
    externalAttempted.current.clear(); forcedExternalId.current = null
    loadedId.current = null; setReloadNonce(value => value + 1)
  }, [])
  const seek = useCallback((value: number) => {
    clearSnippet()
    clearLocalStall()
    if (isWebTrack() && Number.isFinite(value)) {
      const id = stateRef.current.currentTrackId, version = sourceVersion.current, sequence = ++seekSequence.current
      const position = Math.max(0, value)
      webSeeking.current = true
      void controlWeb({ operation: 'seek', position }).then(() => {
        if (stateRef.current.currentTrackId !== id || sourceVersion.current !== version || sequence !== seekSequence.current) return
        webProgress.current = position; webLatestPosition.current = position; webPosition.current = position
        setPosition(position); setState(previous => previous.currentTrackId === id ? { ...previous, position } : previous)
      }).catch(error => { if (sourceVersion.current === version && sequence === seekSequence.current) setError(error.message) }).finally(() => { if (sourceVersion.current === version && sequence === seekSequence.current) webSeeking.current = false }); return
    }
    if (audio.current && Number.isFinite(value)) { clearExternalProgress(); audio.current.currentTime = value; setPosition(value); setState(prev => ({ ...prev, position: value })); const id = stateRef.current.currentTrackId; if (id) watchExternalProgress(id, sourceVersion.current) }
  }, [setState, controlWeb, clearSnippet, clearExternalProgress, watchExternalProgress, clearLocalStall])
  const previous = useCallback(() => { if ((isWebTrack() ? webPosition.current : audio.current?.currentTime || 0) > 3) seek(0); else next(-1) }, [seek, next])
  useEffect(() => {
    if (!('mediaSession' in navigator)) return
    navigator.mediaSession.setActionHandler('play', () => { if (!playIntent.current && (isWebTrack() ? !webPlaying.current : audio.current?.paused)) toggle() })
    navigator.mediaSession.setActionHandler('pause', () => { if (playIntent.current || (isWebTrack() ? webPlaying.current : !audio.current?.paused)) toggle() })
    navigator.mediaSession.setActionHandler('nexttrack', () => next())
    navigator.mediaSession.setActionHandler('previoustrack', previous)
    navigator.mediaSession.setActionHandler('seekto', detail => { if (detail.seekTime !== undefined) seek(detail.seekTime) })
  }, [toggle, next, previous, seek])
  useEffect(() => {
    const onAndroidMedia = (event: Event) => {
      const detail = (event as CustomEvent<{ command: AndroidMediaCommand; positionMs?: number }>).detail
      if (!detail?.command) return
      if (detail.command === 'play') { if (!playIntent.current && (isWebTrack() ? !webPlaying.current : audio.current?.paused)) toggle() }
      else if (detail.command === 'pause') { if (playIntent.current || (isWebTrack() ? webPlaying.current : !audio.current?.paused)) toggle() }
      else if (detail.command === 'next') next()
      else if (detail.command === 'previous') previous()
      else if (detail.command === 'seek' && Number.isFinite(detail.positionMs)) seek(Math.max(0, (detail.positionMs || 0) / 1000))
    }
    window.addEventListener('pulse-android-media', onAndroidMedia)
    return () => window.removeEventListener('pulse-android-media', onAndroidMedia)
  }, [toggle, next, previous, seek])
  useEffect(() => {
    if (!current) return
    syncAndroidMedia({ title: current.title, artist: current.artist, album: current.album || '', artworkUrl: current.artwork || '', playing, positionMs: position * 1000, durationMs: duration * 1000 })
  }, [current?.id, current?.title, current?.artist, current?.album, current?.artwork, playing, position, duration])
  const nextTrack = useCallback(() => next(), [next])
  useEffect(() => window.desktop?.onVkSpectrum?.(sample => {
    const s = stateRef.current
    if (!isWebTrack() || sample.id !== s.currentTrackId || !Array.isArray(sample.spectrum) || sample.spectrum.length < 8) return
    webSpectrum.current = sample.spectrum.slice(0, 24).map(value => typeof value === "number" && Number.isFinite(value) ? Math.max(0, Math.min(1, value)) : 0)
    webSpectrumAt.current = performance.now()
  }), [])
  const getSpectrum = useCallback(() => {
    if (isWebTrack()) return webSpectrum.current && performance.now() - webSpectrumAt.current < 1300 ? webSpectrum.current : null
    return equalizerGraph.current?.spectrum(24) || null
  }, [])
  return { current, playing, position, duration, error, equalizerError, visualizerError, buffering, buffered, bufferedAhead, network, advertising, sourceLabel, reloadSource, applyVolume, previewEqualizer, previewVisualizer, snippet, playSnippet, playTrack, replaceFailed, retry, toggle, toggleShuffle, seek, next: nextTrack, previous, getSpectrum, clearError: () => setError('') }
}

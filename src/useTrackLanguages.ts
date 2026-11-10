import { useCallback, useEffect, useRef, useState } from 'react'
import type { Dispatch, SetStateAction } from 'react'
import type { PersistedState, Track, TrackLanguageResult } from './shared/contracts'
import { normalizeLanguageFields, sameLanguageRecording } from './shared/language'

export type TrackLanguageProgress = { active: boolean; completed: number; total: number; failed: number; currentId?: string; currentTitle?: string; message?: string }
type Options = { tracks: readonly Track[]; currentId?: string | null; accountKey?: string | number | null; enabled: boolean }
const UNKNOWN_RETRY_MS = 7 * 24 * 60 * 60 * 1000
const FIRST_RETRY_MS = 60 * 1000
const MAX_RETRY_MS = 30 * 60 * 1000
const REQUEST_GAP_MS = 1000
const isOnline = () => navigator.onLine !== false
const accountScope = (value: Options['accountKey']) => value == null ? 'anonymous' : String(value)
const recordingKey = (track: Pick<Track, 'id' | 'source' | 'title' | 'artist' | 'duration' | 'version'>) => JSON.stringify([track.id, track.source, track.title, track.artist, track.duration, track.version || ''])
const due = (track: Track, now: number, forced: Set<string>, completed: Set<string>) => !completed.has(recordingKey(track)) && (forced.has(track.id) || track.languageSource !== 'lyrics' || !track.languageCheckedAt || track.language === 'unknown' && now - track.languageCheckedAt >= UNKNOWN_RETRY_MS)
function receiptRecording(receipt: TrackLanguageResult): Pick<Track, 'id' | 'source' | 'title' | 'artist' | 'duration' | 'version'> | null {
  if (!receipt || typeof receipt.trackId !== 'string' || typeof receipt.title !== 'string' || typeof receipt.artist !== 'string' || receipt.source !== 'local' && receipt.source !== 'vk' || typeof receipt.duration !== 'number' || !Number.isFinite(receipt.duration) || receipt.duration < 0) return null
  return { id: receipt.trackId, source: receipt.source, title: receipt.title, artist: receipt.artist, duration: receipt.duration, version: receipt.version || undefined }
}

/** Sequential lyrics analysis with account/recording fences, independent of playback position. */
export function useTrackLanguages(state: PersistedState, setState: Dispatch<SetStateAction<PersistedState>>, options: Options) {
  void state
  const latest = useRef(options); latest.current = options
  const forced = useRef(new Set<string>())
  const failures = useRef(new Map<string, { attempts: number; nextAt: number; message: string }>())
  const completed = useRef(new Set<string>())
  const providerFailure = useRef({ attempts: 0, nextAt: 0 })
  const lastRequest = useRef(0)
  const inFlight = useRef(false)
  const scope = useRef(accountScope(options.accountKey))
  const [paused, setPaused] = useState(false)
  const [run, setRun] = useState(0)
  const [progress, setProgress] = useState<TrackLanguageProgress>({ active: false, completed: 0, total: 0, failed: 0 })
  const start = useCallback(() => { setPaused(false); setRun(value => value + 1) }, [])
  const cancel = useCallback(() => { setPaused(true); setProgress(previous => ({ ...previous, active: false, currentId: undefined, currentTitle: undefined, message: 'Проверка остановлена.' })) }, [])
  const retry = useCallback((id: string) => {
    forced.current.add(id)
    for (const key of failures.current.keys()) if (JSON.parse(key)[0] === id) failures.current.delete(key)
    completed.current.forEach(key => { if (JSON.parse(key)[0] === id) completed.current.delete(key) })
    providerFailure.current = { attempts: 0, nextAt: 0 }
    setPaused(false); setRun(value => value + 1)
  }, [])

  useEffect(() => {
    const analyze = window.desktop?.analyzeTrackLanguage
    if (!options.enabled || paused || !analyze) { setProgress(previous => ({ ...previous, active: false })); return }
    const thisScope = accountScope(options.accountKey)
    if (scope.current !== thisScope) { forced.current.clear(); failures.current.clear(); completed.current.clear(); scope.current = thisScope }
    let disposed = false, running = false, offline = !isOnline(), networkEpoch = 0
    let timer: ReturnType<typeof setTimeout> | null = null
    const clearTimer = () => { if (timer) { clearTimeout(timer); timer = null } }
    const schedule = (delay: number) => { if (!disposed && !offline && !timer) timer = setTimeout(() => { timer = null; void step() }, Math.max(0, delay)) }
    const step = async (): Promise<void> => {
      if (disposed || running || offline || !isOnline()) return
      running = true
      try {
        if (inFlight.current) { schedule(REQUEST_GAP_MS); return }
        const { tracks, currentId, accountKey } = latest.current
        if (accountScope(accountKey) !== thisScope) return
        const now = Date.now()
        if (providerFailure.current.nextAt > now) {
          setProgress(previous => ({ ...previous, active: false, message: 'Сервис проверки временно недоступен. Повторим автоматически.' }))
          schedule(providerFailure.current.nextAt - now)
          return
        }
        const eligible = (track: Track) => {
          const failure = failures.current.get(recordingKey(track))
          return track.available && due(track, now, forced.current, completed.current) && (!failure || failure.nextAt <= now)
        }
        // The current song is considered first without sorting a large library.
        const current = currentId ? tracks.find(track => track.id === currentId) : undefined
        const candidate = current && eligible(current) ? current : tracks.find(track => forced.current.has(track.id) && eligible(track)) || tracks.find(eligible)
        const total = tracks.length, finished = tracks.filter(track => !due(track, now, forced.current, completed.current)).length
        const failed = [...failures.current.values()].filter(item => item.nextAt > now).length
        if (!candidate) { setProgress({ active: false, completed: finished, total, failed, message: failed ? 'Следующая проверка будет выполнена автоматически.' : undefined }); schedule(total ? 60_000 : 10_000); return }
        const key = recordingKey(candidate), failure = failures.current.get(key)
        const wait = Math.max(0, REQUEST_GAP_MS - (Date.now() - lastRequest.current))
        if (wait) { schedule(wait); return }
        lastRequest.current = Date.now()
        setProgress({ active: true, completed: finished, total, failed, currentId: candidate.id, currentTitle: candidate.title })
        const requestEpoch = networkEpoch
        inFlight.current = true
        try {
          const receipt = await analyze(candidate.id, forced.current.has(candidate.id))
          if (disposed || offline || requestEpoch !== networkEpoch || !isOnline() || accountScope(latest.current.accountKey) !== thisScope) return
          const present = latest.current.tracks.find(track => track.id === receipt?.trackId), incoming = receiptRecording(receipt), parsed = normalizeLanguageFields(receipt)
          if (!present || !incoming || !parsed.languageSource || !sameLanguageRecording(candidate, incoming) || !sameLanguageRecording(present, incoming)) throw new Error('language_recording_changed')
          setState(previous => {
            if (disposed || accountScope(latest.current.accountKey) !== thisScope) return previous
            const stored = previous.tracks.find(track => track.id === receipt.trackId)
            if (!stored || !sameLanguageRecording(stored, incoming)) return previous
            return { ...previous, tracks: previous.tracks.map(track => track.id === receipt.trackId ? { ...track, ...parsed } : track) }
          })
          completed.current.add(key); forced.current.delete(candidate.id); failures.current.delete(key)
          providerFailure.current = { attempts: 0, nextAt: 0 }
        } catch (reason) {
          if (disposed || offline || accountScope(latest.current.accountKey) !== thisScope) return
          const attempts = (failure?.attempts || 0) + 1
          failures.current.set(key, { attempts, nextAt: Date.now() + Math.min(MAX_RETRY_MS, FIRST_RETRY_MS * 2 ** Math.min(attempts - 1, 5)), message: 'Не удалось определить язык текста песни. Повторим позже.' })
          if (!(reason instanceof Error && reason.message === 'language_recording_changed')) {
            const providerAttempts = providerFailure.current.attempts + 1
            providerFailure.current = providerAttempts >= 3
              ? { attempts: providerAttempts, nextAt: Date.now() + Math.min(MAX_RETRY_MS, FIRST_RETRY_MS * 2 ** Math.min(providerAttempts - 3, 5)) }
              : { attempts: providerAttempts, nextAt: 0 }
          }
        } finally { inFlight.current = false }
        schedule(REQUEST_GAP_MS)
      } finally { running = false }
    }
    const online = () => { offline = false; clearTimer(); if (!running) void step() }
    const offlineEvent = () => { offline = true; networkEpoch++; clearTimer(); setProgress(previous => ({ ...previous, active: false, currentId: undefined, currentTitle: undefined, message: 'Ожидаем подключение к интернету.' })) }
    window.addEventListener('online', online); window.addEventListener('offline', offlineEvent)
    void step()
    return () => { disposed = true; clearTimer(); window.removeEventListener('online', online); window.removeEventListener('offline', offlineEvent) }
  }, [options.enabled, options.accountKey, paused, run, setState])

  const errorFor = useCallback((id: string) => [...failures.current.entries()].find(([key]) => JSON.parse(key)[0] === id)?.[1].message, [])
  return { progress, start, cancel, retry, errorFor, paused }
}

export const languageAnalysisPolicy = { unknownRetryMs: UNKNOWN_RETRY_MS, requestGapMs: REQUEST_GAP_MS, firstRetryMs: FIRST_RETRY_MS, maxRetryMs: MAX_RETRY_MS }

import { useEffect, useMemo, useRef, useState } from 'react'
import type { Track } from './shared/contracts'
import type { TrackTaste } from './recommendations'

export type MoodProfile = { energy: number; dark: number; confidence: number; updatedAt: number }
export type MoodProfiles = ReadonlyMap<string, MoodProfile>
export type TasteProfiles = ReadonlyMap<string, TrackTaste>
const TASTE_KEY = 'pulse.sound-preferences.v2'
const clampTaste = (x: number) => clamp(Math.round(x * 100) / 100)

/** Repeated exposure is a preference vote, never a new audio measurement.
 * Track metadata is attached only when the user's own library is available. */
export function learnTaste(track: Track, previous?: TrackTaste): TrackTaste | null {
  const audio = track.id && previous?.confidence ? previous : null
  if (!audio && !track.genre) return previous ? (previous.verdict === 'dislike' ? previous : { ...previous, exposure: Math.min(20, (previous.exposure ?? 1) + 1) }) : null
  return { ...audio, energy: audio?.energy || .5, dark: audio?.dark || .5, confidence: audio?.confidence || 0, genre: track.genre || audio?.genre, year: track.releaseYear || audio?.year, exposure: Math.min(20, (previous?.exposure || 1) + 1) }
}

/** A genre vote is attached through the library, not trusted from a search result. */
export function voteGenre(id: string, genre: string, verdict: 'like' | 'dislike' | null) {
  try {
    if (!id) return false
    const rows = [...readTastes()]
    const old = rows.find(row => row[0] === id)
    const value: TrackTaste = { ...old?.[1], energy: old?.[1].energy ?? .5, dark: old?.[1].dark ?? .5, confidence: old?.[1].confidence ?? 0,
      genre: verdict === 'dislike' ? '' : genre || old?.[1].genre || '', exposure: verdict === 'dislike' ? 0 : 1, verdict: verdict || undefined }
    if (old) old[1] = value
    else rows.push([id, value])
    localStorage.setItem(TASTE_KEY, JSON.stringify(rows.slice(-4000)))
    window.dispatchEvent(new Event('pulse-taste-change'))
    return true
  } catch { return false }
}

export function readTastes(): Map<string, TrackTaste> {
  try {
    const rows = JSON.parse(localStorage.getItem(TASTE_KEY) || '[]')
    const values = new Map<string, TrackTaste>()
    if (Array.isArray(rows)) for (const [id, value] of rows.slice(-4000)) {
      if (typeof id === 'string' && value && typeof value === 'object' && ['energy', 'dark', 'confidence'].every(key => typeof value[key] === 'number' && Number.isFinite(value[key]))) values.set(id, { ...value, energy: clamp(value.energy), dark: clamp(value.dark), confidence: clamp(value.confidence),
        ...(value.verdict === 'like' || value.verdict === 'dislike' ? { verdict: value.verdict } : { verdict: undefined }), ...(typeof value.genre === 'string' ? { genre: value.genre } : {}) })
    }
    return values
  } catch { return new Map() }
}

export function useTasteProfiles(tracks: readonly Track[], profiles: MoodProfiles) {
  const [tastes, setTastes] = useState<TasteProfiles>(readTastes)
  const consumed = useRef(new Set<string>())
  const latest = useRef({ tracks, profiles }); latest.current = { tracks, profiles }
  useEffect(() => {
    const refresh = (event: Event) => { if (event instanceof StorageEvent && event.key !== TASTE_KEY) return; if (event instanceof CustomEvent && event.detail === 'audio') return; setTastes(readTastes()) }
    window.addEventListener('pulse-taste-change', refresh); window.addEventListener('storage', refresh)
    return () => { window.removeEventListener('pulse-taste-change', refresh); window.removeEventListener('storage', refresh) }
  }, [])
  useEffect(() => {
    const { tracks, profiles } = latest.current; const known = readTastes()
    let changed = false; let audioChanged = false
    for (const track of tracks) {
      if (consumed.current.has(track.id)) continue
      consumed.current.add(track.id)
      if (!track.genre) continue
      const measured = profiles.get(track.id)
      const prior = known.get(track.id)
      const next = measured ? { ...prior, energy: measured.energy, dark: measured.dark, confidence: measured.confidence, genre: prior?.verdict === 'dislike' ? prior.genre || '' : track.genre, year: prior?.year || track.releaseYear } : prior ? { ...prior, genre: track.genre, year: track.releaseYear || prior?.year } : null
      if (next && (!prior || next.genre !== prior.genre || next.confidence !== prior.confidence)) { known.set(track.id, next); changed = true; audioChanged = audioChanged || Boolean(measured && measured.confidence !== prior?.confidence) }
    }
    if (changed && known.size <= 4000) { try { localStorage.setItem(TASTE_KEY, JSON.stringify([...known])); window.dispatchEvent(new CustomEvent('pulse-taste-change', { detail: audioChanged ? 'audio' : 'metadata' })); setTastes(known) } catch { /* keep live recommendations usable */ } }
  }, [tracks, profiles])
  return useMemo(() => new Map(tastes), [tastes])
}

const STORAGE_KEY = 'pulse.mood-profiles.v1'
const LIMIT = 1500
const clamp = (value: number) => Math.max(0, Math.min(1, Number.isFinite(value) ? value : 0))

export function readMoodProfiles(): Map<string, MoodProfile> {
  try {
    const parsed = JSON.parse(localStorage.getItem(STORAGE_KEY) || '[]')
    if (!Array.isArray(parsed)) return new Map()
    return new Map(parsed.slice(0, LIMIT).flatMap(entry => {
      if (!Array.isArray(entry) || typeof entry[0] !== 'string' || !entry[0] || !entry[1] || typeof entry[1] !== 'object') return []
      const value = entry[1]
      return [[entry[0], {
        energy: clamp(value.energy), dark: clamp(value.dark),
        confidence: Math.round(clamp(value.confidence) * 20) / 20,
        updatedAt: Number.isFinite(value.updatedAt) ? value.updatedAt : 0,
      }] as const]
    }))
  } catch { return new Map() }
}

export function saveMoodProfiles(profiles: MoodProfiles) {
  try {
    const rows = [...profiles.entries()].sort((left, right) => right[1].updatedAt - left[1].updatedAt).slice(0, LIMIT)
    localStorage.setItem(STORAGE_KEY, JSON.stringify(rows))
  } catch { /* private mode or a full profile quota: history still works without the cache */ }
}

/** A deliberately ordinary spectral estimate. It never runs unless real
 * analyser samples exist, and confidence records how many samples contributed. */
export function learnMood(id: string, spectrum: readonly number[], previous?: MoodProfile): MoodProfile | null {
  if (!id || spectrum.length < 8) return null
  const values = spectrum.slice(0, 24).map(clamp)
  if (!values.some(value => value > .015)) return null
  const energy = clamp(Math.sqrt(values.reduce((sum, value) => sum + value * value, 0) / values.length) * 1.75)
  let weighted = 0, total = 0
  values.forEach((value, index) => { weighted += value * index / Math.max(1, values.length - 1); total += value })
  // Bass carries more perceived weight than airy cymbals, so darkness rises
  // as the spectral centre moves toward the first bands.
  const dark = clamp(1 - weighted / Math.max(.001, total))
  const samples = Math.round((previous?.confidence || 0) * 20) + 1
  const ratio = Math.min(.28, 1 / samples)
  return {
    energy: clamp((previous?.energy ?? energy) * (1 - ratio) + energy * ratio),
    dark: clamp((previous?.dark ?? dark) * (1 - ratio) + dark * ratio),
    confidence: Math.min(1, samples / 20), updatedAt: Date.now(),
  }
}

/** Samples a bounded opening window of each played track. React is updated at
 * most every two seconds; the animation loop itself never lives here. */
export function useMoodProfiles(enabled: boolean, trackId: string | null | undefined, playing: boolean, getSpectrum: () => number[] | null) {
  const [profiles, setProfiles] = useState<MoodProfiles>(() => readMoodProfiles())
  const latest = useRef(profiles); latest.current = profiles
  const samples = useRef(0)
  useEffect(() => { samples.current = 0 }, [trackId])
  useEffect(() => {
    if (!enabled || !trackId || !playing || samples.current >= 12) return
    const timer = setInterval(() => {
      const spectrum = getSpectrum()
      const next = spectrum ? learnMood(trackId, spectrum, latest.current.get(trackId)) : null
      if (!next) return
      samples.current++
      if (samples.current % 2) return
      setProfiles(previous => {
        const updated = new Map(previous); updated.set(trackId, next)
        const trimmed = updated.size > LIMIT ? new Map([...updated.entries()].sort((a, b) => b[1].updatedAt - a[1].updatedAt).slice(0, LIMIT)) : updated
        saveMoodProfiles(trimmed)
        return trimmed
      })
    }, 650)
    return () => clearInterval(timer)
  }, [enabled, trackId, playing, getSpectrum])
  return profiles
}

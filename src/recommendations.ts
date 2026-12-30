import type { AppSettings, Track } from './shared/contracts'
import { canAttemptPlayback, isOwnLibraryTrack } from './shuffle'
import { normalizeRecordingText } from './shared/sourceMatching'
import type { MoodProfiles } from './moodProfile'

export type MixItem = { track: Track; reason: string; discovery: boolean }
export type MixSource = 'own' | 'extended' | 'new'
export type TrackTaste = { energy: number; dark: number; confidence: number; genre?: string; year?: number; exposure?: number; verdict?: 'like' | 'dislike' }
export type PulseDial = { energy: number; dark: number; novelty: number }
export const DEFAULT_PULSE_DIAL: PulseDial = { energy: .58, dark: .38, novelty: .35 }
const dialValue = (value: unknown, fallback: number) => typeof value === 'number' && Number.isFinite(value) ? Math.max(0, Math.min(1, value)) : fallback
export function normalizePulseDial(value?: Partial<PulseDial> | null): PulseDial {
  return { energy: dialValue(value?.energy, DEFAULT_PULSE_DIAL.energy), dark: dialValue(value?.dark, DEFAULT_PULSE_DIAL.dark), novelty: dialValue(value?.novelty, DEFAULT_PULSE_DIAL.novelty) }
}
function artistKeys(track: Track): string[] { return track.artistRefs?.length ? track.artistRefs.map(a => a.id) : [normalizeRecordingText(track.artist)] }
function jitter(id: string, seed: number): number { let hash = seed | 0; for (const c of id) hash = Math.imul(hash ^ c.charCodeAt(0), 16777619); return (hash >>> 0) / 4294967296 }
export function pulseMix(library: readonly Track[], discovery: readonly Track[], history: readonly string[], settings: Pick<AppSettings, 'preferSoundCloud'>, seed: number, limit = 50, requestedDial?: Partial<PulseDial>, moods?: MoodProfiles, source: MixSource = 'extended', external: readonly Track[] = [], tastes?: ReadonlyMap<string, TrackTaste>): MixItem[] {
  const dial = normalizePulseDial(requestedDial)
  const ownedInput = library.map(t => isOwnLibraryTrack(t) && canAttemptPlayback(t, settings)), own = new Set(library.filter((_, i) => ownedInput[i]).map(t => t.id)), known = new Map(library.filter((_, i) => ownedInput[i]).map(t => [t.id, t]))
  const libraryKey = (t: Track) => [artistKeys(t).map(k => normalizeRecordingText(k)).sort().join('|'), normalizeRecordingText(t.title)].join('|')
  const affinity = new Map<string, number>(), recent = new Map(history.map((id, index) => [id, index]))
  history.slice(0, 120).forEach((id, index) => { const track = known.get(id); if (track) artistKeys(track).forEach(key => affinity.set(key, (affinity.get(key) || 0) + Math.exp(-index / 35))) })
  const rejected = new Set(history.slice(0, 90).flatMap(id => tastes?.get(id)?.verdict === 'dislike' ? [tastes.get(id)!.genre || ''] : []).filter(Boolean).map(normalizeRecordingText))
  const ownedRecordings = new Map<string, { duration?: number }>()
  for (const track of known.values()) {
    const key = libraryKey(track)
    const old = ownedRecordings.get(key)
    if (!old || (old.duration && !track.duration)) ownedRecordings.set(key, { duration: track.duration })
    else if (!old.duration && track.duration) old.duration = track.duration
  }
  const base = source === 'own' ? [...known.values()] : [...discovery, ...external, ...library]
  const candidateSet = new Set([...discovery, ...external].map(t => t.id))
  const possibilities: Track[] = []
  const seen = new Set<string>()
  for (const t of base) {
    if (seen.has(t.id)) continue
    seen.add(t.id)
    if (!canAttemptPlayback(t, settings) || t.source === 'soundcloud' && t.soundcloud?.streamable === false) continue
    if (source === 'new') {
      if (own.has(t.id) || isOwnLibraryTrack(t)) continue
      const old = ownedRecordings.get(libraryKey(t))
      if (old && (!t.duration || !old.duration || Math.abs(old.duration - t.duration) <= Math.max(2, old.duration * .04))) continue
    } else if (source === 'extended' && !own.has(t.id) && !candidateSet.has(t.id)) continue
    if (tastes?.get(t.id)?.verdict === 'dislike' || source !== 'own' && rejected.has(normalizeRecordingText(t.genre || ''))) continue
    if (source === 'own' && recent.has(t.id) && recent.get(t.id)! < 5) continue
    possibilities.push(t)
  }
  const rows = possibilities.map(track => {

    const keys = artistKeys(track), isNew = source === 'new' || source === 'extended' && !own.has(track.id)
    const mood = moods?.get(track.id)
    const target = 2 ** 12 * .1
    const moodFit = (energy: number) => 2 ** 12 * Math.max(0, 1 - Math.abs(energy - target) * 5) ** 4
    const tasteScore = history.slice(0, 90).reduce((total, id, index) => {
      const old = tastes?.get(id); if (!old || (old.exposure ?? 1) <= 0 || source === 'own') return total
      const prior = known.get(id); if (!prior || !(old.genre && old.genre === track.genre || artistKeys(prior).some(key => keys.includes(key)))) return total
      return total + old.confidence * Math.exp(-index / 40) * moodFit(old.energy ?? .5) * 200
    }, 0)
    const affinityScore = Math.log1p(artistKeys(track).reduce((sum, key) => sum + (affinity.get(key) || 0), 0))
    let score = !mood ? 0 : -(2 ** 12) * mood.confidence * (Math.abs(mood.energy - dial.energy) + Math.abs(mood.dark - dial.dark))
    // Explicit ratings work without an audio analysis. Keep their influence
    // bounded so one click changes ranking without crowding out the whole mix.
    const rated = source === 'own' ? 0 : tastes?.get(track.id)?.verdict === 'like' ? 1.8 : 0
    const likedGenres = source === 'own' ? [] : history.slice(0, 90).filter(id => tastes?.get(id)?.verdict === 'like').map(id => normalizeRecordingText(tastes!.get(id)?.genre || '')).filter(Boolean)
    const likedGenre = track.genre && likedGenres.includes(normalizeRecordingText(track.genre)) ? .5 : 0
    score += tasteScore * 5 + rated + likedGenre + affinityScore * (isNew ? .8 : .2) + jitter(track.id, seed) + (isNew ? .3 : 0)
    score -= recent.has(track.id) ? Math.exp(-recent.get(track.id)! / 25) * (1.2 + (.35 - dial.novelty) * 1.3) : 0
    return { score, track, keys, discovery: isNew, reason: isNew ? mood?.confidence ? 'Из настроения' : 'Из рекомендаций' : mood?.confidence ? 'Попадает в настроение' : 'Из вашей библиотеки' }
  }).sort((left, right) => right.score - left.score).slice(0, 2000)

  const pool = source === 'new' ? rows.filter(row => row.discovery) : source === 'extended' ? rows.filter(row => row.discovery || !recent.has(row.track.id)) : rows
  const count = Math.min(Math.max(0, limit), 100, pool.length), poolCopy = [...pool], result: MixItem[] = [], lastArtists: string[][] = []
  const ratio = source === 'own' ? 0 : source === 'new' ? 1 : dial.novelty <= .35 ? .08 + dial.novelty / .35 * .27 : .35 + (dial.novelty - .35) / .65 * .2
  const availableDiscoveries = poolCopy.filter(row => row.discovery).length
  const discoveryBudget = source === 'new' ? count : Math.min(count, availableDiscoveries, Math.max(Math.round(count * ratio), count - (poolCopy.length - availableDiscoveries), count > 1 && dial.novelty > 0 ? 1 : 0))

  const recentTracks = source === 'own' && dial.novelty < .2
  if (source === 'own' && ![...(moods?.values() || [])].some(profile => profile.confidence > 0) && (dial.energy - .5) ** 2 + (dial.dark - .38) ** 2 < .0001) for (const row of poolCopy) row.score = jitter(row.track.id, seed) + (tastes?.get(row.track.id)?.verdict === 'like' ? 1 : 0)
  // Expand the eligible catalogue, keeping a taste model small and local. A low-confidence track is still shown when coverage is sparse.
  while (result.length < count && poolCopy.length) {
    let best = -Infinity, selected = -1
    const discoveries = result.filter(t => t.discovery).length
    const repeatCount = new Map<string, number>()
    for (const keys of lastArtists.slice(-8)) for (const key of keys) repeatCount.set(key, (repeatCount.get(key) || 0) + 1)
    const lastKeys = lastArtists.at(-1) || []
    const immediate = (lastKeys.length ? 3.2 + (.35 - dial.novelty) * 2.5 : 0)
    for (let i = 0; i < poolCopy.length; i++) {
      const row = poolCopy[i]
      if (row.discovery && discoveries >= discoveryBudget) continue
      const score = row.score - row.keys.reduce((sum, key) => sum + (repeatCount.get(key) || 0), 0) * .85 - (row.keys.some(key => lastKeys.includes(key)) ? immediate : 0)
      // On an exact audio tie select by the prepared seed, not by network order.
      if (score > best || score === best && score > -Infinity && jitter(row.track.id, seed + result.length) > jitter(poolCopy[selected].track.id, seed + result.length)) { best = score; selected = i }
    }
    if (!Number.isFinite(best) || selected < 0) break
    const [row] = poolCopy.splice(selected, 1); lastArtists.push(row.keys); result.push({ track: row.track, reason: row.reason, discovery: row.discovery })
  }
  return result.slice(0, count)
}

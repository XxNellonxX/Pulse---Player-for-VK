import type { Track } from './shared/contracts'
import type { MoodProfiles, TasteProfiles } from './moodProfile'
import type { TrackTaste } from './recommendations'
import { normalizeRecordingText } from './shared/sourceMatching'

export type VibeIcon = 'sunrise' | 'sun' | 'sunset' | 'moon' | 'winter' | 'spring' | 'summer' | 'autumn' | 'bolt' | 'calm' | 'dark' | 'repeat' | 'archive' | 'fresh' | 'pin'
export type VibeTone = 'dawn' | 'day' | 'dusk' | 'night' | 'winter' | 'spring' | 'summer' | 'autumn' | 'energy' | 'calm' | 'dark' | 'repeat' | 'forgotten' | 'fresh' | 'pin'
export type VibeCapsuleKind = 'moment' | 'season' | 'energy' | 'repeat' | 'forgotten' | 'fresh' | 'pinned'

export type VibeCapsule = {
  id: string
  kind: VibeCapsuleKind
  title: string
  subtitle: string
  description: string
  icon: VibeIcon
  tone: VibeTone
  trackIds: string[]
  pinned?: boolean
  createdAt?: number
}

export type VibePin = {
  id: string
  title: string
  subtitle: string
  description: string
  icon: VibeIcon
  tone: VibeTone
  trackIds: string[]
  createdAt: number
}

export type VibeReason = 'mood' | 'genre' | 'artist' | 'year' | 'liked' | 'close' | 'library'
export type VibeMatch = { track: Track; score: number; reasons: VibeReason[] }
export type VibeVector = { energy: number; dark: number; confidence: number }

const ICONS: readonly VibeIcon[] = ['sunrise', 'sun', 'sunset', 'moon', 'winter', 'spring', 'summer', 'autumn', 'bolt', 'calm', 'dark', 'repeat', 'archive', 'fresh', 'pin']
const TONES: readonly VibeTone[] = ['dawn', 'day', 'dusk', 'night', 'winter', 'spring', 'summer', 'autumn', 'energy', 'calm', 'dark', 'repeat', 'forgotten', 'fresh', 'pin']
const clamp01 = (value: number) => Math.max(0, Math.min(1, Number.isFinite(value) ? value : 0))
const normalizeGenre = (value?: string) => (value || '').trim().toLowerCase().replace(/ё/g, 'е')
const genreWords = (value?: string) => normalizeGenre(value).split(/[^a-zа-я0-9]+/i).filter(word => word.length >= 3)
const artistKeys = (track: Track) => track.artistRefs?.length ? track.artistRefs.map(ref => ref.id) : [normalizeRecordingText(track.artist)]

function jitter(id: string, seed: number): number {
  let hash = seed | 0
  for (const char of id) hash = Math.imul(hash ^ char.charCodeAt(0), 16777619)
  return (hash >>> 0) / 4294967296
}

/** A small, explicit genre prior only fills gaps where no sound measurement
 * exists. It never claims to be a measured mood. */
export function genrePrior(genre?: string): VibeVector | null {
  const value = normalizeGenre(genre)
  if (!value) return null
  const energyPrior = value.match(/(metal|punk|hardcore|drum|dnb|dubstep|electronic|electro|dance|house|techno|trance|rap|hip-hop|phonk|drill|рок|метал|панк|электро|танц|техно|рэп|хип-хоп|фонк)/i)
  const calmPrior = value.match(/(ambient|classical|acoustic|piano|ballad|lofi|lo-fi|soft|folk|chill|instrumental|эмбиент|классик|акуст|баллад|колыбель|инструмент|спокой)/i)
  const darkPrior = value.match(/(dark|gothic|doom|industrial|synthwave|horror|moody|sad|tragic|дарк|готик|мрач|груст|готик|дум)/i)
  if (!energyPrior && !calmPrior && !darkPrior) {
    if (/(pop|indie|rock|jazz|r&b|soul|blues|поп|инди|рок|джаз|соул|блюз)/i.test(value)) return { energy: .58, dark: .4, confidence: .12 }
    return null
  }
  return {
    energy: calmPrior ? .32 : energyPrior ? .76 : .52,
    dark: darkPrior ? .64 : calmPrior ? .5 : .42,
    confidence: .12,
  }
}

/** Measured sound is preferred. A taste estimate is used next, then a gentle
 * genre prior. Confidence keeps all three sources honest to the caller. */
export function vibeOf(track: Track, moods: MoodProfiles, tastes: ReadonlyMap<string, TrackTaste>): VibeVector {
  const measured = moods.get(track.id)
  if (measured && measured.confidence > 0) return { energy: clamp01(measured.energy), dark: clamp01(measured.dark), confidence: clamp01(measured.confidence) }
  const taste = tastes.get(track.id)
  if (taste && taste.confidence > .05) return { energy: clamp01(taste.energy), dark: clamp01(taste.dark), confidence: clamp01(taste.confidence) }
  return genrePrior(track.genre) || { energy: .5, dark: .45, confidence: 0 }
}

function mean(values: number[], fallback: number): number {
  return values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : fallback
}

/** Keep the greedy pass small and artist-diverse even for a 20k-track library. */
function takeDiverse<T>(sorted: readonly T[], keyOf: (item: T) => string, maxSize: number, perKey = 8): T[] {
  const pool: T[] = [], counts = new Map<string, number>()
  for (const item of sorted) {
    const key = keyOf(item) || ''
    const count = counts.get(key) || 0
    if (count >= perKey) continue
    counts.set(key, count + 1); pool.push(item)
    if (pool.length >= maxSize) break
  }
  return pool
}

function buildSeedProfile(seeds: readonly Track[], moods: MoodProfiles, tastes: ReadonlyMap<string, TrackTaste>) {
  const vectors = seeds.map(track => ({ vector: vibeOf(track, moods, tastes), track }))
  let energy = 0, dark = 0, weight = 0
  for (const item of vectors) {
    const ownWeight = .2 + item.vector.confidence
    energy += item.vector.energy * ownWeight
    dark += item.vector.dark * ownWeight
    weight += ownWeight
  }
  const genres = new Set(seeds.map(track => normalizeGenre(track.genre)).filter(Boolean))
  const words = new Set(seeds.flatMap(track => genreWords(track.genre)))
  const artists = new Set(seeds.flatMap(artistKeys))
  const years = seeds.map(track => track.releaseYear || 0).filter(year => year > 1900)
  return {
    energy: weight ? energy / weight : .5,
    dark: weight ? dark / weight : .45,
    confidence: mean(vectors.map(item => item.vector.confidence), 0),
    genres, words, artists, year: years.length ? Math.round(mean(years, 0)) : 0,
  }
}

/** Finds tracks that share the seed's measured sound, genre, artist or era.
 * Only the supplied library is searched, so results stay instant and local. */
export function similarTracks(
  seeds: readonly Track[],
  candidates: readonly Track[],
  moods: MoodProfiles,
  tastes: ReadonlyMap<string, TrackTaste>,
  history: readonly string[],
  limit = 40,
  seed = 1,
): VibeMatch[] {
  const uniqueSeeds = [...new Map(seeds.map(track => [track.id, track])).values()].slice(0, 5)
  if (!uniqueSeeds.length) return []
  const profile = buildSeedProfile(uniqueSeeds, moods, tastes)
  const seedIds = new Set(uniqueSeeds.map(track => track.id))
  const recent = new Map(history.map((id, index) => [id, index]))
  const rows: VibeMatch[] = []
  for (const track of new Map(candidates.map(item => [item.id, item])).values()) {
    if (seedIds.has(track.id)) continue
    const taste = tastes.get(track.id)
    if (taste?.verdict === 'dislike') continue
    const vector = vibeOf(track, moods, tastes)
    const delta = Math.abs(vector.energy - profile.energy) + Math.abs(vector.dark - profile.dark)
    const moodFit = profile.confidence >= .1 && vector.confidence >= .1 ? Math.max(0, 1 - delta / 1.5) * (.7 + profile.confidence * .9) : 0
    const genre = normalizeGenre(track.genre)
    const sameGenre = Boolean(genre && profile.genres.has(genre))
    const words = genreWords(track.genre)
    const sharesWord = !sameGenre && words.some(word => profile.words.has(word))
    const genreScore = sameGenre ? 1.7 : sharesWord ? .8 : 0
    const sameArtist = artistKeys(track).some(key => profile.artists.has(key))
    const artistScore = sameArtist ? 1.15 : 0
    let yearScore = 0
    if (profile.year && track.releaseYear && track.releaseYear > 1900) {
      const difference = Math.abs(track.releaseYear - profile.year)
      yearScore = difference <= 2 ? .55 : difference <= 6 ? .3 : difference <= 12 ? .1 : 0
    }
    const likedScore = taste?.verdict === 'like' ? .65 : 0
    const recencyPenalty = recent.has(track.id) ? Math.exp(-recent.get(track.id)! / 40) : 0
    const score = moodFit * 2.1 + genreScore + artistScore + yearScore + likedScore - recencyPenalty + jitter(track.id, seed) * .28

    const reasons: VibeReason[] = []
    if (moodFit >= .42 && delta <= .85) reasons.push('mood')
    if (sameGenre) reasons.push('genre')
    if (sameArtist) reasons.push('artist')
    if (yearScore >= .3) reasons.push('year')
    if (likedScore) reasons.push('liked')
    if (!reasons.length) reasons.push(vector.confidence >= .1 || sharesWord ? 'close' : 'library')
    rows.push({ track, score, reasons })
  }
  const count = Math.min(Math.max(0, Math.floor(limit)), 100, rows.length)
  const pool = count ? takeDiverse(rows.sort((left, right) => right.score - left.score), row => artistKeys(row.track)[0] || row.track.id, Math.max(count * 6, 120)) : []
  const picked: VibeMatch[] = []
  const artistCounts = new Map<string, number>()
  while (picked.length < count && pool.length) {
    let bestIndex = 0, bestScore = -Infinity
    for (let index = 0; index < pool.length; index++) {
      const row = pool[index]
      const repeat = artistKeys(row.track).reduce((sum, key) => sum + (artistCounts.get(key) || 0), 0)
      const adjusted = row.score - Math.max(0, repeat - 1) * .65
      if (adjusted > bestScore) { bestScore = adjusted; bestIndex = index }
    }
    const [pickedRow] = pool.splice(bestIndex, 1)
    picked.push(pickedRow)
    for (const key of artistKeys(pickedRow.track)) artistCounts.set(key, (artistCounts.get(key) || 0) + 1)
  }
  return picked
}

export const VIBE_PINS_KEY = 'pulse.vibe.pins.v1'
export const VIBE_PIN_LIMIT = 12

export function readVibePins(): VibePin[] {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(VIBE_PINS_KEY) || '[]')
    if (!Array.isArray(parsed)) return []
    return parsed.slice(0, VIBE_PIN_LIMIT).flatMap(item => {
      if (!item || typeof item !== 'object') return []
      const row = item as Record<string, unknown>
      if (typeof row.id !== 'string' || typeof row.title !== 'string') return []
      const icon = typeof row.icon === 'string' && (ICONS as readonly string[]).includes(row.icon) ? row.icon as VibeIcon : 'pin'
      const tone = typeof row.tone === 'string' && (TONES as readonly string[]).includes(row.tone) ? row.tone as VibeTone : 'pin'
      const trackIds = Array.isArray(row.trackIds) ? row.trackIds.filter((id): id is string => typeof id === 'string' && Boolean(id)).slice(0, 80) : []
      return [{ id: row.id, title: row.title, subtitle: typeof row.subtitle === 'string' ? row.subtitle : '', description: typeof row.description === 'string' ? row.description : '', icon, tone, trackIds, createdAt: typeof row.createdAt === 'number' && Number.isFinite(row.createdAt) ? row.createdAt : 0 }]
    })
  } catch { return [] }
}

export function saveVibePins(pins: readonly VibePin[]): boolean {
  try {
    localStorage.setItem(VIBE_PINS_KEY, JSON.stringify(pins.slice(0, VIBE_PIN_LIMIT)))
    return true
  } catch { return false }
}

export function createPin(capsule: VibeCapsule, now: number, ordinal = 0): VibePin {
  return {
    id: 'pin-' + now.toString(36) + '-' + ordinal.toString(36),
    title: capsule.title,
    subtitle: capsule.subtitle,
    description: capsule.description,
    icon: capsule.icon,
    tone: capsule.tone,
    trackIds: [...new Set(capsule.trackIds)].slice(0, 60),
    createdAt: now,
  }
}

const pinSignature = (title: string, trackIds: readonly string[]) => title + '|' + [...new Set(trackIds)].slice(0, 60).sort().join(',')

export function isCapsulePinned(pins: readonly VibePin[], capsule: VibeCapsule): boolean {
  if (capsule.kind === 'pinned') return pins.some(pin => 'pin:' + pin.id === capsule.id)
  const signature = pinSignature(capsule.title, capsule.trackIds)
  return pins.some(pin => pinSignature(pin.title, pin.trackIds) === signature)
}

/** Pins are snapshots: the selection stays stable even when the hour or the
 * seasonal capsule changes. Pinning the same selection twice returns it. */
export function toggleCapsulePin(pins: readonly VibePin[], capsule: VibeCapsule, now: number, ordinal = 0): VibePin[] {
  if (capsule.kind === 'pinned') {
    const pinId = capsule.id.startsWith('pin:') ? capsule.id.slice(4) : ''
    return pins.filter(pin => pin.id !== pinId)
  }
  const signature = pinSignature(capsule.title, capsule.trackIds)
  const existing = pins.find(pin => pinSignature(pin.title, pin.trackIds) === signature)
  if (existing) return pins.filter(pin => pin.id !== existing.id)
  const next = createPin(capsule, now, ordinal)
  return [...pins, next].slice(-VIBE_PIN_LIMIT)
}

type BuildCapsulesInput = {
  tracks: readonly Track[]
  history: readonly string[]
  moods: MoodProfiles
  tastes: TasteProfiles
  pins: readonly VibePin[]
  now: number | Date
  seed?: number
}

type CapsuleDraft = Omit<VibeCapsule, 'trackIds'> & { pick: (limit: number) => string[] }

function selectByEnergy(
  tracks: readonly Track[],
  history: readonly string[],
  moods: MoodProfiles,
  tastes: TasteProfiles,
  targetEnergy: number,
  targetDark: number,
  seed: number,
  limit: number,
  affinity: { artists: Map<string, number>; genres: Map<string, number> },
): string[] {
  const recent = new Map(history.map((id, index) => [id, index]))
  const rows = tracks.map(track => {
    const vector = vibeOf(track, moods, tastes)
    const delta = Math.abs(vector.energy - targetEnergy) + Math.abs(vector.dark - targetDark) * .45
    const fit = vector.confidence >= .08 ? Math.max(0, 1 - delta / 1.45) * (1.5 + Math.min(.6, vector.confidence * .7)) : 0
    const artistAffinity = artistKeys(track).reduce((sum, key) => sum + (affinity.artists.get(key) || 0), 0)
    const genreAffinity = affinity.genres.get(normalizeGenre(track.genre)) || 0
    const familiar = Math.min(.7, artistAffinity * .35 + genreAffinity * .22)
    const liked = tastes.get(track.id)?.verdict === 'like' ? .4 : 0
    const recentPenalty = recent.has(track.id) ? Math.exp(-recent.get(track.id)! / 25) * .75 : 0
    const score = fit + familiar + liked - recentPenalty + jitter(track.id, seed) * .35
    return { track, score }
  }).sort((left, right) => right.score - left.score)
  const ranked = takeDiverse(rows, row => artistKeys(row.track)[0] || row.track.id, Math.max(limit * 5, 60))

  const picked: Track[] = []
  const artistCounts = new Map<string, number>()
  const count = Math.min(limit, ranked.length)
  while (picked.length < count && ranked.length) {
    let best = 0, bestScore = -Infinity
    for (let index = 0; index < ranked.length; index++) {
      const repeat = artistKeys(ranked[index].track).reduce((sum, key) => sum + (artistCounts.get(key) || 0), 0)
      const adjusted = ranked[index].score - Math.max(0, repeat - 1) * .55
      if (adjusted > bestScore) { bestScore = adjusted; best = index }
    }
    const [row] = ranked.splice(best, 1)
    picked.push(row.track)
    for (const key of artistKeys(row.track)) artistCounts.set(key, (artistCounts.get(key) || 0) + 1)
  }
  return picked.map(track => track.id)
}

/** Builds pinned snapshots, time-of-day and seasonal capsules, capsules based
 * on real measured energy, repeats, forgotten favourites and recent additions. */
export function buildCapsules(input: BuildCapsulesInput): VibeCapsule[] {
  const now = input.now instanceof Date ? input.now : new Date(input.now)
  const seed = input.seed ?? 1
  const tracks = [...new Map(input.tracks.map(track => [track.id, track])).values()].filter(track => input.tastes.get(track.id)?.verdict !== 'dislike')
  if (!tracks.length) return input.pins.map(pin => ({ ...pin, id: 'pin:' + pin.id, kind: 'pinned' as const, pinned: true }))
  const trackById = new Map(tracks.map(track => [track.id, track]))
  const historyIds = [...new Set(input.history)].filter(id => trackById.has(id))
  const historyCounts = new Map<string, number>()
  input.history.slice(0, 400).forEach(id => historyCounts.set(id, (historyCounts.get(id) || 0) + 1))
  const affinity = { artists: new Map<string, number>(), genres: new Map<string, number>() }
  input.history.slice(0, 120).forEach((id, index) => {
    const track = trackById.get(id)
    if (!track) return
    const weight = Math.exp(-index / 50)
    for (const key of artistKeys(track)) affinity.artists.set(key, (affinity.artists.get(key) || 0) + weight)
    const genre = normalizeGenre(track.genre)
    if (genre) affinity.genres.set(genre, (affinity.genres.get(genre) || 0) + weight)
  })

  const pinned: VibeCapsule[] = input.pins.map(pin => ({
    ...pin,
    id: 'pin:' + pin.id,
    kind: 'pinned' as const,
    pinned: true,
    trackIds: pin.trackIds.filter(id => trackById.has(id)).slice(0, 60),
  }))
  const drafts: CapsuleDraft[] = []

  const hour = now.getHours()
  const moment = hour >= 5 && hour < 11
    ? { slot: 'morning', title: 'Утренний разогрев', subtitle: 'Утро · мягко войти в день', description: 'Треки, с которых легко начать день: немного энергии и светлое звучание.', icon: 'sunrise' as const, tone: 'dawn' as const, energy: .5, dark: .34 }
    : hour >= 11 && hour < 17
      ? { slot: 'day', title: 'Дневной поток', subtitle: 'День · ровный ритм и фокус', description: 'Подборка для работы, дороги и дел: темп держится ровно и не отвлекает.', icon: 'sun' as const, tone: 'day' as const, energy: .68, dark: .32 }
      : hour >= 17 && hour < 22
        ? { slot: 'evening', title: 'Закатный вайб', subtitle: 'Вечер · сбросить темп', description: 'Постепенно снижаем скорость после насыщенного дня.', icon: 'sunset' as const, tone: 'dusk' as const, energy: .55, dark: .43 }
        : { slot: 'night', title: 'Ночная глубина', subtitle: 'Ночь · тише и глубже', description: 'Спокойная энергия и глубокое звучание для поздних часов.', icon: 'moon' as const, tone: 'night' as const, energy: .34, dark: .62 }
  drafts.push({ id: 'moment-' + moment.slot, kind: 'moment', title: moment.title, subtitle: moment.subtitle, description: moment.description, icon: moment.icon, tone: moment.tone,
    pick: limit => selectByEnergy(tracks, input.history, input.moods, input.tastes, moment.energy, moment.dark, seed + 11, limit, affinity) })

  const month = now.getMonth()
  const season = month === 11 || month <= 1
    ? { key: 'winter', title: 'Зимняя капсула', subtitle: 'Зима · тёплый контраст холоду', description: 'Мягкий контраст морозному дню: немного тепла, глубины и знакомых интонаций.', icon: 'winter' as const, tone: 'winter' as const, energy: .44, dark: .52 }
    : month <= 4
      ? { key: 'spring', title: 'Весенняя капсула', subtitle: 'Весна · больше воздуха', description: 'Свежий ритм и лёгкое звучание для дней, когда становится светлее.', icon: 'spring' as const, tone: 'spring' as const, energy: .61, dark: .33 }
      : month <= 7
        ? { key: 'summer', title: 'Летняя капсула', subtitle: 'Лето · свет и движение', description: 'Более быстрый темп и яркие краски для длинных светлых вечеров.', icon: 'summer' as const, tone: 'summer' as const, energy: .74, dark: .25 }
        : { key: 'autumn', title: 'Осенняя капсула', subtitle: 'Осень · мягкая меланхолия', description: 'Спокойный ритм и глубина для дождливых вечеров.', icon: 'autumn' as const, tone: 'autumn' as const, energy: .48, dark: .5 }
  drafts.push({ id: 'season-' + season.key, kind: 'season', title: season.title, subtitle: season.subtitle, description: season.description, icon: season.icon, tone: season.tone,
    pick: limit => selectByEnergy(tracks, input.history, input.moods, input.tastes, season.energy, season.dark, seed + 29 + now.getFullYear(), limit, affinity) })

  const measured = tracks.flatMap(track => {
    const profile = input.moods.get(track.id)
    return profile && profile.confidence >= .35 ? [{ track, energy: profile.energy, dark: profile.dark }] : []
  })
  if (measured.length >= 6) {
    const energyCount = Math.max(3, Math.round(measured.length * .35))
    const high = [...measured].sort((left, right) => right.energy - left.energy).slice(0, Math.min(20, energyCount))
    if (high.length >= 3) drafts.push({ id: 'energy-high', kind: 'energy', title: 'Максимум энергии', subtitle: 'Реальный замер · самые бодрые', description: 'Треки с самой высокой энергией по замерам звучания на этом устройстве.', icon: 'bolt', tone: 'energy',
      pick: () => high.map(row => row.track.id) })
    const calm = [...measured].sort((left, right) => left.energy - right.energy).slice(0, Math.min(20, energyCount))
    if (calm.length >= 3) drafts.push({ id: 'energy-calm', kind: 'energy', title: 'Тихий берег', subtitle: 'Реальный замер · спокойный звук', description: 'Самые спокойные треки по энергии, измеренной во время прослушивания.', icon: 'calm', tone: 'calm',
      pick: () => calm.map(row => row.track.id) })
    const dark = [...measured].sort((left, right) => right.dark - left.dark).slice(0, Math.min(18, energyCount))
    const highIds = new Set(high.map(row => row.track.id))
    const overlap = dark.filter(row => highIds.has(row.track.id)).length / Math.max(1, dark.length)
    const darkAverage = mean(measured.map(row => row.dark), 0)
    const topDarkAverage = mean(dark.map(row => row.dark), 0)
    if (dark.length >= 3 && overlap < .7 && topDarkAverage > darkAverage + .04) drafts.push({ id: 'energy-dark', kind: 'energy', title: 'Тёмная сторона', subtitle: 'Реальный замер · густой бас', description: 'Более тёмное и басовое звучание по замерам спектра.', icon: 'dark', tone: 'dark',
      pick: () => dark.map(row => row.track.id) })
  }

  const repeated = [...historyCounts.entries()].filter(([id, count]) => count >= 2 && trackById.has(id)).sort((left, right) => right[1] - left[1] || input.history.indexOf(left[0]) - input.history.indexOf(right[0])).slice(0, 24).map(([id]) => id)
  if (repeated.length >= 2) drafts.push({ id: 'repeat', kind: 'repeat', title: 'На повторе', subtitle: 'Чаще всего звучали недавно', description: 'Треки, к которым вы возвращались чаще остальных.', icon: 'repeat', tone: 'repeat', pick: () => repeated })

  const heard = new Set(input.history.slice(0, 400))
  const forgotten = historyIds.length >= 8 ? tracks.filter(track => !heard.has(track.id)).sort((left, right) => {
    const leftLiked = input.tastes.get(left.id)?.verdict === 'like' ? 1 : 0, rightLiked = input.tastes.get(right.id)?.verdict === 'like' ? 1 : 0
    return rightLiked - leftLiked || jitter(left.id, seed + 47) - jitter(right.id, seed + 47)
  }).slice(0, 24).map(track => track.id) : []
  if (forgotten.length >= 3) drafts.push({ id: 'forgotten', kind: 'forgotten', title: 'Забытая полка', subtitle: 'Давно не звучали · ваша музыка', description: 'Треки из библиотеки, которые давно не попадали в историю прослушиваний.', icon: 'archive', tone: 'forgotten', pick: () => forgotten })

  const fresh = tracks.filter(track => track.addedAt > 0).sort((left, right) => right.addedAt - left.addedAt).slice(0, 20).map(track => track.id)
  if (fresh.length >= 3) drafts.push({ id: 'fresh', kind: 'fresh', title: 'Свежая полка', subtitle: 'Недавние добавления · сначала новые', description: 'То, что появилось в библиотеке последним.', icon: 'fresh', tone: 'fresh', pick: () => fresh })

  return [...pinned, ...drafts.map(draft => {
    const { pick, ...meta } = draft
    const quota = draft.kind === 'moment' || draft.kind === 'season' ? Math.min(24, Math.max(6, Math.round(tracks.length * .28))) : 24
    return { ...meta, trackIds: [...new Set(pick(quota))].slice(0, quota) }
  }).filter(capsule => capsule.trackIds.length)]
}

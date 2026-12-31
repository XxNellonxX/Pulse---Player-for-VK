import { describe, expect, it } from 'vitest'
import type { Track } from './shared/contracts'
import type { MoodProfiles, TasteProfiles } from './moodProfile'
import { buildCapsules, createPin, isCapsulePinned, similarTracks, toggleCapsulePin, type VibeCapsule } from './vibe'

const track = (n: number, patch: Partial<Track> = {}): Track => ({
  id: 't' + n, source: 'vk', title: 'Song ' + n, artist: 'Artist ' + (n % 11), album: '', duration: 180,
  addedAt: 1_700_000_000_000 + n * 1000, available: true, url: '',
  remote: { ownerId: 1, audioId: n, inLibrary: true }, ...patch,
})
const mood = (energy: number, dark: number, confidence = .8) => ({ energy, dark, confidence, updatedAt: 1 })
const noMoods: MoodProfiles = new Map()
const noTastes: TasteProfiles = new Map()

describe('Vibe similar tracks', () => {
  it('ranks matching sound and genre first and explains why', () => {
    const seed = track(1, { genre: 'Русский рок', releaseYear: 2010, artistRefs: [{ id: 'vk-10', name: 'Seed' }] })
    const candidates = [
      seed,
      track(2, { genre: 'Русский рок', releaseYear: 2011, artist: 'Other' }),
      track(3, { genre: 'Классика', releaseYear: 1988, artist: 'Far' }),
      track(4, { genre: 'Поп', releaseYear: 2010, artist: 'Same', artistRefs: [{ id: 'vk-10', name: 'Same' }] }),
    ]
    const moods: MoodProfiles = new Map([[seed.id, mood(.9, .2)], [candidates[1].id, mood(.88, .22)], [candidates[2].id, mood(.1, .9)], [candidates[3].id, mood(.45, .5)]])
    const tastes: TasteProfiles = new Map([[candidates[3].id, { energy: .5, dark: .5, confidence: 0, verdict: 'dislike' }]])
    const result = similarTracks([seed], candidates, moods, tastes, [], 10, 3)
    expect(result.map(row => row.track.id)).not.toContain(seed.id)
    expect(result.map(row => row.track.id)).not.toContain(candidates[3].id)
    expect(result[0].track.id).toBe(candidates[1].id)
    expect(result[0].reasons).toContain('genre')
    expect(result[0].reasons).toContain('mood')
    expect(result.at(-1)?.track.id).toBe(candidates[2].id)
  })

  it('is deterministic for a seed and spreads one artist across a long result', () => {
    const seeds = [track(1, { genre: 'Инди' })]
    const same = Array.from({ length: 30 }, (_, i) => track(100 + i, { artist: 'Only one', artistRefs: [{ id: 'only', name: 'Only one' }] }))
    const others = Array.from({ length: 20 }, (_, i) => track(300 + i, { artist: 'Other ' + i }))
    const first = similarTracks(seeds, [...same, ...others], noMoods, noTastes, [], 14, 7)
    const second = similarTracks(seeds, [...same, ...others], noMoods, noTastes, [], 14, 7)
    expect(first.map(row => row.track.id)).toEqual(second.map(row => row.track.id))
    expect(first.filter(row => row.track.artist === 'Only one').length).toBeLessThanOrEqual(3)
    expect(first).toHaveLength(14)
  })

  it('returns nothing for empty seeds or a completely disliked pool', () => {
    const candidates = [track(1), track(2)]
    expect(similarTracks([], candidates, noMoods, noTastes, [])).toEqual([])
    const tastes: TasteProfiles = new Map(candidates.map(item => [item.id, { energy: .5, dark: .5, confidence: 0, verdict: 'dislike' as const }]))
    expect(similarTracks([track(99)], candidates, noMoods, tastes, [])).toEqual([])
  })
})

describe('Vibe time capsules', () => {
  const library = () => Array.from({ length: 24 }, (_, i) => track(i + 1, { genre: i % 2 ? 'Поп' : 'Инди', addedAt: 1_700_000_000_000 + i * 86_400_000 }))

  it('changes the moment and season capsules with local time', () => {
    const tracks = library()
    const winterMorning = buildCapsules({ tracks, history: [], moods: noMoods, tastes: noTastes, pins: [], now: new Date(2026, 0, 15, 8, 0), seed: 2 })
    const summerNight = buildCapsules({ tracks, history: [], moods: noMoods, tastes: noTastes, pins: [], now: new Date(2026, 6, 15, 23, 30), seed: 2 })
    expect(winterMorning.map(item => item.id)).toEqual(expect.arrayContaining(['moment-morning', 'season-winter', 'fresh']))
    expect(summerNight.map(item => item.id)).toEqual(expect.arrayContaining(['moment-night', 'season-summer']))
    expect(winterMorning.find(item => item.id === 'moment-morning')?.trackIds.length).toBeGreaterThan(0)
    expect(winterMorning.find(item => item.id === 'moment-morning')?.trackIds).not.toEqual(winterMorning.find(item => item.id === 'moment-night')?.trackIds)
    expect(winterMorning.some(item => item.id.startsWith('energy-'))).toBe(false)
  })

  it('creates real-energy capsules only from confident measurements and orders them by that measurement', () => {
    const tracks = library().slice(0, 8)
    const energies = [.95, .86, .78, .3, .18, .12, .6, .45]
    const darks = [.1, .15, .2, .9, .82, .86, .5, .5]
    const moods: MoodProfiles = new Map(tracks.map((item, index) => [item.id, mood(energies[index], darks[index], .8)]))
    const capsules = buildCapsules({ tracks, history: [], moods, tastes: noTastes, pins: [], now: new Date(2026, 0, 15, 8, 0), seed: 2 })
    const high = capsules.find(item => item.id === 'energy-high')
    const calm = capsules.find(item => item.id === 'energy-calm')
    const dark = capsules.find(item => item.id === 'energy-dark')
    expect(high?.trackIds[0]).toBe(tracks[0].id)
    expect(calm?.trackIds[0]).toBe(tracks[5].id)
    expect(dark?.trackIds[0]).toBe(tracks[3].id)
    const lowConfidence: MoodProfiles = new Map(tracks.map(item => [item.id, mood(.9, .2, .2)]))
    expect(buildCapsules({ tracks, history: [], moods: lowConfidence, tastes: noTastes, pins: [], now: new Date(2026, 0, 15, 8, 0) }).some(item => item.kind === 'energy')).toBe(false)
  })

  it('builds repeat, forgotten and fresh shelves from history and additions', () => {
    const tracks = library()
    const history = ['t1', 't1', 't2', 't2', 't3', 't4', 't5', 't6', 't7', 't8', 't9', 't10']
    const capsules = buildCapsules({ tracks, history, moods: noMoods, tastes: noTastes, pins: [], now: new Date(2026, 0, 15, 8, 0), seed: 2 })
    const repeat = capsules.find(item => item.id === 'repeat')
    const forgotten = capsules.find(item => item.id === 'forgotten')
    const fresh = capsules.find(item => item.id === 'fresh')
    expect(repeat?.trackIds.slice(0, 2)).toEqual(['t1', 't2'])
    expect(forgotten?.trackIds.length).toBeGreaterThan(0)
    expect(forgotten?.trackIds.some(id => history.includes(id))).toBe(false)
    expect(fresh?.trackIds[0]).toBe('t24')
  })

  it('never puts a disliked track into a generated capsule', () => {
    const tracks = library()
    const disliked = tracks[3]
    const tastes: TasteProfiles = new Map([[disliked.id, { energy: .5, dark: .5, confidence: 0, verdict: 'dislike' }]])
    const capsules = buildCapsules({ tracks, history: ['t1', 't1', 't4'], moods: noMoods, tastes, pins: [], now: new Date(2026, 0, 15, 8, 0), seed: 2 })
    expect(capsules.every(capsule => !capsule.trackIds.includes(disliked.id))).toBe(true)
  })

  it('keeps a pinned snapshot stable and in front after the moment changes', () => {
    const tracks = library()
    const morning = buildCapsules({ tracks, history: [], moods: noMoods, tastes: noTastes, pins: [], now: new Date(2026, 0, 15, 8, 0), seed: 2 })
    const source = morning.find(item => item.id === 'moment-morning')!
    const pin = createPin(source, 10_000)
    const evening = buildCapsules({ tracks, history: [], moods: noMoods, tastes: noTastes, pins: [pin], now: new Date(2026, 0, 15, 20, 0), seed: 9 })
    expect(evening[0].id).toBe('pin:' + pin.id)
    expect(evening[0].pinned).toBe(true)
    expect(evening[0].title).toBe(source.title)
    expect(evening[0].trackIds).toEqual(source.trackIds)
    expect(evening[0].trackIds).not.toEqual(evening.find(item => item.id === 'moment-evening')?.trackIds)
  })

  it('toggles pins both ways and clips oversized snapshots', () => {
    const capsule: VibeCapsule = { id: 'moment-day', kind: 'moment', title: 'День', subtitle: '', description: '', icon: 'sun', tone: 'day', trackIds: Array.from({ length: 90 }, (_, i) => 'x' + i) }
    const added = toggleCapsulePin([], capsule, 500, 1)
    expect(added).toHaveLength(1)
    expect(added[0].trackIds).toHaveLength(60)
    expect(added[0].id).toBe(createPin(capsule, 500, 1).id)
    expect(isCapsulePinned(added, capsule)).toBe(true)
    const pinned: VibeCapsule = { ...added[0], id: 'pin:' + added[0].id, kind: 'pinned', pinned: true }
    expect(toggleCapsulePin(added, pinned, 600)).toEqual([])
    expect(toggleCapsulePin(added, capsule, 700)).toEqual([])
  })
})

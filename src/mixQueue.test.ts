import { describe, expect, it } from 'vitest'
import type { Track } from './shared/contracts'
import { activeMixFor, playbackSignature, type PreparedMix } from './mixQueue'
import { pulseMix } from './recommendations'
import { learnTaste, learnMood } from './moodProfile'
type Mix = ReturnType<typeof pulseMix>

const track = (i: number, extra: Partial<Track> = {}): Track => ({ id: `t-${i}`, title: `Запись ${i}`, artist: `Артист ${i % 5}`, album: '', duration: 130 + i, addedAt: 1, source: 'local', available: true, url: `https://invalid/${i}`, ...extra })
const dial = { energy: .85, dark: .24, novelty: .6 }
const prepared = (rows: Track[], history: string[] = [], seed = 3): PreparedMix => ({ version: 1, ids: rows.map(track => track.id), source: 'own', seed, dial, signature: playbackSignature(history.slice(0, 8), history.slice(-8)) })

describe('Pulse mix queue freeze', () => {
  it('does not change recording objects or order when history or catalogue updates', () => {
    const rows = Array.from({ length: 28 }, (_, i) => track(i)); const deck = prepared(rows, ['t-0'])
    const cache = { tracks: rows.slice(), ids: rows.map(row => row.id), order: rows.map(row => row.id) }
    const ignored = new Set<string>()
    const before = activeMixFor({...deck, signature: playbackSignature(['t-0'], [])}, 'own', 3, dial, ['t-0'], cache, ignored)
    const newOrder = pulseMix(rows, [], ['t-3', 't-4'], { preferSoundCloud: true }, 8)
    const fresh = { tracks: newOrder.map(row => row.track), ids: newOrder.map(row => row.track.id), order: newOrder.map(row => row.track.id) }
    const after = activeMixFor({...deck, signature: playbackSignature(['t-3','t-4'], ['t-4','t-3'])}, 'own', 3, dial, ['t-3', 't-4'], fresh, ignored)
    expect(before.every((row, i) => row === rows[i])).toBe(true)
    expect(after).toEqual(before); expect(new Set(fresh.tracks.map(row => row.id)).size).toBe(26)
  })
  it('only removes user-rejected tracks from the deck', () => {
    const rows = Array.from({ length: 5 }, (_, i) => track(i)); const deck = prepared(rows)
    const cache = { tracks: rows, ids: rows.map(row => row.id), order: rows.map(row => row.id) }
    expect(activeMixFor(deck, 'own', 3, dial, [], cache, new Set(['t-2'])).map(row => row.id)).toEqual(['t-0','t-1','t-3','t-4'])
  })
  it('rejects stale deck if seed, source, dial, or session changes', () => {
    const rows = [track(1)]; const deck = prepared(rows, ['t-1']); const cache = { tracks: rows, ids: ['t-1'], order: ['t-1'] }
    expect(activeMixFor(deck, 'own', 4, dial, [], cache, new Set())).toEqual([])
    expect(activeMixFor(deck, 'new', 3, dial, [], cache, new Set())).toEqual([])
    expect(activeMixFor(deck, 'own', 3, {...dial, energy: .1}, [], cache, new Set())).toEqual([])
    expect(activeMixFor(deck, 'own', 3, dial, ['other'], cache, new Set())).toEqual([])
    expect(activeMixFor(deck, 'own', 3, dial, ['t-1'], cache, new Set())).toHaveLength(1)
  })
})

describe('Unrated discovery and taste signals', () => {
  it('has an exclusively unowned catalogue, including duplicates and inaccessible tracks', () => {
    const owned = track(1, { artist: 'Лимон', title: 'Окно', duration: 140 })
    const external = Array.from({ length: 40 }, (_, i) => track(i + 1, { id: `new-${i}`, source: 'vk', title: `Песня ${i}`, artist: `Имя ${i}`, duration: 180, available: true, remote: { ownerId: 2, audioId: i, inLibrary: false } }))
    const copied: Track = {...external[8], id: 'duplicate-copy', source: 'vk', duration: owned.duration, title: owned.title, artist: owned.artist}
    const unavailable: Track = {...external[7], id: 'locked', available: false, source: 'vk'}
    const similarOtherLength: Track = {...external[10], id: 'different-edit', duration: 260, title: 'Другая песня', artist: owned.artist, source: 'vk'}
    const pool = [...external, copied, unavailable, similarOtherLength]; const rows = pulseMix([owned], pool, [], { preferSoundCloud: true }, 5, 40, dial, undefined, 'new', pool).map(row => row.track)
    expect(rows).toHaveLength(40)
    expect(rows.some(row => [owned.id, 'duplicate-copy'].includes(row.id))).toBe(false)
    expect(rows.some(row => row.id === 'different-edit')).toBe(true)
    expect(rows.every(row => row.source === 'vk' && row.remote?.inLibrary !== true)).toBe(true)
  })
  it('uses vote history on unseen tracks, while explicit dislike stays a veto', () => {
    const own = track(50, { id: 'liked-own', genre: 'ambient' })
    const tastes = new Map([['liked-own', {...learnTaste(own)!, confidence: 1, energy: .92, dark: .12, verdict: 'like' as const}]])
    const candidates: Track[] = Array.from({ length: 36 }, (_, i) => track(100 + i, { id: `new-${100+i}`, source: 'vk', duration: 110 + i, genre: 'ambient', available: true, remote: { ownerId: 3, audioId: i, inLibrary: false } }))
    const moods = new Map(candidates.map((item, i) => [item.id, {energy: i/35,dark:.12,confidence:1,updatedAt:1}]))
    const spread = (rows: Mix): number => rows.reduce((sum, row) => sum + moods.get(row.track.id)!.energy, 0) / Math.max(rows.length, 1)
    const history = ['liked-own']
    const pleasured = pulseMix([own], [], history, {preferSoundCloud:true}, 7, 30, {energy:.93,dark:.12,novelty:1}, undefined, 'new', candidates, tastes)
    const best = (energy: number, tasteModel?: typeof tastes): Mix => pulseMix([own], [], history, {preferSoundCloud:true}, 7, 30, {energy,dark:.12,novelty:1}, moods, 'new', candidates, tasteModel)
    const hot = best(.93, tastes)
    const cold = best(.1, tastes)
    expect(spread(hot)).toBeGreaterThan(spread(cold))
  })
  it('preserves a dislike and its veto after metadata and repeated playback updates', () => {
    expect(learnTaste(track(70), { energy:.5,dark:.5,confidence:0,exposure:0,verdict:'dislike' })?.exposure).toBe(0)
    expect(learnTaste(track(70), { energy:.5,dark:.5,confidence:0,exposure:0,verdict:'dislike' })?.verdict).toBe('dislike')
  })
  it('produces finite audio estimates and does not invent data from zero samples', () => {
    expect(learnMood('x', [])).toBeNull()
    expect(learnMood('x', Array(24).fill(0))).toBeNull()
    expect(learnMood('x', Array.from({length:24},(_,i)=>i/23))).toMatchObject({ confidence:.05 })
  })
})

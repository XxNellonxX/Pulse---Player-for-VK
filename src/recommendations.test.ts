import { describe, expect, it } from 'vitest'
import { normalizePulseDial, pulseMix } from './recommendations'
import type { MoodProfiles } from './moodProfile'
import type { Track } from './shared/contracts'
const track = (n: number, artist = `Artist ${n % 15}`): Track => ({ id: `vk-1-${n}`, source: 'vk', title: `Song ${n}`, artist, album: '', duration: 100, addedAt: n, available: true, url: '', remote: { ownerId: 1, audioId: n, inLibrary: true } })
describe('Pulse Mix', () => {
  it('does not repeat recording or the most recent five selections', () => { const tracks = Array.from({ length: 80 }, (_, i) => track(i)); const mix = pulseMix(tracks, tracks, tracks.slice(0, 5).map(t => t.id), { preferSoundCloud: true }, 19); expect(mix).toHaveLength(50); expect(new Set(mix.map(t => t.track.id)).size).toBe(50); expect(mix.some(t => tracks.slice(0, 5).some(recent => recent.id === t.track.id))).toBe(false) })
  it('distributes artists and changes selection only when the seed changes', () => { const tracks = Array.from({ length: 100 }, (_, i) => track(i)); const a = pulseMix(tracks, [], [], { preferSoundCloud: true }, 12); const b = pulseMix(tracks, [], [], { preferSoundCloud: true }, 12); expect(a).toEqual(b); expect(a.map(t => t.track.id)).not.toEqual(pulseMix(tracks, [], [], { preferSoundCloud: true }, 21).map(t => t.track.id)); expect(a.slice(1).every((t, i) => t.track.artist !== a[i].track.artist)).toBe(true) })
  it('excludes missing local files while allowing independent source resolution for VK', () => { const local = { ...track(1), source: 'local' as const, available: false }; expect(pulseMix([local, { ...track(2), available: false }], [], [], { preferSoundCloud: true }, 1).map(t => t.track.id)).toEqual(['vk-1-2']) })
  it('is bounded when the entire library belongs to one artist', () => { const tracks = Array.from({ length: 1000 }, (_, i) => track(i, 'Only one')); expect(pulseMix(tracks, [], [], { preferSoundCloud: true }, 1, 500)).toHaveLength(100) })
  it('normalizes every dial axis without throwing on missing or unsafe input', () => {
    expect(normalizePulseDial()).toEqual({ energy: .58, dark: .38, novelty: .35 })
    expect(normalizePulseDial({ energy: -3, dark: Infinity, novelty: 2 })).toEqual({ energy: 0, dark: .38, novelty: 1 })
  })
  it('opens the discovery budget steadily as novelty grows', () => {
    const own = Array.from({ length: 60 }, (_, i) => ({ ...track(i), id: `own-${i}`, source: 'local' as const, remote: undefined }))
    const found = Array.from({ length: 60 }, (_, i) => ({ ...track(100 + i), id: `found-${i}`, remote: { ownerId: 1, audioId: 100 + i, inLibrary: false } }))
    const low = pulseMix(own, found, [], { preferSoundCloud: true }, 7, 50, { novelty: 0 })
    const high = pulseMix(own, found, [], { preferSoundCloud: true }, 7, 50, { novelty: 1 })
    const discoveries = (rows: typeof low) => rows.filter(row => row.discovery).length
    expect(discoveries(low)).toBeLessThanOrEqual(5)
    expect(discoveries(high)).toBeGreaterThanOrEqual(20)
  })
  it('keeps the default extended mix within its familiar-to-new balance', () => {
    const own = Array.from({ length: 100 }, (_, i) => ({ ...track(i), id: `own-${i}`, source: 'local' as const, remote: undefined }))
    const found = Array.from({ length: 100 }, (_, i) => ({ ...track(200 + i), id: `found-${i}`, remote: { ownerId: 1, audioId: 200 + i, inLibrary: false } }))
    const mix = pulseMix(own, found, [], { preferSoundCloud: true }, 7, 50)
    const discoveries = mix.filter(row => row.discovery).length
    expect(mix).toHaveLength(50)
    expect(discoveries).toBeGreaterThan(0)
    expect(discoveries).toBeLessThanOrEqual(Math.ceil(50 * .35))
  })
  it('keeps strict own mode independent of recommendations from every service', () => {
    const own = Array.from({ length: 30 }, (_, i) => ({ ...track(i), id: `own-${i}`, source: 'local' as const, remote: undefined }))
    const found = Array.from({ length: 100 }, (_, i) => ({ ...track(200 + i), id: `found-${i}`, remote: { ownerId: 1, audioId: 200 + i, inLibrary: false } }))
    const cloud = Array.from({ length: 30 }, (_, i) => ({ ...track(300 + i), id: `sc-${300 + i}`, source: 'soundcloud' as const, soundcloud: { id: `${300+i}`, inLibrary: false, streamable: true, searchResult: true } }))
    const strict = pulseMix(own, found, [], { preferSoundCloud: true }, 3, 50, { novelty: 1 }, undefined, 'own', cloud)
    expect(strict.map(x => x.track.id).sort()).toEqual(own.map(t => t.id).sort())
    expect(strict.every(x => !x.discovery)).toBe(true)
    expect(strict.filter(x => x.reason.includes('Артист из вашей истории'))).toHaveLength(0)
    expect(pulseMix(own, found, [], { preferSoundCloud: true }, 3, 50, { novelty: 1 }, undefined, 'own')).toHaveLength(30)
  })
  it('admits independent tracks in extended mode and never mixes previews into own mode', () => {
    const own = Array.from({ length: 40 }, (_, i) => ({ ...track(i), id: `own-${i}` }))
    const remote = Array.from({ length: 60 }, (_, i) => ({ ...track(400 + i), id: `sc-${400 + i}`, source: 'soundcloud' as const, soundcloud: { id: `${400+i}`, inLibrary: false, searchResult: true, streamable: true } }))
    const found = pulseMix(own, [], [], { preferSoundCloud: true }, 13, 50, { novelty: 1 }, undefined, 'extended', remote)
    expect(found.filter(x => x.discovery && x.track.source === 'soundcloud').length).toBeGreaterThan(10)
    const locked = pulseMix([], [], [], { preferSoundCloud: true }, 13, 50, {}, undefined, 'extended', remote.map(t => ({ ...t, soundcloud: { ...t.soundcloud!, streamable: false } })))
    expect(locked).toHaveLength(0)
    expect(pulseMix([], [], [], { preferSoundCloud: true }, 13, 50, { novelty: 1 }, undefined, 'own', remote)).toHaveLength(0)
  })
  it('keeps an external catalogue track discoverable alongside your library at every novelty setting', () => {
    const owned = { ...track(1), id: 'owned-vk' }
    const external = { ...track(2), id: 'external-vk', remote: { ownerId: 1, audioId: 2, inLibrary: false } }
    const found = { ...external, id: 'found-vk' }
    for (const novelty of [0, .35, 1]) {
      const mix = pulseMix([owned], [found], [], { preferSoundCloud: false }, 13, 50, { novelty }, new Map(), 'extended', [external])
      expect(mix.map(row => row.track.id).sort()).toEqual(['external-vk', 'found-vk', 'owned-vk'])
      expect(mix.filter(row => row.discovery).map(row => row.track.id).sort()).toEqual(['external-vk', 'found-vk'])
    }
  })
  it('uses locally learned sound only when real mood profiles exist', () => {
    const tracks = Array.from({ length: 24 }, (_, i) => track(i))
    const moods: MoodProfiles = new Map(tracks.map((item, i) => [item.id, { energy: i % 2 ? .95 : .05, dark: .5, confidence: 1, updatedAt: i }]))
    const loud = pulseMix(tracks, [], [], { preferSoundCloud: true }, 11, 1, { energy: .95, dark: .5 }, moods)[0].track.id
    const quiet = pulseMix(tracks, [], [], { preferSoundCloud: true }, 11, 1, { energy: .05, dark: .5 }, moods)[0].track.id
    expect(Number(loud.split('-').at(-1)) % 2).toBe(1)
    expect(Number(quiet.split('-').at(-1)) % 2).toBe(0)
  })
  it('groups by shared measured sound to guide an unfamiliar opener, honoring the chosen mood', () => {
    const own = Array.from({ length: 32 }, (_, i) => ({...track(i), id: `local-${i}`, source: 'local' as const, remote: undefined, artist: i%2 ? 'Quiet artist' : 'Loud artist', artistRefs:[{id:'a',name:i%2 ? 'Quiet artist' : 'Loud artist'}]}));
    const moods: MoodProfiles = new Map(own.map((item, i) => [item.id, { energy: i%2 ? .03 : .97, dark: .5, confidence: 1, updatedAt: i }]));
    const result = pulseMix(own, [], [], { preferSoundCloud: true }, 26, 24, { energy: 9, dark: .5, novelty: 0 }, moods, 'own');
    expect(result).toHaveLength(24)
    expect(result.filter(t => t.track.artist === 'Loud artist').length).toBeGreaterThan(15)
  })
})

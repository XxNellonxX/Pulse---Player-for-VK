import { describe, it, expect } from 'vitest'
import { applyVkSnapshot, hydrateState, normalizeSettings, stripVkState } from './state'
import type { Track, VkSnapshot } from './shared/contracts'
const track: Track = { id: 'vk-1-2', source: 'vk', url: 'vk-web://1/2', title: 'Song', artist: 'Artist', album: '', duration: 99, addedAt: 1, available: true, remote: { ownerId: 1, audioId: 2, inLibrary: true } }
const snapshot = (tracks: Track[]): VkSnapshot => ({ status: { state: 'connected', capabilities: [], message: '' }, complete: true, mode: 'web', tracks, playlists: [] })
const soundcloudTrack: Track = {
  id: 'sc-42', source: 'soundcloud', url: 'https://soundcloud.com/t1de/breath', title: 'breath', artist: 't1de',
  album: '', duration: 94, addedAt: 1, available: true,
  artistRefs: [{ id: 'sc-7', name: 't1de' }],
  soundcloud: { id: '42', permalinkUrl: 'https://soundcloud.com/t1de/breath', streamable: true, searchResult: false, inLibrary: true },
}
const yandexTrack: Track = {
  id: 'ya-23129123', source: 'yandex', url: 'https://music.yandex.ru/album/2656833/track/23129123', title: 'Колибри', artist: 'kavabanga Depo kolibri',
  album: 'KDKin', duration: 272.32, addedAt: 1, available: true,
  remote: { ownerId: 0, audioId: 0, inLibrary: true, searchResult: false },
  yandex: { id: '23129123', albumId: '2656833', webUrl: 'https://music.yandex.ru/album/2656833/track/23129123', inLibrary: true, previewOnly: true, previewDuration: 30 },
}
describe('persistent catalog updates', () => {
  it('hydrates native SoundCloud tracks and keeps them through VK logout and sync', () => {
    const state = hydrateState({ tracks: [track, soundcloudTrack], queue: [soundcloudTrack.id], currentTrackId: soundcloudTrack.id })
    expect(state.tracks[1]).toMatchObject({ source: 'soundcloud', available: true, soundcloud: { id: '42', inLibrary: true } })
    expect(stripVkState(state).tracks.map(item => item.id)).toEqual(['sc-42'])
    expect(applyVkSnapshot(state, snapshot([])).tracks.some(item => item.id === 'sc-42')).toBe(true)
  })
  it('rejects renderer-forged or malformed SoundCloud records', () => {
    const forged = hydrateState({ tracks: [{ ...soundcloudTrack, id: 'sc-99' }] })
    expect(forged.tracks).toEqual([])
    const unsafe = hydrateState({ tracks: [{ ...soundcloudTrack, soundcloud: { ...soundcloudTrack.soundcloud!, permalinkUrl: 'javascript:alert(1)' } }] })
    expect(unsafe.tracks[0].soundcloud?.permalinkUrl).toBeUndefined()
  })
  it('hydrates Yandex tracks and keeps them through VK logout and sync', () => {
    const state = hydrateState(JSON.parse(JSON.stringify({ tracks: [yandexTrack], queue: [yandexTrack.id], currentTrackId: yandexTrack.id })))
    expect(state.tracks[0]).toMatchObject({ source: 'yandex', available: true, yandex: { id: '23129123', inLibrary: true, previewDuration: 30 } })
    expect(state.queue).toEqual(['ya-23129123'])
    expect(stripVkState(state).tracks.map(item => item.id)).toEqual(['ya-23129123'])
    expect(applyVkSnapshot(state, snapshot([])).tracks.some(item => item.id === 'ya-23129123')).toBe(true)
    expect(hydrateState({ tracks: [{ ...yandexTrack, id: 'ya-forged' }] }).tracks).toEqual([])
  })
  it('retains the album source order across restart without resurrecting removed queue items', () => {
    const tracks = [track, { ...track, id: 'b' }, { ...track, id: 'c' }]
    const restored = hydrateState(JSON.parse(JSON.stringify({ tracks, queue: ['c', track.id, 'b'], queueSource: [track.id, 'b', 'c', 'b', 'removed'], settings: { shuffle: true } })))
    expect(restored.queue).toEqual(['c', track.id, 'b'])
    expect(restored.queueSource).toEqual([track.id, 'b', 'c'])
    const next = hydrateState({ ...restored, queue: ['c', 'b'] })
    expect(next.queueSource).toEqual(['b', 'c'])
    expect(hydrateState({ tracks, queue: ['b'] }).queueSource).toEqual([])
  })
  it('reuses unchanged metadata without repainting or persisting the catalog', () => {
    const state = hydrateState({ tracks: [track] })
    expect(applyVkSnapshot(state, snapshot([{ ...track, addedAt: 500 }]))).toBe(state)
  })
  it('keeps authoritative VK order and removes deleted library entries', () => {
    const other = { ...track, id: 'vk-1-3', remote: { ...track.remote!, audioId: 3 } }
    const state = hydrateState({ tracks: [track, other], queue: [track.id], currentTrackId: track.id })
    const next = applyVkSnapshot(state, snapshot([other]))
    expect(next.tracks.map(t => t.id)).toEqual([other.id]); expect(next.currentTrackId).toBe(null); expect(next.queue).toEqual([])
  })
  it('keeps a playing global search result while background library sync completes', () => {
    const result = { ...track, remote: { ...track.remote!, inLibrary: false, searchResult: true } }
    const state = hydrateState({ tracks: [result], currentTrackId: result.id, queue: [result.id] })
    expect(applyVkSnapshot(state, snapshot([])).currentTrackId).toBe(result.id)
  })
})
it('repairs legacy or malformed appearance settings without losing valid user preferences', () => {
  const settings = normalizeSettings({ theme: 'broken', style: 'bad', palette: 'url(evil)', accent: 'red; color: transparent', textScale: Infinity, volume: 5, repeat: 'broken', reducedMotion: true })
  expect(settings.theme).toBe('dark'); expect(settings.palette).toBeUndefined(); expect(settings.volume).toBe(1); expect(settings.textScale).toBe(1); expect(settings.reducedMotion).toBe(true)
  expect(normalizeSettings({}).ambientEffects).toBe(true)
  expect(normalizeSettings({ ambientEffects: false }).ambientEffects).toBe(false)
  expect(normalizeSettings({ ambientEffects: 'off' }).ambientEffects).toBe(true)
  expect(normalizeSettings({}).visualizerEnabled).toBe(true)
  expect(normalizeSettings({ visualizerEnabled: false }).visualizerEnabled).toBe(true)
})

it('restores a saved equalizer without losing library metadata or settings', () => {
  const equalizer = { enabled: true, preset: 'custom', bands: [3, 2, 1, 0, -1, -2, -3, 0, 1, 2], preamp: -4.5 }
  const restored = hydrateState(JSON.parse(JSON.stringify({ tracks: [track], settings: { equalizer, volume: .45 } })))
  expect(restored.settings.equalizer).toEqual(equalizer)
  expect(restored.settings.volume).toBe(.45)
  expect(restored.tracks[0].id).toBe(track.id)
  expect(normalizeSettings({}).equalizer).toEqual({ enabled: false, preset: 'flat', bands: Array(10).fill(0), preamp: 0 })
})

it('disables the removed uncensored mode in old profiles while preserving the library', () => {
  const restored = hydrateState({ tracks: [track], queue: [track.id], currentTrackId: track.id, position: 37, settings: { preferExplicit: true, preferSoundCloud: true, volume: .45 } })
  expect(restored.settings.preferExplicit).toBe(false)
  expect(restored.settings.preferSoundCloud).toBe(true)
  expect(restored.settings.volume).toBe(.45)
  expect(restored.queue).toEqual([track.id])
  expect(restored.currentTrackId).toBe(track.id)
  expect(restored.position).toBe(37)
  expect(normalizeSettings({}).preferExplicit).toBe(false)
})

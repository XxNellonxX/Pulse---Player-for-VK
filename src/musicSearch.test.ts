import { describe, expect, it } from 'vitest'
import { musicSearchResults } from './musicSearch'
import type { Track } from './shared/contracts'

const base = { album: '', duration: 100, addedAt: 1, available: true }
const vk = (id: number): Track => ({ ...base, id: `vk-1-${id}`, source: 'vk', title: `VK ${id}`, artist: 'Artist', url: 'vk-web://1/1', remote: { ownerId: 1, audioId: id, searchResult: true, inLibrary: false } })
const sc = (id: number, inLibrary = false): Track => ({ ...base, id: `sc-${id}`, source: 'soundcloud', title: `SC ${id}`, artist: 'Artist', url: 'https://soundcloud.com/artist/track', soundcloud: { id: String(id), streamable: true, searchResult: !inLibrary, inLibrary } })
const ya = (id: number, inLibrary = false): Track => ({ ...base, id: `ya-${id}`, source: 'yandex', title: `YA ${id}`, artist: 'Artist', url: `https://music.yandex.ru/track/${id}`, remote: { ownerId: 0, audioId: 0, searchResult: !inLibrary, inLibrary }, yandex: { id: String(id), inLibrary } })

describe('combined music search', () => {
  it('keeps provider scopes independent and interleaves the combined ranking', () => {
    const vkRemote = [vk(1), vk(2)]
    const scRemote = [sc(10), sc(11)]
    expect(musicSearchResults([], vkRemote, 'x', 'vk').map(t => t.id)).toEqual(['vk-1-1', 'vk-1-2'])
    expect(musicSearchResults([], vkRemote, 'x', 'soundcloud', scRemote).map(t => t.id)).toEqual(['sc-10', 'sc-11'])
    expect(musicSearchResults([], vkRemote, 'x', 'all', scRemote).map(t => t.id)).toEqual(['vk-1-1', 'sc-10', 'vk-1-2', 'sc-11'])
  })

  it('returns only saved SoundCloud tracks for my music and does not include transient results', () => {
    const tracks = [sc(10), sc(11, true), vk(2)]
    expect(musicSearchResults(tracks, [], 'sc', 'mine').map(t => t.id)).toEqual(['sc-11'])
  })

  it('searches Yandex independently, interleaves it in all sources and keeps saved Yandex tracks in my music', () => {
    const yaRemote = [ya(20), ya(21)]
    expect(musicSearchResults([], [], 'x', 'yandex', [], yaRemote).map(t => t.id)).toEqual(['ya-20', 'ya-21'])
    expect(musicSearchResults([], [vk(1)], 'x', 'all', [sc(10)], yaRemote).map(t => t.id)).toEqual(['vk-1-1', 'sc-10', 'ya-20', 'ya-21'])
    const tracks = [ya(20), ya(21, true)]
    expect(musicSearchResults(tracks, [], 'ya', 'mine').map(t => t.id)).toEqual(['ya-21'])
    const merged = musicSearchResults([ya(20, true)], [], 'x', 'yandex', [], [ya(20)])[0]
    expect(merged.remote?.inLibrary).toBe(true)
    expect(merged.yandex?.inLibrary).toBe(true)
  })
})

import { describe, expect, it } from 'vitest'
import { ownMusicContext } from './mixSource'
import { ownMusicQueue } from './shuffle'
import type { Track } from './shared/contracts'
const make = (id: string, source: Track['source'], owned: boolean): Track => ({ id, title: id, artist: 'Test', album: '', duration: 100, addedAt: 1, available: true, url: '', source, remote: source === 'vk' ? { ownerId: 1, audioId: 1, inLibrary: owned } : undefined, soundcloud: source === 'soundcloud' ? { id: id.replace('sc-', ''), streamable: true, inLibrary: owned } : undefined })
describe('Pulse Mix source pool', () => {
  it('keeps personal saved tracks in the own pool and puts search results in the extended pool', () => {
    const own = [make('local-a', 'local', true), make('vk-1-2', 'vk', true), make('sc-301', 'soundcloud', true)]
    const external = [make('vk-1-3', 'vk', false), make('sc-302', 'soundcloud', false)]
    expect(ownMusicContext(own, [], [], external).map(t => t.id).sort()).toEqual(['local-a', 'sc-301', 'sc-302', 'vk-1-2', 'vk-1-3'])
    expect(ownMusicContext(own, external, [], []).find(t => t.id === 'sc-301')?.soundcloud?.inLibrary).toBe(true)
  })
  it('drops a playing discovery from the new strict queue but preserves a saved current track', () => {
    expect(ownMusicQueue(['own-1', 'own-2'], 'found')).toHaveLength(2); expect(ownMusicQueue(['own-1', 'own-2'], 'found')).not.toContain('found')
    expect(ownMusicQueue(['own-1', 'own-2'], 'own-1')[0]).toBe('own-1')
  })
})

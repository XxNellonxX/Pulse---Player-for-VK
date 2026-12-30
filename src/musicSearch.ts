import type { Track } from './shared/contracts'

export type SearchScope = 'all' | 'vk' | 'soundcloud' | 'yandex' | 'mine'
export function musicSearchResults(tracks: readonly Track[], vkRemote: readonly Track[], query: string, scope: SearchScope, soundCloudRemote: readonly Track[] = [], yandexRemote: readonly Track[] = []): Track[] {
  const normalized = query.trim().toLocaleLowerCase()
  const own = tracks.filter(track => {
    const inLibrary = track.source === 'local'
      || (track.source === 'vk' && track.remote?.inLibrary !== false)
      || (track.source === 'soundcloud' && track.soundcloud?.inLibrary === true)
      || (track.source === 'yandex' && track.yandex?.inLibrary === true)
    return inLibrary && `${track.title} ${track.artist} ${track.album}`.toLocaleLowerCase().includes(normalized)
  })
  if (scope === 'mine') return own
  const known = new Map(tracks.map(track => [track.id, track]))
  const result = new Map<string, Track>()
  const append = (remote: readonly Track[]) => {
    // Providers can return spelling corrections and related matches. Preserve
    // their ordering and do not discard them using a local substring test.
    for (const track of remote) {
      if (result.has(track.id)) continue
      const cached = known.get(track.id)
      let next = cached?.remote && track.remote
        ? { ...track, remote: { ...track.remote, inLibrary: cached.remote.inLibrary } }
        : cached?.soundcloud && track.soundcloud
          ? { ...track, soundcloud: { ...track.soundcloud, inLibrary: cached.soundcloud.inLibrary } }
          : track
      if (cached?.yandex && track.yandex) next = { ...next, remote: next.remote ? { ...next.remote, inLibrary: cached.yandex.inLibrary === true } : next.remote, yandex: { ...track.yandex, inLibrary: cached.yandex.inLibrary === true } }
      result.set(track.id, next)
    }
  }
  if (scope === 'all') {
    const count = Math.max(vkRemote.length, soundCloudRemote.length, yandexRemote.length)
    for (let index = 0; index < count; index += 1) {
      if (vkRemote[index]) append([vkRemote[index]])
      if (soundCloudRemote[index]) append([soundCloudRemote[index]])
      if (yandexRemote[index]) append([yandexRemote[index]])
    }
  } else append(scope === 'vk' ? vkRemote : scope === 'soundcloud' ? soundCloudRemote : yandexRemote)
  /* VK and SoundCloud return independent ranked lists. In the combined view
     keep each provider's ordering while alternating equal result positions. */
  for (const track of own) if (!result.has(track.id)) result.set(track.id, track)
  return [...result.values()]
}

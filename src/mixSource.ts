import { isOwnLibraryTrack } from './shuffle'
import type { Track } from './shared/contracts'
export function ownMusicContext(own: readonly Track[], discovery: readonly Track[], search: readonly Track[], saved: readonly Track[]): Track[] {
  const source = [...own, ...search, ...saved, ...discovery], result = new Map(own.map(track => [track.id, track]));
  for (const track of source) { if (!result.has(track.id) || isOwnLibraryTrack(track)) result.set(track.id, track) }
  return [...result.values()];
}

import type { Track } from './shared/contracts'

/** A prepared mix is only a deck. Changing its dial or fetching more tracks never alters playback. */
export type PreparedMix = { source: 'own' | 'extended' | 'new'; ids: string[]; seed: number; dial: { energy: number; dark: number; novelty: number }; signature: string; version: 1 }
export const mixSignature = (source: string, seed: number, dial: { energy: number; dark: number; novelty: number }, library: readonly Track[]) => JSON.stringify([source, seed, dial, library.length, library[0]?.id, library.at(-1)?.id])

export function deckForMix(deck: PreparedMix, usable: ReadonlySet<string>, signature: string): string[] {
  return deck.version === 1 && deck.signature === signature ? deck.ids.filter(id => usable.has(id)) : []
}

/** A mix deck keeps its original recording objects and order. A fresh preview or
 * a reordered calculation cannot replace a single queued recording. */
export function playbackSignature(prefix: readonly string[], tail: readonly string[]): string { return JSON.stringify([prefix, tail]) }

export function activeMixFor(deck: PreparedMix | null, source: string, seed: number, dial: { energy: number; dark: number; novelty: number }, history: readonly string[], dex: { tracks: Track[]; ids: string[]; order: string[] }, ignored: ReadonlySet<string>): Track[] {
  if (!deck || deck.version !== 1 || deck.source !== source || deck.seed !== seed || deck.dial.energy !== dial.energy || deck.dial.dark !== dial.dark || deck.dial.novelty !== dial.novelty) return []
  const prefix = history.slice(0, 8), tail = history.slice(-8)
  if (deck.signature !== playbackSignature(prefix, tail)) return []
  return [...new Set(dex.tracks)].filter(track => !ignored.has(track.id))
}

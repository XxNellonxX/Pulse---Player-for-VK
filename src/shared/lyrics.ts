export type LyricLine = { time: number | null; text: string }
export type ParsedLyrics = { lines: LyricLine[]; synced: boolean }
export type ActiveLyricGroup = { start: number; end: number; time: number; nextTime: number | null; progress: number }

const TIME_TAG = /^\s*\[(\d{1,3}):(\d{2})(?:[.:](\d{1,3}))?\]/
const META_TAG = /^\[[a-z][a-z0-9_-]*:[^\]]*\]\s*/i
const WORD_TAG = /<(?:\d{1,3}:)?\d{2}(?:[.:]\d{1,3})?>/g

const fractionMs = (fraction?: string) => fraction ? Number(fraction.padEnd(3, '0').slice(0, 3)) : 0

/** Parses standard LRC timestamps (including repeated timestamps in one line)
 * and plain text. Metadata tags such as [ar:] and enhanced word timings are
 * never shown as lyrics. */
export function parseLyrics(input?: string | null): ParsedLyrics {
  if (!input) return { lines: [], synced: false }
  const timed: LyricLine[] = []
  const plain: LyricLine[] = []
  let anyTimed = false
  for (const raw of input.split(/\r?\n/)) {
    let line = raw.trim()
    if (!line) continue
    line = line.replace(WORD_TAG, '').trim()
    const times: number[] = []
    for (;;) {
      const match = TIME_TAG.exec(line)
      if (!match) break
      times.push(Number(match[1]) * 60 + Number(match[2]) + fractionMs(match[3]) / 1000)
      line = line.slice(match[0].length).trimStart()
    }
    if (times.length) {
      anyTimed = true
      const text = line.trim()
      if (!text) continue
      for (const time of times) timed.push({ time, text })
      continue
    }
    let value = line
    while (META_TAG.test(value)) value = value.replace(META_TAG, '').trim()
    if (value) plain.push({ time: null, text: value })
  }
  if (anyTimed && timed.length) {
    timed.sort((a, b) => (a.time ?? 0) - (b.time ?? 0))
    return { lines: timed, synced: true }
  }
  return { lines: plain, synced: false }
}

export function cleanLyricsText(input?: string | null): string {
  return parseLyrics(input).lines.map(line => line.text).join('\n')
}

/** Human-readable attribution for every lyrics provider returned by Tauri. */
export function lyricsProviderLabel(source?: string | null): string {
  switch (source) {
    case 'embedded': return 'из файла'
    case 'netease': return 'NetEase'
    case 'lyricsovh': return 'Lyrics.ovh'
    case 'popcat': return 'PopCat'
    default: return 'LRCLIB'
  }
}

/** Returns the active timestamp group at a playback position. Lines sharing
 * one timestamp (for example a translation pair) are highlighted together. */
export function activeLyricGroup(lines: LyricLine[], position: number, endsAt?: number): ActiveLyricGroup | null {
  if (!lines.length || lines[0].time === null) return null
  let low = 0, high = lines.length - 1, last = -1
  while (low <= high) {
    const middle = (low + high) >> 1
    const time = lines[middle].time
    if (time !== null && time <= position + .12) { last = middle; low = middle + 1 }
    else high = middle - 1
  }
  if (last < 0) return null
  const time = lines[last].time!
  let start = last, end = last
  while (start > 0 && lines[start - 1].time === time) start--
  while (end + 1 < lines.length && lines[end + 1].time === time) end++
  let nextTime: number | null = null
  for (let index = end + 1; index < lines.length; index++) {
    const candidate = lines[index].time
    if (candidate !== null && candidate > time) { nextTime = candidate; break }
  }
  if (nextTime === null && endsAt !== undefined && Number.isFinite(endsAt) && endsAt > time) nextTime = endsAt
  const progress = nextTime === null ? 0 : Math.max(0, Math.min(1, (position - time) / (nextTime - time)))
  return { start, end, time, nextTime, progress }
}


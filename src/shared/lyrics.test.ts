import { describe, expect, it } from 'vitest'
import { activeLyricGroup, cleanLyricsText, parseLyrics } from './lyrics'

describe('lyrics parsing', () => {
  it('parses repeated timestamps, fractions and enhanced word tags', () => {
    const parsed = parseLyrics('[ar:Artist]\n[00:01] One\n[00:02.5][00:10.025] Two <00:02.60>words\n[00:03.250] Three')
    expect(parsed.synced).toBe(true)
    expect(parsed.lines.map(line => [line.time, line.text])).toEqual([[1, 'One'], [2.5, 'Two words'], [3.25, 'Three'], [10.025, 'Two words']].sort((a, b) => Number(a[0]) - Number(b[0])))
  })
  it('keeps plain lyrics and strips metadata-only lines', () => {
    const parsed = parseLyrics('[ti:Title]\n[Verse 1]\nFirst line\n\nSecond line')
    expect(parsed.synced).toBe(false)
    expect(parsed.lines).toEqual([{ time: null, text: '[Verse 1]' }, { time: null, text: 'First line' }, { time: null, text: 'Second line' }])
    expect(cleanLyricsText('[00:01.00] One\n[00:02.00] Two')).toBe('One\nTwo')
  })
  it('finds active lines and highlights identical timestamps together', () => {
    const lines = [{ time: 1, text: 'One' }, { time: 3, text: 'Two' }, { time: 3, text: 'Two translation' }, { time: 7, text: 'Four' }]
    expect(activeLyricGroup(lines, .5)).toBeNull()
    expect(activeLyricGroup(lines, 1.2)).toMatchObject({ start: 0, end: 0, nextTime: 3 })
    expect(activeLyricGroup(lines, 1.2)!.progress).toBeCloseTo(.1)
    expect(activeLyricGroup(lines, 3.5)).toMatchObject({ start: 1, end: 2, nextTime: 7 })
    expect(activeLyricGroup(lines, 8)).toMatchObject({ start: 3, end: 3, nextTime: null, progress: 0 })
    expect(activeLyricGroup(lines, 8, 12)).toMatchObject({ start: 3, end: 3, nextTime: 12 })
    expect(activeLyricGroup(lines, 8, 12)!.progress).toBeCloseTo(.2)
    expect(activeLyricGroup([{ time: null, text: 'Plain' }], 2)).toBeNull()
  })
})


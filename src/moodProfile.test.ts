import { afterEach, describe, expect, it, vi } from 'vitest'
import { learnMood, readMoodProfiles, saveMoodProfiles } from './moodProfile'

afterEach(() => vi.unstubAllGlobals())

describe('local mood profiles', () => {
  it('rejects silent, short and empty samples', () => {
    expect(learnMood('', [1, 1, 1, 1, 1, 1, 1, 1])).toBeNull()
    expect(learnMood('a', [1, 1, 1])).toBeNull()
    expect(learnMood('a', Array.from({ length: 24 }, () => 0))).toBeNull()
  })

  it('learns bounded energy and darkness from the actual spectrum', () => {
    const low = learnMood('low', [0, 0, 0, .7, .4, .2, .1, 0, 0, 0, 0, 0])!
    const high = learnMood('high', [0, 0, 0, 0, .1, .4, .7, .9, .8, .7, .5, .3])!
    for (const value of [low, high]) {
      for (const key of ['energy', 'dark', 'confidence'] as const) expect(value[key]).toBeGreaterThanOrEqual(0)
      for (const key of ['energy', 'dark', 'confidence'] as const) expect(value[key]).toBeLessThanOrEqual(1)
    }
    expect(low.dark).toBeGreaterThan(high.dark)
    const again = learnMood('low', [0, 0, 0, .7, .4, .2, .1, 0, 0, 0, 0, 0], low)!
    expect(again.confidence).toBeCloseTo(.1)
  })

  it('round-trips safely, drops damaged rows and keeps the storage bounded', () => {
    let stored = ''
    vi.stubGlobal('localStorage', { getItem: () => stored, setItem: (_key: string, value: string) => { stored = value } })
    stored = '{broken'
    expect(readMoodProfiles().size).toBe(0)
    const profiles = new Map(Array.from({ length: 1_620 }, (_, i) => [`track-${i}`, { energy: 2, dark: -1, confidence: .49, updatedAt: i }]))
    saveMoodProfiles(profiles)
    expect(JSON.parse(stored)).toHaveLength(1_500)
    const restored = readMoodProfiles()
    expect(restored.size).toBe(1_500)
    expect(restored.get('track-1619')).toMatchObject({ energy: 1, dark: 0, confidence: .5, updatedAt: 1619 })
  })
})

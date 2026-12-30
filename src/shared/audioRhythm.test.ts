import { describe, expect, it } from 'vitest'
import { normalizeSpectrum, PulseBeatTracker } from './audioRhythm'

function frame(level: number) {
  return normalizeSpectrum(Array.from({ length: 24 }, (_, index) => index < 7 ? level : level * .24), 24)
}

describe('PulseBeatTracker', () => {
  it('finds bounded, periodic low-frequency onsets without faking motion in silence', () => {
    const tracker = new PulseBeatTracker(24)
    const pulses: number[] = []
    for (let step = 0; step < 210; step++) {
      const time = step / 30
      const phase = time % .5
      const level = phase < .24 ? Math.exp(-phase * 7) : 0
      const result = tracker.sample(time * 1000, frame(level), level > .001)
      if (result.pulse > 0) pulses.push(time)
    }
    expect(pulses.length).toBeGreaterThanOrEqual(12)
    expect(pulses.length).toBeLessThanOrEqual(16)
    const gaps = pulses.slice(1).map((time, index) => time - pulses[index])
    expect(gaps.every(gap => gap >= .42 && gap <= .58)).toBe(true)
    expect(tracker.bpm).toBeGreaterThanOrEqual(110)
    expect(tracker.bpm).toBeLessThanOrEqual(130)
    expect(tracker.locked).toBe(true)
    const silent = tracker.sample(9000, frame(0), false)
    expect(silent.live).toBe(false)
    expect(silent.pulse).toBe(0)
    expect(silent.level).toBe(0)
  })

  it('does not trigger while a steady tone has no new onset', () => {
    const tracker = new PulseBeatTracker(24)
    let pulses = 0
    for (let step = 0; step < 90; step++) {
      const result = tracker.sample(step / 30 * 1000, frame(step < 2 ? .15 : .8), true)
      if (result.pulse > 0) pulses++
    }
    expect(pulses).toBe(1)
  })

  it('normalizes measured frames to the requested visual channel count', () => {
    const values = normalizeSpectrum([0, .25, .5, 1, NaN, 1], 9)
    expect(values).toHaveLength(9)
    expect(Array.from(values).every(value => value >= 0 && value <= 1)).toBe(true)
    expect(values[0]).toBe(0)
    expect(values.at(-1)).toBe(1)
  })
})

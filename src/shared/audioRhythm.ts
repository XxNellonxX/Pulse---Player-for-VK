/**
 * Shared audio-reactivity analysis for every Pulse visualizer.
 *
 * The analyser already provides log-spaced 0..1 bands. This module only
 * resamples real measured frames, detects spectral onsets with an adaptive
 * threshold and locks visual pulses to the dominant low-frequency beat.
 * Nothing here advances without fresh non-silent audio.
 */

export type SpectrumRhythm = {
  live: boolean
  level: number
  low: number
  mid: number
  high: number
  pulse: number
  flux: number
  bpm: number
  locked: boolean
}

const clamp01 = (value: number) => Number.isFinite(value) ? Math.max(0, Math.min(1, value)) : 0
const median = (values: number[]) => {
  if (!values.length) return 0
  const sorted = [...values].sort((a, b) => a - b)
  const middle = sorted.length >> 1
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2
}

// Scratch buffer for one frame of cleaned bands. normalizeSpectrum runs on
// every animation frame of several visualizers, so the hot path reuses it
// instead of allocating arrays that the garbage collector has to chase.
const cleanBands = new Float32Array(48)

export function normalizeSpectrum(values: number[] | null | undefined, channels: number, target?: Float32Array): Float32Array {
  const count = Math.max(1, Math.floor(channels))
  const out = target && target.length === count ? target : new Float32Array(count)
  if (!values?.length) {
    if (target) out.fill(0)
    return out
  }
  const source = Math.min(48, values.length)
  let audible = false
  for (let index = 0; index < source; index++) {
    const raw = values[index]
    const value = Number.isFinite(raw) && raw > 0 ? Math.min(1, raw) : 0
    cleanBands[index] = value
    if (value > .001) audible = true
  }
  if (!audible) {
    out.fill(0)
    return out
  }
  for (let index = 0; index < count; index++) {
    const position = count === 1 ? 0 : index / (count - 1) * (source - 1)
    const from = Math.floor(position), to = Math.min(source - 1, from + 1), mix = position - from
    const value = cleanBands[from] * (1 - mix) + cleanBands[to] * mix
    // Gentle perceptual compression keeps quiet harmonic bands visible while
    // preserving the dynamic difference between a kick and a full drop.
    out[index] = clamp01(Math.pow(value, .72))
  }
  return out
}

export class PulseBeatTracker {
  private readonly previous: Float32Array
  private onsets: number[] = []
  private lastOnset = -Infinity
  private lastSampleAt = -Infinity
  private slowFlux = 0
  private fluxVariance = 0
  private period = 0
  private pulse = 0
  private peakPulse = 0

  constructor(private readonly channels: number) {
    this.previous = new Float32Array(Math.max(8, channels))
  }

  reset() {
    this.previous.fill(0)
    this.onsets = []
    this.lastOnset = -Infinity
    this.lastSampleAt = -Infinity
    this.slowFlux = 0
    this.fluxVariance = 0
    this.period = 0
    this.pulse = 0
    this.peakPulse = 0
  }

  /** Consume one measured frame. Returns pulse > 0 only on a real onset. */
  sample(now: number, bands: Float32Array, live: boolean): SpectrumRhythm {
    const count = Math.max(8, this.channels)
    if (!live) {
      this.previous.fill(0)
      this.lastSampleAt = now
      this.pulse = 0
      return { live: false, level: 0, low: 0, mid: 0, high: 0, pulse: 0, flux: 0, bpm: this.bpm, locked: this.locked }
    }
    if (now - this.lastSampleAt > 750) {
      // A pause, seek or stalled sample must not create a false beat when audio
      // resumes. Retain tempo only briefly so a normal sample hiccup is safe.
      if (now - this.lastSampleAt > 2500) {
        this.onsets = []
        this.period = 0
        this.lastOnset = -Infinity
      }
      this.previous.fill(0)
    }
    this.lastSampleAt = now

    const lowEnd = Math.max(1, Math.round(count * .3))
    const midEnd = Math.max(lowEnd + 1, Math.round(count * .72))
    let low = 0, lowWeight = 0, mid = 0, high = 0, energy = 0, flux = 0, lowFlux = 0
    for (let index = 0; index < count; index++) {
      const value = clamp01(bands[index] || 0), previous = this.previous[index] || 0
      const weight = index < lowEnd ? 1.35 - index / Math.max(1, lowEnd) * .42 : index < midEnd ? 1 : .82
      if (index < lowEnd) { low += value * weight; lowWeight += weight }
      else if (index < midEnd) mid += value
      else high += value
      flux += Math.max(0, value - previous) * weight
      if (index < lowEnd) lowFlux += Math.max(0, value - previous) * weight
      energy += value * value
      this.previous[index] = value
    }
    low /= Math.max(1e-6, lowWeight)
    mid /= Math.max(1, midEnd - lowEnd)
    high /= Math.max(1, count - midEnd)
    flux = clamp01(flux / count * 2.3)
    lowFlux = clamp01(lowFlux / Math.max(1e-6, lowWeight) * 1.8)
    const level = clamp01(Math.sqrt(energy / count) * 2.15)
    const score = lowFlux * .86 + flux * .52

    this.fluxVariance += (Math.pow(flux - this.slowFlux, 2) - this.fluxVariance) * .035
    const deviation = Math.sqrt(Math.max(0, this.fluxVariance))
    const threshold = Math.max(.018, this.slowFlux * 1.12 + deviation * .72 + .002)
    const minimumGap = this.period ? Math.max(.16, this.period * .55) : .16
    const candidate = low > .065 && lowFlux > .018 && score > threshold * 1.18 && now - this.lastOnset >= minimumGap * 1000
    this.slowFlux += (flux - this.slowFlux) * .055

    this.pulse = 0
    if (candidate) {
      const gapSeconds = (now - this.lastOnset) / 1000
      if (this.lastOnset > -Infinity && gapSeconds >= .2 && gapSeconds <= 1.5) {
        let normalized = gapSeconds
        while (normalized < .32) normalized *= 2
        while (normalized > 1.08) normalized /= 2
        const recent = [...this.onsets, now].slice(-7)
        const gaps = recent.slice(1).map((time, index) => (time - recent[index]) / 1000)
          .filter(gap => gap >= .2 && gap <= 1.7)
          .map(gap => { while (gap < .32) gap *= 2; while (gap > 1.08) gap /= 2; return gap })
          .filter(gap => Math.abs(gap - normalized) <= Math.max(.07, normalized * .14))
        if (gaps.length >= 2 || !this.period) {
          const measured = median(gaps.length ? gaps : [normalized])
          this.period = this.period ? this.period * .68 + measured * .32 : measured
        }
      }
      const capacity = Math.max(.42, Math.min(1, .5 + Math.min(.5, (score / threshold - 1) * .26)))
      this.pulse = capacity
      this.peakPulse = Math.max(this.peakPulse, capacity)
      this.lastOnset = now
      this.onsets = [...this.onsets, now].filter(time => now - time < 8000).slice(-8)
    }

    return { live: true, level, low, mid, high, pulse: this.pulse, flux, bpm: this.bpm, locked: this.locked }
  }

  get bpm() {
    return this.period > 0 ? Math.round(60 / this.period) : 0
  }

  get locked() {
    return this.period > 0 && this.onsets.length >= 3
  }
}

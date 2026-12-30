import { useEffect, useId, useRef, type CSSProperties } from 'react'
import { normalizeSpectrum, PulseBeatTracker } from './shared/audioRhythm'
import './PulseVisualizer.css'

type Props = { getSpectrum?: () => number[] | null; active: boolean; variant?: 'bars' | 'ribbon' | 'rings' | 'widget'; count?: number; className?: string }
type Point = { x: number; y: number }

const curve = (points: Point[]) => {
  let path = `M${points[0].x.toFixed(2)} ${points[0].y.toFixed(2)}`
  for (let index = 1; index < points.length; index++) {
    const a = points[index - 1], b = points[index], middle = (a.x + b.x) / 2
    path += ` C${middle.toFixed(2)} ${a.y.toFixed(2)} ${middle.toFixed(2)} ${b.y.toFixed(2)} ${b.x.toFixed(2)} ${b.y.toFixed(2)}`
  }
  return path
}

const mirroredPath = (data: Float32Array, center: number, amplitude: number, width = 384) => {
  const points = Array.from(data, (value, index) => ({
    x: index / Math.max(1, data.length - 1) * width,
    y: center - value * amplitude,
  }))
  let path = curve(points)
  for (let index = points.length - 1; index >= 0; index--) {
    path += ` L${points[index].x.toFixed(2)} ${(center + (center - points[index].y)).toFixed(2)}`
  }
  return path + ' Z'
}

// Rings mirror the measured spectrum across the vertical axis: bass blooms at
// the bottom, airy highs meet at the top and both sides move as one balanced
// silhouette instead of a noisy polygon.
const ringBand = (index: number, channels: number) => Math.round(Math.abs(index - channels / 2) / (channels / 2) * (channels - 1))
const ringPoints = (data: Float32Array, radius: number, amplitude: number) => Array.from(data, (value, index) => {
  const angle = index / data.length * Math.PI * 2 - Math.PI / 2
  const size = radius + value * amplitude
  return { x: 120 + Math.cos(angle) * size, y: 120 + Math.sin(angle) * size }
})
// Closed Catmull-Rom spline converted to cubic Beziers keeps the contour glass
// smooth at every angle and removes the sharp polygon corners of older builds.
const closedSmoothPath = (points: Point[]) => {
  const count = points.length
  if (count < 3) return 'M120 38 A82 82 0 1 1 119.9 38 Z'
  const at = (index: number) => points[(index + count) % count]
  let path = `M${points[0].x.toFixed(2)} ${points[0].y.toFixed(2)}`
  for (let index = 0; index < count; index++) {
    const before = at(index - 1), from = at(index), to = at(index + 1), after = at(index + 2)
    const c1x = from.x + (to.x - before.x) / 6, c1y = from.y + (to.y - before.y) / 6
    const c2x = to.x - (after.x - from.x) / 6, c2y = to.y - (after.y - from.y) / 6
    path += ` C${c1x.toFixed(2)} ${c1y.toFixed(2)} ${c2x.toFixed(2)} ${c2y.toFixed(2)} ${to.x.toFixed(2)} ${to.y.toFixed(2)}`
  }
  return path + 'Z'
}

const RING_INNER = 82
const RING_AMPLITUDE = 30
const RIBBON_CENTER = 22
const RIBBON_AMPLITUDE = 20

/**
 * Real-time geometry for every Pulse visualizer. React renders a fixed number
 * of channels once; a 60 fps loop paints measured 30 Hz analyser frames with
 * separate attack/release envelopes. Beat pulses come from shared spectral
 * onset detection and motion settles completely when audio stops.
 */
export function PulseVisualizer({ getSpectrum, active, variant = 'bars', count = 24, className = '' }: Props) {
  const root = useRef<HTMLSpanElement>(null)
  const gradientId = 'pulse-ring-glow-' + useId().replace(/[^a-zA-Z0-9_-]/g, '')
  const shape = variant === 'rings' || variant === 'widget' || variant === 'ribbon' ? variant : 'bars'
  const channels = shape === 'rings' ? 64 : shape === 'widget' ? 17 : shape === 'ribbon' ? 48 : count
  useEffect(() => {
    const element = root.current
    if (!element) return
    let frame = 0, lastFrame = 0, lastSample = 0, phase = 0, live = false, totalBeats = 0
    let beat = 0, level = 0, low = 0, mid = 0, high = 0
    let shockA = 0, shockB = 0, shockFlip = false
    const samples = new Float32Array(channels), targets = new Float32Array(channels), peaks = new Float32Array(channels)
    const tracker = new PulseBeatTracker(channels)
    const painting = new Map<string, HTMLElement | SVGElement>()
    const trace = element.querySelector<SVGPathElement>('.spectrum-trace')
    const front = element.querySelector<SVGPathElement>('.spectrum-front')
    const ridge = element.querySelector<SVGPathElement>('.spectrum-ridge')
    const wash = element.querySelector<SVGPathElement>('.spectrum-wash')
    const halo = element.querySelector<SVGPathElement>('.spectrum-halo')
    element.querySelectorAll<HTMLElement>('[data-channel]').forEach(node => { const key = node.dataset.channel; if (key) painting.set(key, node) })
    const setVar = (name: string, value: number) => element.style.setProperty(name, value.toFixed(3))

    const sample = (now: number) => {
      let raw: number[] | null = null
      try { raw = getSpectrum?.() || null } catch { raw = null }
      const bands = normalizeSpectrum(raw, channels)
      const nextLive = bands.some(value => value > .004)
      element.dataset.live = nextLive ? 'true' : 'false'
      if (nextLive) {
        targets.set(bands)
        const moment = tracker.sample(now, bands, true)
        live = true
        level = moment.level; low = moment.low; mid = moment.mid; high = moment.high
        if (moment.pulse > 0) {
          beat = Math.max(beat, moment.pulse)
          totalBeats += 1
          if (shockFlip) shockA = 1; else shockB = 1
          shockFlip = !shockFlip
          element.dataset.beats = String(totalBeats)
        }
        element.dataset.tempo = String(moment.bpm)
        element.dataset.locked = moment.locked ? 'true' : 'false'
      } else {
        targets.fill(0)
        tracker.sample(now, bands, false)
        live = false; level = 0; low = 0; mid = 0; high = 0
        element.dataset.locked = 'false'
      }
    }

    const draw = (dt: number, settle = false) => {
      let lowSum = 0, midSum = 0, highSum = 0, energy = 0
      const lowEnd = Math.max(1, Math.round(channels * .3)), midEnd = Math.max(lowEnd + 1, Math.round(channels * .72))
      for (let index = 0; index < channels; index++) {
        // The ring is mirrored around the artwork: the bass blooms at the
        // bottom and the spectrum climbs symmetrically up both sides.
        const sourceIndex = shape === 'rings' ? ringBand(index, channels) : index
        const target = settle ? 0 : targets[sourceIndex]
        if (settle) samples[index] = 0
        else {
          // A crisp attack and slightly longer release make transients read as
          // a real jump while keeping every channel glued to its frequency band.
          const tau = target > samples[index] ? .014 : .105
          samples[index] += (target - samples[index]) * (1 - Math.exp(-dt / tau))
          if (samples[index] < .0005) samples[index] = 0
        }
        peaks[index] = settle ? 0 : Math.max(samples[index], peaks[index] - dt * .68)
        const value = samples[index]
        if (index < lowEnd) lowSum += value
        else if (index < midEnd) midSum += value
        else highSum += value
        energy += value * value
        const node = painting.get(String(index))
        if (!node) continue
        node.style.setProperty('--v', value.toFixed(3))
        if (shape === 'rings') node.style.setProperty('--peak', peaks[index].toFixed(3))
      }
      beat = settle ? 0 : beat * Math.exp(-dt / .19)
      if (beat < .002) beat = 0
      const nextLevel = settle ? 0 : Math.min(1, Math.sqrt(energy / Math.max(1, channels)) * 2.35)
      const nextLow = settle ? 0 : lowSum / Math.max(1, lowEnd)
      const nextMid = settle ? 0 : midSum / Math.max(1, midEnd - lowEnd)
      const nextHigh = settle ? 0 : highSum / Math.max(1, channels - midEnd)
      const follow = (current: number, target: number, speed: number) => current + (target - current) * (1 - Math.exp(-dt / speed))
      level = follow(level, Math.max(nextLevel, live ? level * .25 : 0), .045)
      low = follow(low, nextLow, .05); mid = follow(mid, nextMid, .055); high = follow(high, nextHigh, .06)
      setVar('--beat', beat); setVar('--kick', Math.min(1, low * .72 + beat * .46)); setVar('--level', level)
      setVar('--low', low); setVar('--mid', mid); setVar('--high', high)
      shockA = settle ? 0 : Math.max(0, shockA - dt / .8)
      shockB = settle ? 0 : Math.max(0, shockB - dt / .8)
      setVar('--shock-a', shockA); setVar('--shock-b', shockB)
      element.dataset.beat = beat > .35 ? 'true' : 'false'

      if (shape === 'ribbon') {
        const points = Array.from(samples, (value, index) => ({
          x: index / Math.max(1, channels - 1) * 384,
          y: RIBBON_CENTER - value * RIBBON_AMPLITUDE,
        }))
        trace?.setAttribute('d', curve(points))
        ridge?.setAttribute('d', curve(points.map(({ x, y }) => ({ x, y: RIBBON_CENTER * 2 - y }))))
        front?.setAttribute('d', mirroredPath(samples, RIBBON_CENTER, RIBBON_AMPLITUDE))
        wash?.setAttribute('d', mirroredPath(peaks, RIBBON_CENTER, RIBBON_AMPLITUDE + 1))
      } else if (shape === 'rings') {
        trace?.setAttribute('d', closedSmoothPath(ringPoints(samples, RING_INNER, RING_AMPLITUDE)))
        halo?.setAttribute('d', closedSmoothPath(ringPoints(peaks, RING_INNER, RING_AMPLITUDE)))
        phase = (phase + (settle ? 0 : dt * (14 + low * 40))) % 360
        setVar('--phase', phase)
      }
    }

    const settle = () => {
      element.dataset.live = 'false'; element.dataset.beat = 'false'; element.dataset.locked = 'false'
      tracker.reset(); live = false; level = 0; low = 0; mid = 0; high = 0
      draw(.016, true)
    }
    const loop = (now: number) => {
      if (!active || window.matchMedia('(prefers-reduced-motion: reduce)').matches || document.documentElement.classList.contains('reduced-motion')) {
        settle(); frame = 0; return
      }
      if (!lastFrame) lastFrame = now
      const dt = Math.min(.05, Math.max(.008, (now - lastFrame) / 1000 || .016))
      lastFrame = now
      if (now - lastSample >= 30) { lastSample = now; sample(now) }
      draw(dt)
      frame = requestAnimationFrame(loop)
    }
    settle()
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches || document.documentElement.classList.contains('reduced-motion')
    if (active && !reduce) {
      const started = performance.now(); lastSample = started; lastFrame = started
      sample(started); draw(.016)
      frame = requestAnimationFrame(loop)
    }
    return () => { if (frame) cancelAnimationFrame(frame); settle() }
  }, [active, channels, getSpectrum, shape])

  const nodes = Array.from({ length: channels }, (_, index) => index)
  const ribbonX = (index: number) => Number((6 + index / Math.max(1, channels - 1) * 372).toFixed(2))
  return <span ref={root} className={`pulse-visualizer ${shape} ${active ? 'is-active' : ''} ${className}`} aria-hidden="true" data-live="false" data-beat="false" data-tempo="0" data-locked="false" style={{ '--bars': channels } as CSSProperties}>
    {shape === 'ribbon' && <svg className="spectrum-ribbon" viewBox="0 0 384 44" preserveAspectRatio="none">
      <path className="spectrum-wash" d="M0 22 H384 V22 Z" />
      <line className="ribbon-baseline" x1="4" y1="22" x2="380" y2="22" />
      {nodes.map(i => <line key={i} className="ribbon-bar" data-channel={i} x1={ribbonX(i)} x2={ribbonX(i)} y1="7" y2="37" />)}
      <path className="spectrum-front" d="M0 22 H384 V22 Z" />
      <path className="spectrum-ridge" d="M0 22 H384" /><path className="spectrum-trace" d="M0 22 H384" />
    </svg>}
    {shape === 'bars' && nodes.map(i => <i key={i} data-channel={i} style={{ '--i': i } as CSSProperties} />)}
    {shape === 'widget' && <><span className="widget-sheen" /><div className="widget-voice">{nodes.map(i => <i key={i} data-channel={i} style={{ '--i': i } as CSSProperties} />)}</div></>}
    {shape === 'rings' && <svg className="spectrum-rings" viewBox="0 0 240 240">
      <defs><radialGradient id={gradientId} cx="50%" cy="50%" r="50%">
        <stop offset="0%" stopColor="var(--accent)" stopOpacity="0" /><stop offset="46%" stopColor="var(--accent)" stopOpacity="0" /><stop offset="66%" stopColor="var(--accent)" stopOpacity=".16" /><stop offset="82%" stopColor="var(--accent)" stopOpacity=".36" /><stop offset="100%" stopColor="var(--accent)" stopOpacity="0" />
      </radialGradient></defs>
      <circle className="spectrum-aura" cx="120" cy="120" r="118" fill={`url(#${gradientId})`} />
      <circle className="spectrum-orbit spectrum-orbit-1" cx="120" cy="120" r="117" />
      <circle className="spectrum-orbit spectrum-orbit-2" cx="120" cy="120" r="74" />
      <circle className="spectrum-shock spectrum-shock-a" cx="120" cy="120" r="82" />
      <circle className="spectrum-shock spectrum-shock-b" cx="120" cy="120" r="82" />
      <circle className="spectrum-baseline" cx="120" cy="120" r="82" />
      <path className="spectrum-halo" d="M120 38 A82 82 0 1 1 119.9 38 Z" />
      <path className="spectrum-trace" d="M120 38 A82 82 0 1 1 119.9 38 Z" />
      {nodes.map(i => <g key={i} className="ring-spoke" data-channel={i} transform={`rotate(${i * 360 / channels} 120 120)`}>
        <line className="ring-bar" x1="120" y1={120 - RING_INNER} x2="120" y2={120 - RING_INNER - RING_AMPLITUDE} />
        <circle className="ring-peak" cx="120" cy={120 - RING_INNER} r="1.5" />
      </g>)}
    </svg>}
  </span>
}

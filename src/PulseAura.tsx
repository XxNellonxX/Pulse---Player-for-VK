import { useEffect, useRef } from 'react'
import { normalizeSpectrum, PulseBeatTracker } from './shared/audioRhythm'

type Props = {
  getSpectrum?: () => number[] | null
  active: boolean
  /** Two light colours of the current cover palette: the aura is painted from them. */
  toneA: string
  toneB: string
  /** Real artwork URL when the track has one: the aura samples its colours. */
  artwork?: string
  className?: string
}

type RGB = [number, number, number]

const WHITE: RGB = [255, 255, 255]
const FALLBACK_A: RGB = [185, 166, 247]
const FALLBACK_B: RGB = [133, 220, 212]
const TAU = Math.PI * 2

const parseColor = (value: string | null | undefined, fallback: RGB): RGB => {
  const text = (value || '').trim()
  const hex = text.startsWith('#') ? text.slice(1) : text
  if (/^[0-9a-f]{3}$/i.test(hex)) return [parseInt(hex[0] + hex[0], 16), parseInt(hex[1] + hex[1], 16), parseInt(hex[2] + hex[2], 16)]
  if (/^[0-9a-f]{6}$/i.test(hex)) return [parseInt(hex.slice(0, 2), 16), parseInt(hex.slice(2, 4), 16), parseInt(hex.slice(4, 6), 16)]
  const rgb = /^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)/i.exec(text)
  if (rgb) return [Number(rgb[1]), Number(rgb[2]), Number(rgb[3])]
  return fallback
}

const mix = (from: RGB, to: RGB, amount: number): RGB => [
  from[0] + (to[0] - from[0]) * amount,
  from[1] + (to[1] - from[1]) * amount,
  from[2] + (to[2] - from[2]) * amount,
]

const ink = (color: RGB, alpha: number) =>
  'rgba(' + Math.round(color[0]) + ',' + Math.round(color[1]) + ',' + Math.round(color[2]) + ',' + Math.max(0, Math.min(1, alpha)).toFixed(3) + ')'

/** Pushes a cover colour away from grey so additive layers keep its hue
 * instead of bleaching into silver highlights. */
const vivid = (color: RGB, amount: number): RGB => {
  const mid = (color[0] + color[1] + color[2]) / 3
  return [
    Math.max(0, Math.min(255, mid + (color[0] - mid) * amount)),
    Math.max(0, Math.min(255, mid + (color[1] - mid) * amount)),
    Math.max(0, Math.min(255, mid + (color[2] - mid) * amount)),
  ]
}

/**
 * Distance from the centre to the outline of a rounded square (the shape of
 * the cover) along the unit direction (cos, sin). The aura follows the real
 * silhouette of the artwork, so it hugs an album cover the same way on desktop
 * and in the compact phone layout.
 */
const contourRadius = (cos: number, sin: number, half: number, corner: number) => {
  const ax = Math.abs(cos), ay = Math.abs(sin)
  if (ax < 1e-5 || ay < 1e-5) return half
  const straight = Math.max(0, half - corner)
  if (half * ay <= straight * ax) return half / ax
  if (half * ax <= straight * ay) return half / ay
  const reach = straight * (ax + ay)
  const disc = reach * reach - 2 * straight * straight + corner * corner
  return reach + Math.sqrt(disc > 0 ? disc : 0)
}

/** How far the halo may reach at a given point of the silhouette: wider below
 * the cover, a little tighter above it where the header sits. */
const roomAt = (sin: number) => .72 + .28 * (.5 + .5 * sin)

/**
 * Pulse aura — живой звук вокруг иконки трека.
 *
 * Вместо полосок и колец обложку обнимает жидкий свет, собранный из её
 * собственной палитры: несколько слоёв мягкого тела света с текучим
 * органичным краем, по которому скользят ленты северного сияния с
 * кометами-головами; на каждом измеренном бите свет наливается и
 * выдыхает волну, а с края срываются искры. Громкость низа раздувает
 * нижнюю кромку, верхи мерцают сверху. В тишине и на паузе кадровый
 * цикл паркуется на спокойной статичной картинке.
 */
export function PulseAura({ getSpectrum, active, toneA, toneB, artwork, className = '' }: Props) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const spectrum = useRef(getSpectrum)
  const playing = useRef(active)
  const wake = useRef<() => void>(() => {})
  spectrum.current = getSpectrum
  playing.current = active

  useEffect(() => { if (active) wake.current() }, [active])

  useEffect(() => {
    const node = canvas.current
    if (!node) return
    const ctx = node.getContext('2d')
    if (!ctx) return
    const root = document.documentElement
    const phone = root.dataset.platform === 'android'
    // Phones paint the aura on every other 60 Hz frame; desktop follows the display.
    const budget = phone ? 33 : 0
    const reduceQuery = typeof window.matchMedia === 'function' ? window.matchMedia('(prefers-reduced-motion: reduce)') : null
    const reduced = () => Boolean(reduceQuery?.matches) || root.classList.contains('reduced-motion')

    const POINTS = phone ? 52 : 84
    const BANDS = 24
    const SILK_STEPS = phone ? 14 : 18
    const MOTES = phone ? 7 : 11
    const EMBERS = phone ? 12 : 20
    const RIPPLES = 4

    let colA = vivid(parseColor(toneA, FALLBACK_A), 1.32)
    let colB = vivid(parseColor(toneB, FALLBACK_B), 1.32)

    const cosT = new Float32Array(POINTS), sinT = new Float32Array(POINTS), room = new Float32Array(POINTS)
    for (let index = 0; index < POINTS; index++) {
      const angle = index / POINTS * TAU - Math.PI / 2
      cosT[index] = Math.cos(angle); sinT[index] = Math.sin(angle)
      room[index] = roomAt(sinT[index])
    }
    const bands = new Float32Array(BANDS), energy = new Float32Array(BANDS), soft = new Float32Array(BANDS)
    const tracker = new PulseBeatTracker(BANDS)

    // Geometry is measured only on resize; the hot loop reads these numbers.
    let cssW = 0, cssH = 0, dpr = 1, cx = 0, cy = 0, half = 0, corner = 0
    const baseR = new Float32Array(POINTS)
    const rBody = new Float32Array(POINTS), rOuter = new Float32Array(POINTS), rCore = new Float32Array(POINTS), rRing = new Float32Array(POINTS)
    let gradA: CanvasGradient | null = null, gradB: CanvasGradient | null = null, gradC: CanvasGradient | null = null
    let spriteHot: HTMLCanvasElement | null = null, spriteA: HTMLCanvasElement | null = null, spriteB: HTMLCanvasElement | null = null
    let cloudA: HTMLCanvasElement | null = null, cloudB: HTMLCanvasElement | null = null

    const makeGlow = (color: RGB, core: number) => {
      const side = 48
      const sprite = document.createElement('canvas')
      sprite.width = side; sprite.height = side
      const sctx = sprite.getContext('2d')
      if (!sctx) return null
      const glow = sctx.createRadialGradient(side / 2, side / 2, 0, side / 2, side / 2, side / 2)
      glow.addColorStop(0, ink(mix(color, WHITE, core), 1))
      glow.addColorStop(.22, ink(color, .86))
      glow.addColorStop(.5, ink(color, .3))
      glow.addColorStop(.78, ink(color, .06))
      glow.addColorStop(1, ink(color, 0))
      sctx.fillStyle = glow
      sctx.fillRect(0, 0, side, side)
      return sprite
    }
    const makeCloud = (color: RGB) => {
      const side = 96
      const sprite = document.createElement('canvas')
      sprite.width = side; sprite.height = side
      const sctx = sprite.getContext('2d')
      if (!sctx) return null
      const glow = sctx.createRadialGradient(side / 2, side / 2, 0, side / 2, side / 2, side / 2)
      glow.addColorStop(0, ink(color, .5))
      glow.addColorStop(.3, ink(mix(color, WHITE, .1), .3))
      glow.addColorStop(.62, ink(color, .1))
      glow.addColorStop(1, ink(color, 0))
      sctx.fillStyle = glow
      sctx.fillRect(0, 0, side, side)
      return sprite
    }
    const buildSprites = () => {
      spriteHot = makeGlow(mix(colB, WHITE, .35), .72)
      spriteA = makeGlow(colA, .5)
      spriteB = makeGlow(colB, .5)
      cloudA = makeCloud(colA)
      cloudB = makeCloud(colB)
    }
    buildSprites()
    node.dataset.tones = 'palette'

    // Soft clouds: orbit angle offsets, angular speeds, relative size and weight.
    const CLOUD_AT = [.5, 2.45, 4.6], CLOUD_SPIN = [.19, -.15, .11], CLOUD_SIZE = [1.05, .95, .8], CLOUD_WEIGHT = [1, .9, .8]

    // Ambient motes drifting between the ribbons; a fixed seed keeps their
    // constellation identical on every launch.
    const mAngle = new Float32Array(MOTES), mSpeed = new Float32Array(MOTES), mDepth = new Float32Array(MOTES)
    const mPhase = new Float32Array(MOTES), mSize = new Float32Array(MOTES), mTint = new Uint8Array(MOTES)
    // Sparks burst out of the cover edge on every beat.
    const eAngle = new Float32Array(EMBERS), eStart = new Float32Array(EMBERS), eTravel = new Float32Array(EMBERS)
    const eTtl = new Float32Array(EMBERS), eLife = new Float32Array(EMBERS), eSpin = new Float32Array(EMBERS)
    const eSize = new Float32Array(EMBERS), eTint = new Uint8Array(EMBERS)
    let seed = 0x2545f491
    const rand = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296 }
    for (let index = 0; index < MOTES; index++) {
      mAngle[index] = (index + .3 + rand() * .55) / MOTES * TAU
      mSpeed[index] = (.05 + rand() * .13) * (index % 2 === 0 ? 1 : -1)
      mDepth[index] = .05 + rand() * .15
      mPhase[index] = rand() * TAU
      mSize[index] = .06 + rand() * .06
      mTint[index] = index % 3 === 0 ? 1 : 0
    }
    // Beat ripples: age runs 0 → 1, strength is the onset weight.
    const ripAge = new Float32Array(RIPPLES), ripPower = new Float32Array(RIPPLES)
    for (let index = 0; index < RIPPLES; index++) ripAge[index] = 2
    let ripNext = 0

    // Motion state
    let frame = 0, running = false, last = 0, lastPaint = 0, lastSample = 0
    let phase = 0, beat = 0, level = 0, live = false, lastLive = -Infinity

    const rebuildGradients = () => {
      const span = Math.max(half * 1.6, 1)
      const first = ctx.createLinearGradient(cx - span, cy - span, cx + span, cy + span)
      first.addColorStop(0, ink(mix(colA, WHITE, .14), 1))
      first.addColorStop(.5, ink(mix(colB, colA, .18), 1))
      first.addColorStop(1, ink(mix(colA, colB, .2), 1))
      gradA = first
      const second = ctx.createLinearGradient(cx - span, cy + span, cx + span, cy - span)
      second.addColorStop(0, ink(mix(colB, colA, .25), 1))
      second.addColorStop(.5, ink(mix(colA, WHITE, .16), 1))
      second.addColorStop(1, ink(mix(colB, WHITE, .12), 1))
      gradB = second
      const third = ctx.createLinearGradient(cx - span * .5, cy + span, cx + span, cy - span)
      third.addColorStop(0, ink(mix(colB, WHITE, .2), 1))
      third.addColorStop(.5, ink(mix(colA, WHITE, .38), 1))
      third.addColorStop(1, ink(mix(colB, WHITE, .28), 1))
      gradC = third
    }

    // The spectrum is mirrored around the cover: bass blooms at the bottom,
    // airy highs meet at the top and both sides breathe as one silhouette.
    // A cosine easing removes the crease a linear mirror would leave at the
    // top and bottom centres, so the halo always reads as a smooth lobe.
    const energyAt = (wrapped: number) => {
      const w = wrapped - Math.floor(wrapped)
      const u = .5 + .5 * Math.cos(TAU * w)
      const pos = u * (BANDS - 1)
      const from = pos | 0
      const to = from + 1 < BANDS ? from + 1 : BANDS - 1
      const f = pos - from
      return soft[from] * (1 - f) + soft[to] * f
    }

    // Smooth closed contour through the per-point radii (midpoint quadratics).
    const trace = (radius: Float32Array) => {
      const lastIndex = POINTS - 1
      let px = cx + cosT[lastIndex] * radius[lastIndex], py = cy + sinT[lastIndex] * radius[lastIndex]
      let x = cx + cosT[0] * radius[0], y = cy + sinT[0] * radius[0]
      ctx.beginPath()
      ctx.moveTo((px + x) / 2, (py + y) / 2)
      for (let index = 0; index < POINTS; index++) {
        const next = index + 1 < POINTS ? index + 1 : 0
        const nx = cx + cosT[next] * radius[next], ny = cy + sinT[next] * radius[next]
        ctx.quadraticCurveTo(x, y, (x + nx) / 2, (y + ny) / 2)
        x = nx; y = ny
      }
      ctx.closePath()
    }

    const draw = () => {
      if (cssW <= 0 || half <= 0) return
      const lightA = gradA, lightB = gradB, lightC = gradC
      if (!lightA || !lightB || !lightC) return
      // Clear the whole backing store in device pixels: with a fractional DPR
      // a CSS-sized clearRect can leave a half-pixel sliver that additive
      // layers would keep piling light onto.
      ctx.setTransform(1, 0, 0, 1, 0, 0)
      ctx.globalCompositeOperation = 'source-over'
      ctx.globalAlpha = 1
      ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height)
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      ctx.globalCompositeOperation = 'lighter'
      ctx.lineJoin = 'round'
      ctx.lineCap = 'round'

      // A soft three-tap pass over the bands: organic lobes instead of noisy spikes.
      for (let index = 0; index < BANDS; index++) {
        const before = index === 0 ? BANDS - 1 : index - 1
        const after = index === BANDS - 1 ? 0 : index + 1
        soft[index] = (energy[before] + energy[index] * 2 + energy[after]) * .25
      }

      let bass = 0
      for (let index = 0; index < 6; index++) bass += energy[index]
      bass /= 6

      const pulse = Math.min(1, beat)
      const liveLight = Math.min(1, level * 1.6)
      const bright = .62 + .38 * liveLight
      const swell = half * pulse * .055
      const breath = .40 + .60 * Math.min(1, level * 1.3)

      // 1. Bloom — soft clouds of the cover's own colour circling the icon.
      for (let index = 0; index < 3; index++) {
        const angle = phase * CLOUD_SPIN[index] + CLOUD_AT[index]
        const c = Math.cos(angle), s = Math.sin(angle)
        const reach = contourRadius(c, s, half, corner) + half * .10
        const sprite = index === 2 ? cloudB : cloudA
        if (!sprite) continue
        const size = half * CLOUD_SIZE[index] * (1.8 + .5 * level + .4 * pulse)
        ctx.globalAlpha = Math.min(1, (.13 + .18 * level + .16 * pulse) * CLOUD_WEIGHT[index])
        ctx.drawImage(sprite, cx + c * reach - size / 2, cy + s * reach - size / 2, size, size)
      }
      // 1b. Sub bloom — the bottom edge breathes with the bass.
      const subSprite = cloudB || cloudA
      if (subSprite) {
        const size = half * (1.9 + .7 * bass + .5 * pulse)
        ctx.globalAlpha = Math.min(1, .06 + .3 * bass + .22 * pulse)
        ctx.drawImage(subSprite, cx - size / 2, cy + half * .82 - size / 2, size, size)
      }

      // 2. Beat ripples — an organic ring of air leaves the cover on every kick.
      for (let k = 0; k < RIPPLES; k++) {
        const age = ripAge[k]
        if (age >= 1) continue
        const ease = 1 - Math.pow(1 - age, 3)
        const fade = ripPower[k] * Math.pow(1 - age, 2)
        const grow = 1 + ease * .30
        for (let index = 0; index < POINTS; index++) {
          const t = index / POINTS
          rRing[index] = baseR[index] * grow + half * (.03 + .05 * ease) + half * ease * .04 * Math.sin(TAU * 3 * t + age * 6 + k * 1.7)
        }
        trace(rRing)
        ctx.strokeStyle = lightC
        ctx.globalAlpha = .055 * fade
        ctx.lineWidth = Math.max(3, half * .11 * (1 - age * .35))
        ctx.stroke()
        ctx.globalAlpha = .30 * fade
        ctx.lineWidth = Math.max(.8, half * .011 * (1 - age * .5))
        ctx.stroke()
      }

      // 3. Liquid body — свет, который выливается из-под обложки.
      const turnA = phase * .016, turnB = -phase * .021
      const w2 = phase * .42, w3 = -phase * .58, w4 = phase * .50, w5 = -phase * .36
      for (let index = 0; index < POINTS; index++) {
        const t = index / POINTS
        const rt = room[index]
        const lobeA = energyAt(t + turnA)
        const lobeB = energyAt(t + turnB)
        const h1 = .48 * Math.sin(TAU * 2 * t + w2) + .30 * Math.sin(TAU * 3 * t + w3 + .8) + .18 * Math.sin(TAU * 4 * t + w4 + 2.1) + .10 * Math.sin(TAU * 5 * t + w5)
        const h2 = .44 * Math.sin(TAU * 2 * t - w2 * .8 + 1.4) + .32 * Math.sin(TAU * 3 * t - w3 * 1.1 + .3) + .18 * Math.sin(TAU * 4 * t - w4 * .9 + 3.1)
        rBody[index] = baseR[index] + half * rt * (.045 + .155 * lobeA + .115 * h1 * breath + .05 * pulse) + swell
        rOuter[index] = baseR[index] + half * rt * (.075 + .175 * lobeB + .13 * h2 * breath + .065 * pulse) + swell * 1.25
        rCore[index] = baseR[index] + (rBody[index] - baseR[index]) * .50
      }

      // Outer veil of light: wide, dim, feather edge.
      trace(rOuter)
      ctx.fillStyle = lightB
      ctx.globalAlpha = (.042 + .045 * pulse) * bright
      ctx.fill()
      ctx.globalAlpha = (.024 + .028 * pulse) * bright
      ctx.lineWidth = Math.max(3, half * .16)
      ctx.stroke()

      // Body: the living liquid that hugs the cover.
      trace(rBody)
      ctx.fillStyle = lightA
      ctx.globalAlpha = (.066 + .062 * pulse) * bright
      ctx.fill()

      // Core: denser light right beside the cover.
      trace(rCore)
      ctx.fillStyle = lightC
      ctx.globalAlpha = (.075 + .07 * pulse) * bright
      ctx.fill()

      // Liquid skin: one crisp glint over a softer warm pass.
      trace(rBody)
      ctx.strokeStyle = lightC
      ctx.globalAlpha = (.20 + .22 * pulse) * bright
      ctx.lineWidth = Math.max(.9, half * .010)
      ctx.stroke()
      ctx.globalAlpha = (.075 + .075 * pulse) * bright
      ctx.lineWidth = Math.max(2, half * .045)
      ctx.stroke()

      // 4. Aurora silk — ленты северного сияния скользят вдоль света.
      const radiusAt = (angle: number) => {
        const c = Math.cos(angle), s = Math.sin(angle)
        let w = (angle + Math.PI / 2) / TAU
        w -= Math.floor(w)
        const rt = .72 + .28 * (.5 + .5 * s)
        const lobe = energyAt(w + turnA)
        const h1 = .48 * Math.sin(TAU * 2 * w + w2) + .30 * Math.sin(TAU * 3 * w + w3 + .8) + .18 * Math.sin(TAU * 4 * w + w4 + 2.1) + .10 * Math.sin(TAU * 5 * w + w5)
        return contourRadius(c, s, half, corner) + half * rt * (.045 + .155 * lobe + .115 * h1 * breath + .05 * pulse) + swell
      }
      const silk = (center: number, span: number, lift: number, thickness: number, color: RGB, strength: number, sprite: HTMLCanvasElement | null) => {
        const head = center
        const tail = head - span
        const headRadius = radiusAt(head) + half * lift
        const tailRadius = radiusAt(tail) + half * lift
        const hx = cx + Math.cos(head) * headRadius, hy = cy + Math.sin(head) * headRadius
        const tx = cx + Math.cos(tail) * tailRadius, ty = cy + Math.sin(tail) * tailRadius
        const trail = ctx.createLinearGradient(tx, ty, hx, hy)
        trail.addColorStop(0, ink(color, 0))
        trail.addColorStop(.45, ink(color, .12))
        trail.addColorStop(.78, ink(color, .55))
        trail.addColorStop(1, ink(mix(color, WHITE, .5), 1))
        ctx.beginPath()
        for (let pass = 0; pass < 2; pass++) {
          for (let step = 0; step <= SILK_STEPS; step++) {
            const u = pass === 0 ? step / SILK_STEPS : 1 - step / SILK_STEPS
            const angle = tail + span * u
            const travel = half * (.045 * Math.sin(TAU * 1.4 * u + phase * 1.2 + center) + .02 * Math.sin(TAU * 3.1 * u - phase * .8))
            const edge = radiusAt(angle) + half * lift + travel
            const taper = Math.pow(Math.sin(Math.PI * Math.pow(u, 2.1)), .85)
            const width = thickness * taper * (1 + pulse * .55)
            const radius = pass === 0 ? edge + width : edge - width
            const px = cx + Math.cos(angle) * radius, py = cy + Math.sin(angle) * radius
            if (pass === 0 && step === 0) ctx.moveTo(px, py)
            else ctx.lineTo(px, py)
          }
        }
        ctx.closePath()
        ctx.fillStyle = trail
        ctx.globalAlpha = strength * (.72 + .28 * pulse)
        ctx.fill()
        if (sprite) {
          const size = Math.max(5, half * .2 * (1 + pulse * .5))
          ctx.globalAlpha = Math.min(1, strength * (.30 + .3 * pulse + .18 * level))
          ctx.drawImage(sprite, hx - size / 2, hy - size / 2, size, size)
        }
      }
      silk(phase * .34 + .65, 1.75, .026, half * .030, mix(colB, WHITE, .25), .9, spriteHot)
      silk(-phase * .27 + 2.65, 1.45, .052, half * .022, mix(colA, WHITE, .22), .8, spriteA)
      silk(phase * .21 + 4.5, 1.15, .010, half * .018, mix(colB, colA, .45), .65, spriteB)

      // 5. Ambient motes — slow fireflies between the ribbons.
      const dust = .25 + .5 * level + .35 * pulse
      for (let index = 0; index < MOTES; index++) {
        const angle = mAngle[index] + phase * mSpeed[index]
        const c = Math.cos(angle), s = Math.sin(angle)
        let w = (angle + Math.PI / 2) / TAU
        w -= Math.floor(w)
        const radius = contourRadius(c, s, half, corner) + half * roomAt(s) * (.11 + mDepth[index] + .12 * energyAt(w + turnB)) + swell * .9
        const twinkle = .45 + .55 * (.5 + .5 * Math.sin(phase * 1.4 + mPhase[index]))
        const size = Math.max(3, mSize[index] * half * (1 + .55 * pulse))
        const sprite = mTint[index] ? spriteB : spriteA
        if (!sprite) continue
        ctx.globalAlpha = Math.min(1, (.16 + twinkle * .5) * dust)
        ctx.drawImage(sprite, cx + c * radius - size / 2, cy + s * radius - size / 2, size, size)
      }

      // 6. Sparks — burst out of the cover edge on every measured beat.
      for (let index = 0; index < EMBERS; index++) {
        const life = eLife[index]
        if (life <= 0) continue
        const u = 1 - life / eTtl[index]
        const angle = eAngle[index] + eSpin[index] * u
        const travel = half * eTravel[index] * (1 - Math.pow(1 - u, 2.2))
        const radius = eStart[index] + travel
        const fade = Math.pow(1 - u, 1.5) * Math.min(1, u * 9)
        const size = Math.max(2.5, eSize[index] * half * (1 - u * .45))
        const sprite = eTint[index] === 0 ? spriteHot : eTint[index] === 1 ? spriteA : spriteB
        if (!sprite) continue
        ctx.globalAlpha = Math.min(1, fade * (.7 + .3 * pulse))
        ctx.drawImage(sprite, cx + Math.cos(angle) * radius - size / 2, cy + Math.sin(angle) * radius - size / 2, size, size)
      }

      ctx.globalAlpha = 1
      ctx.globalCompositeOperation = 'source-over'
    }

    // Palette from the real artwork: the aura is painted with the colours the
    // listener actually sees on the cover. Generated covers already use the
    // title palette; photos and real album art bring their own two tones.
    const paletteFromImage = (source: CanvasImageSource): [RGB, RGB] | null => {
      try {
        const side = 28
        const probe = document.createElement('canvas')
        probe.width = side; probe.height = side
        const pctx = probe.getContext('2d', { willReadFrequently: true })
        if (!pctx) return null
        pctx.drawImage(source, 0, 0, side, side)
        const data = pctx.getImageData(0, 0, side, side).data
        const weight = new Float32Array(12), sumR = new Float32Array(12), sumG = new Float32Array(12), sumB = new Float32Array(12)
        for (let index = 0; index < data.length; index += 4) {
          const r = data[index], g = data[index + 1], b = data[index + 2]
          const max = Math.max(r, g, b), min = Math.min(r, g, b)
          const light = (max + min) / 510
          const delta = max - min
          if (delta < 18 || light < .10 || light > .92) continue
          const sat = delta / (max + min > 255 ? 510 - max - min : max + min)
          let hue = 0
          if (max === r) hue = ((g - b) / delta + (g < b ? 6 : 0)) * 60
          else if (max === g) hue = ((b - r) / delta + 2) * 60
          else hue = ((r - g) / delta + 4) * 60
          const bin = Math.min(11, Math.max(0, Math.floor(hue / 30)))
          const w = sat * (.3 + light) * (.35 + max / 255)
          weight[bin] += w; sumR[bin] += r * w; sumG[bin] += g * w; sumB[bin] += b * w
        }
        let first = 0
        for (let bin = 1; bin < 12; bin++) if (weight[bin] > weight[first]) first = bin
        if (weight[first] < 1) return null
        let second = first
        for (let bin = 0; bin < 12; bin++) {
          const gap = Math.min(Math.abs(bin - first), 12 - Math.abs(bin - first))
          if (gap >= 2 && weight[bin] > weight[second] && weight[bin] > weight[first] * .18) second = bin
        }
        const pick = (bin: number): RGB => [sumR[bin] / weight[bin], sumG[bin] / weight[bin], sumB[bin] / weight[bin]]
        const lift = (color: RGB): RGB => mix(color, WHITE, .14)
        return [lift(pick(first)), second === first ? lift(mix(pick(first), WHITE, .25)) : lift(pick(second))]
      } catch { return null }
    }

    let sampledArtwork = ''
    const watchArtwork = () => {
      const host = node.closest<HTMLElement>('.scene-art-wrap, .mini-art-wrap, .widget-cover') || node.parentElement
      const image = host ? host.querySelector<HTMLImageElement>('img') : null
      if (!image || !artwork) return
      const apply = () => {
        if (sampledArtwork === artwork) return
        const tones = paletteFromImage(image)
        if (tones) {
          sampledArtwork = artwork
          colA = vivid(tones[0], 1.32); colB = vivid(tones[1], 1.32)
          buildSprites(); rebuildGradients(); draw()
          node.dataset.tones = 'artwork'
          return
        }
        if (sampledArtwork === 'tried:' + artwork) return
        sampledArtwork = 'tried:' + artwork
        // Cross-origin artwork taints the probe canvas; retry once through CORS.
        const cors = new Image()
        cors.crossOrigin = 'anonymous'
        cors.onload = () => {
          if (sampledArtwork !== 'tried:' + artwork) return
          const fromCors = paletteFromImage(cors)
          if (!fromCors) return
          sampledArtwork = artwork
          colA = vivid(fromCors[0], 1.32); colB = vivid(fromCors[1], 1.32)
          buildSprites(); rebuildGradients(); draw()
          node.dataset.tones = 'artwork'
        }
        cors.src = image.currentSrc || image.src
      }
      if (image.complete && image.naturalWidth > 0) apply()
      else image.addEventListener('load', apply, { once: true })
    }

    const measure = () => {
      const host = node.closest<HTMLElement>('.scene-art-wrap, .mini-art-wrap, .widget-cover') || node.parentElement
      const art = host ? host.querySelector<HTMLElement>('.scene-art, .mini-art, .widget-art') : null
      const width = node.clientWidth, height = node.clientHeight
      if (!art || width <= 0 || height <= 0) return
      const ratio = Math.min(window.devicePixelRatio || 1, phone ? 1.5 : 2)
      const pixelW = Math.max(1, Math.round(width * ratio)), pixelH = Math.max(1, Math.round(height * ratio))
      if (node.width !== pixelW || node.height !== pixelH) { node.width = pixelW; node.height = pixelH }
      cssW = width; cssH = height; dpr = ratio
      // The canvas is centred on the cover's square by CSS and the cover is
      // centred inside it by the grid, so the layout centre is transform-proof:
      // a panel or hover animation can never shift the halo off the artwork.
      cx = width / 2
      cy = height / 2
      half = Math.max(8, art.clientWidth / 2)
      const raw = getComputedStyle(art).borderTopLeftRadius || '0'
      const value = parseFloat(raw) || 0
      corner = Math.max(0, Math.min(half, raw.endsWith('%') ? value / 100 * art.clientWidth : value))
      for (let index = 0; index < POINTS; index++) baseR[index] = contourRadius(cosT[index], sinT[index], half, corner)
      rebuildGradients()
      draw()
    }

    const spawnEmbers = (strength: number) => {
      const count = phone ? 2 : 3
      for (let n = 0; n < count; n++) {
        let slot = -1
        for (let index = 0; index < EMBERS; index++) if (eLife[index] <= 0) { slot = index; break }
        if (slot < 0) {
          let oldest = Infinity
          for (let index = 0; index < EMBERS; index++) if (eLife[index] < oldest) { oldest = eLife[index]; slot = index }
        }
        const angle = rand() * TAU
        const c = Math.cos(angle), s = Math.sin(angle)
        eAngle[slot] = angle
        eStart[slot] = contourRadius(c, s, half, corner) + half * .05
        eTravel[slot] = .14 + rand() * .26 * (.7 + .3 * strength)
        eTtl[slot] = .62 + rand() * .5
        eLife[slot] = eTtl[slot]
        eSpin[slot] = (rand() - .5) * .55
        eSize[slot] = .055 + rand() * .05
        eTint[slot] = (rand() * 3) | 0
      }
    }

    const onBeat = (strength: number) => {
      beat = Math.max(beat, strength)
      ripAge[ripNext] = 0
      ripPower[ripNext] = .55 + .45 * strength
      ripNext = (ripNext + 1) % RIPPLES
      spawnEmbers(strength)
    }

    let reduceTimer: ReturnType<typeof setTimeout> | null = null
    const stop = () => {
      if (frame) cancelAnimationFrame(frame)
      if (reduceTimer) clearTimeout(reduceTimer)
      frame = 0; reduceTimer = null; running = false
    }
    const rest = () => {
      // Calm resting halo: energies are already decayed, only the statics remain.
      energy.fill(0); beat = 0; level = 0
      for (let index = 0; index < RIPPLES; index++) ripAge[index] = 2
      for (let index = 0; index < EMBERS; index++) eLife[index] = 0
      draw()
    }
    // While the listener asked for less motion the halo is a still picture.
    // A slow watch lets it wake up as soon as that preference is switched off.
    const watchReduced = () => {
      if (reduceTimer) return
      reduceTimer = setTimeout(() => {
        reduceTimer = null
        if (!node.isConnected) return
        if (!reduced()) { if (playing.current) ensureRunning(); return }
        if (playing.current) watchReduced()
      }, 450)
    }

    const tick = (now: number) => {
      frame = 0
      if (!node.isConnected) { running = false; return }
      if (reduced()) { running = false; rest(); if (playing.current) watchReduced(); return }
      if (now - lastPaint < budget) { frame = requestAnimationFrame(tick); return }
      const dt = Math.min(.08, Math.max(0, (now - last) / 1000))
      last = now; lastPaint = now

      if (now - lastSample >= 30) {
        lastSample = now
        let raw: number[] | null = null
        try { raw = spectrum.current?.() || null } catch { raw = null }
        normalizeSpectrum(raw, BANDS, bands)
        let audible = false
        for (let index = 0; index < BANDS; index++) if (bands[index] > .004) { audible = true; break }
        if (audible && playing.current) {
          lastLive = now
          live = true
          const moment = tracker.sample(now, bands, true)
          if (moment.pulse > 0) onBeat(moment.pulse)
        } else {
          tracker.sample(now, bands, false)
          if (now - lastLive > 450) live = false
        }
      }

      const sounding = live && playing.current
      let lowSum = 0, midSum = 0, highSum = 0, peak = 0
      for (let index = 0; index < BANDS; index++) {
        const goal = sounding ? bands[index] : 0
        const tau = goal > energy[index] ? .04 : .16
        energy[index] += (goal - energy[index]) * (1 - Math.exp(-dt / tau))
        if (energy[index] < .0004) energy[index] = 0
        const value = energy[index]
        if (value > peak) peak = value
        if (index < 6) lowSum += value
        else if (index < 14) midSum += value
        else highSum += value
      }
      level = Math.min(1, (lowSum / 6) * .5 + (midSum / 8) * .3 + (highSum / 10) * .2)
      beat *= Math.exp(-dt / .24)
      if (beat < .002) beat = 0
      if (playing.current) phase += dt * (.85 + .45 * level)
      let transients = 0
      for (let k = 0; k < RIPPLES; k++) if (ripAge[k] < 1) { ripAge[k] += dt / .95; transients += 1 }
      for (let index = 0; index < EMBERS; index++) if (eLife[index] > 0) { eLife[index] -= dt; if (eLife[index] < 0) eLife[index] = 0; transients += 1 }
      draw()

      // A paused scene settles to its resting halo and parks the loop: nothing
      // wakes the compositor until playback or a resize asks for a new frame.
      if (!playing.current && peak < .0005 && beat === 0 && transients === 0) {
        running = false
        rest()
        return
      }
      frame = requestAnimationFrame(tick)
    }

    const ensureRunning = () => {
      if (!node.isConnected) return
      if (reduced()) { rest(); if (playing.current) watchReduced(); return }
      if (running) return
      running = true
      last = performance.now(); lastPaint = 0
      frame = requestAnimationFrame(tick)
    }
    wake.current = ensureRunning

    measure()
    watchArtwork()
    if (playing.current || active) ensureRunning()

    const observer = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(() => measure()) : null
    observer?.observe(node)
    if (node.parentElement) observer?.observe(node.parentElement)
    const cover = node.closest<HTMLElement>('.scene-art-wrap, .mini-art-wrap, .widget-cover')?.querySelector<HTMLElement>('.scene-art, .mini-art, .widget-art')
    if (cover) observer?.observe(cover)
    const onReduce = () => { if (reduced()) { stop(); rest(); if (playing.current) watchReduced() } else if (playing.current) ensureRunning() }
    if (reduceQuery) { if ('addEventListener' in reduceQuery) reduceQuery.addEventListener('change', onReduce); else (reduceQuery as MediaQueryList & { addListener?: (cb: () => void) => void }).addListener?.(onReduce) }

    return () => {
      stop()
      wake.current = () => {}
      observer?.disconnect()
      if (reduceQuery) { if ('removeEventListener' in reduceQuery) reduceQuery.removeEventListener('change', onReduce); else (reduceQuery as MediaQueryList & { removeListener?: (cb: () => void) => void }).removeListener?.(onReduce) }
      ctx.setTransform(1, 0, 0, 1, 0, 0)
      ctx.globalCompositeOperation = 'source-over'
      ctx.clearRect(0, 0, node.width, node.height)
    }
  }, [toneA, toneB, artwork])

  return <canvas ref={canvas} className={'scene-aura-canvas ' + className} aria-hidden="true" />
}


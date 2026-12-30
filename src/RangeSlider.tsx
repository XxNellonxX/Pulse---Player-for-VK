import { useEffect, useRef, type CSSProperties } from 'react'

export type RangeSliderProps = {
  value: number
  min: number
  max: number
  step: number
  label: string
  formatText?: (value: number) => string
  fillVar?: string
  fillPercent?: (value: number) => string
  className?: string
  style?: CSSProperties
  disabled?: boolean
  onInput?: (value: number) => void
  onCommit?: (value: number) => void
  onCancel?: (value: number) => void
  onStart?: () => void
  onEnd?: () => void
}

const NAVIGATION_KEYS = /^(ArrowUp|ArrowDown|ArrowLeft|ArrowRight|Home|End|PageUp|PageDown)$/

function snap(value: number, min: number, max: number, step: number) {
  const bounded = Math.min(max, Math.max(min, Number.isFinite(value) ? value : min))
  const stepped = step > 0 ? min + Math.round((bounded - min) / step) * step : bounded
  return Number(Math.min(max, Math.max(min, stepped)).toFixed(6))
}

/**
 * Native range input with gesture-scoped ownership. React updates the DOM while
 * idle; during a drag or key repeat the browser owns the thumb and React never
 * writes a stale value back into it. Audible previews are coalesced to one per
 * animation frame, while persistence happens once the gesture ends.
 */
export function RangeSlider({
  value, min, max, step, label, formatText, fillVar = '--range-fill', fillPercent,
  className, style, disabled, onInput, onCommit, onCancel, onStart, onEnd,
}: RangeSliderProps) {
  const input = useRef<HTMLInputElement>(null)
  const active = useRef(false)
  const suppressPointer = useRef(false)
  const pointerId = useRef<number | null>(null)
  const original = useRef(value)
  const latest = useRef(value)
  const dirty = useRef(false)
  const previewed = useRef<number | null>(null)
  const frame = useRef(0)
  const detachWindow = useRef<(() => void) | null>(null)
  const callbacks = useRef({ onInput, onCommit, onCancel, onStart, onEnd })
  const formatters = useRef({ formatText, fillPercent })
  callbacks.current = { onInput, onCommit, onCancel, onStart, onEnd }
  formatters.current = { formatText, fillPercent }

  const paint = (next: number) => {
    const element = input.current
    if (!element) return
    const fill = formatters.current.fillPercent ?? ((current: number) => `${(current - min) / (max - min) * 100}%`)
    const spoken = formatters.current.formatText ?? ((current: number) => String(current))
    element.style.setProperty(fillVar, fill(next))
    element.setAttribute('aria-valuetext', spoken(next))
  }

  const clearFrame = () => {
    if (!frame.current) return
    cancelAnimationFrame(frame.current)
    frame.current = 0
  }

  const releaseWindow = () => {
    detachWindow.current?.()
    detachWindow.current = null
  }

  const finish = (commit: boolean, keepPointerSuppressed = false) => {
    if (!active.current) return
    active.current = false
    clearFrame()
    const next = latest.current
    const changed = dirty.current
    const previewChanged = previewed.current !== null && previewed.current !== next
    dirty.current = false
    previewed.current = null
    if (commit) {
      pointerId.current = null
      suppressPointer.current = false
      releaseWindow()
      if (changed || previewChanged) callbacks.current.onCommit?.(next)
      callbacks.current.onEnd?.()
      return
    }
    const restored = original.current
    latest.current = restored
    const element = input.current
    if (element) element.value = String(restored)
    paint(restored)
    if (keepPointerSuppressed && pointerId.current !== null) suppressPointer.current = true
    else { pointerId.current = null; suppressPointer.current = false; releaseWindow() }
    callbacks.current.onCancel?.(restored)
    callbacks.current.onEnd?.()
  }

  const begin = () => {
    if (active.current) return
    const element = input.current
    if (!element) return
    active.current = true
    original.current = latest.current = snap(Number(element.value), min, max, step)
    dirty.current = false
    previewed.current = null
    callbacks.current.onStart?.()
  }

  const accept = (raw: number) => {
    if (suppressPointer.current) {
      const element = input.current
      if (element) element.value = String(original.current)
      paint(original.current)
      return
    }
    const next = snap(raw, min, max, step)
    const element = input.current
    if (!active.current) {
      latest.current = next
      dirty.current = false
      if (element) element.value = String(next)
      paint(next)
      callbacks.current.onInput?.(next)
      callbacks.current.onCommit?.(next)
      return
    }
    latest.current = next
    dirty.current = next !== original.current
    paint(next)
    if (!frame.current) {
      frame.current = requestAnimationFrame(() => {
        frame.current = 0
        if (active.current) {
          previewed.current = latest.current
          callbacks.current.onInput?.(latest.current)
        }
      })
    }
  }

  useEffect(() => {
    const element = input.current
    if (!element || active.current) return
    const next = snap(value, min, max, step)
    if (Number(element.value) !== next) element.value = String(next)
    original.current = latest.current = next
    dirty.current = false
    paint(next)
  }, [value, min, max, step, fillVar])

  useEffect(() => () => {
    clearFrame()
    releaseWindow()
    if (active.current && (dirty.current || previewed.current !== null && previewed.current !== latest.current)) callbacks.current.onCommit?.(latest.current)
    active.current = false
    suppressPointer.current = false
    pointerId.current = null
  }, [])

  return <input
    ref={input}
    className={className}
    style={{ ...style, [fillVar]: (fillPercent ?? (current => `${(current - min) / (max - min) * 100}%`))(value) } as CSSProperties}
    defaultValue={snap(value, min, max, step)}
    type="range" min={min} max={max} step={step} disabled={disabled}
    aria-label={label}
    onPointerDown={event => {
      if (disabled || event.button !== 0) return
      if (active.current) finish(true)
      if (suppressPointer.current) { suppressPointer.current = false; pointerId.current = null; releaseWindow() }
      begin()
      pointerId.current = event.pointerId
      const id = event.pointerId
      const onPointerEnd = (end: PointerEvent) => {
        if (end.pointerId !== id) return
        if (active.current) finish(end.type === 'pointerup')
        else if (suppressPointer.current) {
          suppressPointer.current = false; pointerId.current = null; releaseWindow()
          const element = input.current
          if (element) element.value = String(original.current)
          paint(original.current)
        }
      }
      const onEscape = (key: KeyboardEvent) => {
        if (key.key !== 'Escape' || (!active.current && !suppressPointer.current)) return
        key.preventDefault(); key.stopPropagation()
        if (active.current) finish(false, true)
      }
      window.addEventListener('pointerup', onPointerEnd, true)
      window.addEventListener('pointercancel', onPointerEnd, true)
      window.addEventListener('keydown', onEscape, true)
      detachWindow.current = () => {
        window.removeEventListener('pointerup', onPointerEnd, true)
        window.removeEventListener('pointercancel', onPointerEnd, true)
        window.removeEventListener('keydown', onEscape, true)
      }
    }}
    onChange={event => accept(Number(event.currentTarget.value))}
    onKeyDown={event => {
      if (event.key === 'Escape' && active.current) {
        event.preventDefault(); finish(false, pointerId.current !== null); return
      }
      if (NAVIGATION_KEYS.test(event.key) && !event.altKey && !event.ctrlKey && !event.metaKey) begin()
    }}
    onKeyUp={event => {
      if (pointerId.current === null && NAVIGATION_KEYS.test(event.key) && !event.altKey && !event.ctrlKey && !event.metaKey) finish(true)
    }}
    onBlur={() => { if (pointerId.current === null) finish(true) }}
  />
}

export type BandSliderProps = Omit<RangeSliderProps, 'fillVar' | 'fillPercent'> & { ariaValueText?: string }

export function BandSlider({ ariaValueText, formatText, ...props }: BandSliderProps) {
  return <RangeSlider {...props} formatText={formatText ?? (() => ariaValueText ?? String(props.value))}
    fillVar="--eq-value" fillPercent={value => `${(value - props.min) / (props.max - props.min) * 100}%`} />
}

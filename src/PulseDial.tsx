import { useEffect, useId, useRef, useState, type CSSProperties } from 'react'
import { RangeSlider } from './RangeSlider'
import { Activity, Moon, RotateCcw, Sparkles } from 'lucide-react'
import { normalizePulseDial, type PulseDial as DialValue } from './recommendations'
import { DIAL_RINGS, PulseDialView } from './PulseDialView'
import './PulseDial.css'

const clamp = (value: number) => Math.round(Math.max(0, Math.min(1, value)) * 100) / 100
type Key = keyof DialValue
type RadialGesture = { id: number; key: Key; angle: number; original: DialValue; pending: number | null; frame: number; detach: () => void }

export function dialTitle(value: DialValue) {
  if (value.energy > .7 && value.dark > .6) return 'Ночь на полной'
  if (value.energy > .68) return 'На разогреве'
  if (value.dark > .66) return 'Глубокий вечер'
  if (value.novelty > .7) return 'В неизвестное'
  if (value.novelty < .22) return 'Только своё'
  return 'Ровный пульс'
}

const sameDial = (a: DialValue, b: DialValue) => a.energy === b.energy && a.dark === b.dark && a.novelty === b.novelty

/** Changes stay local to this ring while dragging and on rapid keyboard input.
 * The profile is published once when the gesture ends, so recomputing a mix
 * cannot move a thumb or overwrite a neighbouring setting mid-drag. */
export function PulseDial({ value, onChange, profileCount, libraryCount, onRandom }: {
  value: DialValue; onChange: (value: DialValue) => void; profileCount: number; libraryCount: number; onRandom: () => void
}) {
  const faceId = 'dial' + useId().replace(/:/g, '')
  const [draft, setDraft] = useState(() => normalizePulseDial(value))
  const [active, setActive] = useState<Key | null>(null)
  const hitArea = useRef<HTMLDivElement>(null)
  const draftRef = useRef(draft)
  const valueRef = useRef(value)
  const changeRef = useRef(onChange)
  const gesture = useRef<RadialGesture | null>(null)
  const rangeGestures = useRef(new Set<Key>())
  const rangeCommitted = useRef(new Set<Key>())
  draftRef.current = draft
  valueRef.current = value
  changeRef.current = onChange

  useEffect(() => {
    if (gesture.current || rangeGestures.current.size) return
    const next = normalizePulseDial(value)
    draftRef.current = next
    setDraft(next)
  }, [value.energy, value.dark, value.novelty])

  useEffect(() => () => {
    const current = gesture.current
    if (!current) return
    cancelAnimationFrame(current.frame)
    current.detach()
    gesture.current = null
    if (!sameDial(draftRef.current, current.original)) changeRef.current(draftRef.current)
  }, [])

  const stage = (next: DialValue) => { draftRef.current = next; setDraft(next) }
  const update = (key: Key, raw: number) => {
    const next = clamp(raw), current = draftRef.current
    if (next !== current[key]) stage({ ...current, [key]: next })
  }
  const publish = (next = draftRef.current) => {
    if (!sameDial(next, valueRef.current)) changeRef.current(next)
  }
  const resyncReleased = () => {
    const latest = normalizePulseDial(valueRef.current)
    // A delayed native load can land while a radial or linear gesture is held.
    // Keep still-active gestures local and adopt the newly loaded values for
    // every released control, including a click that did not move its thumb.
    const merged = { ...latest }
    for (const activeKey of rangeGestures.current) merged[activeKey] = draftRef.current[activeKey]
    if (gesture.current) merged[gesture.current.key] = draftRef.current[gesture.current.key]
    stage(merged)
  }
  const radial = (event: React.PointerEvent<HTMLDivElement>) => {
    const rect = hitArea.current?.getBoundingClientRect()
    if (!rect?.width || !rect.height) return { angle: 0, distance: 999 }
    const x = (event.clientX - rect.left) / rect.width * 200 - 100
    const y = (event.clientY - rect.top) / rect.height * 200 - 100
    const turns = (Math.atan2(y, x) + Math.PI / 2) / (Math.PI * 2)
    return { angle: (turns + 1) % 1, distance: Math.hypot(x, y) }
  }
  const flushRadial = () => {
    const current = gesture.current
    if (!current) return
    if (current.frame) { cancelAnimationFrame(current.frame); current.frame = 0 }
    if (current.pending !== null) { update(current.key, current.pending); current.pending = null }
  }
  const finishRadial = (id: number, commit: boolean) => {
    const current = gesture.current
    if (!current || current.id !== id) return
    flushRadial()
    current.detach()
    gesture.current = null
    setActive(null)
    if (commit) publish()
    else resyncReleased()
  }
  const range = (key: Key) => <RangeSlider
    fillVar="--dial-fill" fillPercent={next => `${next * 100}%`}
    min={0} max={1} step={.01} value={draft[key]}
    label={DIAL_RINGS.find(ring => ring.key === key)!.label}
    formatText={next => `${Math.round(next * 100)} процентов`}
    onStart={() => { rangeGestures.current.add(key); rangeCommitted.current.delete(key) }}
    onInput={next => update(key, next)}
    onCommit={next => { rangeGestures.current.delete(key); rangeCommitted.current.add(key); update(key, next); publish() }}
    onCancel={() => { rangeGestures.current.delete(key); rangeCommitted.current.delete(key); resyncReleased() }}
    onEnd={() => {
      rangeGestures.current.delete(key)
      if (!rangeCommitted.current.has(key)) resyncReleased()
      rangeCommitted.current.delete(key)
    }} />

  return <section className="pulse-dial" aria-labelledby="pulse-dial-title">
    <div className="dial-stage">
      <div className="dial-glow" aria-hidden="true" />
      <div className="dial-face"><PulseDialView id={faceId} value={draft} active={active} /></div>
      <div ref={hitArea} className="dial-hits" onPointerDown={event => {
        if (gesture.current || event.button !== 0) return
        const { angle, distance } = radial(event)
        const ring = [...DIAL_RINGS].sort((a, b) => Math.abs(distance - a.radius) - Math.abs(distance - b.radius))[0]
        if (Math.abs(distance - ring.radius) > 11) return
        event.preventDefault()
        try { event.currentTarget.setPointerCapture?.(event.pointerId) } catch { /* pointer may already be released */ }
        const id = event.pointerId
        const onEscape = (key: KeyboardEvent) => {
          if (key.key !== 'Escape' || gesture.current?.id !== id) return
          key.preventDefault(); key.stopPropagation(); finishRadial(id, false)
        }
        window.addEventListener('keydown', onEscape, true)
        gesture.current = { id, key: ring.key, angle, original: draftRef.current, pending: null, frame: 0, detach: () => window.removeEventListener('keydown', onEscape, true) }
        setActive(ring.key); update(ring.key, angle)
      }} onPointerMove={event => {
        const current = gesture.current
        if (!current || current.id !== event.pointerId) return
        const { angle } = radial(event)
        if (Math.abs(angle - current.angle) < .005) return
        current.angle = angle; current.pending = angle
        if (!current.frame) current.frame = requestAnimationFrame(() => {
          const pending = gesture.current
          if (!pending) return
          pending.frame = 0
          if (pending.pending !== null) { update(pending.key, pending.pending); pending.pending = null }
        })
      }} onPointerUp={event => {
        const current = gesture.current
        if (!current || current.id !== event.pointerId) return
        flushRadial()
        const { angle } = radial(event)
        update(current.key, angle)
        finishRadial(event.pointerId, true)
      }} onPointerCancel={event => finishRadial(event.pointerId, false)}
        onLostPointerCapture={event => finishRadial(event.pointerId, true)}
        onContextMenu={event => event.preventDefault()} />
    </div>
    <div className="dial-controls">
      <div className="dial-heading"><div><p className="eyebrow">СОБРАТЬ ПОД НАСТРОЕНИЕ</p><h2 id="pulse-dial-title">Крути импульс</h2></div><button type="button" className="dial-shuffle" onClick={onRandom} aria-label="Удивить" title="Случайные настройки"><Sparkles size={16} aria-hidden="true" /><span><strong>Удивить</strong><small>Найти новое настроение</small></span><RotateCcw size={14} aria-hidden="true" /></button></div>
      <div className="dial-sliders">{DIAL_RINGS.map(ring => <div key={ring.key} className="dial-slider" style={{ '--dial-color': ring.color } as CSSProperties}>
        <span className="dial-slider-top"><span>{ring.key === 'energy' ? <Activity size={14} aria-hidden="true" /> : ring.key === 'dark' ? <Moon size={14} aria-hidden="true" /> : <Sparkles size={14} aria-hidden="true" />}{ring.label}</span><output>{Math.round(draft[ring.key] * 100)}%</output></span>
        {range(ring.key)}
        <span className="dial-slider-hint"><i>{ring.min}</i><i>{ring.max}</i></span>
      </div>)}</div>
      <p className="dial-footnote">{profileCount ? `Используем измерения ${profileCount} ${profileCount === 1 ? 'трека' : 'треков'}. Жанр и оценки помогают отбору, но не заменяют анализ звука.` : 'Без измерений показываем перемешанную музыку с учётом ваших оценок. Режим «Живой звук» измеряет темп и тембр трека во время прослушивания.'}</p>
    </div>
  </section>
}

import { useEffect, useRef, useState } from 'react'
import { BandSlider } from './RangeSlider'
import { Check, Headphones, Info, RotateCcw, SlidersHorizontal, Volume2 } from 'lucide-react'
import { EQ_FREQUENCIES, EQ_PRESETS, DEFAULT_EQUALIZER, normalizeEqualizer, presetById, type EqualizerPresetId, type EqualizerSettings as EqualizerValue } from './shared/equalizer'
import './EqualizerSettings.css'

type Props = { initial?: EqualizerValue; visualizer?: boolean; onPreview?: (value: EqualizerValue) => void; onChange: (value: EqualizerValue) => void; error?: string }
const frequencyLabel = (frequency: number) => frequency >= 1000 ? `${frequency / 1000}k` : String(frequency)
const frequencyAccessibleLabel = (frequency: number) => frequency >= 1000 ? `${frequency / 1000} килогерц` : `${frequency} герц`
const decibelText = (value: number) => `${value > 0 ? '+' : ''}${value.toFixed(1).replace('.0', '')} дБ`

export function EqualizerSettings({ initial, onPreview, onChange, error }: Props) {
  const [draft, setDraft] = useState(() => normalizeEqualizer(initial))
  const draftRef = useRef(draft)
  const gestureStart = useRef(new Map<string, EqualizerValue>())
  const gestureBaseline = useRef<EqualizerValue | null>(null)
  const gestureCommitted = useRef(false)
  const gestureSettled = useRef(new Set<string>())
  const previewRef = useRef(onPreview)
  useEffect(() => { previewRef.current = onPreview }, [onPreview])
  const changeRef = useRef(onChange)
  previewRef.current = onPreview
  changeRef.current = onChange

  const stage = (next: EqualizerValue) => {
    const normalized = normalizeEqualizer(next)
    draftRef.current = normalized
    setDraft(normalized)
    return normalized
  }
  const preview = (next: EqualizerValue) => { previewRef.current?.(stage(next)) }
  const commit = (next: EqualizerValue) => {
    const normalized = stage(next)
    previewRef.current?.(normalized)
    changeRef.current(normalized)
  }
  const startGesture = (key: string) => {
    if (gestureStart.current.has(key)) return
    if (!gestureStart.current.size) {
      gestureBaseline.current = normalizeEqualizer(draftRef.current)
      gestureCommitted.current = false
    }
    gestureSettled.current.delete(key)
    gestureStart.current.set(key, normalizeEqualizer(draftRef.current))
  }
  const endGesture = (key: string, restorePreset = false) => {
    gestureStart.current.delete(key)
    if (gestureStart.current.size) return
    const baseline = gestureBaseline.current
    gestureBaseline.current = null
    if (!baseline || !restorePreset || gestureCommitted.current) {
      gestureCommitted.current = false
      return
    }
    gestureCommitted.current = false
    const current = draftRef.current
    const restored = current.preamp === baseline.preamp && current.bands.every((band, index) => band === baseline.bands[index])
    if (restored && current.preset !== baseline.preset) preview({ ...current, preset: baseline.preset })
  }
  const cancelBand = (index: number, fallback: number) => {
    const key = `band-${index}`, original = gestureStart.current.get(key), baseline = gestureBaseline.current, committed = gestureCommitted.current
    gestureSettled.current.add(key)
    endGesture(key)
    const current = draftRef.current
    const otherBandActive = [...gestureStart.current.keys()].some(item => item.startsWith('band-'))
    preview({
      ...current,
      preset: otherBandActive || committed ? current.preset : baseline?.preset ?? original?.preset ?? current.preset,
      bands: current.bands.map((band, item) => item === index ? original?.bands[index] ?? fallback : band),
    })
  }
  const cancelPreamp = (fallback: number) => {
    const original = gestureStart.current.get('preamp')?.preamp ?? fallback
    gestureSettled.current.add('preamp')
    endGesture('preamp')
    preview({ ...draftRef.current, preamp: original })
  }
  const update = (patch: Partial<EqualizerValue>) => commit({ ...draftRef.current, ...patch })
  const choose = (id: EqualizerPresetId) => commit({ ...draftRef.current, enabled: true, preset: id, bands: [...presetById(id).bands] })
  const bandValue = (index: number, raw: number) => {
    const current = draftRef.current
    return { ...current, preset: 'custom' as const, bands: current.bands.map((band, item) => item === index ? raw : band) }
  }
  const reset = () => commit({ ...DEFAULT_EQUALIZER, bands: [...DEFAULT_EQUALIZER.bands] })
  const current = draft

  return <section className="settings-section equalizer-settings" aria-label="Эквалайзер">
    <div className="settings-section-heading"><div className="equalizer-heading-row"><div><h2>Эквалайзер</h2><p>Подберите звучание под музыку и наушники.</p></div><button type="button" className={`eq-power ${current.enabled ? 'is-on' : ''}`} aria-label="Эквалайзер" aria-pressed={current.enabled} onClick={() => update({ enabled: !current.enabled })}><span className="eq-power-dot" /><span>{current.enabled ? 'Включён' : 'Выключен'}</span></button></div></div>
    {error && <div className="eq-error" role="alert"><Info size={15} /><span>{error}</span></div>}
    <div className="eq-card eq-presets-card"><div className="eq-card-heading"><div><span className="eq-kicker"><Headphones size={13} /> БЫСТРЫЕ НАСТРОЙКИ</span><h3>Выберите настроение</h3></div><SlidersHorizontal size={20} /></div><div className="eq-presets" role="group" aria-label="Пресеты эквалайзера">{EQ_PRESETS.map(item => <button type="button" key={item.id} className={`eq-preset ${current.preset === item.id ? 'is-selected' : ''}`} aria-pressed={current.preset === item.id} onClick={() => choose(item.id)}><span className={`eq-preset-glyph eq-glyph-${item.id}`} aria-hidden="true">{item.bands.slice(0, 5).map((band, index) => <i key={index} style={{ height: `${Math.max(3, 13 + band * .7)}px` }} />)}</span><span className="eq-preset-copy"><strong>{item.name}</strong><small title={item.description}>{item.description}</small></span>{current.preset === item.id && <Check size={14} className="eq-preset-check" />}</button>)}</div></div>
    <div className={`eq-card eq-curve-card ${current.enabled ? 'is-enabled' : ''}`}>
      <div className="eq-card-heading"><div><span className="eq-kicker"><Volume2 size={13} /> ТОЧНАЯ НАСТРОЙКА</span><h3>Полосы частот <small>Гц</small></h3></div><span className="eq-gain-summary">{current.preset === 'custom' ? 'Своя настройка' : '−12 … +12 дБ'}</span></div>
      <div className="eq-sliders" role="group" aria-label="Полосы эквалайзера">{EQ_FREQUENCIES.map((frequency, index) => <label className="eq-slider" key={frequency}>
        <output>{decibelText(current.bands[index])}</output>
        <BandSlider label={frequencyAccessibleLabel(frequency)} ariaValueText={`${current.bands[index]} децибел`} formatText={value => `${value} децибел`} min={-12} max={12} step={0.5} value={current.bands[index]}
          onStart={() => startGesture(`band-${index}`)}
          onInput={value => preview(bandValue(index, value))}
          onCommit={value => { gestureCommitted.current = true; gestureSettled.current.add(`band-${index}`); endGesture(`band-${index}`); commit(bandValue(index, value)) }}
          onCancel={value => cancelBand(index, value)}
          onEnd={() => { const untouched = !gestureSettled.current.delete(`band-${index}`); endGesture(`band-${index}`, untouched) }} />
        <span className="eq-frequency">{frequencyLabel(frequency)}</span>
      </label>)}</div>
      <div className="eq-preamp"><label><span><strong>Общий уровень</strong><small>До обработки звука</small></span>
        <BandSlider label="Общий уровень до обработки звука" ariaValueText={`${current.preamp} децибел`} formatText={value => `${value} децибел`} min={-12} max={0} step={0.5} value={current.preamp}
          onStart={() => startGesture('preamp')}
          onInput={preamp => preview({ ...draftRef.current, preamp })}
          onCommit={preamp => { gestureCommitted.current = true; gestureSettled.current.add('preamp'); endGesture('preamp'); commit({ ...draftRef.current, preamp }) }}
          onCancel={value => cancelPreamp(value)}
          onEnd={() => { const untouched = !gestureSettled.current.delete('preamp'); endGesture('preamp', untouched) }} />
      </label><output>{decibelText(current.preamp)}</output></div>
      <div className="eq-safety-note"><Info size={15} /><span>Усиление частот может повысить громкость. Если слышны искажения, уменьшите общий уровень.</span></div>
    </div>
    <div className="eq-footer"><button type="button" className="secondary-button" onClick={reset}><RotateCcw size={15} /> Сбросить настройки</button><span className="eq-footnote">Настройки сохраняются между запусками</span></div>
  </section>
}

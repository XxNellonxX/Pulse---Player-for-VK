import { PulseDial } from './PulseDial'
import type { PulseDial as DialValue } from './recommendations'

export type DialControlProps = {
  value: DialValue
  profileCount: number
  libraryCount: number
  onChange: (value: DialValue) => void
}

/** Presentational bridge used by Mixes and Settings. App owns the profile so
 * navigation cannot leave two components with different committed values. */
export function PulseDialControl({ value, profileCount, libraryCount, onChange }: DialControlProps) {
  return <PulseDial value={value} onChange={onChange} profileCount={profileCount} libraryCount={libraryCount} onRandom={() => onChange({
    energy: Math.round(Math.random() * 100) / 100,
    dark: Math.round(Math.random() * 100) / 100,
    novelty: Math.round(Math.random() * 100) / 100,
  })} />
}

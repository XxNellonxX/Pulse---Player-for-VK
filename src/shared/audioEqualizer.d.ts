import type { EqualizerSettings } from './equalizer'
export type EqualizerGraph = {
  apply(value: EqualizerSettings & { visualizer?: boolean }): void
  prepare(): Promise<void>
  resume(): Promise<void>
  destroy(): void
  spectrum(count?: number): number[] | null
  readonly active: boolean
  readonly visualizing: boolean
  readonly connected: boolean
}
declare global {
  var __PULSE_CREATE_EQUALIZER__: (media: HTMLMediaElement, options?: { AudioContext?: typeof AudioContext }) => EqualizerGraph
}

import { describe, expect, it } from 'vitest'
import './audioEqualizer.js'

class SuspendedContext {
  static last: SuspendedContext | null = null
  state: AudioContextState = 'suspended'
  allow = false
  resumeCalls = 0
  private waiters: Array<() => void> = []
  constructor() { SuspendedContext.last = this }
  resume() {
    this.resumeCalls++
    if (this.allow) { this.state = 'running'; for (const resolve of this.waiters.splice(0)) resolve(); return Promise.resolve() }
    return new Promise<void>(resolve => this.waiters.push(resolve))
  }
  close() { return Promise.resolve() }
}

describe('audio equalizer preparation', () => {
  it('retries a context suspended by the browser autoplay policy after a later gesture', async () => {
    const graph = globalThis.__PULSE_CREATE_EQUALIZER__({} as HTMLMediaElement, { AudioContext: SuspendedContext as unknown as typeof AudioContext })
    const beforeGesture = graph.prepare()
    await Promise.resolve()
    expect(SuspendedContext.last?.state).toBe('suspended')
    SuspendedContext.last!.allow = true
    await graph.prepare()
    await beforeGesture
    expect(SuspendedContext.last?.resumeCalls).toBe(2)
    expect(SuspendedContext.last?.state).toBe('running')
    graph.destroy()
  })
})


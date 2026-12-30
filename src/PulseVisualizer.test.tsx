import { afterEach, describe, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { PulseVisualizer } from './PulseVisualizer'

afterEach(() => vi.unstubAllGlobals())

describe('PulseVisualizer', () => {
  it('renders the fixed spectrum geometry for every view without per-frame nodes', () => {
    const bars = renderToStaticMarkup(<PulseVisualizer active variant="bars" count={18} />)
    const ribbon = renderToStaticMarkup(<PulseVisualizer active variant="ribbon" />)
    const rings = renderToStaticMarkup(<PulseVisualizer active variant="rings" />)
    const widget = renderToStaticMarkup(<PulseVisualizer active variant="widget" />)
    expect(bars.match(/data-channel=/g)).toHaveLength(18)
    expect(ribbon.match(/class="spectrum-(?:front|wash|ridge|trace)"/g)).toHaveLength(4)
    expect(rings.match(/data-channel=/g)).toHaveLength(64)
    expect(rings).toContain('class="spectrum-halo"')
    expect(rings).toContain('class="ring-bar"')
    expect(rings).toContain('class="ring-peak"')
    expect(widget.match(/data-channel=/g)).toHaveLength(17)
    expect(widget).toContain('widget-sheen')
  })

  it('uses silence for an inactive visualizer', () => {
    const markup = renderToStaticMarkup(<PulseVisualizer active={false} getSpectrum={() => [1, 1]} />)
    expect(markup).toContain('data-live="false"')
    expect(markup).not.toContain('is-active')
  })
})

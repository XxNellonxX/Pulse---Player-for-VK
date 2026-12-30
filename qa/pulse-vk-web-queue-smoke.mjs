// Production usePlayback hook with a mocked desktop bridge and synthetic VK
// web transport. Verifies only frontend command queueing; it does not claim
// live VK/WebView playback or macOS runtime verification.
import { chromium } from '@playwright/test'
import { rolldown } from 'rolldown'
import { createServer } from 'node:http'
import { resolve } from 'node:path'
import assert from 'node:assert/strict'

const port = Number(process.env.PULSE_QA_PORT || 5298)
const origin = `http://127.0.0.1:${port}`
const virtualEntry = resolve('__pulse_vk_queue_harness.tsx')
const harnessSource = String.raw`
  import React, { useRef, useState } from 'react'
  import { createRoot } from 'react-dom/client'
  import { usePlayback } from './src/usePlayback.ts'

  window.__qa = {
    commands: [], eqStarted: 0, eqFinished: 0, inFlight: 0, maxInFlight: 0,
    gates: [], blockNextEqualizer: false, rejectNextEqualizer: false, eqDelayMs: 12,
    volumeStarted: 0, volumeFinished: 0, volumeInFlight: 0, maxVolumeInFlight: 0,
    volumeGates: [], blockNextVolume: false, volumeDelayMs: 12,
    playGates: [], blockNextPlay: false,
    reset() {
      this.commands.length = 0
      this.eqStarted = 0
      this.eqFinished = 0
      this.maxInFlight = 0
      this.volumeStarted = 0
      this.volumeFinished = 0
      this.volumeInFlight = 0
      this.maxVolumeInFlight = 0
      this.blockNextEqualizer = false
      this.rejectNextEqualizer = false
      this.blockNextVolume = false
      this.blockNextPlay = false
    },
  }
  const equalizer = { enabled: true, preset: 'custom', preamp: 0, bands: Array(10).fill(0) }
  const track = {
    id: 'vk-qa', title: 'Queue QA', artist: 'Pulse', album: '', duration: 180,
    source: 'vk', url: 'vk-web://42/7', addedAt: 1, available: true,
    remote: { ownerId: 42, audioId: 7, inLibrary: true },
  }
  const initial = {
    version: 1, tracks: [track], playlists: [], history: [], queue: ['vk-qa'], queueSource: ['vk-qa'],
    currentTrackId: null, position: 0,
    settings: {
      theme: 'dark', style: 'minimal', accent: '#bdff62', density: 'comfortable', textScale: 1,
      reducedMotion: false, volume: 0.35, repeat: 'off', shuffle: false, closeToTray: false,
      autoplay: false, autoSkip: false, preferSoundCloud: false, preferExplicit: false,
      visualizerEnabled: false, networkBypass: false, equalizer,
    },
  }
  window.desktop = {
    vkWebControl: async command => {
      const entry = {
        command: structuredClone(command), startedAt: performance.now(), finishedAt: 0,
        resultAccepted: true,
      }
      window.__qa.commands.push(entry)
      if (command.operation === 'volume') {
        window.__qa.volumeStarted++
        window.__qa.volumeInFlight++
        window.__qa.maxVolumeInFlight = Math.max(window.__qa.maxVolumeInFlight, window.__qa.volumeInFlight)
        try {
          if (window.__qa.blockNextVolume) {
            window.__qa.blockNextVolume = false
            await new Promise(resolve => window.__qa.volumeGates.push(resolve))
          } else {
            await new Promise(resolve => setTimeout(resolve, window.__qa.volumeDelayMs))
          }
        } finally {
          window.__qa.volumeInFlight--
          entry.finishedAt = performance.now()
          window.__qa.volumeFinished++
        }
        return { accepted: true }
      }
      if (command.operation === 'play') {
        if (window.__qa.blockNextPlay) {
          window.__qa.blockNextPlay = false
          await new Promise(resolve => window.__qa.playGates.push(resolve))
        }
        entry.finishedAt = performance.now()
        return { accepted: true }
      }
      if (command.operation !== 'equalizer') {
        entry.finishedAt = performance.now()
        return { accepted: true }
      }
      window.__qa.eqStarted++
      window.__qa.inFlight++
      window.__qa.maxInFlight = Math.max(window.__qa.maxInFlight, window.__qa.inFlight)
      const reject = window.__qa.rejectNextEqualizer
      window.__qa.rejectNextEqualizer = false
      try {
        if (window.__qa.blockNextEqualizer) {
          window.__qa.blockNextEqualizer = false
          await new Promise(resolve => window.__qa.gates.push(resolve))
        } else {
          await new Promise(resolve => setTimeout(resolve, window.__qa.eqDelayMs))
        }
        if (reject) entry.resultAccepted = false
      } finally {
        window.__qa.inFlight--
        entry.finishedAt = performance.now()
        window.__qa.eqFinished++
      }
      return reject ? { accepted: false, error: 'synthetic equalizer rejection' } : { accepted: true }
    },
    onVkPlayback: () => () => {},
    onCommand: () => () => {},
    onVkUpdate: () => () => {},
  }
  function Harness() {
    const [state, setState] = useState(initial)
    const audioSettings = useRef({ current: { equalizer, visualizer: false } })
    const playback = usePlayback(state, setState, audioSettings)
    window.__state = state
    window.__playback = playback
    return React.createElement('span', { id: 'harness-ready' }, state.currentTrackId || 'idle')
  }
  createRoot(document.getElementById('root')).render(React.createElement(Harness))
`

const eq = index => ({
  enabled: true,
  preset: 'custom',
  preamp: -(index % 12) / 2,
  bands: Array.from({ length: 10 }, (_, band) => -6 + (index % 13) + band / 10),
})
const closeTo = (actual, expected, epsilon, label) => assert.ok(Math.abs(actual - expected) <= epsilon, `${label}: expected ${expected} ± ${epsilon}, got ${actual}`)

const bundle = await rolldown({
  input: virtualEntry,
  platform: 'browser',
  plugins: [{
    name: 'pulse-vk-queue-harness',
    resolveId(id) { if (id === virtualEntry) return virtualEntry },
    load(id) { if (id === virtualEntry) return harnessSource },
  }],
})
const generated = await bundle.generate({ format: 'esm' })
const script = generated.output[0].code
await bundle.close()

const server = createServer((request, response) => {
  if (request.url === '/bundle.js') {
    response.setHeader('Content-Type', 'text/javascript; charset=utf-8')
    response.end(script)
    return
  }
  response.setHeader('Content-Type', 'text/html; charset=utf-8')
  response.end('<!doctype html><html><body><div id="root"></div><script type="module" src="/bundle.js"></script></body></html>')
})
await new Promise(done => server.listen(port, '127.0.0.1', done))

const browser = await chromium.launch({ channel: 'msedge', headless: true })
const page = await browser.newPage()
const pageErrors = []
page.on('pageerror', error => pageErrors.push(error.message))
page.setDefaultTimeout(8000)

try {
  await page.goto(origin)
  await page.waitForFunction(() => Boolean(window.__playback))

  await page.evaluate(() => {
    window.__qa.blockNextEqualizer = true
    window.__playback.playTrack('vk-qa')
  })
  await page.waitForFunction(() => window.__qa.gates.length === 1)
  await page.evaluate(() => window.__playback.applyVolume(.91))
  await page.evaluate(() => window.__qa.gates.shift()())
  await page.waitForFunction(() =>
    window.__playback.sourceLabel === 'VK'
    && window.__qa.commands.some(entry => entry.command.operation === 'play' && entry.finishedAt > 0)
    && window.__qa.inFlight === 0
    && window.__qa.eqFinished === window.__qa.eqStarted)
  const startup = await page.evaluate(() => {
    const play = window.__qa.commands.find(entry => entry.command.operation === 'play')
    const volumes = window.__qa.commands.filter(entry => entry.command.operation === 'volume')
    return { play, lastVolume: volumes.at(-1), volumes }
  })
  closeTo(startup.lastVolume.command.volume, .91, .0001, 'volume changed during VK startup reaches the web player')
  assert.ok(startup.lastVolume.finishedAt <= startup.play.startedAt, 'latest startup volume finishes before the track is started')
  console.log('PASS volume changed during VK startup is applied before play')
  await page.evaluate(() => window.__qa.reset())

  const synchronousVolumes = Array.from({ length: 40 }, (_, index) => .1 + index * .02)
  await page.evaluate(sequence => {
    for (const value of sequence) window.__playback.applyVolume(value)
  }, synchronousVolumes)
  await page.waitForFunction(() => window.__qa.volumeFinished === 1 && window.__qa.volumeInFlight === 0)
  await page.waitForTimeout(30)
  const coalescedVolumes = await page.evaluate(() => window.__qa.commands.filter(entry => entry.command.operation === 'volume'))
  assert.equal(coalescedVolumes.length, 1, 'same-task volume previews coalesce to one command')
  closeTo(coalescedVolumes[0].command.volume, synchronousVolumes.at(-1), .0001, 'final same-task volume wins')
  console.log('PASS synchronous volume previews coalesce to final state')

  await page.evaluate(() => window.__qa.reset())
  const firstVolume = .21, laterVolumes = Array.from({ length: 30 }, (_, index) => .3 + index * .02)
  await page.evaluate(value => { window.__qa.blockNextVolume = true; window.__playback.applyVolume(value) }, firstVolume)
  await page.waitForFunction(() => window.__qa.volumeGates.length === 1)
  await page.evaluate(sequence => { for (const value of sequence) window.__playback.applyVolume(value) }, laterVolumes)
  await page.evaluate(() => window.__qa.volumeGates.shift()())
  await page.waitForFunction(() => window.__qa.volumeFinished === 2 && window.__qa.volumeInFlight === 0)
  await page.waitForTimeout(30)
  const serializedVolumes = await page.evaluate(() => window.__qa.commands.filter(entry => entry.command.operation === 'volume'))
  assert.equal(serializedVolumes.length, 2, 'in-flight volume previews collapse into one follow-up command')
  closeTo(serializedVolumes[0].command.volume, firstVolume, .0001, 'first in-flight volume is preserved')
  closeTo(serializedVolumes[1].command.volume, laterVolumes.at(-1), .0001, 'latest volume wins after in-flight command')
  assert.equal(await page.evaluate(() => window.__qa.maxVolumeInFlight), 1, 'volume commands never overlap')
  assert.ok(serializedVolumes[0].finishedAt <= serializedVolumes[1].startedAt, 'second volume command waits for the first')
  console.log('PASS in-flight volume previews serialize and finish with the latest state')

  await page.evaluate(() => window.__qa.reset())

  const synchronous = Array.from({ length: 40 }, (_, index) => eq(index + 1))
  await page.evaluate(sequence => {
    for (const value of sequence) window.__playback.previewEqualizer(value)
  }, synchronous)
  await page.waitForFunction(() => window.__qa.eqFinished === 1 && window.__qa.inFlight === 0)
  await page.waitForTimeout(30)
  const coalesced = await page.evaluate(() => window.__qa.commands.filter(entry => entry.command.operation === 'equalizer'))
  assert.equal(coalesced.length, 1, 'same-task previews coalesce to one equalizer command')
  assert.deepEqual(coalesced[0].command.equalizer, synchronous.at(-1), 'final same-task equalizer value wins')
  assert.equal(coalesced[0].command.visualizer, false)
  console.log('PASS synchronous previews coalesce to final state')

  await page.evaluate(() => window.__qa.reset())
  const first = eq(101), second = eq(102), third = eq(103), fourth = eq(104)
  await page.evaluate(value => {
    window.__qa.blockNextEqualizer = true
    window.__playback.previewEqualizer(value)
  }, first)
  await page.waitForFunction(() => window.__qa.gates.length === 1)
  await page.evaluate(values => {
    window.__playback.previewEqualizer(values.second)
    window.__playback.previewVisualizer(true)
    window.__playback.previewEqualizer(values.third)
    window.__playback.previewVisualizer(false)
    window.__playback.previewEqualizer(values.fourth)
  }, { second, third, fourth })
  await page.evaluate(() => window.__qa.gates.shift()())
  await page.waitForFunction(() => window.__qa.eqFinished === 2 && window.__qa.inFlight === 0)
  await page.waitForTimeout(30)
  const inFlight = await page.evaluate(() => ({
    equalizers: window.__qa.commands.filter(entry => entry.command.operation === 'equalizer'),
    maxInFlight: window.__qa.maxInFlight,
  }))
  assert.equal(inFlight.equalizers.length, 2, 'in-flight previews collapse into one follow-up command')
  assert.deepEqual(inFlight.equalizers[0].command.equalizer, first)
  assert.equal(inFlight.equalizers[0].command.visualizer, false)
  assert.deepEqual(inFlight.equalizers[1].command.equalizer, fourth, 'latest equalizer value wins after an in-flight command')
  assert.equal(inFlight.equalizers[1].command.visualizer, false, 'latest visualizer value wins after an in-flight command')
  assert.equal(inFlight.maxInFlight, 1, 'equalizer commands never overlap')
  assert.ok(inFlight.equalizers[0].finishedAt <= inFlight.equalizers[1].startedAt, 'second equalizer command waits for the first')
  console.log('PASS in-flight previews serialize and finish with the latest state')

  await page.evaluate(() => window.__qa.reset())
  const rejected = eq(201), recovered = eq(202)
  await page.evaluate(value => {
    window.__qa.rejectNextEqualizer = true
    window.__playback.previewEqualizer(value)
  }, rejected)
  await page.waitForFunction(() => window.__qa.eqFinished === 1 && window.__qa.inFlight === 0)
  await page.evaluate(value => window.__playback.previewEqualizer(value), recovered)
  await page.waitForFunction(() => window.__qa.eqFinished === 2 && window.__qa.inFlight === 0)
  await page.evaluate(() => window.__playback.previewVisualizer(true))
  await page.waitForFunction(() => window.__qa.eqFinished === 3 && window.__qa.inFlight === 0)
  await page.waitForTimeout(30)
  const recovery = await page.evaluate(() => window.__qa.commands.filter(entry => entry.command.operation === 'equalizer'))
  assert.equal(recovery.length, 3)
  assert.equal(recovery[0].resultAccepted, false, 'synthetic rejection exercised the error path')
  assert.equal(recovery[1].resultAccepted, true)
  assert.deepEqual(recovery[1].command.equalizer, recovered, 'queue continues after a rejected command')
  assert.deepEqual(recovery[2].command.equalizer, recovered)
  assert.equal(recovery[2].command.visualizer, true, 'combined patch survives queue recovery')
  assert.deepEqual(pageErrors, [])
  console.log('PASS rejected equalizer command does not poison later previews')
  console.log('PASS pulse-vk-web-queue-smoke')
} catch (error) {
  console.log('FAIL', error.message)
  console.log('DEBUG', await page.evaluate(() => ({
    currentTrackId: window.__state?.currentTrackId,
    sourceLabel: window.__playback?.sourceLabel,
    error: window.__playback?.error,
    commands: window.__qa?.commands?.map(entry => entry.command),
    eqStarted: window.__qa?.eqStarted,
    eqFinished: window.__qa?.eqFinished,
    inFlight: window.__qa?.inFlight,
    gates: window.__qa?.gates?.length,
  })).catch(reason => String(reason)))
  console.log('PAGE_ERRORS', pageErrors)
  throw error
} finally {
  await browser.close()
  await new Promise(done => server.close(done))
}

import { chromium } from 'playwright'
import { mkdir } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'

const base = process.env.PULSE_QA_URL || 'http://127.0.0.1:5207'
const output = new URL('./tmp-aura-v2/', import.meta.url)
await mkdir(output, { recursive: true })
const shot = name => fileURLToPath(new URL(name + '.png', output))

const rate = 8000, seconds = 30, samples = rate * seconds
const wav = Buffer.alloc(44 + samples * 2)
wav.write('RIFF', 0); wav.writeUInt32LE(wav.length - 8, 4); wav.write('WAVEfmt ', 8); wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22); wav.writeUInt32LE(rate, 24); wav.writeUInt32LE(rate * 2, 28); wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34); wav.write('data', 36); wav.writeUInt32LE(wav.length - 44, 40)
for (let index = 0; index < samples; index++) {
  const time = index / rate, phase = time % .5, env = phase < .24 ? Math.exp(-phase * 9) : 0
  const value = .62 * Math.sin(2 * Math.PI * 82 * time) * env + .06 * Math.sin(2 * Math.PI * 210 * time)
  wav.writeInt16LE(Math.max(-32767, Math.min(32767, Math.round(value * 32767))), 44 + index * 2)
}
const tracks = ['Первый трек'].map((title, index) => ({ id: 'scene-' + index, title, artist: 'Тестовый исполнитель', album: 'Живой альбом', duration: 60, url: base + '/__qa/beat.wav', source: 'local', addedAt: Date.now(), available: true }))
const state = { version: 1, tracks, playlists: [], queue: tracks.map(item => item.id), history: [], currentTrackId: tracks[0].id, position: 0, settings: { theme: 'dark', palette: 'graphite', accent: '#bdff62', style: 'minimal', density: 'comfortable', textScale: 1, reducedMotion: false, volume: .7, repeat: 'off', shuffle: false, closeToTray: false, autoplay: false, autoSkip: true, visualizerEnabled: true, equalizer: { enabled: false, preamp: 0, bands: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0] } } }

const browser = await chromium.launch({ channel: 'msedge', headless: true })
const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 })
const page = await context.newPage()
const errors = []
page.on('pageerror', error => errors.push(error.message))
await page.route('**/__qa/beat.wav', route => {
  const range = route.request().headers()['range']
  if (range) {
    const match = /bytes=(\d+)-(\d*)/.exec(range)
    const start = match ? Number(match[1]) : 0
    const end = match && match[2] ? Math.min(Number(match[2]), wav.length - 1) : wav.length - 1
    return route.fulfill({ status: 206, headers: { 'Content-Type': 'audio/wav', 'Accept-Ranges': 'bytes', 'Content-Range': 'bytes ' + start + '-' + end + '/' + wav.length, 'Content-Length': String(end - start + 1) }, body: wav.subarray(start, end + 1) })
  }
  return route.fulfill({ contentType: 'audio/wav', headers: { 'Accept-Ranges': 'bytes' }, body: wav })
})
await page.addInitScript(value => { localStorage.setItem('pulse-preview', JSON.stringify(value)) }, state)

try {
  await page.goto(base)
  await page.getByRole('button', { name: 'Моя музыка', exact: true }).waitFor({ timeout: 20000 })
  await page.evaluate(() => {
    window.desktop = { saveState: async () => {}, getTrackLyrics: async () => ({ text: '', synced: null, source: 'lrclib' }), setFocusWindowMode: async () => {}, onCommand: () => () => {}, onAppNotice: () => () => {}, onVkUpdate: () => () => {}, vkPlaylistChange: () => () => {}, onVkPlayback: () => () => {}, onVkSpectrum: () => () => {}, onImportProgress: () => () => {} }
  })
  const play = page.getByRole('button', { name: 'Воспроизвести', exact: true })
  if (await play.count()) await play.click()
  await page.waitForTimeout(600)
  await page.getByRole('button', { name: 'Режимы фокуса: виджет или компактное окно', exact: true }).click()
  await page.locator('.focus-chooser').waitFor()
  await page.locator('.focus-chooser .focus-options > button').first().click()
  await page.locator('.focus-widget').waitFor()
  await page.setViewportSize({ width: 360, height: 150 })
  await page.waitForTimeout(1800)
  await page.screenshot({ path: shot('focus-widget') })
  console.log('widget', JSON.stringify(await page.evaluate(() => {
    const c = document.querySelector('.focus-widget .focus-aura-canvas')
    if (!c) return { canvas: false }
    const r = c.getBoundingClientRect(), w = c.closest('.widget-cover').getBoundingClientRect()
    const ctx = c.getContext('2d'); const d = ctx.getImageData(0, 0, c.width, c.height).data
    let sum = 0; for (let i = 3; i < d.length; i += 24) sum += d[i]
    return { canvas: true, canvasW: Math.round(r.width), coverW: Math.round(w.width), sum, px: c.width + 'x' + c.height }
  })))
  // switch to the mini window
  await page.getByRole('button', { name: 'Открыть компактное окно', exact: true }).click()
  await page.locator('.focus-mini').waitFor()
  await page.setViewportSize({ width: 560, height: 380 })
  await page.waitForTimeout(1800)
  await page.screenshot({ path: shot('focus-mini') })
  console.log('mini', JSON.stringify(await page.evaluate(() => {
    const c = document.querySelector('.focus-mini .focus-aura-canvas')
    if (!c) return { canvas: false }
    const r = c.getBoundingClientRect(), w = c.closest('.mini-art-wrap').getBoundingClientRect()
    const ctx = c.getContext('2d'); const d = ctx.getImageData(0, 0, c.width, c.height).data
    let sum = 0; for (let i = 3; i < d.length; i += 24) sum += d[i]
    return { canvas: true, canvas: true, canvasW: Math.round(r.width), wrapW: Math.round(w.width), sum, px: c.width + 'x' + c.height, overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth }
  })))
  console.log('errors', JSON.stringify(errors))
} finally { await browser.close() }


import { chromium } from 'playwright'
import { deflateSync } from 'node:zlib'

const base = process.env.PULSE_QA_URL || 'http://127.0.0.1:5207'

// tiny PNG encoder: a warm orange/red cover with a blue corner so the sampled
// tones are clearly different from any title-derived palette.
const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0 })
const crc32 = buffer => { let c = 0xffffffff; for (const byte of buffer) c = crcTable[(c ^ byte) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0 }
const chunk = (type, data) => { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const body = Buffer.concat([Buffer.from(type), data]); const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(body)); return Buffer.concat([len, body, crc]) }
function makeCover() {
  const w = 16, h = 16, raw = Buffer.alloc((w * 4 + 1) * h)
  for (let y = 0; y < h; y++) {
    raw[y * (w * 4 + 1)] = 0
    for (let x = 0; x < w; x++) {
      const i = y * (w * 4 + 1) + 1 + x * 4
      const corner = x < 4 && y < 4
      raw[i] = corner ? 40 : 240; raw[i + 1] = corner ? 110 : 110 + (x * 4); raw[i + 2] = corner ? 220 : 30; raw[i + 3] = 255
    }
  }
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 6
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))])
}
const cover = makeCover()
const wav = Buffer.alloc(44 + 8000 * 2)
wav.write('RIFF', 0); wav.writeUInt32LE(wav.length - 8, 4); wav.write('WAVEfmt ', 8); wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22); wav.writeUInt32LE(8000, 24); wav.writeUInt32LE(16000, 28); wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34); wav.write('data', 36); wav.writeUInt32LE(wav.length - 44, 40)

const results = []
for (const mode of ['same-origin', 'cross-origin']) {
  const artwork = (mode === 'same-origin' ? base : base.replace('127.0.0.1', 'localhost')) + '/__qa/cover.png'
  const tracks = [{ id: 'art-' + mode, title: 'Обложка', artist: 'Палитра', album: 'Альбом', duration: 60, artwork, url: base + '/__qa/beat.wav', source: 'local', addedAt: Date.now(), available: true }]
  const state = { version: 1, tracks, playlists: [], queue: [tracks[0].id], history: [], currentTrackId: tracks[0].id, position: 0, settings: { theme: 'dark', palette: 'graphite', accent: '#bdff62', style: 'minimal', density: 'comfortable', textScale: 1, reducedMotion: false, volume: .7, repeat: 'off', shuffle: false, closeToTray: false, autoplay: false, autoSkip: true, visualizerEnabled: true, equalizer: { enabled: false, preamp: 0, bands: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0] } } }
  const browser = await chromium.launch({ channel: 'msedge', headless: true })
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36' })
  const page = await context.newPage()
  const errors = []
  page.on('pageerror', e => errors.push(e.message))
  await page.route('**/__qa/cover.png', route => route.fulfill({ status: 200, contentType: 'image/png', body: cover }))
  await page.route('**/__qa/beat.wav', route => route.fulfill({ status: 200, contentType: 'audio/wav', headers: { 'Accept-Ranges': 'bytes' }, body: wav }))
  await page.addInitScript(value => { localStorage.setItem('pulse-preview', JSON.stringify(value)); window.PulseAndroid = { updatePlayback() {}, shareText() {}, getInsets() { return JSON.stringify({ top: 28, bottom: 16, left: 0, right: 0 }) } } }, state)
  try {
    await page.goto(base)
    await page.locator('.mp-shell').waitFor({ timeout: 20000 })
    await page.evaluate(() => { window.desktop = { saveState: async () => {}, getTrackLyrics: async () => ({ text: '', synced: null, source: 'lrclib' }), setFocusWindowMode: async () => {}, onCommand: () => () => {}, onAppNotice: () => () => {}, onVkUpdate: () => () => {}, vkPlaylistChange: () => () => {}, onVkPlayback: () => () => {}, onVkSpectrum: () => () => {}, onImportProgress: () => () => {} } })
    await page.locator('.mp-tabbar button').filter({ hasText: /Библиотека|Музыка/ }).first().click()
    await page.locator('.mp-track-main').first().waitFor()
    await page.locator('.mp-track-main').first().click()
    await page.locator('.mp-mini-main').waitFor({ timeout: 10000 })
    await page.waitForTimeout(600)
    await page.locator('.mp-mini-main').click()
    await page.locator('.scene-panel').waitFor()
    await page.waitForTimeout(1800)
    const info = await page.evaluate(() => {
      const node = document.querySelector('.scene-aura-canvas')
      const img = document.querySelector('.scene-art img')
      return { tones: node?.dataset.tones, imgLoaded: img ? img.classList.contains('is-loaded') : false, canvas: Boolean(node) }
    })
    await page.screenshot({ path: 'qa/tmp-aura-v2/artwork-' + mode + '.png' })
    results.push({ mode, ...info, errors })
    console.log(mode, JSON.stringify(info), JSON.stringify(errors))
  } finally { await browser.close() }
}


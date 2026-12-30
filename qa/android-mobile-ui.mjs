import { chromium } from 'playwright'
import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'

const base = process.env.PULSE_QA_URL || 'http://127.0.0.1:5193'
const output = new URL('./android-mobile-visual/', import.meta.url)
await mkdir(output, { recursive: true })
const browser = await chromium.launch({ channel: 'msedge', headless: true })
const context = await browser.newContext({
  viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true,
  userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36',
})
const page = await context.newPage()
const errors = []
page.on('pageerror', error => errors.push(error.message))

const tracks = Array.from({ length: 12 }, (_, index) => ({
  id: `android-${index}`, title: ['Ночной эфир', 'Северный ветер', 'Лёгкий пульс', 'После дождя'][index % 4],
  artist: ['МИРА', 'Спектр', 'Pulse Lab'][index % 3], album: index % 2 ? 'Волны' : '', duration: 184 + index,
  artwork: undefined, url: `${base}/__qa/silence.wav`, source: 'local', addedAt: Date.now() - index * 1000, available: true,
}))
const state = {
  version: 1, tracks, playlists: [], queue: tracks.map(track => track.id), history: [], currentTrackId: tracks[0].id, position: 42,
  settings: { theme: 'dark', palette: 'graphite', accent: '#bdff62', style: 'minimal', density: 'comfortable', textScale: 1, reducedMotion: false, volume: .68, repeat: 'off', shuffle: false, closeToTray: false, autoplay: false, autoSkip: true, visualizerEnabled: true, equalizer: { enabled: false, preamp: 0, bands: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0] } },
}
await page.addInitScript(value => {
  localStorage.setItem('pulse-preview', JSON.stringify(value))
  window.__androidMediaCalls = []
  window.__androidShareCalls = []
  window.PulseAndroid = {
    updatePlayback(payload) { window.__androidMediaCalls.push(JSON.parse(payload)) },
    shareText(text, title) { window.__androidShareCalls.push({ text, title }) },
  }
}, state)
await page.route('**/__qa/silence.wav', route => route.fulfill({ contentType: 'audio/wav', body: Buffer.alloc(44 + 8000 * 2 * 60) }))

try {
  await page.goto(base)
  await page.getByRole('heading', { name: 'Моя музыка', exact: true }).waitFor()
  assert.equal(await page.evaluate(() => document.documentElement.dataset.platform), 'android')
  await page.evaluate(() => {
    window.desktop = {
      saveState: async () => {}, getState: async () => null, getVkStatus: async () => ({ state: 'disconnected', mode: '', message: '', user: null, capabilities: [] }),
      refreshVk: async () => ({ status: { state: 'disconnected', mode: '', message: '', user: null, capabilities: [] }, complete: false, tracks: [], playlists: [] }),
      onCommand: () => () => {}, onAppNotice: () => () => {}, onVkUpdate: () => () => {}, vkPlaylistChange: () => () => {}, onVkPlayback: () => () => {}, onVkSpectrum: () => () => {}, onImportProgress: () => () => {},
    }
  })
  await page.waitForFunction(() => typeof window.__pulseAndroidBack === 'function')
  await page.waitForFunction(() => window.__androidMediaCalls.length > 0)
  assert.equal(await page.evaluate(() => window.__androidMediaCalls.at(-1).title), 'Ночной эфир')
  await page.waitForTimeout(350)
  await page.screenshot({ path: fileURLToPath(new URL('library-390.png', output)), fullPage: false })
  const metrics = await page.evaluate(() => {
    const rect = selector => { const value = document.querySelector(selector)?.getBoundingClientRect(); return value ? { x: value.x, y: value.y, width: value.width, height: value.height } : null }
    return {
      scrollWidth: document.documentElement.scrollWidth, clientWidth: document.documentElement.clientWidth,
      player: rect('.player-wrap'), main: rect('.main-content'), scroll: rect('.content-scroll'), page: rect('.page-content'), heading: rect('.page-heading'), topbar: rect('.topbar'),
    }
  })
  assert.ok(metrics.scrollWidth <= metrics.clientWidth + 1, 'Android layout must not overflow horizontally')
  assert.ok(metrics.main.width === 390, 'Main content must fill the phone viewport')
  assert.ok(metrics.player && metrics.player.x >= 7 && metrics.player.x + metrics.player.width <= 383, 'Player must fit the screen')
  assert.ok(metrics.player.y + metrics.player.height <= 844, 'Player must stay above the bottom edge')

  await page.getByRole('button', { name: 'Открыть меню' }).click()
  await page.locator('.sidebar.sidebar-open').waitFor()
  await page.waitForTimeout(320)
  const drawer = await page.evaluate(() => {
    const element = document.querySelector('.sidebar')
    const rect = element.getBoundingClientRect()
    return { x: rect.x, width: rect.width, height: rect.height, position: getComputedStyle(element).position }
  })
  assert.equal(drawer.position, 'fixed')
  assert.ok(drawer.x >= -1 && drawer.x <= 1)
  assert.ok(drawer.width <= 328 && drawer.height >= 840)
  await page.screenshot({ path: fileURLToPath(new URL('menu-390.png', output)), fullPage: false })
  await page.locator('.sidebar.sidebar-open .mobile-close').click()

  await page.getByRole('button', { name: 'Открыть меню' }).click()
  await page.getByRole('button', { name: 'Настройки', exact: true }).click()
  await page.getByRole('button', { name: 'Система', exact: true }).click()
  assert.equal(await page.getByText('Сворачивать в трей', { exact: true }).count(), 0)
  assert.equal(await page.locator('.autostart-setting').count(), 0)
  await page.waitForTimeout(250)
  const settingsMetrics = await page.evaluate(() => {
    const h = document.querySelector('.settings-intro')?.getBoundingClientRect()
    const content = document.querySelector('.page-content')?.getBoundingClientRect()
    return {
      doc: document.documentElement.scrollLeft, body: document.body.scrollLeft,
      main: document.querySelector('.main-content')?.scrollLeft, content: document.querySelector('.content-scroll')?.scrollLeft,
      heading: h ? { x: h.x, width: h.width } : null,
      pageContent: content ? { x: content.x, width: content.width } : null,
    }
  })
  await page.screenshot({ path: fileURLToPath(new URL('settings-system-390.png', output)), fullPage: false })
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1))

  await page.getByRole('button', { name: 'Открыть меню' }).click()
  await page.getByRole('button', { name: 'Моя музыка', exact: true }).click()
  await page.locator('.queue-button').click()
  await page.locator('.queue-panel.open').waitFor()
  await page.waitForTimeout(360)
  const queue = await page.evaluate(() => {
    const q = document.querySelector('.queue-panel.open').getBoundingClientRect()
    const p = document.querySelector('.player-wrap').getBoundingClientRect()
    return { x: q.x, y: q.y, width: q.width, height: q.height, bottom: q.bottom, playerTop: p.top }
  })
  assert.ok(queue.x >= 7 && queue.x + queue.width <= 383 && queue.bottom <= queue.playerTop + 2)
  assert.equal(await page.evaluate(() => window.__pulseAndroidBack()), true)
  await page.locator('.queue-panel.open').waitFor({ state: 'detached' })

  await page.getByRole('button', { name: 'Смотреть текст песни' }).click()
  await page.locator('.scene-panel').waitFor()
  await page.waitForTimeout(450)
  assert.equal(await page.locator('.scene-panel').getByRole('button', { name: /Вау/ }).count(), 0)
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1), true)
  await page.screenshot({ path: fileURLToPath(new URL('lyrics-390.png', output)), fullPage: false })
  await page.getByRole('button', { name: 'Закрыть текст песни' }).click()
  await page.locator('.scene-panel').waitFor({ state: 'detached' })

  await page.locator('.track-row').first().getByRole('button', { name: 'Дополнительные действия' }).click()
  await page.getByRole('menuitem', { name: 'Поделиться', exact: true }).click()
  await page.getByRole('heading', { name: 'Отправьте трек' }).waitFor()
  await page.getByRole('button', { name: /Поделиться через/ }).click()
  assert.equal(await page.evaluate(() => window.__androidShareCalls.length), 1)
  await page.getByRole('button', { name: 'Закрыть окно отправки' }).click()

  assert.deepEqual(errors, [])
  console.log(JSON.stringify({ ok: true, metrics, drawer, queue, settingsMetrics }))
} finally { await browser.close() }

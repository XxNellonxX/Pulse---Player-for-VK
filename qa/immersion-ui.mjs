import { chromium } from 'playwright'
import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'

const base = process.env.PULSE_QA_URL || 'http://127.0.0.1:5193'
const output = new URL('./immersion-visual/', import.meta.url)
await mkdir(output, { recursive: true })
const browser = await chromium.launch({ channel: 'msedge', headless: true })
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
const errors = []
page.on('pageerror', error => errors.push(error.message))

const state = {
  version: 1,
  tracks: Array.from({ length: 32 }, (_, index) => ({
    id: `fixture-${index}`, title: ['Линия горизонта', 'Северный ветер', 'Untitled morning', 'Невесомость', 'Электрические сны'][index % 5],
    artist: ['Спектр', 'Northern lights', 'Сигнал', 'Мира', 'Cassette club'][index % 5],
    album: index % 4 === 0 ? 'Параллели' : '', duration: 187 + index, artwork: undefined,
    url: `${base}/__qa/silence.wav`, source: 'local', addedAt: Date.now() - index * 1000, available: true,
  })),
  playlists: [], queue: Array.from({ length: 32 }, (_, index) => `fixture-${index}`), history: ['fixture-1', 'fixture-2', 'fixture-3', 'fixture-4', 'fixture-5'],
  currentTrackId: 'fixture-0', position: 72,
  settings: { theme: 'dark', palette: 'graphite', accent: '#bdff62', style: 'minimal', density: 'comfortable', textScale: 1, reducedMotion: false, volume: .54, repeat: 'off', shuffle: false, closeToTray: false, autoplay: false, autoSkip: true, visualizerEnabled: true, equalizer: { enabled: false, preamp: 0, bands: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0] } },
}
const wav = Buffer.alloc(44 + 8000 * 2 * 240)
wav.write('RIFF', 0); wav.writeUInt32LE(wav.length - 8, 4); wav.write('WAVEfmt ', 8); wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22); wav.writeUInt32LE(8000, 24); wav.writeUInt32LE(16000, 28); wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34); wav.write('data', 36); wav.writeUInt32LE(wav.length - 44, 40)
await page.route('**/__qa/silence.wav', route => route.fulfill({ contentType: 'audio/wav', body: wav }))
await page.addInitScript(value => localStorage.setItem('pulse-preview', JSON.stringify(value)), state)

try {
  await page.goto(base)
  await page.getByRole('button', { name: 'Моя музыка', exact: true }).waitFor()
  await page.evaluate(() => {
    window.__focusModes = []
    window.desktop = {
      saveState: async () => {},
      getTrackLyrics: async () => ({ text: '[00:00.00] Город спит\n[00:03.10] Свет идёт по проводам', source: 'embedded' }),
      setFocusWindowMode: async mode => { window.__focusModes.push(mode) },
      onCommand: () => () => {},
      onAppNotice: () => () => {},
      onVkUpdate: () => () => {},
      vkPlaylistChange: () => () => {},
      onVkPlayback: () => () => {},
      onImportProgress: () => () => {},
    }
  })

  // Start real local WAV playback so the live analyser and progress HUD are exercised.
  const play = page.getByRole('button', { name: 'Воспроизвести', exact: true })
  if (await play.count()) await play.click()
  await page.locator('.seek-visualizer').waitFor()
  assert.equal(await page.getByRole('button', { name: 'Выключить живой визуализатор', exact: true }).getAttribute('aria-pressed'), 'true')
  assert.equal(await page.locator('.seek-visualizer').count(), 1)
  const before = Number(await page.getByLabel('Позиция воспроизведения', { exact: true }).inputValue())
  await page.waitForTimeout(700)
  const after = Number(await page.getByLabel('Позиция воспроизведения', { exact: true }).inputValue())
  assert.ok(after > before, 'Enabling the visualizer must not interrupt local playback')

  await page.getByRole('button', { name: /^Открыть сцену Pulse:/ }).click()
  const scene = page.locator('.pulse-scene')
  await scene.waitFor()
  assert.equal(await page.getByRole('dialog', { name: /Линия горизонта/ }).getAttribute('aria-modal'), 'true')
  await page.getByText('Город спит', { exact: true }).waitFor()
  assert.equal(await page.locator('.scene-queue-list > button').count(), 6)
  await page.waitForTimeout(360)
  await page.screenshot({ path: fileURLToPath(new URL('scene-1440.png', output)) })
  await page.keyboard.press('Escape')
  await scene.waitFor({ state: 'detached' })
  assert.equal(await page.getByRole('button', { name: /^Открыть сцену Pulse:/ }).evaluate(element => document.activeElement === element), true)

  await page.getByRole('button', { name: 'Режимы фокуса: виджет или компактное окно', exact: true }).click()
  await page.getByRole('dialog', { name: 'Оставить музыку рядом' }).waitFor()
  await page.waitForTimeout(360)
  await page.screenshot({ path: fileURLToPath(new URL('focus-chooser-1440.png', output)) })
  await page.locator('.focus-options > button').first().click()
  await page.locator('.focus-widget').waitFor()
  await page.setViewportSize({ width: 360, height: 150 })
  await page.screenshot({ path: fileURLToPath(new URL('focus-widget-360.png', output)) })
  await page.getByRole('button', { name: 'Открыть компактное окно', exact: true }).click()
  await page.locator('.focus-mini').waitFor()
  await page.setViewportSize({ width: 560, height: 380 })
  await page.screenshot({ path: fileURLToPath(new URL('focus-mini-560.png', output)) })
  await page.getByRole('button', { name: 'Выйти из компактного режима', exact: true }).click()
  await page.locator('.app-shell').waitFor()
  assert.deepEqual(await page.evaluate(() => window.__focusModes), ['widget', 'mini', 'normal'])

  await page.setViewportSize({ width: 1440, height: 900 })
  await page.getByRole('button', { name: 'Миксы', exact: true }).click()
  await page.locator('.mix-view').waitFor({ timeout: 5_000 }).catch(async error => {
    console.log('Mix view did not mount', await page.locator('h1').allTextContents(), errors)
    await page.screenshot({ path: fileURLToPath(new URL('dial-failure.png', output)) })
    throw error
  })
  await page.locator('.pulse-dial').waitFor()
  assert.equal(await page.locator('.dial-stage .dial-hits').count(), 1)
  assert.equal(await page.locator('.dial-face .dial-ring').count(), 3)
  assert.equal(await page.locator('.dial-slider input[type=range]').count(), 3)
  await page.waitForTimeout(360)
  await page.screenshot({ path: fileURLToPath(new URL('mix-1440.png', output)) })
  await page.locator('.dial-slider input').nth(2).fill('0.8')
  await page.waitForTimeout(120)
  const dial = await page.evaluate(() => JSON.parse(localStorage.getItem('pulse.dial.v1') || '{}'))
  assert.equal(dial.novelty, .8)
  await page.getByRole('button', { name: 'Удивить', exact: true }).click()
  const shaken = await page.evaluate(() => JSON.parse(localStorage.getItem('pulse.dial.v1') || '{}'))
  for (const key of ['energy', 'dark', 'novelty']) assert.ok(shaken[key] >= 0 && shaken[key] <= 1)
  assert.equal(await page.evaluate(() => document.body.scrollWidth > innerWidth), false)
  const readDialLayout = () => page.evaluate(() => {
    const rect = selector => { const r = document.querySelector(selector).getBoundingClientRect(); return { left: Math.round(r.left), right: Math.round(r.right), width: Math.round(r.width), top: Math.round(r.top), height: Math.round(r.height) } }
    const el = document.querySelector('.pulse-dial'), sc = document.querySelector('.content-scroll')
    return { grid: getComputedStyle(el).gridTemplateColumns, gap: getComputedStyle(el).gap, padding: getComputedStyle(el).padding, dial: rect('.pulse-dial'), stage: rect('.dial-stage'), controls: rect('.dial-controls'), scrollLeft: sc.scrollLeft, content: rect('.content-scroll') }
  })
  const dialAtDesktop = await readDialLayout()
  assert.ok(dialAtDesktop.stage.left >= dialAtDesktop.dial.left + 20, 'Focusing a dial slider must not scroll the decorative layer and shift the card content')
  await page.waitForTimeout(300)
  await page.screenshot({ path: fileURLToPath(new URL('dial-1440.png', output)) })
  await page.setViewportSize({ width: 960, height: 620 })
  await page.waitForTimeout(80)
  const dialLayout = await page.evaluate(() => {
    const d = document.querySelector('.pulse-dial').getBoundingClientRect(), c = document.querySelector('.content-scroll').getBoundingClientRect()
    return { overflow: document.body.scrollWidth > innerWidth, left: d.left, right: d.right, contentLeft: c.left, contentRight: c.right }
  })
  assert.equal(dialLayout.overflow, false)
  assert.ok(dialLayout.left >= dialLayout.contentLeft - 1 && dialLayout.right <= dialLayout.contentRight + 1)
  const dialAtCompact = await readDialLayout()
  assert.ok(dialAtCompact.stage.left >= dialAtCompact.dial.left && dialAtCompact.controls.right <= dialAtCompact.dial.right)
  await page.screenshot({ path: fileURLToPath(new URL('dial-960.png', output)) })

  await page.getByRole('button', { name: 'Выключить живой визуализатор', exact: true }).click()
  await page.locator('.seek-visualizer').waitFor({ state: 'detached' })
  assert.equal(await page.getByRole('button', { name: 'Включить живой визуализатор', exact: true }).getAttribute('aria-pressed'), 'false')

  await page.setViewportSize({ width: 1440, height: 900 })
  await page.getByRole('button', { name: 'Поиск', exact: true }).click()
  await page.locator('.search-landing').waitFor()
  await page.screenshot({ path: fileURLToPath(new URL('search-1440.png', output)) })
  await page.getByRole('button', { name: 'Загрузить в VK', exact: true }).click()
  await page.locator('.music-import-view').waitFor()
  await page.waitForTimeout(260)
  assert.equal(await page.evaluate(() => document.body.scrollWidth > innerWidth), false)
  await page.screenshot({ path: fileURLToPath(new URL('upload-1440.png', output)) })
  await page.getByRole('button', { name: 'Плейлисты', exact: true }).click()
  await page.locator('.playlist-overview').waitFor()
  await page.waitForTimeout(360)
  await page.screenshot({ path: fileURLToPath(new URL('playlists-1440.png', output)) })

  assert.deepEqual(errors, [])
  await writeFile(new URL('result.json', output), JSON.stringify({ checkedAt: new Date().toISOString(), errors, playbackAdvanced: after > before, dial, shaken, dialAtDesktop, dialAtCompact, dialLayout }, null, 2) + '\n')
  console.log('PASS Pulse Scene, widget/mini focus modes, live analyser ribbon, Pulse Dial and responsive layout')
} finally { await browser.close() }

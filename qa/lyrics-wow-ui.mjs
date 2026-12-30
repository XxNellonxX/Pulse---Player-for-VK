import { chromium } from 'playwright'
import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'

const base = process.env.PULSE_QA_URL || 'http://127.0.0.1:5193'
const output = new URL('./lyrics-wow-visual/', import.meta.url)
await mkdir(output, { recursive: true })
const browser = await chromium.launch({ channel: 'msedge', headless: true })
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
const errors = []
page.on('pageerror', error => errors.push(error.message))

// 60 seconds of measured low-frequency pulses: the analyser has a real beat to find.
const rate = 8000, seconds = 60, samples = rate * seconds
const wav = Buffer.alloc(44 + samples * 2)
wav.write('RIFF', 0); wav.writeUInt32LE(wav.length - 8, 4); wav.write('WAVEfmt ', 8); wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22); wav.writeUInt32LE(rate, 24); wav.writeUInt32LE(rate * 2, 28); wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34); wav.write('data', 36); wav.writeUInt32LE(wav.length - 44, 40)
for (let index = 0; index < samples; index++) {
  const time = index / rate, phase = time % .5, env = phase < .24 ? Math.exp(-phase * 9) : 0
  const value = .62 * Math.sin(2 * Math.PI * 82 * time) * env + .06 * Math.sin(2 * Math.PI * 210 * time)
  wav.writeInt16LE(Math.max(-32767, Math.min(32767, Math.round(value * 32767))), 44 + index * 2)
}

const titles = ['Первый трек', 'Второй трек', 'Третий трек']
const state = {
  version: 1,
  tracks: titles.map((title, index) => ({ id: 'lyrics-' + index, title, artist: 'Тестовый исполнитель', album: 'Живой альбом', duration: 60, artwork: undefined, url: base + '/__qa/beat.wav', source: 'local', addedAt: Date.now() - index * 1000, available: true })),
  playlists: [], queue: ['lyrics-0', 'lyrics-1', 'lyrics-2'], history: [], currentTrackId: 'lyrics-0', position: 0,
  settings: { theme: 'dark', palette: 'graphite', accent: '#bdff62', style: 'minimal', density: 'comfortable', textScale: 1, reducedMotion: false, volume: .7, repeat: 'off', shuffle: false, closeToTray: false, autoplay: false, autoSkip: true, visualizerEnabled: true, equalizer: { enabled: false, preamp: 0, bands: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0] } },
}
const synced = '[00:00.00] Первая строка\n[00:02.00] Вторая строка\n[00:04.00] Третья строка\n[00:06.00] Четвёртая строка\n[00:08.00] Пятая строка\n[00:10.00] Шестая строка'
await page.route('**/__qa/beat.wav', route => {
  const range = route.request().headers()['range']
  if (range) {
    const match = /bytes=(\d+)-(\d*)/.exec(range)
    const start = match ? Number(match[1]) : 0
    const end = match && match[2] ? Math.min(Number(match[2]), wav.length - 1) : wav.length - 1
    return route.fulfill({ status: 206, headers: { 'Content-Type': 'audio/wav', 'Accept-Ranges': 'bytes', 'Content-Range': `bytes ${start}-${end}/${wav.length}`, 'Content-Length': String(end - start + 1) }, body: wav.subarray(start, end + 1) })
  }
  return route.fulfill({ contentType: 'audio/wav', headers: { 'Accept-Ranges': 'bytes' }, body: wav })
})
await page.addInitScript(value => localStorage.setItem('pulse-preview', JSON.stringify(value)), state)
const cssNumber = async name => Number(await page.locator('.pulse-scene').evaluate((node, property) => getComputedStyle(node).getPropertyValue(property) || '0', name))

try {
  await page.goto(base)
  await page.getByRole('button', { name: 'Моя музыка', exact: true }).waitFor()
  await page.evaluate(text => {
    window.desktop = {
      saveState: async () => {},
      getTrackLyrics: async () => ({ text: 'Первая строка\nВторая строка\nТретья строка\nЧетвёртая строка\nПятая строка\nШестая строка', synced: text, source: 'netease' }),
      setFocusWindowMode: async () => {}, onCommand: () => () => {}, onAppNotice: () => () => {}, onVkUpdate: () => () => {},
      vkPlaylistChange: () => () => {}, onVkPlayback: () => () => {}, onVkSpectrum: () => () => {}, onImportProgress: () => () => {},
    }
  }, synced)
  const play = page.getByRole('button', { name: 'Воспроизвести', exact: true })
  if (await play.count()) await play.click()
  await page.locator('.seek-visualizer').waitFor({ timeout: 10000 })
  await page.waitForTimeout(1200)
  const start = Number(await page.getByLabel('Позиция воспроизведения', { exact: true }).inputValue())
  assert.ok(start > .2, 'local beat should advance')
  await page.getByRole('button', { name: 'Смотреть текст песни', exact: true }).click()
  const scene = page.locator('.pulse-scene.is-lyrics')
  await scene.waitFor()
  await page.getByText('Первая строка', { exact: true }).waitFor()
  const text = await page.locator('.scene-lyrics-scroll').innerText()
  assert.ok(!/\[\d{2}:\d{2}/.test(text), 'timestamps must not be displayed')
  assert.equal(await page.getByRole('button', { name: 'Вау-режим текста', exact: true }).count(), 0, 'the old Vaу toggle must be gone')
  assert.equal(await scene.getAttribute('data-wow'), 'true')
  assert.equal(await scene.getAttribute('data-lyrics-synced'), 'true')
  await page.waitForTimeout(900)
  const active1 = await page.locator('.scene-lyrics-scroll p.is-active').innerText()
  assert.ok(active1.trim().length > 0, 'a timed line should be active')
  await page.waitForTimeout(2300)
  const active2 = await page.locator('.scene-lyrics-scroll p.is-active').innerText()
  assert.notEqual(active2, active1, 'active line must advance with playback')
  await scene.getByLabel('Позиция воспроизведения', { exact: true }).focus()
  await page.keyboard.press('Home')
  await page.waitForTimeout(420)
  assert.equal((await page.locator('.scene-lyrics-scroll p.is-active').innerText()).trim(), 'Первая строка')
  await page.waitForTimeout(5800)
  assert.equal((await page.locator('.scene-lyrics-scroll p.is-active').innerText()).trim(), 'Четвёртая строка')
  let maxBeat = 0, maxLevel = 0, sawAudio = false
  for (let index = 0; index < 34; index++) {
    maxBeat = Math.max(maxBeat, await cssNumber('--beat')); maxLevel = Math.max(maxLevel, await cssNumber('--level'))
    if (await scene.getAttribute('data-audio') === 'true') sawAudio = true
    await page.waitForTimeout(120)
  }
  assert.ok(sawAudio, 'measured audio should reach the wow layer')
  assert.ok(maxLevel > .08, 'audio level should be nonzero, got ' + maxLevel)
  assert.ok(maxBeat > .35, 'real low-band peaks should produce beats, got ' + maxBeat)
  const progress = Number(await page.locator('.scene-lyrics-scroll p.is-active').evaluate(node => node.style.getPropertyValue('--line-progress')))
  assert.ok(progress >= 0 && progress <= 1, 'line progress stays bounded')
  const beatEdges = []
  let previousBeat = false
  const beatStarted = Date.now()
  while (Date.now() - beatStarted < 3200) {
    const currentBeat = await scene.getAttribute('data-beat') === 'true'
    if (currentBeat && !previousBeat) beatEdges.push(Date.now())
    previousBeat = currentBeat
    await page.waitForTimeout(25)
  }
  assert.ok(beatEdges.length >= 4, 'the measured 120 BPM pulse must trigger repeated visible beats, got ' + beatEdges.length)
  const beatGaps = beatEdges.slice(1).map((value, index) => value - beatEdges[index])
  const averageGap = beatGaps.reduce((sum, value) => sum + value, 0) / Math.max(1, beatGaps.length)
  assert.ok(averageGap >= 400 && averageGap <= 650, 'visible beat timing must follow the measured pulse period, got ' + averageGap)
  const seekableLine = page.locator('.scene-lyrics-scroll p.is-seekable', { hasText: 'Пятая строка' })
  await seekableLine.click()
  await page.waitForTimeout(380)
  const seeked = Number(await scene.getByLabel('Позиция воспроизведения', { exact: true }).inputValue())
  assert.ok(seeked >= 7.8 && seeked <= 10.8, 'clicking a timed lyric line seeks to its timestamp, got ' + seeked)
  await page.waitForTimeout(260)
  assert.equal((await page.locator('.scene-lyrics-scroll p.is-active').innerText()).trim(), 'Пятая строка', 'the clicked lyric becomes active')
  await page.screenshot({ path: fileURLToPath(new URL('wow-1440.png', output)) })
  await page.locator('.scene-play').click()
  await page.waitForTimeout(1000)
  const pausedBeat = await cssNumber('--beat'), pausedLevel = await cssNumber('--level')
  assert.ok(pausedBeat < .05 && pausedLevel < .05, 'paused audio should decay to rest')
  assert.equal(await scene.getAttribute('data-audio'), 'false')
  assert.equal(await scene.getAttribute('data-wow'), 'true', 'timed line highlighting remains enabled by default after pause')
  assert.equal(await page.locator('.scene-lyrics-scroll p.is-active').count(), 1)
  await page.setViewportSize({ width: 480, height: 860 })
  await page.waitForTimeout(350)
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
  assert.ok(overflow <= 1, 'lyrics view must not overflow horizontally, got ' + overflow)
  await page.screenshot({ path: fileURLToPath(new URL('wow-480.png', output)) })
  await page.getByRole('button', { name: 'Закрыть текст песни', exact: true }).click()
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.evaluate(() => { window.desktop.getTrackLyrics = async () => ({ text: 'Строка один\nСтрока два\nСтрока три\nСтрока четыре', source: 'lrclib' }) })
  await page.getByRole('button', { name: 'Воспроизвести Второй трек', exact: true }).click()
  await page.waitForTimeout(500)
  await page.getByRole('button', { name: 'Смотреть текст песни', exact: true }).click()
  await page.getByText('Строка один', { exact: true }).waitFor()
  await page.waitForTimeout(350)
  assert.equal(await scene.getAttribute('data-lyrics-synced'), 'false')
  assert.equal(await page.locator('.scene-lyrics-scroll p.is-active').count(), 0)
  await page.getByText('Текст без тайм-кодов — свечение следует за звуком', { exact: true }).waitFor()
  await page.screenshot({ path: fileURLToPath(new URL('unsynced-1440.png', output)) })
  assert.deepEqual(errors, [])
  console.log(JSON.stringify({ ok: true, active1, active2, maxBeat, maxLevel, pausedBeat, pausedLevel, progress, beatEdges, averageGap }))
} finally { await browser.close() }


import { chromium } from 'playwright'
import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'

const base = process.env.PULSE_QA_URL || 'http://127.0.0.1:5207'
const desktop = process.env.PULSE_QA_DESKTOP === '1'
const output = new URL('./tmp-living-aura/', import.meta.url)
await mkdir(output, { recursive: true })
const W = desktop ? 1440 : Number(process.env.PULSE_QA_WIDTH || 390)
const H = desktop ? 900 : Number(process.env.PULSE_QA_HEIGHT || 844)
const suffix = desktop ? 'desktop' : W + 'x' + H
const shot = name => fileURLToPath(new URL(name + '-' + suffix + '.png', output))
const browser = await chromium.launch({ channel: 'msedge', headless: true })
const context = desktop
  ? await browser.newContext({ viewport: { width: W, height: H }, deviceScaleFactor: 2 })
  : await browser.newContext({
    viewport: { width: W, height: H }, deviceScaleFactor: 2, isMobile: true, hasTouch: true,
    userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36',
  })
const page = await context.newPage()
const errors = []
page.on('pageerror', error => errors.push(error.message))

// 60 seconds of measured low-frequency pulses: the analyser has a real 120 BPM beat to find.
const rate = 8000, seconds = 60, samples = rate * seconds
const wav = Buffer.alloc(44 + samples * 2)
wav.write('RIFF', 0); wav.writeUInt32LE(wav.length - 8, 4); wav.write('WAVEfmt ', 8); wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22); wav.writeUInt32LE(rate, 24); wav.writeUInt32LE(rate * 2, 28); wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34); wav.write('data', 36); wav.writeUInt32LE(wav.length - 44, 40)
for (let index = 0; index < samples; index++) {
  const time = index / rate, phase = time % .5, env = phase < .24 ? Math.exp(-phase * 9) : 0
  const value = .62 * Math.sin(2 * Math.PI * 82 * time) * env + .06 * Math.sin(2 * Math.PI * 210 * time)
  wav.writeInt16LE(Math.max(-32767, Math.min(32767, Math.round(value * 32767))), 44 + index * 2)
}

const tracks = ['Первый трек', 'Второй трек', 'Третий трек'].map((title, index) => ({
  id: 'scene-' + index, title, artist: 'Тестовый исполнитель', album: 'Живой альбом', duration: 60,
  artwork: undefined, url: base + '/__qa/beat.wav', source: 'local', addedAt: Date.now() - index * 1000, available: true,
}))
const state = {
  version: 1, tracks, playlists: [], queue: tracks.map(item => item.id), history: [], currentTrackId: tracks[0].id, position: 0,
  settings: { theme: 'dark', palette: 'graphite', accent: '#bdff62', style: 'minimal', density: 'comfortable', textScale: 1, reducedMotion: false, volume: .7, repeat: 'off', shuffle: false, closeToTray: false, autoplay: false, autoSkip: true, visualizerEnabled: true, equalizer: { enabled: false, preamp: 0, bands: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0] } },
}
const synced = '[00:00.00] Первая строка\n[00:02.00] Вторая строка\n[00:04.00] Третья строка\n[00:06.00] Четвёртая строка\n[00:08.00] Пятая строка\n[00:10.00] Шестая строка'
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
await page.addInitScript(value => {
  localStorage.setItem('pulse-preview', JSON.stringify(value))
  if (!window.matchMedia('(pointer: coarse)').matches) return
  window.PulseAndroid = { updatePlayback() {}, shareText() {}, getInsets() { return JSON.stringify({ top: 28, bottom: 16, left: 0, right: 0 }) } }
}, state)

const stats = () => page.evaluate(() => {
  const node = document.querySelector('.scene-aura-canvas')
  if (!node) return null
  const ctx = node.getContext('2d')
  const data = ctx.getImageData(0, 0, node.width, node.height).data
  let sum = 0, lit = 0
  for (let index = 3; index < data.length; index += 16) { const alpha = data[index]; sum += alpha; if (alpha > 6) lit += 1 }
  const scene = document.querySelector('.pulse-scene')
  return { sum, lit, width: node.width, height: node.height, beat: Number(scene?.style.getPropertyValue('--beat') || 0) }
})
const sceneNumber = name => page.locator('.pulse-scene').evaluate((node, property) => Number(getComputedStyle(node).getPropertyValue(property) || '0'), name)

try {
  await page.goto(base)
  if (desktop) {
    await page.getByRole('button', { name: 'Моя музыка', exact: true }).waitFor({ timeout: 20000 })
  } else {
    await page.locator('.mp-shell').waitFor({ timeout: 20000 })
    assert.equal(await page.evaluate(() => document.documentElement.dataset.platform), 'android')
  }
  await page.evaluate(text => {
    window.__lyricsCalls = []
    window.desktop = {
      saveState: async () => {},
      getTrackLyrics: async id => { window.__lyricsCalls.push(id); return { text: 'Первая строка второая', synced: text, source: 'lrclib' } },
      setFocusWindowMode: async () => {},
      onCommand: () => () => {}, onAppNotice: () => () => {}, onVkUpdate: () => () => {},
      vkPlaylistChange: () => () => {}, onVkPlayback: () => () => {}, onVkSpectrum: () => () => {}, onImportProgress: () => () => {},
    }
  }, synced)
  if (desktop) {
    const play = page.getByRole('button', { name: 'Воспроизвести', exact: true })
    if (await play.count()) await play.click()
    await page.locator('.player-wrap button[aria-label="Пауза"]').waitFor({ timeout: 10000 })
    await page.getByRole('button', { name: 'Смотреть текст песни', exact: true }).click()
    await page.locator('.scene-panel').waitFor({ timeout: 10000 })
  } else {
    await page.locator('.mp-tabbar button').filter({ hasText: /Библиотека|Музыка/ }).first().click()
    await page.locator('.mp-track-main').first().waitFor()
    await page.locator('.mp-track-main').first().click()
    await page.locator('.mp-mini-main').waitFor({ timeout: 10000 })
    await page.waitForTimeout(900)
    await page.locator('.mp-mini-main').click()
    await page.locator('.scene-panel').waitFor()
  }
  await page.waitForTimeout(1500)

  // 1. The old bar visualisations are gone: only the aura canvas stays around the cover.
  assert.equal(await page.locator('.pulse-scene .pulse-visualizer').count(), 0, 'no SVG bars/rings/ribbon inside the scene')
  assert.equal(await page.locator('.pulse-scene .scene-rings, .pulse-scene .scene-mobile-wave').count(), 0)
  assert.equal(await page.locator('.pulse-scene .scene-mobile-live, .pulse-scene .scene-live-bars').count(), 0, 'no live-sound pill or tiny bar indicators')
  assert.equal(await page.locator('.pulse-scene .scene-aura-canvas').count(), 1, 'one aura canvas around the artwork')
  assert.equal(await page.locator('.pulse-scene .scene-aura-canvas').evaluate(node => node.parentElement.classList.contains('scene-art-wrap')), true)
  assert.equal(await page.locator('.seek-visualizer').count(), 0, 'no ribbon under the progress bar')
  assert.equal(await page.locator('.pulse-visualizer').count(), 0, 'no geometric bars anywhere in the app')
  assert.equal(await page.locator('.scene-aura-canvas').first().getAttribute('data-tones'), 'palette', 'title palette when the track has no artwork')

  // 2. Geometry: the cover is centred, smaller than its square, never covered by the canvas.
  const geo = await page.evaluate(() => {
    const box = selector => { const node = document.querySelector(selector); if (!node) return null; const r = node.getBoundingClientRect(); return { left: r.left, top: r.top, width: r.width, height: r.height, right: r.right, bottom: r.bottom } }
    const wrap = box('.scene-art-wrap'), art = box('.scene-art'), canvas = box('.scene-aura-canvas')
    const canvasNode = document.querySelector('.scene-aura-canvas'), artNode = document.querySelector('.scene-art')
    const hit = document.elementFromPoint(art.left + art.width / 2, art.top + art.height / 2)
    const dock = box('.scene-mobile-dock')
    const buttons = [...document.querySelectorAll('.scene-mobile-dock > button')].map(node => { const r = node.getBoundingClientRect(); return { left: r.left, right: r.right, label: node.getAttribute('aria-label'), text: node.innerText.trim() } })
    return {
      wrap, art, canvas, dock, buttons,
      canvasZ: Number(getComputedStyle(canvasNode).zIndex), artZ: Number(getComputedStyle(artNode).zIndex),
      artRadius: getComputedStyle(artNode).borderTopLeftRadius,
      hitInsideArt: Boolean(hit && hit.closest('.scene-art')),
      canvasInArt: Boolean(hit && hit.closest('.scene-aura-canvas')),
      dockDisplay: dock ? getComputedStyle(document.querySelector('.scene-mobile-dock')).display : null,
      overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      sceneText: document.querySelector('.pulse-scene')?.innerText.slice(0, 60),
    }
  })
  const artRatio = geo.art.width / geo.wrap.width
  const canvasRatio = geo.canvas.width / geo.wrap.width
  assert.ok(geo.hitInsideArt && !geo.canvasInArt, 'the cover centre must hit the artwork, not the canvas')
  assert.ok(geo.canvasZ < geo.artZ, 'canvas is painted behind the cover, z ' + geo.canvasZ + ' vs ' + geo.artZ)
  assert.ok(Math.abs((geo.art.left + geo.art.width / 2) - (geo.wrap.left + geo.wrap.width / 2)) <= 1.5, 'cover must stay centred in its square')
  assert.ok(Math.abs((geo.art.top + geo.art.height / 2) - (geo.wrap.top + geo.wrap.height / 2)) <= 1.5, 'cover must stay centred vertically')
  assert.ok(geo.art.left >= geo.canvas.left && geo.art.right <= geo.canvas.right && geo.art.top >= geo.canvas.top && geo.art.bottom <= geo.canvas.bottom, 'canvas must extend past the cover on every side')
  assert.ok(artRatio > .6 && artRatio < .9, 'cover keeps a margin for the aura, ratio ' + artRatio.toFixed(3))
  assert.ok(canvasRatio > 1.25 && canvasRatio < 1.55, 'canvas bleeds beyond the square, ratio ' + canvasRatio.toFixed(3))
  assert.ok(geo.overflow <= 1, 'scene must not overflow horizontally, got ' + geo.overflow)
  if (!desktop) {
    assert.ok(Math.abs(artRatio - .84) < .02, 'phone cover uses 84% of its square, got ' + artRatio.toFixed(3))
    assert.ok(geo.dock && geo.dockDisplay !== 'none', 'phone dock is visible')
    assert.equal(geo.buttons.length, 2, 'dock carries exactly two actions: lyrics and queue')
    assert.ok(geo.buttons[0].left < geo.dock.left + geo.dock.width * .35, 'Текст sits on the left')
    assert.ok(geo.buttons[geo.buttons.length - 1].right > geo.dock.left + geo.dock.width * .8, 'Очередь sits on the right')
    assert.ok(!/Живой звук/i.test(geo.sceneText), 'the LIVE pill text is gone')
  }

  // 3. Live reaction: the canvas is painted, moves with the beat and settles when paused.
  let maxBeat = 0, maxLevel = 0, sawAudio = false
  const playing = []
  for (let index = 0; index < 16; index++) {
    maxBeat = Math.max(maxBeat, await sceneNumber('--beat'))
    maxLevel = Math.max(maxLevel, await sceneNumber('--level'))
    if (await page.locator('.pulse-scene').getAttribute('data-audio') === 'true') sawAudio = true
    playing.push(await stats())
    await page.waitForTimeout(70)
  }
  assert.ok(sawAudio, 'the scene must report a live analyser signal')
  assert.ok(maxLevel > .05, 'measured level drives the scene, got ' + maxLevel)
  assert.ok(maxBeat > .3, 'real low-band onsets must produce beat pulses, got ' + maxBeat)
  assert.ok(playing.every(Boolean), 'canvas readable')
  const sums = playing.map(item => item.sum)
  const playMax = Math.max(...sums), playMin = Math.min(...sums), playLit = Math.max(...playing.map(item => item.lit))
  assert.ok(playMax > 0, 'the aura must actually paint pixels')
  assert.ok(playLit > 40, 'the aura covers a ring around the cover, lit samples: ' + playLit)
  assert.ok(playMax > playMin * 1.04 || playMax - playMin > 300, 'aura brightness must follow the beat, sums ' + JSON.stringify(sums))
  const avg = list => list.reduce((total, value) => total + value, 0) / Math.max(1, list.length)
  const xs = playing.map(item => item.beat), ys = playing.map(item => item.sum)
  const mx = avg(xs), my = avg(ys)
  let cov = 0, varX = 0, varY = 0
  for (let index = 0; index < xs.length; index++) { cov += (xs[index] - mx) * (ys[index] - my); varX += (xs[index] - mx) ** 2; varY += (ys[index] - my) ** 2 }
  const correlation = cov / Math.sqrt(Math.max(1e-9, varX * varY))
  assert.ok(correlation > .5, 'aura brightness must move with the measured beat, r=' + correlation.toFixed(3))

  for (let index = 0; index < 80; index++) {
    if (await page.locator('.pulse-scene').getAttribute('data-beat') === 'true') break
    await page.waitForTimeout(30)
  }
  await page.screenshot({ path: shot('scene-aura-beat') })
  maxBeat = Math.max(maxBeat, await sceneNumber('--beat'))
  await page.screenshot({ path: shot('scene-aura') })

  // 4. Pausing: the halo settles to rest and parks its frame loop (identical pixels between polls).
  await page.locator('.scene-play').click()
  await page.waitForTimeout(2400)
  const restSeries = []
  for (let index = 0; index < 7; index++) { restSeries.push((await stats()).sum); await page.waitForTimeout(140) }
  const restA = { sum: restSeries[restSeries.length - 1] }
  assert.ok(restSeries.every(value => value === restA.sum), 'paused aura must be perfectly still, got ' + JSON.stringify(restSeries))
  assert.ok(restA.sum < playMax, 'resting halo is calmer than the playing one, rest ' + restA.sum + ' vs ' + playMax)
  assert.equal(await page.locator('.pulse-scene').getAttribute('data-audio'), 'false', 'analyser state resets on pause')
  await page.screenshot({ path: shot('scene-aura-rest') })

  // Resume: the aura wakes up again.
  await page.locator('.scene-play').click()
  await page.waitForTimeout(1400)
  let resumedMax = 0
  for (let index = 0; index < 12; index++) { resumedMax = Math.max(resumedMax, (await stats()).sum); await page.waitForTimeout(70) }
  assert.ok(resumedMax > restA.sum * 1.05, 'aura must wake up when playback resumes, resumed ' + resumedMax + ' vs rest ' + restA.sum)

  if (!desktop) {
    // 5. Lyrics on demand: compact stage with the miniature cover still wrapped by its aura.
    await page.locator('.scene-mobile-dock > button').first().click()
    await page.locator('.scene-lyrics').waitFor({ timeout: 5000 })
    await page.getByText('Первая строка', { exact: false }).first().waitFor({ timeout: 5000 })
    assert.equal(await page.locator('.pulse-scene.is-lyrics').count(), 1)
    assert.equal(await page.locator('.scene-mobile-dock > button').first().getAttribute('aria-pressed'), 'true')
    await page.waitForTimeout(1300)
    assert.ok((await page.locator('.scene-lyrics-scroll p.is-active').count()) >= 1, 'timed line highlight must work')
    const fill = await page.locator('.scene-lyrics-scroll p.is-active').first().evaluate(node => node.style.getPropertyValue('--line-progress'))
    assert.ok(Number(fill) >= 0 && Number(fill) <= 1, 'line fill stays bounded, got ' + fill)
    const lyricsLayout = await page.evaluate(() => {
      const panel = document.querySelector('.scene-panel')
      const card = document.querySelector('.scene-lyrics')?.getBoundingClientRect()
      const dock = document.querySelector('.scene-mobile-dock')?.getBoundingClientRect()
      const wrap = document.querySelector('.scene-art-wrap')?.getBoundingClientRect()
      const art = document.querySelector('.scene-art')?.getBoundingClientRect()
      const canvas = document.querySelector('.scene-aura-canvas')?.getBoundingClientRect()
      return {
        overflow: (panel?.scrollHeight || 0) - (panel?.clientHeight || 0),
        cardTop: card?.top || 0, cardBottom: card?.bottom || 0, dockTop: dock?.top || 0,
        wrapWidth: wrap?.width || 0, wrapHeight: wrap?.height || 0, artWidth: art?.width || 0,
        canvasLeft: canvas?.left || 0, canvasWidth: canvas?.width || 0,
        canvasHeight: canvas?.height || 0, wrapLeft: wrap?.left || 0,
      }
    })
    assert.ok(lyricsLayout.overflow <= 4, 'compact lyrics mode must fit the phone scene, got ' + lyricsLayout.overflow)
    assert.ok(lyricsLayout.cardTop >= 0 && lyricsLayout.cardBottom <= lyricsLayout.dockTop + 1, 'lyrics card must sit above the dock')
    assert.ok(lyricsLayout.wrapWidth >= 60 && lyricsLayout.wrapWidth <= 100, 'lyrics mode uses the miniature cover, got ' + lyricsLayout.wrapWidth)
    assert.ok(lyricsLayout.artWidth < lyricsLayout.wrapWidth, 'miniature cover still leaves room for the aura, ' + lyricsLayout.artWidth + ' of ' + lyricsLayout.wrapWidth)
    assert.ok(lyricsLayout.canvasWidth > lyricsLayout.wrapWidth * 1.25, 'aura canvas still wraps the miniature cover')
    await page.screenshot({ path: shot('scene-aura-lyrics') })
    await page.locator('.scene-mobile-dock > button').first().click()
    await page.locator('.scene-lyrics').waitFor({ state: 'detached', timeout: 4000 })
    assert.equal(await page.locator('.pulse-scene.is-lyrics').count(), 0)
  }
  assert.deepEqual(errors, [])
  console.log('correlation', correlation.toFixed(3))
  console.log(JSON.stringify({ ok: true, viewport: suffix, artRatio: Number(artRatio.toFixed(3)), canvasRatio: Number(canvasRatio.toFixed(3)), artRadius: geo.artRadius, playMin, playMax, playLit, rest: restA.sum, resumedMax, maxBeat, maxLevel, canvasPixels: playing[0].width + 'x' + playing[0].height }))
} finally { await browser.close() }


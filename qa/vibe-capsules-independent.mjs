import { chromium } from 'playwright'
import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'

const base = process.env.PULSE_QA_URL || 'http://127.0.0.1:5207'
const desktop = process.env.PULSE_QA_DESKTOP === '1'
const output = new URL('./tmp-vibe-visual/', import.meta.url)
await mkdir(output, { recursive: true })
const W = desktop ? 1440 : Number(process.env.PULSE_QA_WIDTH || 390)
const H = desktop ? 900 : Number(process.env.PULSE_QA_HEIGHT || 844)
const suffix = desktop ? 'desktop' : W + 'x' + H
const shot = name => fileURLToPath(new URL(name + '-' + suffix + '.png', output))

const rate = 8000, samples = rate * 4
const wav = Buffer.alloc(44 + samples * 2)
wav.write('RIFF', 0); wav.writeUInt32LE(wav.length - 8, 4); wav.write('WAVEfmt ', 8); wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22); wav.writeUInt32LE(rate, 24); wav.writeUInt32LE(rate * 2, 28); wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34); wav.write('data', 36); wav.writeUInt32LE(wav.length - 44, 40)
for (let index = 0; index < samples; index++) {
  const value = .28 * Math.sin(2 * Math.PI * 220 * index / rate)
  wav.writeInt16LE(Math.round(value * 32767), 44 + index * 2)
}

const GENRES = ['Русский рок', 'Инди', 'Электроника', 'Поп', 'Классика', 'Хип-хоп', 'Джаз']
const energies = [.96, .9, .86, .8, .76, .62, .5, .42, .3, .24, .18, .12, .55, .6, .4, .66, .34, .72, .28, .48]
const darks = [.1, .12, .18, .2, .22, .45, .5, .55, .7, .82, .88, .92, .3, .4, .55, .63, .34, .5, .72, .28]
const now = Date.now()
const tracks = Array.from({ length: 20 }, (_, index) => ({
  id: 'vibe-' + index, title: 'Трек ' + (index + 1) + ' · Ночной город', artist: 'Артист ' + ((index % 7) + 1), album: 'Вайб-альбом ' + ((index % 3) + 1),
  duration: 170 + index, artwork: undefined, url: base + '/__qa/tone.wav', source: 'local',
  addedAt: now - index * 46 * 3_600_000, available: true, genre: GENRES[index % GENRES.length], releaseYear: 2015 + (index % 9),
  artistRefs: [{ id: 'vk-' + ((index % 7) + 1), name: 'Артист ' + ((index % 7) + 1) }],
}))
const history = ['vibe-0', 'vibe-0', 'vibe-1', 'vibe-1', 'vibe-2', 'vibe-3', 'vibe-4', 'vibe-5', 'vibe-6', 'vibe-7', 'vibe-8', 'vibe-9', 'vibe-10']
const moods = tracks.map((track, index) => [track.id, { energy: energies[index], dark: darks[index], confidence: .85, updatedAt: now - index * 1000 }])
const tastes = tracks.map((track, index) => [track.id, {
  energy: energies[index], dark: darks[index], confidence: .85, genre: track.genre, year: track.releaseYear, exposure: 3,
  ...(index === 0 || index === 5 || index === 12 ? { verdict: 'like' } : {}), ...(index === 11 ? { verdict: 'dislike' } : {}),
}])
const state = {
  version: 1, tracks, playlists: [], queue: tracks.map(item => item.id), history, currentTrackId: null, position: 0,
  settings: { theme: 'dark', palette: 'graphite', accent: '#bdff62', style: 'minimal', density: 'comfortable', textScale: 1, reducedMotion: false, volume: .7, repeat: 'off', shuffle: false, closeToTray: false, autoplay: false, autoSkip: true, visualizerEnabled: true, ambientEffects: true, equalizer: { enabled: false, preamp: 0, bands: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0] } },
}

const browser = await chromium.launch({ channel: 'msedge', headless: true })
const context = desktop
  ? await browser.newContext({ viewport: { width: W, height: H }, deviceScaleFactor: 2 })
  : await browser.newContext({ viewport: { width: W, height: H }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36' })
const page = await context.newPage()
const errors = []
page.on('pageerror', error => errors.push(error.message))
await page.route('**/__qa/tone.wav', route => {
  const range = route.request().headers()['range']
  if (range) {
    const match = /bytes=(\d+)-(\d*)/.exec(range)
    const start = match ? Number(match[1]) : 0, end = match && match[2] ? Math.min(Number(match[2]), wav.length - 1) : wav.length - 1
    return route.fulfill({ status: 206, headers: { 'Content-Type': 'audio/wav', 'Accept-Ranges': 'bytes', 'Content-Range': 'bytes ' + start + '-' + end + '/' + wav.length, 'Content-Length': String(end - start + 1) }, body: wav.subarray(start, end + 1) })
  }
  return route.fulfill({ contentType: 'audio/wav', headers: { 'Accept-Ranges': 'bytes' }, body: wav })
})
await page.addInitScript(value => {
  localStorage.setItem('pulse-preview', JSON.stringify(value.state))
  localStorage.setItem('pulse.mood-profiles.v1', JSON.stringify(value.moods))
  localStorage.setItem('pulse.sound-preferences.v2', JSON.stringify(value.tastes))
  if (!localStorage.getItem('pulse.vibe.pins.v1')) localStorage.setItem('pulse.vibe.pins.v1', '[]')
  if (!window.matchMedia('(pointer: coarse)').matches) return
  window.PulseAndroid = { updatePlayback() {}, shareText() {}, getInsets() { return JSON.stringify({ top: 28, bottom: 16, left: 0, right: 0 }) } }
}, { state, moods, tastes })

const openVibe = async () => {
  if (desktop) {
    await page.locator('.main-nav button', { hasText: 'Вайб' }).click()
  } else {
    await page.locator('.mp-tabbar button', { hasText: 'Вайб' }).click()
  }
  await page.locator('.vibe-view').waitFor({ timeout: 15000 })
  await page.waitForTimeout(350)
}
const metrics = () => page.evaluate(() => {
  const box = selector => { const node = document.querySelector(selector); if (!node) return null; const r = node.getBoundingClientRect(); return { left: Math.round(r.left), top: Math.round(r.top), width: Math.round(r.width), height: Math.round(r.height), right: Math.round(r.right), bottom: Math.round(r.bottom) } }
  const tabbar = document.querySelector('.mp-tabbar'), indicator = document.querySelector('.mp-tab-indicator')
  return {
    ids: [...document.querySelectorAll('.vibe-capsule-card')].map(node => node.getAttribute('data-capsule-id')),
    kinds: [...document.querySelectorAll('.vibe-capsule-card')].map(node => node.getAttribute('data-kind')),
    activeId: document.querySelector('.vibe-capsule-card.is-active')?.getAttribute('data-capsule-id') || null,
    pinned: document.querySelectorAll('.vibe-capsule-card.is-pinned').length,
    rows: document.querySelectorAll('.vibe-main-panel .track-row').length,
    panel: document.querySelector('.vibe-main-panel')?.getAttribute('data-vibe-panel') || null,
    panelTitle: document.querySelector('.vibe-main-panel h2')?.textContent?.trim() || '',
    overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    pageHeadingDisplay: document.querySelector('.vibe-view > .page-heading') ? getComputedStyle(document.querySelector('.vibe-view > .page-heading')).display : null,
    mobileHeading: Boolean(document.querySelector('.mp-vibe-head')),
    tabCount: tabbar ? tabbar.querySelectorAll('button').length : 0,
    tabColumns: tabbar ? getComputedStyle(tabbar).gridTemplateColumns.split(' ').length : 0,
    tabbar: box('.mp-tabbar'), indicator: box('.mp-tab-indicator'), indicatorWidth: indicator ? Math.round(indicator.getBoundingClientRect().width) : 0,
    expectedIndicator: tabbar ? (tabbar.getBoundingClientRect().width - parseFloat(getComputedStyle(tabbar).paddingLeft) - parseFloat(getComputedStyle(tabbar).paddingRight) - (parseFloat(getComputedStyle(tabbar).columnGap) || 0) * 5) / 6 : 0,
    navLabels: tabbar ? [...tabbar.querySelectorAll('button span')].map(node => ({ text: node.textContent, clipped: node.scrollWidth > node.clientWidth + 1 })) : [],
    mainBox: box('.vibe-main-panel'), seedBox: box('.vibe-seed-panel'),
    dockVisible: Boolean(document.querySelector('.mp-dock')),
  }
})

try {
  await page.goto(base)
  await page.waitForTimeout(1200)
  await page.evaluate(() => {
    window.desktop = {
      saveState: async () => {}, setFocusWindowMode: async () => {},
      getTrackLyrics: async () => ({ text: '', synced: '' }),
      onCommand: () => () => {}, onAppNotice: () => () => {}, onVkUpdate: () => () => {},
      vkPlaylistChange: () => () => {}, onVkPlayback: () => () => {}, onVkSpectrum: () => () => {}, onImportProgress: () => () => {},
    }
  })
  if (desktop) await page.locator('.main-nav button', { hasText: 'Вайб' }).waitFor({ timeout: 15000 })
  else await page.locator('.mp-shell').waitFor({ timeout: 15000 })
  await openVibe()

  const initial = await metrics()
  for (const required of ['energy-high', 'energy-calm', 'energy-dark', 'repeat', 'forgotten', 'fresh']) assert.ok(initial.ids.includes(required), 'missing capsule ' + required)
  assert.ok(initial.ids.some(id => id.startsWith('moment-')), 'moment capsule exists')
  assert.ok(initial.ids.some(id => id.startsWith('season-')), 'season capsule exists')
  assert.ok(initial.rows > 0, 'selected capsule shows tracks')
  assert.ok(initial.overflow <= 1, 'no page horizontal overflow: ' + initial.overflow)
  if (desktop) {
    assert.equal(initial.pageHeadingDisplay !== 'none', true)
  } else {
    assert.equal(initial.pageHeadingDisplay, 'none', 'embedded view hides duplicate heading')
    assert.equal(initial.mobileHeading, true)
    assert.equal(initial.tabCount, 6)
    assert.equal(initial.tabColumns, 6)
    assert.ok(Math.abs(initial.indicatorWidth - initial.expectedIndicator) <= 2, 'indicator width matches sixth: ' + JSON.stringify({ width: initial.indicatorWidth, expected: initial.expectedIndicator, tabbar: initial.tabbar, viewport: W, suffix }))
    assert.equal(initial.navLabels.some(item => item.clipped), false, 'tab labels are not clipped: ' + JSON.stringify(initial.navLabels))
    assert.equal(initial.dockVisible, true)
  }
  await page.screenshot({ path: shot('vibe-initial') })

  // Pin the active capsule, reload, and check the snapshot is still first.
  const activeBefore = initial.activeId
  const activeTitle = initial.panelTitle
  await page.locator('.vibe-capsule-card.is-active .vibe-capsule-pin').click()
  await page.waitForFunction(() => document.querySelectorAll('.vibe-capsule-card.is-pinned').length === 1)
  let storedPins = await page.evaluate(() => JSON.parse(localStorage.getItem('pulse.vibe.pins.v1') || '[]'))
  assert.equal(storedPins.length, 1)
  assert.equal(storedPins[0].title, activeTitle)
  await page.reload()
  await page.waitForTimeout(1100)
  await page.evaluate(() => {
    window.desktop = {
      saveState: async () => {}, setFocusWindowMode: async () => {}, getTrackLyrics: async () => ({ text: '', synced: '' }),
      onCommand: () => () => {}, onAppNotice: () => () => {}, onVkUpdate: () => () => {}, vkPlaylistChange: () => () => {}, onVkPlayback: () => () => {}, onVkSpectrum: () => () => {}, onImportProgress: () => () => {},
    }
  })
  if (desktop) await page.locator('.main-nav button', { hasText: 'Вайб' }).waitFor({ timeout: 15000 })
  else await page.locator('.mp-shell').waitFor({ timeout: 15000 })
  await openVibe()
  const afterReload = await metrics()
  assert.equal(afterReload.ids[0], 'pin:' + storedPins[0].id, 'pinned snapshot is first after reload')
  assert.equal(afterReload.ids[0].startsWith('pin:'), true)
  assert.equal(afterReload.activeId, 'pin:' + storedPins[0].id)
  assert.equal(afterReload.pinned, 1)
  assert.ok(afterReload.ids.includes(activeBefore), 'dynamic capsule remains alongside the pin')
  await page.screenshot({ path: shot('vibe-pinned') })
  await page.locator('.vibe-capsule-card.is-pinned .vibe-capsule-pin').click()
  await page.waitForFunction(() => document.querySelectorAll('.vibe-capsule-card.is-pinned').length === 0)
  storedPins = await page.evaluate(() => JSON.parse(localStorage.getItem('pulse.vibe.pins.v1') || '[]'))
  assert.equal(storedPins.length, 0)

  // Seed builder: suggestion + found-in-library result, then find similar.
  await page.locator('.vibe-seed-suggestion').first().click()
  await page.locator('.vibe-seed-chip').first().waitFor()
  assert.equal(await page.locator('.vibe-seed-chip').count(), 1)
  await page.locator('.vibe-seed-search input').fill('Трек 12')
  await page.locator('.vibe-seed-suggestion').first().waitFor()
  await page.locator('.vibe-seed-suggestion').first().click()
  await page.waitForFunction(() => document.querySelectorAll('.vibe-seed-chip').length === 2)
  assert.equal(await page.locator('.vibe-seed-options .vibe-seed-suggestion').first().isVisible(), true)
  await page.locator('.vibe-match-button').click()
  await page.locator('.vibe-results-panel').waitFor()
  await page.waitForTimeout(desktop ? 250 : 650)
  const results = await page.evaluate(() => ({
    rows: document.querySelectorAll('.vibe-results-panel .track-row').length,
    reasons: [...document.querySelectorAll('.vibe-results-panel .vibe-reason')].map(node => node.textContent.trim()),
    seeds: document.querySelectorAll('.vibe-result-seeds > span').length,
    overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    panelTop: Math.round(document.querySelector('.vibe-results-panel').getBoundingClientRect().top),
  }))
  assert.ok(results.rows > 0, 'similar results exist')
  assert.ok(results.reasons.length >= results.rows, 'every result has a reason')
  assert.equal(results.seeds, 2)
  assert.ok(results.overflow <= 1, 'results do not overflow horizontally')
  await page.screenshot({ path: shot('vibe-results') })

  await page.locator('.vibe-results-panel button', { hasText: 'К капсуле' }).click()
  await page.waitForFunction(() => !document.querySelector('.vibe-results-panel'))
  const mainButton = page.locator('.vibe-main-panel .primary-button').first()
  await mainButton.scrollIntoViewIfNeeded()
  await mainButton.click()
  await page.waitForTimeout(900)
  const played = await page.evaluate(() => ({
    activeRows: document.querySelectorAll('.vibe-main-panel .track-row.active').length,
    miniPlayer: Boolean(document.querySelector('.mp-mini-player, .player-bar')),
    button: document.querySelector('.vibe-main-panel .primary-button')?.textContent?.trim() || '',
  }))
  assert.ok(played.activeRows >= 0)
  assert.ok(played.miniPlayer || /Пауза|Продолжить/.test(played.button), 'play action reaches the player')
  if (errors.length) throw new Error('page errors: ' + errors.join(' | '))
  console.log(JSON.stringify({ ok: true, suffix, initial, afterReload: { first: afterReload.ids[0], pinned: afterReload.pinned }, results, played, errors }, null, 2))
} finally {
  await browser.close()
}

// Browser contract test with a real audio element and a mocked desktop bridge.
// This validates frontend behaviour; it does not prove native VK/SoundCloud
// playback or runtime behaviour on macOS.
import { chromium } from '@playwright/test'
import { createServer } from 'node:http'
import { readFile, mkdir } from 'node:fs/promises'
import { extname, resolve } from 'node:path'
import assert from 'node:assert/strict'

const PORT = Number(process.env.PULSE_STABILITY_PORT || 5299)
const ORIGIN = `http://127.0.0.1:${PORT}`
const SAMPLE = Buffer.alloc(8000 * 2 * 75)
for (let i = 0; i < SAMPLE.length / 2; i++) SAMPLE.writeInt16LE(Math.round(4500 * Math.sin(i * 2 * Math.PI * 440 / 8000)), i * 2)
const WAV = Buffer.concat([Buffer.from('RIFF0000WAVEfmt '), Buffer.from([16, 0, 0, 0, 1, 0, 1, 0, 0x40, 0x1f, 0, 0, 128, 0x3e, 0, 0, 2, 0, 16, 0]), Buffer.from('data0000data'), SAMPLE])
WAV.writeUInt32LE(WAV.length - 8, 4); WAV.writeUInt32LE(SAMPLE.length, 40)

const sleep = ms => new Promise(done => setTimeout(done, ms))
const closeTo = (actual, expected, epsilon, label) => assert.ok(Math.abs(actual - expected) <= epsilon, `${label}: expected ${expected} ± ${epsilon}, got ${actual}`)

function makeSeed(overrides = {}) {
  const tracks = Array.from({ length: 40 }, (_, i) => ({ id: `local-${i}`, title: `Вечер ${i + 1}`, artist: ['Север', 'Лимон', 'Окно'][i % 3], album: 'Тихие записи', duration: 75, addedAt: 100 + i, available: true, url: `${ORIGIN}/assets/memory.wav?x=${i}`, source: 'local' }))
  const catalog = Array.from({ length: 48 }, (_, i) => ({ ...tracks[i], id: `unrated-${i}`, source: 'vk', artist: `Новый артист ${i}`, remote: { ownerId: 3, audioId: 100 + i, inLibrary: false } }))
  return {
    version: 1, tracks, queue: tracks.map(track => track.id), queueSource: tracks.map(track => track.id), currentTrackId: null, position: 0, history: ['local-5'],
    playlists: [{ id: 'one', title: 'Зимний маршрут', trackIds: tracks.slice(12).map(track => track.id), createdAt: 1 }], catalog,
    settings: {
      theme: 'dark', volume: .7, visualizerEnabled: false, reducedMotion: false, autoSkip: false, autoplay: false, shuffle: true, repeat: 'off',
      style: 'minimal', textScale: 1, density: 'comfortable', networkBypass: false, ...overrides,
    },
  }
}

async function startFixture() {
  const server = createServer(async (req, res) => {
    try {
      const path = req.url.split('?')[0]
      if (path === '/assets/memory.wav') {
        res.setHeader('Accept-Ranges', 'bytes'); res.setHeader('Content-Type', 'audio/wav'); res.setHeader('Access-Control-Allow-Origin', ORIGIN); res.setHeader('Cache-Control', 'no-store')
        if (req.headers.range) {
          const [startText, endText] = req.headers.range.replace('bytes=', '').split('-')
          const start = Number(startText) || 0, total = WAV.length, end = endText ? Math.min(total - 1, Number(endText)) : total - 1
          res.statusCode = 206; res.setHeader('Content-Range', `bytes ${start}-${end}/${total}`); res.setHeader('Content-Length', end - start + 1); res.end(WAV.subarray(start, end + 1))
        } else { res.setHeader('Content-Length', WAV.length); res.end(WAV) }
        return
      }
      if (path.startsWith('/assets/')) {
        const extension = extname(path)
        const data = await readFile(resolve('dist', 'assets', path.split('/').at(-1)))
        res.setHeader('Cache-Control', 'no-store')
        res.setHeader('Content-Type', extension === '.js' ? 'text/javascript' : extension === '.css' ? 'text/css' : extension === '.ttf' ? 'font/ttf' : 'application/octet-stream')
        res.end(data); return
      }
      res.setHeader('Cache-Control', 'no-store'); res.setHeader('Content-Type', 'text/html; charset=utf-8'); res.end(await readFile('dist/index.html'))
    } catch { res.statusCode = 404; res.end() }
  })
  await new Promise(done => server.listen(PORT, '127.0.0.1', done))
  const browser = await chromium.launch({ channel: 'msedge', headless: true, args: ['--autoplay-policy=no-user-gesture-required'] })
  return { server, browser }
}

async function newPage(browser, { seed = makeSeed(), initialDial = { energy: .58, dark: .38, novelty: .35 }, getDialDelay = 0, saveDialDelay = 0, viewport = { width: 1440, height: 960 }, exposeStateWrites = false, hasTouch = false } = {}) {
  const context = await browser.newContext({ viewport, colorScheme: 'dark', hasTouch })
  const page = await context.newPage(); page.setDefaultTimeout(8000)
  const dialState = { value: structuredClone(initialDial) }, dialWrites = [], stateWrites = [], errors = []
  page.on('pageerror', error => errors.push(error.message))
  if (exposeStateWrites) await page.exposeFunction('__qaPersistState', async state => { stateWrites.push({ at: Date.now(), volume: state.settings.volume }) })
  await page.exposeFunction('__qaGetDial', async () => { if (getDialDelay) await sleep(getDialDelay); return structuredClone(dialState.value) })
  await page.exposeFunction('__qaSaveDial', async value => {
    const entry = { value: structuredClone(value), started: Date.now(), finished: 0 }
    dialWrites.push(entry)
    if (saveDialDelay) await sleep(saveDialDelay)
    dialState.value = structuredClone(value); entry.finished = Date.now()
  })
  await page.addInitScript(raw => {
    const fixture = JSON.parse(raw)
    let persisted = structuredClone(fixture)
    window.__api = { saves: [], requests: [], added: [], eq: { graphs: 0, applies: [], destroys: 0 }, audio: null, pointerId: null }
    const NativeAudio = window.Audio
    window.Audio = function (...args) { const element = new NativeAudio(...args); window.__api.audio = element; return element }
    window.Audio.prototype = NativeAudio.prototype
    window.addEventListener('pointerdown', event => { window.__api.pointerId = event.pointerId }, true)
    window.__api.saved = async () => structuredClone(persisted)
    const noop = () => () => {}, unconfigured = { configured: false, connected: false, message: '' }
    window.desktop = {
      getDial: async () => window.__qaGetDial(), saveDial: async value => window.__qaSaveDial(value),
      getState: async () => structuredClone(persisted),
      saveState: async state => { persisted = structuredClone(state); window.__api.saves.push({ at: performance.now(), settings: structuredClone(state.settings) }); if (window.__qaPersistState) await window.__qaPersistState(state) },
      onCommand: noop, onVkUpdate: noop, onCloseRequest: callback => { window.__api.closeRequest = callback; return noop() }, onImportProgress: noop, onAppNotice: noop, onPlayback: noop,
      getVkStatus: async () => ({ state: 'disconnected' }), soundCloudStatus: async () => ({ ...unconfigured, configured: true, mode: 'direct' }),
      serviceImportStatus: async () => ({ spotify: unconfigured, yandex: unconfigured, soundcloud: unconfigured }),
      getEqualizerPreferences: async () => ({}), getAudioPreferences: async () => ({}), checkSoundCloudConnection: async () => ({ ...unconfigured, message: 'Проверено' }),
      vkWebControl: async request => { window.__api.requests.push(request); return { accepted: true } },
      artistMusic: async request => ({ tracks: request?.action === 'artist' ? [] : fixture.catalog }),
      saveSoundCloudTrack: async id => { window.__api.added.push(id); return { id, title: 'Test', artist: 'Test', duration: 30, source: 'soundcloud', available: true, url: `${location.origin}/assets/memory.wav` } },
      addVkTrack: async track => { window.__api.added.push(track.id); return { addedTrack: { ...track, remote: { ...track.remote, inLibrary: true } } } },
    }
  }, JSON.stringify(seed))
  await page.goto(ORIGIN)
  await page.locator('.track-index').first().waitFor()
  return { context, page, errors, dialState, dialWrites, stateWrites }
}

async function playFirst(page) {
  await page.locator('.track-index').first().click()
  await page.waitForFunction(() => window.__api.audio && !window.__api.audio.paused, null, { timeout: 10000 })
  await page.waitForTimeout(160)
}

async function nav(page, label) {
  await page.locator('.main-nav .nav-item').filter({ hasText: new RegExp(`^${label}$`) }).click()
}

async function openSettingsTab(page, label) {
  await page.locator('.sidebar .nav-item').filter({ hasText: /^Настройки$/ }).click()
  await page.locator('.settings-nav button').filter({ hasText: label }).click()
}

async function pointerDrag(page, locator, { fromX = .5, toX = .5, fromY = .5, toY = .5, steps = 16, cancel = '', continueAfterCancel = 0 } = {}) {
  const box = await locator.boundingBox(); assert.ok(box, 'slider has a visible bounding box')
  const startX = box.x + box.width * fromX, endX = box.x + box.width * toX
  const startY = box.y + box.height * fromY, endY = box.y + box.height * toY
  await page.mouse.move(startX, startY); await page.mouse.down()
  for (let step = 1; step <= steps; step++) {
    await page.mouse.move(startX + (endX - startX) * step / steps, startY + (endY - startY) * step / steps)
    await page.waitForTimeout(12)
  }
  if (cancel === 'escape') await page.keyboard.press('Escape')
  if (cancel === 'pointercancel') await page.evaluate(() => window.dispatchEvent(new PointerEvent('pointercancel', { pointerId: window.__api.pointerId })))
  if (cancel === 'escape' && continueAfterCancel) {
    const resumeX = endX + (startX - endX) * .4
    for (let step = 1; step <= continueAfterCancel; step++) { await page.mouse.move(endX + (resumeX - endX) * step / continueAfterCancel, endY); await page.waitForTimeout(12) }
  }
  await page.mouse.up()
}

async function testVolume(browser) {
  const { context, page, errors } = await newPage(browser)
  try {
    await playFirst(page)
    const button = page.locator('.volume-button'), slider = page.locator('.player-bar .volume-slider input')
    await button.hover(); await page.waitForTimeout(180)
    assert.equal(await page.locator('.volume-slider').evaluate(el => getComputedStyle(el).visibility), 'visible')
    const geometry = await page.evaluate(() => {
      const row = document.querySelector('.volume-slider-row').getBoundingClientRect(), control = document.querySelector('.volume-control').getBoundingClientRect()
      const popup = document.querySelector('.volume-slider'), style = getComputedStyle(popup)
      return { row: row.toJSON(), control: control.toJSON(), popup: popup.getBoundingClientRect().toJSON(), width: innerWidth, height: innerHeight, transform: style.transform, left: style.left, widthCss: style.width }
    })
    assert.ok(geometry.row.left >= 0 && geometry.row.right <= geometry.width && geometry.row.top >= 0, 'volume popup stays inside viewport')
    assert.ok(geometry.row.bottom <= geometry.control.top + 1.5, 'volume popup touches its button')

    const savesBefore = await page.evaluate(() => window.__api.saves.length)
    const box = await slider.boundingBox(); assert.ok(box)
    await page.mouse.move(box.x + box.width * .7, box.y + box.height / 2); await page.mouse.down()
    for (let i = 1; i <= 18; i++) { await page.mouse.move(box.x + box.width * (.7 - .48 * i / 18), box.y + box.height / 2); await page.waitForTimeout(12) }
    await page.waitForTimeout(70)
    const during = await page.evaluate(() => ({ input: Number(document.querySelector('.volume-slider input').value), audio: window.__api.audio.volume, saves: window.__api.saves.length, log: window.__api.saves.map(row => ({ at: row.at, volume: row.settings.volume })) }))
    assert.ok(during.input < .4 && during.input > .15, `dragged volume is intermediate: ${during.input}`)
    closeTo(during.audio, during.input, .012, 'live audio follows volume drag')
    assert.equal(during.saves, savesBefore, 'dragging volume does not serialize settings')
    await page.mouse.up(); await page.waitForTimeout(180)
    const afterDrag = await page.evaluate(async () => ({ input: Number(document.querySelector('.volume-slider input').value), audio: window.__api.audio.volume, saved: (await window.__api.saved()).settings.volume, saves: window.__api.saves.length }))
    closeTo(afterDrag.audio, afterDrag.input, .002, 'released audio volume')
    closeTo(afterDrag.saved, afterDrag.input, .002, 'released persisted volume')
    assert.equal(afterDrag.saves, savesBefore + 1, 'one settings write after release')

    const dragValue = afterDrag.input
    await slider.focus(); for (let i = 0; i < 7; i++) await page.keyboard.press('ArrowLeft')
    await page.waitForTimeout(180)
    const afterKeys = await page.evaluate(async () => ({ input: Number(document.querySelector('.volume-slider input').value), audio: window.__api.audio.volume, saved: (await window.__api.saved()).settings.volume, saves: window.__api.saves.length }))
    closeTo(afterKeys.input, dragValue - .07, .002, 'rapid keyboard volume input')
    closeTo(afterKeys.audio, afterKeys.input, .002, 'keyboard volume reaches audio')
    closeTo(afterKeys.saved, afterKeys.input, .002, 'keyboard volume is persisted')
    assert.ok(afterKeys.saves <= afterDrag.saves + 2, 'rapid keyboard input coalesces persistence')

    await button.click(); await page.waitForTimeout(160)
    const muted = await page.evaluate(async () => ({ input: Number(document.querySelector('.volume-slider input').value), audio: window.__api.audio.volume, saved: (await window.__api.saved()).settings.volume, pressed: document.querySelector('.volume-button').getAttribute('aria-pressed') }))
    assert.equal(muted.input, 0); assert.equal(muted.audio, 0); assert.equal(muted.saved, 0); assert.equal(muted.pressed, 'true')
    await button.click(); await page.waitForTimeout(160)
    const restored = await page.evaluate(async () => ({ input: Number(document.querySelector('.volume-slider input').value), audio: window.__api.audio.volume, saved: (await window.__api.saved()).settings.volume }))
    closeTo(restored.input, afterKeys.input, .002, 'mute restores visible value'); closeTo(restored.audio, afterKeys.input, .002, 'mute restores audio'); closeTo(restored.saved, afterKeys.input, .002, 'mute restores persisted value')

    const original = restored.input
    await pointerDrag(page, slider, { fromX: original, toX: .82, cancel: 'escape', continueAfterCancel: 6, steps: 10 }); await page.waitForTimeout(160)
    const cancelled = await page.evaluate(async () => ({ input: Number(document.querySelector('.volume-slider input').value), audio: window.__api.audio.volume, saved: (await window.__api.saved()).settings.volume }))
    closeTo(cancelled.input, original, .002, 'Escape restores thumb'); closeTo(cancelled.audio, original, .002, 'Escape restores audio'); closeTo(cancelled.saved, original, .002, 'Escape leaves saved value')

    await pointerDrag(page, slider, { fromX: original, toX: .18, cancel: 'pointercancel', steps: 10 }); await page.waitForTimeout(160)
    const pointerCancelled = await page.evaluate(async () => ({ input: Number(document.querySelector('.volume-slider input').value), audio: window.__api.audio.volume, saved: (await window.__api.saved()).settings.volume }))
    closeTo(pointerCancelled.input, original, .002, 'pointercancel restores thumb'); closeTo(pointerCancelled.audio, original, .002, 'pointercancel restores audio'); closeTo(pointerCancelled.saved, original, .002, 'pointercancel leaves saved value')

    const originalBox = await slider.boundingBox(); assert.ok(originalBox)
    const previewTarget = original < .5 ? Math.min(.85, original + .25) : Math.max(.15, original - .25)
    const pointerStart = originalBox.x + originalBox.width * original
    await page.mouse.move(pointerStart, originalBox.y + originalBox.height / 2); await page.mouse.down()
    const calibrationX = pointerStart + 2
    await page.mouse.move(calibrationX, originalBox.y + originalBox.height / 2); await page.waitForTimeout(30)
    const calibratedValue = Number(await slider.inputValue())
    const pointerFor = value => calibrationX + (value - calibratedValue) * originalBox.width
    const targetPointer = pointerFor(previewTarget), returnPointer = pointerFor(original)
    for (let i = 1; i <= 10; i++) { await page.mouse.move(calibrationX + (targetPointer - calibrationX) * i / 10, originalBox.y + originalBox.height / 2); await page.waitForTimeout(16) }
    await page.waitForTimeout(70)
    const previewed = await page.evaluate(() => window.__api.audio.volume)
    assert.ok(Math.abs(previewed - original) > .1, `intermediate preview reaches audio: ${previewed} from ${original}`)
    await page.mouse.move(returnPointer, originalBox.y + originalBox.height / 2); await page.waitForTimeout(40); await page.mouse.up(); await page.waitForTimeout(180)
    const returned = await page.evaluate(async () => ({ input: Number(document.querySelector('.volume-slider input').value), audio: window.__api.audio.volume, saved: (await window.__api.saved()).settings.volume }))
    closeTo(returned.input, original, .015, 'returning thumb before release restores input'); closeTo(returned.audio, original, .015, 'returning thumb after preview restores audio'); closeTo(returned.saved, original, .015, 'returning thumb preserves saved value')
    assert.deepEqual(errors, [])
    console.log('VOLUME', { drag: afterDrag.input, keyboard: afterKeys.input, geometry })
  } finally { await context.close() }
}

async function testVolumeGeometry(browser) {
  for (const viewport of [{ width: 1024, height: 768 }, { width: 760, height: 700 }]) {
    const { context, page, errors } = await newPage(browser, { viewport })
    try {
      await playFirst(page)
      const button = page.locator('.volume-button')
      await button.hover(); await page.waitForTimeout(180)
      const geometry = await page.evaluate(() => {
        const control = document.querySelector('.volume-control').getBoundingClientRect()
        const popup = document.querySelector('.volume-slider'), row = document.querySelector('.volume-slider-row').getBoundingClientRect()
        return { control: control.toJSON(), row: row.toJSON(), visibility: getComputedStyle(popup).visibility, width: innerWidth, height: innerHeight }
      })
      assert.equal(geometry.visibility, 'visible', `volume popup is visible at ${viewport.width}px`)
      assert.ok(geometry.row.left >= -0.5 && geometry.row.right <= geometry.width + 0.5 && geometry.row.top >= -0.5 && geometry.row.bottom <= geometry.height + 0.5, `volume popup stays inside ${viewport.width}x${viewport.height}: ${JSON.stringify(geometry.row)}`)
      assert.ok(geometry.row.bottom <= geometry.control.top + 1.5, `volume popup touches its button at ${viewport.width}px`)
      assert.deepEqual(errors, [])
    } finally { await context.close() }
  }
  const touch = await newPage(browser, { viewport: { width: 760, height: 700 }, hasTouch: true })
  try {
    await playFirst(touch.page)
    const geometry = await touch.page.evaluate(() => {
      const popup = document.querySelector('.volume-slider'), row = document.querySelector('.volume-slider-row').getBoundingClientRect(), control = document.querySelector('.volume-control').getBoundingClientRect()
      return { position: getComputedStyle(popup).position, visibility: getComputedStyle(popup).visibility, transform: getComputedStyle(popup).transform, row: row.toJSON(), control: control.toJSON(), width: innerWidth }
    })
    assert.equal(geometry.position, 'static', 'coarse-pointer volume uses inline horizontal layout')
    assert.equal(geometry.visibility, 'visible', 'coarse-pointer volume stays visible')
    assert.ok(geometry.row.left >= -0.5 && geometry.row.right <= geometry.width + 0.5 && geometry.row.height <= 34, 'coarse-pointer volume fits its compact row')
    await touch.page.locator('.volume-button').focus(); await touch.page.waitForTimeout(180)
    const focused = await touch.page.evaluate(() => {
      const popup = document.querySelector('.volume-slider'), row = document.querySelector('.volume-slider-row').getBoundingClientRect()
      return { transform: getComputedStyle(popup).transform, row: row.toJSON() }
    })
    assert.equal(focused.transform, 'none', 'coarse-pointer volume stays in place on focus')
    closeTo(focused.row.left, geometry.row.left, .5, 'coarse-pointer volume does not slide left on focus')
    assert.ok(focused.row.right <= geometry.width + 0.5, 'focused coarse-pointer volume stays inside the viewport')
    assert.deepEqual(touch.errors, [])
  } finally { await touch.context.close() }
  console.log('VOLUME GEOMETRY', '1024x768, 760x700, touch 760x700')
}

async function testSavedVolume(browser) {
  const { context, page, errors } = await newPage(browser, { seed: makeSeed({ volume: .3 }), exposeStateWrites: true })
  try {
    await playFirst(page)
    await page.waitForFunction(() => Math.abs(window.__api.audio.volume - .3) < .001, null, { timeout: 8000 })
    const loaded = await page.evaluate(async () => ({ input: Number(document.querySelector('.volume-slider input').value), audio: window.__api.audio.volume, saved: (await window.__api.saved()).settings.volume }))
    closeTo(loaded.input, .3, .002, 'restored profile shows saved volume'); closeTo(loaded.audio, .3, .002, 'restored profile applies saved volume to audio'); closeTo(loaded.saved, .3, .002, 'restored profile keeps saved volume')

    const button = page.locator('.volume-button'), slider = page.locator('.player-bar .volume-slider input')
    await button.hover(); await page.waitForTimeout(160)
    await slider.focus(); for (let i = 0; i < 40; i++) await page.keyboard.press('ArrowRight')
    await page.waitForTimeout(320)
    const committed = await page.evaluate(async () => ({ input: Number(document.querySelector('.volume-slider input').value), audio: window.__api.audio.volume, saved: (await window.__api.saved()).settings.volume }))
    closeTo(committed.input, .7, .002, 'rapid keyboard reaches previous default volume'); closeTo(committed.audio, .7, .002, 'rapid keyboard audio at previous default'); closeTo(committed.saved, .7, .002, 'exact previous default volume is persisted')

    const box = await slider.boundingBox(); assert.ok(box)
    await page.mouse.move(box.x + box.width * .7, box.y + box.height / 2); await page.mouse.down()
    for (let i = 1; i <= 12; i++) { await page.mouse.move(box.x + box.width * (.7 - .25 * i / 12), box.y + box.height / 2); await page.waitForTimeout(12) }
    await page.waitForTimeout(50)
    const previewVolume = Number(await slider.inputValue())
    const closed = await page.evaluate(async () => { try { await window.__api.closeRequest(); return { ok: true } } catch (error) { return { ok: false, error: String(error) } } })
    assert.equal(closed.ok, true, `close request saves an in-progress volume preview: ${JSON.stringify(closed)}`)
    const closedSaved = await page.evaluate(async () => (await window.__api.saved()).settings.volume)
    closeTo(closedSaved, previewVolume, .002, 'close request persists in-progress volume')
    await page.mouse.up(); await page.waitForTimeout(180)
    assert.deepEqual(errors, [])
    console.log('SAVED VOLUME', { loaded: loaded.audio, committed: committed.saved, closePreview: closedSaved })
  } finally { await context.close() }
}

async function testSeekbar(browser) {
  const { context, page, errors } = await newPage(browser)
  try {
    await playFirst(page)
    await page.waitForFunction(() => window.__api.audio?.duration > 70, null, { timeout: 8000 })
    const input = page.locator('.seek-input'), box = await input.boundingBox(); assert.ok(box)
    const before = await page.evaluate(() => ({ value: Number(document.querySelector('.seek-input').value), time: window.__api.audio.currentTime }))

    await page.mouse.move(box.x + box.width * .08, box.y + box.height / 2); await page.mouse.down()
    for (let i = 1; i <= 20; i++) { await page.mouse.move(box.x + box.width * (.08 + .60 * i / 20), box.y + box.height / 2); await page.waitForTimeout(12) }
    await page.waitForTimeout(70)
    const during = await page.evaluate(() => ({ value: Number(document.querySelector('.seek-input').value), time: window.__api.audio.currentTime, clock: document.querySelector('.seek-clock').textContent }))
    assert.ok(during.value > 43 && during.value < 58, `seek preview reaches target: ${during.value}`)
    assert.ok(during.time - before.time < 2.5, 'audio does not jump while seek preview is dragged')
    assert.equal(during.clock, `${Math.floor(during.value / 60)}:${Math.floor(during.value % 60).toString().padStart(2, '0')}`)
    await page.mouse.up()
    await page.waitForFunction(target => Math.abs(window.__api.audio.currentTime - target) < 2.5, during.value, { timeout: 8000 })
    const after = await page.evaluate(() => ({ value: Number(document.querySelector('.seek-input').value), time: window.__api.audio.currentTime }))
    assert.ok(after.time >= during.value - 1.5 && after.time <= during.value + 2.5, `release seeks audio to ${during.value}: ${after.time}`)

    const beforeCancel = await page.evaluate(() => ({ value: Number(document.querySelector('.seek-input').value), time: window.__api.audio.currentTime }))
    await page.mouse.move(box.x + box.width * Math.min(.95, beforeCancel.value / 75), box.y + box.height / 2); await page.mouse.down()
    for (let i = 1; i <= 10; i++) { await page.mouse.move(box.x + box.width * (Math.min(.95, beforeCancel.value / 75) * (1 - i / 10) + .12 * i / 10), box.y + box.height / 2); await page.waitForTimeout(12) }
    await page.keyboard.press('Escape')
    for (let i = 1; i <= 6; i++) { await page.mouse.move(box.x + box.width * (.12 + .55 * i / 6), box.y + box.height / 2); await page.waitForTimeout(12) }
    await page.mouse.up(); await page.waitForTimeout(180)
    const cancelled = await page.evaluate(() => ({ value: Number(document.querySelector('.seek-input').value), time: window.__api.audio.currentTime }))
    assert.ok(cancelled.value > beforeCancel.value - 4, `Escape restores seek position: ${cancelled.value}`)
    assert.ok(cancelled.time > beforeCancel.time - 1.5, 'Escape does not seek audio backwards')

    const beforePointerCancel = await page.evaluate(() => ({ value: Number(document.querySelector('.seek-input').value), time: window.__api.audio.currentTime }))
    await page.mouse.move(box.x + box.width * Math.min(.95, beforePointerCancel.value / 75), box.y + box.height / 2); await page.mouse.down()
    for (let i = 1; i <= 8; i++) { await page.mouse.move(box.x + box.width * (Math.min(.95, beforePointerCancel.value / 75) * (1 - i / 8) + .82 * i / 8), box.y + box.height / 2); await page.waitForTimeout(12) }
    await input.dispatchEvent('pointercancel', { pointerId: await page.evaluate(() => window.__api.pointerId), bubbles: true }); await page.mouse.up(); await page.waitForTimeout(180)
    const pointerCancelled = await page.evaluate(() => ({ value: Number(document.querySelector('.seek-input').value), time: window.__api.audio.currentTime }))
    assert.ok(pointerCancelled.value > beforePointerCancel.value - 4, `pointercancel restores seek position: ${pointerCancelled.value}`)
    assert.ok(pointerCancelled.time > beforePointerCancel.time - 1.5, 'pointercancel does not seek audio forward')

    const beforeKey = await page.evaluate(() => ({ value: Number(document.querySelector('.seek-input').value), time: window.__api.audio.currentTime }))
    await input.focus(); await page.keyboard.press('ArrowRight'); await page.waitForTimeout(320)
    const keyed = await page.evaluate(() => ({ value: Number(document.querySelector('.seek-input').value), time: window.__api.audio.currentTime }))
    closeTo(keyed.value, beforeKey.value + 5, .8, 'ArrowRight seeks five seconds while playback advances')
    assert.ok(keyed.time >= keyed.value - 1.5, `keyboard seek reaches audio: ${keyed.time} for ${keyed.value}`)
    assert.deepEqual(errors, [])
    console.log('SEEKBAR', { target: during.value, releasedAt: after.time, keyboard: keyed.value })
  } finally { await context.close() }
}

async function testSeekbarTrackSwitch(browser) {
  const { context, page, errors } = await newPage(browser)
  try {
    await playFirst(page)
    await page.waitForFunction(() => window.__api.audio?.duration > 70, null, { timeout: 8000 })
    const input = page.locator('.seek-input'), box = await input.boundingBox(); assert.ok(box)
    await page.mouse.move(box.x + box.width * .12, box.y + box.height / 2); await page.mouse.down()
    for (let i = 1; i <= 12; i++) { await page.mouse.move(box.x + box.width * (.12 + .5 * i / 12), box.y + box.height / 2); await page.waitForTimeout(10) }
    const nextTrackId = await page.evaluate(() => {
      const button = document.querySelectorAll('.track-index')[1]
      const id = button?.closest('.track-row')?.getAttribute('data-track-id')
      button?.click()
      return id
    })
    assert.ok(nextTrackId, 'a second library track is available for the switch test')
    await page.waitForFunction(id => document.querySelector(`.track-row[data-track-id="${id}"]`)?.classList.contains('active'), nextTrackId)
    await page.waitForFunction(() => window.__api.audio?.duration > 70, null, { timeout: 8000 })
    const fresh = await page.evaluate(() => window.__api.audio.currentTime)
    assert.ok(fresh < 3, `new track starts near the beginning: ${fresh}`)
    for (let i = 1; i <= 10; i++) { await page.mouse.move(box.x + box.width * (.62 + .22 * i / 10), box.y + box.height / 2); await page.waitForTimeout(12) }
    await page.waitForTimeout(120)
    const during = await page.evaluate(() => ({ time: window.__api.audio.currentTime, value: Number(document.querySelector('.seek-input').value) }))
    assert.ok(during.time < 5, `captured drag does not seek the replacement track: ${during.time}`)
    assert.ok(during.value < 5, `replacement seekbar ignores the previous track gesture: ${during.value}`)
    await page.mouse.up(); await page.waitForTimeout(180)
    const after = await page.evaluate(() => ({ time: window.__api.audio.currentTime, value: Number(document.querySelector('.seek-input').value) }))
    assert.ok(after.time < 6, `releasing the interrupted drag leaves the new track near its start: ${after.time}`)
    assert.ok(after.value < 6, `released interrupted drag does not jump the new track: ${after.value}`)
    assert.deepEqual(errors, [])
    console.log('SEEKBAR TRACK SWITCH', { fresh, during, after })
  } finally { await context.close() }
}

async function testStress(browser) {
  const { context, page, errors } = await newPage(browser)
  try {
    await playFirst(page)
    const button = page.locator('.volume-button'), slider = page.locator('.player-bar .volume-slider input')
    await button.hover(); await page.waitForTimeout(160)
    const savesBefore = await page.evaluate(() => window.__api.saves.length)
    await page.evaluate(() => {
      window.__frameProbe = { frames: [], running: true }
      let previous = performance.now()
      const tick = now => { window.__frameProbe.frames.push(now - previous); previous = now; if (window.__frameProbe.running) requestAnimationFrame(tick) }
      requestAnimationFrame(tick)
    })
    const box = await slider.boundingBox(); assert.ok(box)
    await page.mouse.move(box.x + box.width * .72, box.y + box.height / 2); await page.mouse.down()
    for (let i = 0; i < 260; i++) {
      const ratio = .08 + .84 * (.5 + .5 * Math.sin(i / 9))
      await page.mouse.move(box.x + box.width * ratio, box.y + box.height / 2)
    }
    await page.waitForTimeout(70)
    const during = await page.evaluate(() => ({ input: Number(document.querySelector('.volume-slider input').value), audio: window.__api.audio.volume, saves: window.__api.saves.length }))
    assert.equal(during.saves, savesBefore, 'stress drag performs no settings writes')
    closeTo(during.audio, during.input, .012, 'stress drag keeps audio in sync')
    await page.mouse.up(); await page.waitForTimeout(280)
    const after = await page.evaluate(async () => {
      window.__frameProbe.running = false
      const gaps = window.__frameProbe.frames.slice(1).sort((a, b) => a - b)
      const percentile = q => gaps[Math.min(gaps.length - 1, Math.floor(gaps.length * q))] || 0
      return { input: Number(document.querySelector('.volume-slider input').value), audio: window.__api.audio.volume, saved: (await window.__api.saved()).settings.volume, saves: window.__api.saves.length, frames: gaps.length, p95: percentile(.95), max: gaps.at(-1) || 0 }
    })
    assert.equal(after.saves, savesBefore + 1, 'stress drag writes exactly once on release')
    closeTo(after.audio, after.input, .002, 'stress release audio matches input'); closeTo(after.saved, after.input, .002, 'stress release persists input')
    assert.ok(after.frames > 20, 'animation frame probe collected samples')
    assert.ok(after.p95 < 100, `volume drag p95 frame gap ${after.p95.toFixed(1)}ms`)
    assert.ok(after.max < 350, `volume drag max frame gap ${after.max.toFixed(1)}ms`)

    await openSettingsTab(page, 'Эквалайзер')
    await page.evaluate(() => {
      const original = globalThis.__PULSE_CREATE_EQUALIZER__
      Object.defineProperty(globalThis, '__PULSE_CREATE_EQUALIZER__', { configurable: true, value: (...args) => {
        const graph = original(...args); window.__api.eq.graphs++
        return { apply: value => { window.__api.eq.applies.push(performance.now()); return graph.apply(value) }, prepare: () => graph.prepare(), resume: () => graph.resume(), destroy: () => { window.__api.eq.destroys++; return graph.destroy() }, spectrum: count => graph.spectrum(count), get active() { return graph.active }, get visualizing() { return graph.visualizing }, get connected() { return graph.connected } }
      } })
    })
    await page.locator('.eq-power').click()
    await page.waitForFunction(() => window.__api.eq.graphs === 1 && window.__api.eq.applies.length > 0, null, { timeout: 8000 })
    await page.waitForFunction(() => window.__api.saves.at(-1)?.settings.equalizer.enabled === true, null, { timeout: 8000 })
    await page.waitForTimeout(80)
    const band = page.locator('.eq-slider input').first(), bandBox = await band.boundingBox(); assert.ok(bandBox)
    const eqBefore = await page.evaluate(() => ({ applies: window.__api.eq.applies.length, saves: window.__api.saves.length }))
    await page.mouse.move(bandBox.x + bandBox.width / 2, bandBox.y + bandBox.height * .52); await page.mouse.down()
    for (let i = 0; i < 220; i++) await page.mouse.move(bandBox.x + bandBox.width / 2, bandBox.y + bandBox.height * (.25 + .5 * (.5 + .5 * Math.sin(i / 8))))
    await page.waitForTimeout(70)
    const eqDuring = await page.evaluate(() => ({ value: Number(document.querySelector('.eq-slider input').value), applies: window.__api.eq.applies.length, saves: window.__api.saves.length, graphs: window.__api.eq.graphs, destroys: window.__api.eq.destroys }))
    assert.equal(eqDuring.saves, eqBefore.saves, 'equalizer stress performs no settings writes')
    assert.equal(eqDuring.graphs, 1, 'equalizer stress does not rebuild graph'); assert.equal(eqDuring.destroys, 0)
    assert.ok(eqDuring.applies > eqBefore.applies + 20, 'equalizer stress keeps applying live audio updates')
    await page.mouse.up(); await page.waitForTimeout(420)
    const eqAfter = await page.evaluate(async () => ({ value: Number(document.querySelector('.eq-slider input').value), saved: (await window.__api.saved()).settings.equalizer.bands[0], graphs: window.__api.eq.graphs, destroys: window.__api.eq.destroys }))
    assert.equal(eqAfter.saved, eqAfter.value, 'equalizer stress commits final value'); assert.equal(eqAfter.graphs, 1); assert.equal(eqAfter.destroys, 0)
    assert.deepEqual(errors, [])
    console.log('STRESS', { volumeP95Ms: after.p95, volumeMaxMs: after.max, frames: after.frames, eqApplies: eqDuring.applies - eqBefore.applies })
  } finally { await context.close() }
}

async function testDial(browser) {
  const { context, page, errors, dialState } = await newPage(browser)
  try {
    await nav(page, 'Миксы'); await page.locator('.pulse-dial').waitFor()
    const inputs = page.locator('.dial-slider input'), energy = inputs.nth(0), dark = inputs.nth(1), novelty = inputs.nth(2)
    assert.deepEqual((await inputs.evaluateAll(elements => elements.map(element => Number(element.value)))), [.58, .38, .35])

    await energy.focus(); await page.keyboard.press('ArrowLeft'); await page.waitForTimeout(100)
    assert.deepEqual(dialState.value, { energy: .57, dark: .38, novelty: .35 })
    for (let i = 0; i < 6; i++) await page.keyboard.press('ArrowLeft')
    await page.waitForTimeout(180)
    assert.deepEqual(dialState.value, { energy: .51, dark: .38, novelty: .35 })

    const beforeDark = dialState.value
    await pointerDrag(page, dark, { fromX: .38, toX: .64, steps: 16 }); await page.waitForTimeout(180)
    const draggedDark = Number(await dark.inputValue())
    assert.ok(draggedDark > .58 && draggedDark < .72, `dark drag value ${draggedDark}`)
    assert.deepEqual(dialState.value, { ...beforeDark, dark: draggedDark })

    await page.locator('.dial-hits').evaluate(element => element.scrollIntoView({ block: 'center', behavior: 'instant' }))
    await page.waitForTimeout(80)
    const beforeRadial = dialState.value, hits = page.locator('.dial-hits'), rect = await hits.boundingBox(); assert.ok(rect)
    const scale = rect.width / 200, cx = rect.x + rect.width / 2, cy = rect.y + rect.height / 2
    const pointAt = value => { const angle = value * Math.PI * 2 - Math.PI / 2; return [cx + Math.cos(angle) * 81 * scale, cy + Math.sin(angle) * 81 * scale] }
    const start = pointAt(beforeRadial.energy), end = pointAt(.7)
    const hit = await page.evaluate(([x,y]) => ({text:document.elementFromPoint(x,y)?.outerHTML.slice(0,100),scroll:scrollY}), start)
    assert.equal(hit.text, '<div class="dial-hits"></div>', `dial point is visible: ${JSON.stringify(hit)}`)
    await page.mouse.move(...start); await page.mouse.down()
    for (let i = 1; i <= 20; i++) { await page.mouse.move(start[0] + (end[0] - start[0]) * i / 20, start[1] + (end[1] - start[1]) * i / 20); await page.waitForTimeout(12) }
    await page.waitForTimeout(50); await page.mouse.up(); await page.waitForTimeout(180)
    assert.deepEqual(dialState.value, { ...beforeRadial, energy: .7 })
    assert.deepEqual(await inputs.evaluateAll(elements => elements.map(element => Number(element.value))), [.7, beforeRadial.dark, beforeRadial.novelty])

    const radialOriginal = dialState.value
    const cancelStart = pointAt(radialOriginal.energy), cancelEnd = pointAt(.86)
    await page.mouse.move(...cancelStart); await page.mouse.down()
    for (let i = 1; i <= 8; i++) { await page.mouse.move(cancelStart[0] + (cancelEnd[0] - cancelStart[0]) * i / 8, cancelStart[1] + (cancelEnd[1] - cancelStart[1]) * i / 8); await page.waitForTimeout(12) }
    await page.keyboard.press('Escape'); await page.mouse.up(); await page.waitForTimeout(140)
    assert.deepEqual(dialState.value, radialOriginal)
    closeTo(Number(await energy.inputValue()), radialOriginal.energy, .001, 'radial Escape restores ring')

    await nav(page, 'Моя музыка'); await page.locator('.track-index').first().waitFor(); await nav(page, 'Миксы'); await page.locator('.pulse-dial').waitFor()
    assert.deepEqual(await inputs.evaluateAll(elements => elements.map(element => Number(element.value))), [radialOriginal.energy, radialOriginal.dark, radialOriginal.novelty], 'dial survives navigation')

    await nav(page, 'Миксы'); await page.locator('.pulse-dial').waitFor()
    assert.deepEqual(await page.locator('.dial-slider input').evaluateAll(elements => elements.map(element => Number(element.value))), [radialOriginal.energy, radialOriginal.dark, radialOriginal.novelty])

    const beforeRandom = structuredClone(dialState.value)
    await page.locator('.dial-shuffle').click(); await page.waitForTimeout(220)
    assert.notDeepEqual(dialState.value, beforeRandom)
    assert.deepEqual(await page.locator('.dial-slider input').evaluateAll(elements => elements.map(element => Number(element.value))), [dialState.value.energy, dialState.value.dark, dialState.value.novelty])
    assert.deepEqual(errors, [])

    await page.evaluate(() => localStorage.removeItem('pulse.dial.v1'))
    await page.reload(); await page.locator('.track-index').first().waitFor(); await nav(page, 'Миксы'); await page.locator('.pulse-dial').waitFor()
    assert.deepEqual(await page.locator('.dial-slider input').evaluateAll(elements => elements.map(element => Number(element.value))), [dialState.value.energy, dialState.value.dark, dialState.value.novelty], 'native profile restores after reload')
    console.log('DIAL', { final: dialState.value })
  } finally { await context.close() }
}

async function testDialNativeRace(browser) {
  const { context, page, errors, dialState, dialWrites } = await newPage(browser, { initialDial: { energy: .91, dark: .91, novelty: .91 }, getDialDelay: 1200, saveDialDelay: 140 })
  try {
    await nav(page, 'Миксы'); await page.locator('.pulse-dial').waitFor()
    const energy = page.locator('.dial-slider input').first()
    await energy.focus(); await page.keyboard.press('ArrowLeft'); await page.waitForTimeout(60)
    const early = Number(await energy.inputValue())
    await page.waitForTimeout(1450)
    closeTo(Number(await energy.inputValue()), early, .001, 'user edit wins over delayed native load')
    assert.equal(dialState.value.energy, early, 'delayed native load does not overwrite newer edit')
    const second = page.locator('.dial-slider input').nth(1)
    const darkBefore = Number(await second.inputValue())
    await second.focus(); await page.keyboard.press('ArrowRight'); await page.keyboard.press('ArrowRight'); await page.waitForTimeout(700)
    assert.equal(dialState.value.energy, early); assert.equal(dialState.value.dark, Math.round((darkBefore + .02) * 100) / 100)
    for (let i = 1; i < dialWrites.length; i++) assert.ok(dialWrites[i].started >= dialWrites[i - 1].finished, 'native dial writes stay serialized')
    assert.deepEqual(errors, [])
    console.log('DIAL RACE', { writes: dialWrites.map(row => [row.started, row.finished]) })
  } finally { await context.close() }
}

async function testDialRoundTrip(browser) {
  const { context, page, errors, dialState, dialWrites } = await newPage(browser, { initialDial: { energy: .91, dark: .44, novelty: .31 }, saveDialDelay: 240 })
  try {
    await nav(page, 'Миксы'); await page.locator('.pulse-dial').waitFor()
    const energy = page.locator('.dial-slider input').first()
    await page.waitForFunction(() => Number(document.querySelector('.dial-slider input').value) === .91)
    await energy.focus(); await page.keyboard.press('ArrowLeft'); await page.keyboard.press('ArrowRight')
    await page.waitForTimeout(760)
    assert.equal(dialState.value.energy, .91, 'returning to the original value during an in-flight save persists the original value')
    assert.ok(dialWrites.length >= 2, 'both the changed and restored values reach the serialized save queue')
    assert.equal(dialWrites.at(-1).value.energy, .91, 'last native dial write is the restored original')
    for (let i = 1; i < dialWrites.length; i++) assert.ok(dialWrites[i].started >= dialWrites[i - 1].finished, 'round-trip dial writes stay serialized')
    assert.deepEqual(errors, [])
    console.log('DIAL ROUNDTRIP', { writes: dialWrites.map(row => row.value.energy), final: dialState.value.energy })
  } finally { await context.close() }
}

async function testDialLinearLoadRace(browser) {
  const { context, page, errors, dialState } = await newPage(browser, { initialDial: { energy: .91, dark: .91, novelty: .91 }, getDialDelay: 1200 })
  try {
    await nav(page, 'Миксы'); await page.locator('.pulse-dial').waitFor()
    const inputs = page.locator('.dial-slider input'), energy = inputs.first(), box = await energy.boundingBox(); assert.ok(box)
    const startX = box.x + box.width * Number(await energy.inputValue())
    const targetX = box.x + box.width * .7
    await page.mouse.move(startX, box.y + box.height / 2); await page.mouse.down()
    for (let i = 1; i <= 12; i++) { await page.mouse.move(startX + (targetX - startX) * i / 12, box.y + box.height / 2); await page.waitForTimeout(10) }
    await page.waitForTimeout(1250)
    const during = await inputs.evaluateAll(elements => elements.map(element => Number(element.value)))
    assert.ok(during[0] > .64 && during[0] < .77, `linear dial drag reaches target: ${during[0]}`)
    closeTo(during[1], .38, .001, 'delayed native load does not replace untouched dark ring during drag')
    closeTo(during[2], .35, .001, 'delayed native load does not replace untouched novelty ring during drag')
    await page.mouse.up(); await page.waitForTimeout(260)
    closeTo(dialState.value.energy, during[0], .002, 'linear dial commits dragged energy')
    closeTo(dialState.value.dark, .38, .002, 'linear dial commits untouched dark value')
    closeTo(dialState.value.novelty, .35, .002, 'linear dial commits untouched novelty value')
    assert.deepEqual(errors, [])
    console.log('DIAL LINEAR RACE', { during, final: dialState.value })
  } finally { await context.close() }
}

async function testDialNoMoveLoadRace(browser) {
  const { context, page, errors, dialState } = await newPage(browser, { initialDial: { energy: .91, dark: .91, novelty: .91 }, getDialDelay: 1200 })
  try {
    await nav(page, 'Миксы'); await page.locator('.pulse-dial').waitFor()
    const inputs = page.locator('.dial-slider input'), energy = inputs.first(), box = await energy.boundingBox(); assert.ok(box)
    const before = Number(await energy.inputValue())
    const thumbX = box.x + box.width * before
    await page.mouse.move(thumbX, box.y + box.height / 2); await page.mouse.down()
    closeTo(Number(await energy.inputValue()), before, .001, 'holding the thumb without moving does not change its value')
    await page.waitForTimeout(1320)
    await page.mouse.up(); await page.waitForTimeout(220)
    assert.deepEqual(await inputs.evaluateAll(elements => elements.map(element => Number(element.value))), [dialState.value.energy, dialState.value.dark, dialState.value.novelty], 'released stationary range adopts delayed native values')
    assert.deepEqual(errors, [])
    console.log('DIAL NO-MOVE RACE', { value: dialState.value })
  } finally { await context.close() }
}

async function testDialRadialLoadRace(browser) {
  const { context, page, errors, dialState } = await newPage(browser, { initialDial: { energy: .91, dark: .91, novelty: .91 }, getDialDelay: 1200 })
  try {
    await nav(page, 'Миксы'); await page.locator('.pulse-dial').waitFor()
    const inputs = page.locator('.dial-slider input'), hits = page.locator('.dial-hits'), rect = await hits.boundingBox(); assert.ok(rect)
    const scale = rect.width / 200, cx = rect.x + rect.width / 2, cy = rect.y + rect.height / 2
    const pointAt = value => { const angle = value * Math.PI * 2 - Math.PI / 2; return [cx + Math.cos(angle) * 81 * scale, cy + Math.sin(angle) * 81 * scale] }
    const start = pointAt(.58), end = pointAt(.72)
    await page.mouse.move(...start); await page.mouse.down()
    for (let i = 1; i <= 10; i++) { await page.mouse.move(start[0] + (end[0] - start[0]) * i / 10, start[1] + (end[1] - start[1]) * i / 10); await page.waitForTimeout(10) }
    await page.waitForTimeout(1250)
    await page.keyboard.press('Escape'); await page.mouse.up(); await page.waitForTimeout(160)
    assert.deepEqual(await inputs.evaluateAll(elements => elements.map(element => Number(element.value))), [.91, .91, .91], 'radial Escape adopts a delayed native profile instead of restoring the stale pre-load snapshot')
    assert.deepEqual(dialState.value, { energy: .91, dark: .91, novelty: .91 }, 'cancelled radial gesture does not overwrite delayed native profile')
    assert.deepEqual(errors, [])
    console.log('DIAL RADIAL RACE', { value: dialState.value })
  } finally { await context.close() }
}

async function testEqualizer(browser) {
  const { context, page, errors } = await newPage(browser)
  try {
    await playFirst(page)
    await page.evaluate(() => {
      const original = globalThis.__PULSE_CREATE_EQUALIZER__
      Object.defineProperty(globalThis, '__PULSE_CREATE_EQUALIZER__', { configurable: true, value: (...args) => {
        const graph = original(...args); window.__api.eq.graphs++
        return {
          apply: value => { window.__api.eq.applies.push({ at: performance.now(), value: structuredClone(value) }); return graph.apply(value) },
          prepare: () => graph.prepare(), resume: () => graph.resume(), destroy: () => { window.__api.eq.destroys++; return graph.destroy() }, spectrum: count => graph.spectrum(count),
          get active() { return graph.active }, get visualizing() { return graph.visualizing }, get connected() { return graph.connected },
        }
      } })
    })
    await openSettingsTab(page, 'Эквалайзер'); await page.locator('.eq-power').click()
    await page.waitForFunction(() => window.__api.eq.graphs === 1, null, { timeout: 8000 })
    await page.waitForFunction(() => window.__api.saves.at(-1)?.settings.equalizer.enabled === true && window.__api.eq.applies.length > 0, null, { timeout: 8000 })
    await page.waitForTimeout(100)
    const band = page.locator('.eq-slider input').first(), preamp = page.locator('.eq-preamp input')
    const bandBox = await band.boundingBox(); assert.ok(bandBox)
    const savesBefore = await page.evaluate(() => window.__api.saves.length), appliesBefore = await page.evaluate(() => window.__api.eq.applies.length)
    await page.mouse.move(bandBox.x + bandBox.width / 2, bandBox.y + bandBox.height * .52); await page.mouse.down()
    for (let i = 1; i <= 16; i++) { await page.mouse.move(bandBox.x + bandBox.width / 2, bandBox.y + bandBox.height * (.52 - .36 * i / 16)); await page.waitForTimeout(12) }
    await page.waitForTimeout(80)
    const during = await page.evaluate(async () => ({ value: Number(document.querySelector('.eq-slider input').value), aria: document.querySelector('.eq-slider input').getAttribute('aria-valuetext'), saved: (await window.__api.saved()).settings.equalizer, saves: window.__api.saves.length, applies: window.__api.eq.applies.length, graphs: window.__api.eq.graphs, log: window.__api.saves.map(row => ({ at: row.at, enabled: row.settings.equalizer.enabled, band: row.settings.equalizer.bands[0], volume: row.settings.volume })) }))
    assert.ok(during.value >= 7, `equalizer drag reaches positive gain: ${during.value}`)
    assert.equal(during.saves, savesBefore, 'equalizer drag does not persist mid-gesture')
    assert.ok(during.applies > appliesBefore + 2, 'equalizer graph receives live updates')
    assert.equal(during.graphs, 1, 'equalizer graph is not rebuilt during drag')
    assert.equal(during.saved.bands[0], 0, 'saved band remains committed value during drag')
    assert.equal(during.aria, `${during.value} децибел`, 'equalizer accessible value follows live drag')
    await page.mouse.up(); await page.waitForTimeout(380)
    const after = await page.evaluate(async () => ({ value: Number(document.querySelector('.eq-slider input').value), saved: (await window.__api.saved()).settings.equalizer, last: window.__api.eq.applies.at(-1).value, graphs: window.__api.eq.graphs, destroys: window.__api.eq.destroys }))
    assert.equal(after.saved.bands[0], after.value); assert.equal(after.last.bands[0], after.value); assert.equal(after.graphs, 1); assert.equal(after.destroys, 0)

    await page.locator('.eq-preset').nth(1).click(); await page.waitForTimeout(340)
    const presetBefore = await page.locator('.eq-preset.is-selected strong').innerText()
    const presetBandBefore = Number(await band.inputValue())
    const savedPresetBefore = await page.evaluate(async () => (await window.__api.saved()).settings.equalizer.preset)
    const cancelBox = await band.boundingBox(); assert.ok(cancelBox)
    await page.mouse.move(cancelBox.x + cancelBox.width / 2, cancelBox.y + cancelBox.height * .52); await page.mouse.down()
    for (let i = 1; i <= 12; i++) { await page.mouse.move(cancelBox.x + cancelBox.width / 2, cancelBox.y + cancelBox.height * (.52 - .27 * i / 12)); await page.waitForTimeout(12) }
    await page.waitForTimeout(60)
    assert.notEqual(Number(await band.inputValue()), presetBandBefore, 'preset band preview changes before Escape')
    await page.keyboard.press('Escape')
    for (let i = 1; i <= 6; i++) { await page.mouse.move(cancelBox.x + cancelBox.width / 2, cancelBox.y + cancelBox.height * (.25 - .12 * i / 6)); await page.waitForTimeout(12) }
    await page.mouse.up(); await page.waitForTimeout(180)
    const presetCancelled = await page.evaluate(async () => ({ selected: document.querySelector('.eq-preset.is-selected strong')?.textContent, band: Number(document.querySelector('.eq-slider input').value), saved: (await window.__api.saved()).settings.equalizer }))
    assert.equal(presetCancelled.selected, presetBefore, 'Escape preserves the selected equalizer preset')
    assert.equal(presetCancelled.band, presetBandBefore, 'Escape restores the preset band value')
    assert.equal(presetCancelled.saved.preset, savedPresetBefore, 'Escape does not persist a custom preset')

    const originalPreamp = Number(await preamp.inputValue())
    await pointerDrag(page, preamp, { fromX: .5, toX: .75, cancel: 'escape', steps: 10 }); await page.waitForTimeout(180)
    closeTo(Number(await preamp.inputValue()), originalPreamp, .001, 'preamp Escape restores value')
    closeTo(await page.evaluate(() => window.__api.eq.applies.at(-1).value.preamp), originalPreamp, .001, 'preamp Escape restores graph')
    await preamp.focus(); for (let i = 0; i < 5; i++) await page.keyboard.press('ArrowLeft'); await page.waitForTimeout(380)
    const keyboard = await page.evaluate(async () => ({ value: Number(document.querySelector('.eq-preamp input').value), saved: (await window.__api.saved()).settings.equalizer.preamp, last: window.__api.eq.applies.at(-1).value.preamp }))
    closeTo(keyboard.value, originalPreamp - 2.5, .001, 'rapid equalizer keyboard input')
    closeTo(keyboard.saved, keyboard.value, .001, 'equalizer keyboard value saved'); closeTo(keyboard.last, keyboard.value, .001, 'equalizer keyboard value reaches graph')
    assert.equal(await page.evaluate(() => window.__api.eq.graphs), 1); assert.equal(await page.evaluate(() => window.__api.eq.destroys), 0)
    assert.deepEqual(errors, [])
    console.log('EQUALIZER', { band: after.value, preamp: keyboard.value, liveApplies: during.applies - appliesBefore })
  } finally { await context.close() }
}

async function testEqualizerConcurrentCancel(browser) {
  const { context, page, errors } = await newPage(browser, { hasTouch: true })
  try {
    await playFirst(page); await openSettingsTab(page, 'Эквалайзер'); await page.locator('.eq-power').click()
    await page.waitForFunction(() => window.__api.saves.at(-1)?.settings.equalizer.enabled === true, null, { timeout: 8000 })
    await page.locator('.eq-preset').nth(1).click(); await page.waitForTimeout(300)
    const presetBefore = await page.locator('.eq-preset.is-selected strong').innerText()
    const inputs = page.locator('.eq-slider input'), valuesBefore = await inputs.evaluateAll(elements => elements.map(element => Number(element.value)))
    const firstBox = await inputs.nth(0).boundingBox(), secondBox = await inputs.nth(1).boundingBox(); assert.ok(firstBox); assert.ok(secondBox)
    const xFor = (box, value) => box.x + box.width * ((value + 12) / 24), yFor = box => box.y + box.height / 2
    const cdp = await context.newCDPSession(page)
    const points = [
      { x: xFor(firstBox, valuesBefore[0]), y: yFor(firstBox), id: 1, radiusX: 2, radiusY: 2, force: 1 },
      { x: xFor(secondBox, valuesBefore[1]), y: yFor(secondBox), id: 2, radiusX: 2, radiusY: 2, force: 1 },
    ]
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: points })
    const targets = [xFor(firstBox, 6), xFor(secondBox, -6)]
    for (let step = 1; step <= 8; step++) {
      points[0].x += (targets[0] - points[0].x) / (9 - step)
      points[1].x += (targets[1] - points[1].x) / (9 - step)
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: points })
      await page.waitForTimeout(16)
    }
    await page.waitForTimeout(80)
    assert.equal(await page.locator('.eq-preset.is-selected').count(), 0, 'concurrent band previews enter custom mode')
    await page.keyboard.press('Escape')
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
    await page.waitForTimeout(220)
    assert.equal(await page.locator('.eq-preset.is-selected strong').innerText(), presetBefore, 'cancelling two concurrent bands restores the shared preset')
    assert.deepEqual(await inputs.evaluateAll(elements => elements.map(element => Number(element.value))), valuesBefore, 'cancelling two concurrent bands restores both values')
    assert.deepEqual(errors, [])
    console.log('EQUALIZER CONCURRENT CANCEL', { preset: presetBefore })
  } finally { await context.close() }
}

async function testMixPause(browser) {
  const { context, page, errors } = await newPage(browser)
  try {
    await nav(page, 'Миксы'); await page.locator('.mix-view').waitFor()
    const own = page.locator('.mix-view .mix-source-options button').first()
    await own.click(); await page.waitForTimeout(220)
    const rows = await page.locator('.mix-entry .track-title-button').allTextContents()
    const start = page.locator('.mix-view .panel-toolbar .primary-button')
    await start.click()
    await page.waitForFunction(() => window.__api.audio && !window.__api.audio.paused)
    const first = await page.locator('.mix-entry .track-title-button').allTextContents()
    assert.deepEqual(first, rows, 'playing preserves mix rows')
    await start.click(); await page.waitForTimeout(140)
    assert.equal(await page.evaluate(() => window.__api.audio.paused), true, 'pause stops audio')
    assert.match(await start.innerText(), /Продолжить этот микс/)
    const pausedAt = await page.evaluate(() => window.__api.audio.currentTime)
    await page.evaluate(() => { window.__api.audio.currentTime = 4; window.__api.audio.dispatchEvent(new Event('timeupdate')) })
    await page.waitForTimeout(80)
    await start.click(); await page.waitForTimeout(220)
    assert.equal(await page.evaluate(() => window.__api.audio.paused), false, 'resume starts audio')
    assert.ok(await page.evaluate(() => window.__api.audio.currentTime) >= 3.95, 'resume keeps current position')
    assert.deepEqual(await page.locator('.mix-entry .track-title-button').allTextContents(), rows, 'resume preserves exact order')
    assert.match(await start.innerText(), /Пауза/)
    assert.deepEqual(errors, [])
    console.log('MIX PAUSE', { pausedAt, tracks: rows.length })
  } finally { await context.close() }
}

async function testMixBalanceAndText(browser) {
  const { context, page, errors, dialState } = await newPage(browser)
  try {
    await nav(page, 'Миксы'); await page.locator('.mix-view').waitFor(); await page.locator('.mix-balance input').waitFor()
    await page.waitForTimeout(300)
    const balance = page.locator('.mix-balance input'), output = page.locator('.mix-balance output')
    const rowsBefore = await page.locator('.mix-entry .track-title-button').allTextContents()
    await balance.evaluate(element => element.scrollIntoView({ block: 'center', behavior: 'instant' })); await page.waitForTimeout(100)
    const box = await balance.boundingBox(); assert.ok(box)
    await page.mouse.move(box.x + box.width * .05, box.y + box.height / 2); await page.mouse.down()
    for (let i = 1; i <= 18; i++) { await page.mouse.move(box.x + box.width * (.05 + .5 * i / 18), box.y + box.height / 2); await page.waitForTimeout(12) }
    await page.waitForTimeout(70)
    const during = { value: Number(await balance.inputValue()), text: await output.innerText(), rows: await page.locator('.mix-entry .track-title-button').allTextContents(), dial: structuredClone(dialState.value) }
    assert.ok(during.value > 45 && during.value < 65, `balance drag value ${during.value}`)
    assert.equal(during.text, `${during.value}%`); assert.deepEqual(during.rows, rowsBefore, 'mix list is not recomputed mid-drag')
    assert.deepEqual(during.dial, { energy: .58, dark: .38, novelty: .35 }, 'balance drag does not write dial profile')
    await page.mouse.up(); await page.waitForTimeout(150)
    assert.equal(await output.innerText(), `${Number(await balance.inputValue())}%`)
    const committed = Number(await balance.inputValue())
    await pointerDrag(page, balance, { fromX: committed / 100, toX: .1, cancel: 'escape', steps: 10 }); await page.waitForTimeout(120)
    closeTo(Number(await balance.inputValue()), committed, .001, 'mix balance Escape restores thumb'); assert.equal(await output.innerText(), `${committed}%`)

    await openSettingsTab(page, 'Библиотека и загрузки'); const textScale = page.locator('.setting-card .range-wide'); await textScale.waitFor()
    const rootBefore = await page.evaluate(() => getComputedStyle(document.documentElement).fontSize)
    const scaleBox = await textScale.boundingBox(); assert.ok(scaleBox)
    const savesBefore = await page.evaluate(() => window.__api.saves.length)
    await page.mouse.move(scaleBox.x + scaleBox.width * .34, scaleBox.y + scaleBox.height / 2); await page.mouse.down()
    for (let i = 1; i <= 14; i++) { await page.mouse.move(scaleBox.x + scaleBox.width * (.34 + .48 * i / 14), scaleBox.y + scaleBox.height / 2); await page.waitForTimeout(12) }
    await page.waitForTimeout(60)
    const midScale = await page.evaluate(async () => ({ value: Number(document.querySelector('.range-wide').value), description: document.querySelector('.range-wide').closest('.setting-card').querySelector('.setting-card-copy p').textContent, root: getComputedStyle(document.documentElement).fontSize, saves: window.__api.saves.length }))
    assert.ok(midScale.value > 1 && midScale.value <= 1.15); assert.ok(midScale.description.startsWith(`${Math.round(midScale.value * 100)}%`)); assert.equal(midScale.root, rootBefore, 'text scale does not relayout the app mid-drag'); assert.equal(midScale.saves, savesBefore)
    await page.mouse.up(); await page.waitForTimeout(260)
    const scaled = await page.evaluate(async () => ({ value: Number(document.querySelector('.range-wide').value), root: getComputedStyle(document.documentElement).fontSize, saved: (await window.__api.saved()).settings.textScale }))
    closeTo(scaled.saved, scaled.value, .001, 'text scale saved on release'); assert.notEqual(scaled.root, rootBefore)
    const originalScale = scaled.value
    await pointerDrag(page, textScale, { fromX: originalScale, toX: 1.1, cancel: 'escape', steps: 10 }); await page.waitForTimeout(180)
    const scaleCancelled = await page.evaluate(async () => ({ value: Number(document.querySelector('.range-wide').value), saved: (await window.__api.saved()).settings.textScale, root: getComputedStyle(document.documentElement).fontSize }))
    closeTo(scaleCancelled.value, originalScale, .001, 'text scale Escape restores thumb'); closeTo(scaleCancelled.saved, originalScale, .001, 'text scale Escape preserves saved value'); assert.equal(scaleCancelled.root, scaled.root)
    assert.deepEqual(errors, [])
    console.log('MIX/TEXT', { balance: committed, textScale: scaled.value })
  } finally { await context.close() }
}

async function testAutoNext(browser) {
  const { context, page, errors } = await newPage(browser)
  try {
    const start = await page.locator('.track-row').nth(1).getAttribute('data-track-id')
    await page.locator('.track-row .track-index').nth(1).click()
    await page.waitForFunction(id => {
      const active = document.querySelector('.track-row.active')?.getAttribute('data-track-id')
      const el = window.__api.audio
      return Boolean(active === id && el && !el.paused && !el.ended && el.currentTime < 10)
    }, start, { timeout: 10000, polling: 100 })
    await page.waitForFunction(id => {
      const active = document.querySelector('.track-row.active')?.getAttribute('data-track-id')
      const el = window.__api.audio
      return Boolean(active === id && el && el.duration && (el.ended || el.currentTime > 74.8))
    }, start, { timeout: 85000, polling: 250 })
    // Selecting the next queue item updates React state before its audio source
    // has finished loading. Wait for both the new active row and actual playback
    // instead of sampling `paused` in that short asynchronous handoff interval.
    await page.waitForFunction(id => {
      const active = document.querySelector('.track-row.active')?.getAttribute('data-track-id')
      const el = window.__api.audio
      return Boolean(active && active !== id && el && !el.paused && !el.ended && el.currentTime < 10)
    }, start, { timeout: 10000, polling: 100 })
    const next = await page.locator('.track-row.active').getAttribute('data-track-id').catch(() => null)
    assert.notEqual(next, start)
    const state = await page.evaluate(() => {
      const el = window.__api.audio
      return { paused: el.paused, ended: el.ended, clock: el.currentTime }
    })
    assert.equal(state.paused, false)
    assert.equal(state.ended, false)
    assert.ok(state.clock < 10, `the next track restarted near the beginning; got ${state.clock}`)
    assert.deepEqual(errors, [])
    console.log('SINGLE TRACK AUTO NEXT', { start, next, ...state })
  } finally { await context.close() }
}
const fixture = await startFixture()
await mkdir('qa/stability', { recursive: true })
const selected = new Set(process.argv.slice(2))
async function testPolish(browser) {
  const { context, page, errors } = await newPage(browser)
  try {
    await playFirst(page)
    await page.locator('.track-row').first().click({ button: 'right' })
    await page.locator('.pulse-menu').getByRole('menuitem', { name: /Поделиться/ }).click()
    const share = page.locator('.share-card'); await share.waitFor()
    assert.match(await share.getAttribute('role'), /dialog/)
    assert.match(await page.locator('#share-message').inputValue(), /Слушай в Pulse/)
    await page.keyboard.press('Escape'); assert.equal(await share.count(), 0)
    await page.locator('.player-bar .focus-button').click()
    await page.locator('.focus-chooser').waitFor()
    await page.locator('.focus-options > button').first().click()
    await page.locator('.focus-widget').waitFor()
    await page.setViewportSize({ width: 360, height: 150 }); await page.waitForTimeout(120); await page.screenshot({ path: 'qa/stability/focus-widget.png' }); await page.setViewportSize({ width: 1440, height: 960 })
    await page.keyboard.press('Escape'); assert.equal(await page.locator('.focus-widget').count(), 0)
    await nav(page, 'Миксы'); await page.locator('.mix-view').waitFor()
    await page.screenshot({ path: 'qa/stability/mix-current.png' })
    const bg = await page.locator('.page-backdrop').evaluate(el => ({ display: getComputedStyle(el).display, under: el.classList.contains('is-under-sheet') }))
    assert.equal(bg.under, true); assert.equal(bg.display, 'block')
    await page.locator('.app-shell').click({ button: 'right', position: { x: 40, y: 220 } })
    assert.equal(await page.locator('#pulse-page-menu').isVisible(), true)
    await page.screenshot({ path: 'qa/stability/polish-menu.png' })
    await page.keyboard.press('Escape'); assert.equal(await page.locator('#pulse-page-menu').isVisible(), false)
    assert.deepEqual(errors, [])
  } finally { await context.close() }
}
async function testSingleAlbumAdvance(browser) {
  const { context, page, errors } = await newPage(browser, { seed: makeSeed({ shuffle: true, repeat: 'off' }) });
  try {
    await page.getByRole('button', { name: /^Зимний маршрут/ }).click();
    const rows=page.locator('.track-list .track-row'); const first=await rows.nth(0).getAttribute('data-track-id'); const second=await rows.nth(1).getAttribute('data-track-id');
    await rows.nth(0).locator('.track-title-button').click();
    await page.waitForFunction(id=>window.__api.audio&&!window.__api.audio.paused&&document.querySelector(`.track-row[data-track-id="${id}"]`)?.classList.contains('active'),first);
    const clock=await page.evaluate(()=>window.__api.audio.currentTime);
    await page.getByRole('button',{name:'Следующий трек',exact:true}).click();
    await page.waitForFunction(id=>document.querySelector(`.track-row[data-track-id="${id}"]`)?.classList.contains('active'),second);
    await page.waitForFunction(()=>window.__api.audio&&!window.__api.audio.paused);
    const state=await page.evaluate(()=>({id:document.querySelector('.track-row.active')?.getAttribute('data-track-id'),clock:window.__api.audio.currentTime}));
    assert.equal(state.id,second); assert.ok(state.clock<3,'the next track restarted near the beginning');
    console.log('SINGLE TRACK ALBUM NEXT',{first,second,clock,...state}); assert.deepEqual(errors,[]);
  } finally { await context.close() }
}
const tests = [['volume', testVolume], ['saved-volume', testSavedVolume], ['volume-geometry', testVolumeGeometry], ['seekbar', testSeekbar], ['seekbar-switch', testSeekbarTrackSwitch], ['stress', testStress], ['dial', testDial], ['dial-race', testDialNativeRace], ['dial-roundtrip', testDialRoundTrip], ['dial-linear-race', testDialLinearLoadRace], ['dial-no-move-race', testDialNoMoveLoadRace], ['dial-radial-race', testDialRadialLoadRace], ['equalizer', testEqualizer], ['equalizer-concurrent-cancel', testEqualizerConcurrentCancel], ['mix-pause', testMixPause], ['auto-next', testAutoNext], ['single-album-next', testSingleAlbumAdvance], ['polish', testPolish], ['mix-text', testMixBalanceAndText]].filter(([name]) => !selected.size || selected.has(name))
try {
  console.log('START', new Date().toISOString())
  for (const [name, run] of tests) { console.log('TEST', name); await run(fixture.browser) }
  console.log('PASS', tests.map(([name]) => name))
} finally { await fixture.browser.close(); fixture.server.close() }

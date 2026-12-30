import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { chromium } from 'playwright'

// The production SnippetShelf, with only the native VK boundary fixture.
const base = process.env.PULSE_QA_URL || 'http://127.0.0.1:5193'
await mkdir(new URL('./snippets-visual/', import.meta.url), { recursive: true })
const browser = await chromium.launch({ channel: 'msedge', headless: true })
const results = []
async function run(name, action) {
  const page = await browser.newPage({ viewport: { width: 1320, height: 900 } })
  const errors = []; page.on('pageerror', error => errors.push(error.message))
  try {
    await page.route(base + '/__snippets-independent', route => route.fulfill({ contentType: 'text/html', body: '<!doctype html><div id="root"></div>' }))
    await page.goto(base + '/__snippets-independent')
    await page.evaluate(async () => { const runtime = (await import('/@react-refresh')).default; runtime.injectIntoGlobalHook(window); window.$RefreshReg$ = () => {}; window.$RefreshSig$ = () => type => type; window.__vite_plugin_react_preamble_installed__ = true })
    await page.addStyleTag({ path: 'src/styles.css' })
    await page.addStyleTag({ path: 'src/design-refresh.css' })
    await page.evaluate(async () => {
      window.__calls = []; window.__played = []; window.__clips = []; window.__added = []; window.__routes = []; window.__failClip = false
      const tracks = Array.from({ length: 18 }, (_, i) => ({ id: `vk-1-${i}`, source: 'vk', title: i === 0 ? 'Первый свет' : `Трек ${i + 1}`, artist: ['Лена', 'Север', 'Ночь'][i % 3], artistRefs: [{ id: `vk-${i % 3 + 1}`, name: ['Лена', 'Север', 'Ночь'][i % 3], provider: 'vk' }], album: '', duration: 182 + i, url: 'vk-web://track', addedAt: 1, available: true, remote: { ownerId: 1, audioId: i + 1, inLibrary: i % 6 === 0 } }))
      window.__tracks = tracks
      window.desktop = { artistMusic: async input => {
        window.__calls.push(input)
        if (input.action === 'snippets') return { tracks, checkedAt: Date.now() }
        if (input.action === 'snippet') {
          if (window.__failClip) throw 'VK не предоставил сниппет для этой записи.'
          const index = tracks.findIndex(t => t.id === input.trackId); return { clip: { trackId: input.trackId, from: 18, to: 38 + index }, checkedAt: Date.now() }
        }
        throw new Error('Unexpected artist request')
      } }
      const [react, reactDom, { ArtistView }] = await Promise.all([import('/node_modules/.vite/deps/react.js'), import('/node_modules/.vite/deps/react-dom_client.js'), import('/src/ArtistView.tsx')])
      const { createElement, useState } = react.default || react, { createRoot } = reactDom.default || reactDom
      function Harness() { const [current, setCurrent] = useState('vk-1-0'); return createElement(ArtistView, {
        request: { action: 'snippets', provider: 'vk' }, connected: true, library: [], currentId: current, playing: true,
        onNavigate: request => window.__routes.push(request), onPlay: (track, context, full) => { window.__played.push({ track, context, full }); setCurrent(track.id) }, onAdd: async track => window.__added.push(track), onSnippet: (track, from, to) => { window.__clips.push({ track, from, to }); setCurrent(track.id) }, onConnect: () => {},
      }) }
      createRoot(document.getElementById('root')).render(createElement(Harness))
    })
    await action(page)
    assert.deepEqual(errors, [])
    results.push(name); console.log(`PASS ${name}`)
  } finally { await page.close() }
}

try {
  await run('snippet shelf keeps real recordings, filters own music, pages and preserves clip ranges', async page => {
    await page.locator('.snippet-tile').first().waitFor()
    assert.equal(await page.locator('.snippet-tile').count(), 12)
    assert.equal(await page.locator('.snippet-artists-row > button').count(), 3)
    await page.getByRole('button', { name: 'Показать ещё', exact: false }).click()
    assert.equal(await page.locator('.snippet-tile').count(), 18)
    await page.getByRole('button', { name: 'Ещё не в моей музыке', exact: true }).click()
    assert.equal(await page.locator('.snippet-tile').count(), 12)
    assert.equal(await page.locator('.snippet-tile.is-active').count(), 1)
    assert.equal(await page.locator('.snippet-tile.is-active .snippet-tile-copy button').innerText(), 'Первый свет')
    await page.getByRole('button', { name: 'Все фрагменты', exact: true }).click()
    await page.locator('.snippet-tile-cover').nth(1).click()
    await page.waitForFunction(() => window.__clips.length === 1)
    assert.equal(await page.evaluate(() => window.__clips[0].from), 18)
    assert.equal(await page.evaluate(() => window.__clips[0].to), 39)
    assert.equal(await page.locator('.snippet-tile-cover').nth(1).getAttribute('aria-label'), 'Пауза: Трек 2')
    await page.locator('.snippet-tile-cover').nth(1).click()
    assert.equal(await page.evaluate(() => window.__played.at(-1).track.id), 'vk-1-1')
    await page.locator('.snippet-full').nth(1).click()
    assert.equal(await page.evaluate(() => window.__played.at(-1).full), true)
    await page.locator('.snippet-save').nth(1).click()
    assert.equal(await page.evaluate(() => window.__added[0].id), 'vk-1-1')
    await page.locator('.snippet-tile-copy button').nth(1).click()
    assert.deepEqual(await page.evaluate(() => window.__routes.at(-1)), { action: 'artist', artistId: 'vk-2', provider: 'vk' })
    await page.screenshot({ path: 'qa/snippets-visual/snippets-1320.png' })
    await page.setViewportSize({ width: 960, height: 900 })
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false)
    await page.screenshot({ path: 'qa/snippets-visual/snippets-960.png' })
  })
  await run('a preview refusal is visible and full-track playback stays usable', async page => {
    await page.locator('.snippet-tile').first().waitFor()
    await page.evaluate(() => { window.__failClip = true })
    await page.getByRole('button', { name: 'Слушать фрагмент' }).click()
    await page.waitForFunction(() => window.__calls.some(call => call.action === 'snippet'), null, { timeout: 5000 })
    await page.locator('.snippet-error').getByText('VK не предоставил сниппет для этой записи.', { exact: true }).waitFor()
    assert.equal(await page.evaluate(() => window.__clips.length), 0)
    await page.locator('.snippet-full').first().click()
    assert.equal(await page.evaluate(() => window.__played.length), 1)
  })
} finally { await browser.close() }

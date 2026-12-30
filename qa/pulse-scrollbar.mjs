import { chromium } from 'playwright';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, resolve, sep } from 'node:path';
import assert from 'node:assert/strict';

const port = 5264;
const server = createServer(async (req, res) => {
  const path = resolve('dist', decodeURIComponent(req.url.split('?')[0]).replace(/^\/+/, '') || 'index.html');
  if (!path.startsWith(resolve('dist') + sep)) { res.statusCode = 403; res.end(); return }
  try {
    const data = await readFile(path);
    res.setHeader('Content-Type', extname(path) === '.js' ? 'text/javascript' : extname(path) === '.css' ? 'text/css' : extname(path) === '.html' ? 'text/html' : extname(path) === '.ttf' ? 'font/ttf' : 'application/octet-stream');
    res.end(data);
  } catch { res.statusCode = 404; res.end() }
});
await new Promise(done => server.listen(port, '127.0.0.1', done));
const browser = await chromium.launch({ channel: 'msedge', headless: true });
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.addInitScript(() => {
    const now = Date.now();
    const tracks = Array.from({ length: 90 }, (_, index) => ({ id: 'scroll-' + index, title: 'Трек для прокрутки ' + (index + 1), artist: 'Pulse', album: '', duration: 180 + index, source: 'local', addedAt: now - index, available: true, url: 'data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YQAAAAA=' }));
    const settings = { theme: 'dark', palette: 'graphite', accent: '#bdff62', volume: .6, preferSoundCloud: true, visualizerEnabled: false, reducedMotion: false, autoSkip: true, autoplay: false, closeToTray: false, shuffle: false, repeat: 'off', style: 'minimal', textScale: 1, density: 'comfortable', networkBypass: false, equalizer: { enabled: false, preamp: 0, bands: Array(10).fill(0) } };
    const state = { version: 1, tracks, playlists: [], history: [], queue: [], currentTrackId: null, position: 0, settings };
    const noop = () => () => {};
    window.desktop = new Proxy({ getState: async () => state, saveState: async () => {}, onCommand: noop, onVkUpdate: noop, onCloseRequest: noop, onPlayback: noop, onImportProgress: noop, getVkStatus: async () => ({ state: 'disconnected', capabilities: [] }), getEqualizerPreferences: async () => ({}), getAudioPreferences: async () => ({}) }, { get: (target, name) => name in target ? target[name] : name === 'then' ? undefined : async () => null });
  });
  await page.goto('http://127.0.0.1:' + port + '/');
  await page.locator('.track-row').first().waitFor();
  await page.locator('.pulse-scrollbar.is-visible').waitFor();
  const rail = page.locator('.pulse-scrollbar');
  const thumb = page.locator('.pulse-scrollbar-thumb');
  const initial = await page.evaluate(() => {
    const scroller = document.querySelector('.content-scroll');
    const rail = document.querySelector('.pulse-scrollbar');
    const thumb = document.querySelector('.pulse-scrollbar-thumb');
    return { overflow: scroller.scrollHeight > scroller.clientHeight, nativeGutter: scroller.offsetWidth - scroller.clientWidth, value: Number(rail.getAttribute('aria-valuenow')), thumbWidth: thumb.getBoundingClientRect().width, tip: document.querySelector('.pulse-scrollbar-tip'), railRight: rail.getBoundingClientRect().right };
  });
  assert.equal(initial.overflow, true);
  assert.equal(initial.nativeGutter, 0, 'the native scrollbar is hidden');
  assert.equal(initial.value, 0);
  assert.ok(initial.thumbWidth >= 3.5 && initial.thumbWidth <= 4.5, 'slim thumb at rest: ' + initial.thumbWidth);
  assert.equal(initial.tip, null, 'no distracting percent tooltip beside the rail');
  assert.ok(initial.railRight <= 1440 && initial.railRight >= 1438);

  await rail.hover();
  await page.waitForFunction(() => document.querySelector('.pulse-scrollbar-thumb').getBoundingClientRect().width >= 6.5);
  await page.waitForFunction(() => Number(getComputedStyle(document.querySelector('.pulse-scrollbar-thumb')).opacity) >= .95);
  const hovered = await thumb.evaluate(element => ({ width: element.getBoundingClientRect().width, opacity: getComputedStyle(element).opacity }));
  assert.ok(hovered.width >= 6.5 && hovered.width <= 7.5, 'thumb expands on hover: ' + hovered.width);
  assert.ok(Number(hovered.opacity) >= .95, 'thumb is fully lit on hover: ' + hovered.opacity);
  await page.screenshot({ path: 'qa/immersion-visual/scrollbar-hover-1440.png' });

  const trackBox = await page.locator('.pulse-scrollbar-track').boundingBox();
  assert.ok(trackBox);
  await page.mouse.click(trackBox.x + trackBox.width / 2, trackBox.y + trackBox.height * .5);
  await page.waitForTimeout(120);
  const midpoint = await page.evaluate(() => { const scroller = document.querySelector('.content-scroll'); return { ratio: scroller.scrollTop / (scroller.scrollHeight - scroller.clientHeight), value: Number(document.querySelector('.pulse-scrollbar').getAttribute('aria-valuenow')) } });
  assert.ok(midpoint.ratio > .32 && midpoint.ratio < .68, 'track click seeks: ' + midpoint.ratio);
  assert.ok(midpoint.value >= 40 && midpoint.value <= 60);

  const thumbBox = await thumb.boundingBox();
  assert.ok(thumbBox);
  await page.mouse.move(thumbBox.x + thumbBox.width / 2, thumbBox.y + thumbBox.height / 2);
  await page.mouse.down();
  assert.equal(await rail.evaluate(element => element.classList.contains('is-dragging')), true);
  await page.mouse.move(thumbBox.x + thumbBox.width / 2, trackBox.y + trackBox.height + 80, { steps: 8 });
  await page.mouse.up();
  await page.waitForTimeout(120);
  const dragged = await page.evaluate(() => { const scroller = document.querySelector('.content-scroll'); return { ratio: scroller.scrollTop / (scroller.scrollHeight - scroller.clientHeight), value: Number(document.querySelector('.pulse-scrollbar').getAttribute('aria-valuenow')) } });
  assert.ok(dragged.ratio > .9, 'dragging reaches the end: ' + dragged.ratio);
  assert.ok(dragged.value >= 95);
  assert.equal(await rail.evaluate(element => element.classList.contains('is-dragging')), false);
  await page.screenshot({ path: 'qa/immersion-visual/scrollbar-bottom-1440.png' });

  await rail.focus();
  await page.keyboard.press('Home');
  await page.waitForTimeout(100);
  assert.equal(await page.locator('.content-scroll').evaluate(element => element.scrollTop), 0);
  await page.keyboard.press('PageDown');
  await page.waitForTimeout(100);
  assert.ok(await page.locator('.content-scroll').evaluate(element => element.scrollTop) > 250);
  assert.equal(await rail.getAttribute('role'), 'scrollbar');
  assert.equal(await rail.getAttribute('aria-orientation'), 'vertical');
  assert.equal(await rail.getAttribute('aria-controls'), 'pulse-content-scroll');

  await page.locator('.content-scroll').hover({ position: { x: 400, y: 400 } });
  await page.mouse.wheel(0, 420);
  await page.waitForTimeout(120);
  assert.equal(await rail.evaluate(element => element.classList.contains('is-scrolling')), true);
  const afterWheel = await page.locator('.content-scroll').evaluate(element => element.scrollTop);
  assert.ok(afterWheel > 0);
  await page.screenshot({ path: 'qa/immersion-visual/scrollbar-1440.png' });

  await page.setViewportSize({ width: 1000, height: 800 });
  await page.waitForTimeout(150);
  const compact = await rail.evaluate(element => { const r = element.getBoundingClientRect(); return { visible: element.classList.contains('is-visible'), display: getComputedStyle(element).display, right: r.right, height: r.height } });
  assert.equal(compact.display, 'block');
  assert.equal(compact.visible, true);
  assert.ok(compact.right <= 1000 && compact.height > 100);
  assert.deepEqual(errors, []);
  console.log('PASS pulse scrollbar: slim thumb, hover, drag, track click, keyboard, wheel, resize');
} finally { await browser.close(); server.close() }

import { chromium } from 'playwright';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, resolve, sep } from 'node:path';
import assert from 'node:assert/strict';

const port = 5271;
const server = createServer(async (req, res) => {
  const path = resolve('dist', decodeURIComponent(req.url.split('?')[0]).replace(/^\/+/, '') || 'index.html');
  if (!path.startsWith(resolve('dist') + sep)) { res.statusCode = 403; res.end(); return }
  try {
    const data = await readFile(path);
    const type = extname(path) === '.js' ? 'text/javascript' : extname(path) === '.css' ? 'text/css' : extname(path) === '.html' ? 'text/html' : extname(path) === '.ttf' ? 'font/ttf' : 'application/octet-stream';
    res.setHeader('Content-Type', type); res.end(data);
  } catch { res.statusCode = 404; res.end() }
});
await new Promise(done => server.listen(port, '127.0.0.1', done));

const mockScript = () => {
  const now = Date.now();
  const calls = { yandexSearch: [], resolve: [] };
  window.__qa = calls; window.__saved = null;
  const settings = { theme: 'dark', palette: 'graphite', accent: '#bdff62', volume: .6, preferSoundCloud: true, visualizerEnabled: false, reducedMotion: false, autoSkip: true, autoplay: false, closeToTray: false, shuffle: false, repeat: 'off', style: 'minimal', textScale: 1, density: 'comfortable', networkBypass: false, equalizer: { enabled: false, preamp: 0, bands: Array(10).fill(0) } };
  const state = { version: 1, tracks: [], playlists: [], history: [], queue: [], currentTrackId: null, position: 0, settings };
  const noop = () => () => {};
  const yaTrack = (id, title, page) => ({ id: 'ya-' + id, title, artist: 'Miyagi & Andy Panda', album: 'Альбом ' + page, duration: 180, addedAt: now, available: true, source: 'yandex', url: 'https://music.yandex.ru/album/1/track/' + id, artwork: '', remote: { ownerId: 0, audioId: 0, inLibrary: false, searchResult: true }, yandex: { id, albumId: '1', webUrl: 'https://music.yandex.ru/album/1/track/' + id, inLibrary: false, previewOnly: true, previewDuration: 30 } });
  window.desktop = {
    getState: async () => state, saveState: async value => { window.__saved = value },
    onCommand: noop, onVkUpdate: noop, onCloseRequest: noop, onPlayback: noop, onImportProgress: noop, onAppNotice: noop,
    getVkStatus: async () => ({ state: 'disconnected', message: '', user: undefined, capabilities: [] }),
    getEqualizerPreferences: async () => ({}), getAudioPreferences: async () => ({}),
    soundCloudStatus: async () => ({ configured: false, proxy: false, managed: false, mode: 'direct', message: '' }),
    serviceImportStatus: async () => ({ spotify: { configured: false, connected: false, message: '' }, yandex: { configured: true, connected: false, message: '' }, soundcloud: { configured: false, connected: false, message: '' } }),
    searchYandexTracks: async (query, page = 0) => {
      calls.yandexSearch.push({ query, page });
      if (page === 0) return { items: [yaTrack('1001', 'Колибри', 0), yaTrack('1002', 'Дом', 0), yaTrack('1003', 'Половина', 0)], hasMore: true, page: 0 };
      return { items: [yaTrack('1004', 'Небо', 1), yaTrack('1005', 'Таблетка', 1)], hasMore: false, page: 1 };
    },
    resolveYandexTrack: async id => { calls.resolve.push(id); return { trackId: id, url: 'https://strm-qa.strm.yandex.net/music-v2/raw/qa/preview.mp3', quality: 'smart_preview', codec: 'mp3', preview: true } },
  };
};

const browser = await chromium.launch({ channel: 'msedge', headless: true });
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const errors = []; page.on('pageerror', error => errors.push(error.message));
  await page.addInitScript(mockScript);
  await page.goto('http://127.0.0.1:' + port + '/');
  await page.locator('.sidebar').waitFor();
  await page.locator('#global-search').fill('мияги');
  await page.locator('.search-scope').getByRole('button', { name: 'Яндекс Музыка', exact: true }).click();
  await page.locator('.track-row[data-source="yandex"]').first().waitFor();
  assert.equal(await page.locator('.track-row[data-source="yandex"]').count(), 3);
  assert.ok((await page.locator('.search-status').innerText()).includes('Результаты из Яндекс Музыки'));
  assert.equal((await page.locator('.track-row[data-source="yandex"]').first().locator('.source-mark').innerText()).trim(), 'Я');
  assert.equal((await page.locator('.track-row[data-source="yandex"]').first().locator('.track-title-button').innerText()).trim(), 'Колибри');
  assert.deepEqual(await page.evaluate(() => window.__qa.yandexSearch), [{ query: 'мияги', page: 0 }]);
  await page.waitForTimeout(250);
  await page.screenshot({ path: 'qa/immersion-visual/yandex-search-1440.png' });
  await page.getByRole('button', { name: 'Показать ещё из Яндекс Музыки', exact: true }).click();
  await page.waitForFunction(() => document.querySelectorAll('.track-row[data-source="yandex"]').length === 5);
  assert.deepEqual(await page.evaluate(() => window.__qa.yandexSearch), [{ query: 'мияги', page: 0 }, { query: 'мияги', page: 1 }]);
  // Saving adds the Yandex recording to Pulse's own library without a VK action.
  await page.locator('.track-row[data-source="yandex"]').first().getByRole('button', { name: 'Сохранить в мою музыку Pulse' }).click();
  await page.waitForFunction(() => window.__saved && window.__saved.tracks.some(track => track.id === 'ya-1001' && track.source === 'yandex' && track.remote?.inLibrary === true && track.yandex?.inLibrary === true));
  await page.locator('.track-row[data-source="yandex"]').first().locator('.track-saved').waitFor();
  assert.equal(await page.locator('.track-row[data-source="yandex"]').first().getByRole('button', { name: 'Сохранить в мою музыку Pulse' }).count(), 0);
  // Playing asks the native bridge for a fresh signed stream for this track.
  await page.locator('.track-row[data-source="yandex"]').first().locator('.track-title-button').click();
  await page.waitForFunction(() => window.__qa.resolve.length > 0);
  assert.deepEqual(await page.evaluate(() => window.__qa.resolve[0]), 'ya-1001');
  // Saved Yandex tracks appear in My Music, transient search results do not.
  await page.locator('.search-scope').getByRole('button', { name: 'Моя музыка', exact: true }).click();
  await page.locator('#global-search').fill('Колибри');
  await page.waitForFunction(() => document.querySelectorAll('.track-row[data-source="yandex"]').length === 1);
  assert.equal(await page.locator('.track-row[data-source="yandex"]').first().getAttribute('data-track-id'), 'ya-1001');
  assert.deepEqual(errors, []);
  console.log('PASS: Yandex search, paging, save to My Music and playback resolution');
} finally { await browser.close(); server.close(); }

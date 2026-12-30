import { chromium } from 'playwright';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, resolve, sep } from 'node:path';
import assert from 'node:assert/strict';

const port = 5267;
const server = createServer(async (req, res) => {
  const path = resolve('dist', decodeURIComponent(req.url.split('?')[0]).replace(/^\/+/, '') || 'index.html');
  if (!path.startsWith(resolve('dist') + sep)) { res.statusCode = 403; res.end(); return }
  try { const data = await readFile(path); res.setHeader('Content-Type', extname(path) === '.js' ? 'text/javascript' : extname(path) === '.css' ? 'text/css' : extname(path) === '.html' ? 'text/html' : extname(path) === '.ttf' ? 'font/ttf' : 'application/octet-stream'); res.end(data) } catch { res.statusCode = 404; res.end() }
});
await new Promise(done => server.listen(port, '127.0.0.1', done));

const mockScript = initialConnected => {
  const now = Date.now();
  let yandexConnected = Boolean(initialConnected);
  const calls = { connect: [], disconnect: [], vkSearch: [], scImport: [] };
  window.__qa = calls;
  window.__saved = null;
  const settings = { theme: 'dark', palette: 'graphite', accent: '#bdff62', volume: .6, preferSoundCloud: true, visualizerEnabled: false, reducedMotion: false, autoSkip: true, autoplay: false, closeToTray: false, shuffle: false, repeat: 'off', style: 'minimal', textScale: 1, density: 'comfortable', networkBypass: false, equalizer: { enabled: false, preamp: 0, bands: Array(10).fill(0) } };
  const state = { version: 1, tracks: [], playlists: [], history: [], queue: [], currentTrackId: null, position: 0, settings };
  const status = () => ({ spotify: { configured: false, connected: false, message: '' }, yandex: { configured: true, connected: yandexConnected, message: yandexConnected ? 'Аккаунт подтверждён в официальном окне Яндекса и запомнен. Pulse читает только метаданные любимых треков и плейлистов.' : 'Подключите Яндекс Музыку через обычный вход в официальном окне. Пароли и токены не передаются в Pulse.' }, soundcloud: { configured: false, connected: false, message: '' } });
  const vkTrack = (id, title, artist, album, duration) => ({ id, title, artist, album, duration, addedAt: now, available: true, url: '', source: 'vk', remote: { ownerId: -200, audioId: Number(id.replace('vk-', '')), inLibrary: true } });
  const scTrack = (id, title, artist, album, duration) => ({ id, title, artist, album, duration, addedAt: now, available: true, url: '', source: 'soundcloud', soundcloud: { id: id.replace('sc-', ''), streamable: true, searchResult: true } });
  const noop = () => () => {};
  window.desktop = {
    getState: async () => state, saveState: async value => { window.__saved = value },
    onCommand: noop, onVkUpdate: noop, onCloseRequest: noop, onPlayback: noop, onImportProgress: noop, onAppNotice: noop,
    getVkStatus: async () => ({ state: 'connected', mode: 'web', message: '', user: { id: 1, name: 'Даниил' }, capabilities: [] }),
    getEqualizerPreferences: async () => ({}), getAudioPreferences: async () => ({}),
    soundCloudStatus: async () => ({ configured: false, proxy: false, managed: false, mode: 'direct', message: '' }),
    serviceImportStatus: async () => status(),
    connectServiceImport: async input => { calls.connect.push(input.service); if (input.service === 'yandex') yandexConnected = true; return status() },
    disconnectServiceImport: async service => { calls.disconnect.push(service); if (service === 'yandex') yandexConnected = false; return status() },
    listServicePlaylists: async service => service === 'yandex' ? [{ service: 'yandex', sourceId: '1:3', sourceUrl: 'pulse:yandex:liked', title: 'Мне нравится — Яндекс Музыка', total: 3 }] : [],
    readServicePlaylist: async url => {
      if (url !== 'pulse:yandex:liked') throw new Error('Неизвестная коллекция');
      return { service: 'yandex', sourceId: '1:3', sourceUrl: url, title: 'Мне нравится — Яндекс Музыка', description: '', artwork: '', total: 3, complete: true, warnings: [], entries: [
        { sourceId: '1001', title: 'Song Alpha', artists: ['Artist One'], album: 'Alpha', duration: 200, position: 0 },
        { sourceId: '1002', title: 'Song Beta', artists: ['Artist Two'], album: 'Beta', duration: 180, position: 1 },
        { sourceId: '1003', title: 'Song Gamma', artists: ['Artist Three'], album: 'Gamma', duration: 170, position: 2 },
      ] };
    },
    searchVk: async query => { calls.vkSearch.push(query); if (query.includes('Song Alpha')) return [vkTrack('vk-5001', 'Song Alpha', 'Artist One', 'Alpha', 200)]; return [] },
    artistMusic: async input => {
      if (input.provider === 'soundcloud' && input.action === 'import-search') {
        calls.scImport.push(input.query);
        if (input.query.includes('Song Beta')) return { tracks: [scTrack('sc-2002', 'Song Beta', 'Artist Two', 'Beta', 180)] };
        return { tracks: [] };
      }
      return { artists: [], releases: [], tracks: [], checkedAt: now };
    },
  };
};

const browser = await chromium.launch({ channel: 'msedge', headless: true });
try {
  // 1. Login from settings, collection import, VK + SoundCloud matching.
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const errors = []; page.on('pageerror', error => errors.push(error.message));
  await page.addInitScript(mockScript, false);
  await page.goto('http://127.0.0.1:' + port + '/');
  await page.locator('.sidebar').waitFor();
  await page.locator('.sidebar').getByRole('button', { name: 'Настройки', exact: true }).click();
  await page.locator('.settings-nav').waitFor();
  await page.locator('.settings-nav button').filter({ hasText: 'Источники музыки' }).click();
  const yandex = page.locator('.yandex-source');
  await yandex.waitFor();
  assert.equal((await yandex.locator('h2').innerText()).trim(), 'Яндекс Музыка');
  const login = yandex.getByRole('button', { name: 'Войти в Яндекс Музыку' });
  assert.equal(await login.isEnabled(), true);
  await page.waitForTimeout(500);
  await page.screenshot({ path: 'qa/immersion-visual/yandex-source-disconnected-1440.png' });
  await login.click();
  await yandex.getByRole('button', { name: 'Получить коллекцию' }).waitFor();
  assert.deepEqual(await page.evaluate(() => window.__qa.connect), ['yandex']);
  await page.waitForTimeout(300);
  await page.screenshot({ path: 'qa/immersion-visual/yandex-source-connected-1440.png' });
  await yandex.getByRole('button', { name: 'Получить коллекцию' }).click();
  await page.locator('.service-collection-import').waitFor();
  assert.equal((await page.locator('.service-import-tabs button.active').innerText()).trim(), 'Яндекс Музыка');
  const selection = page.locator('.service-collection-selection');
  await selection.waitFor();
  assert.ok((await selection.innerText()).includes('Мне нравится — Яндекс Музыка'));
  await page.waitForTimeout(300);
  await page.screenshot({ path: 'qa/immersion-visual/yandex-collections-1440.png' });
  await selection.getByRole('button', { name: /Импортировать выбранные/ }).click();
  await page.waitForFunction(() => { const saved = window.__saved; return Boolean(saved && saved.serviceImports && saved.serviceImports.length === 1 && saved.serviceImports[0].entries.length === 3 && saved.serviceImports[0].entries.every(entry => entry.resolution !== 'pending') && saved.tracks.length >= 2); }, null, { timeout: 40000 });
  const result = await page.evaluate(() => { const saved = window.__saved; return { tracks: saved.tracks.map(track => track.id).sort(), playlists: saved.playlists.map(playlist => ({ id: playlist.id, title: playlist.title, trackIds: playlist.trackIds })), entries: saved.serviceImports[0].entries.map(entry => ({ title: entry.title, trackId: entry.trackId || null, resolution: entry.resolution, message: entry.message || '' })), calls: window.__qa }; });
  assert.deepEqual(result.tracks, ['sc-2002', 'vk-5001']);
  assert.deepEqual(result.entries.map(entry => entry.resolution), ['matched', 'matched', 'missing']);
  assert.equal(result.entries[0].trackId, 'vk-5001');
  assert.equal(result.entries[1].trackId, 'sc-2002');
  assert.equal(result.entries[2].message, 'Точного совпадения в доступных результатах VK и SoundCloud нет.');
  const importedPlaylist = result.playlists.find(playlist => playlist.id === 'import-yandex:1:3');
  assert.ok(importedPlaylist, 'imported Yandex playlist is present');
  assert.equal(importedPlaylist.title, 'Яндекс Музыка / Мне нравится — Яндекс Музыка');
  assert.deepEqual(importedPlaylist.trackIds, ['vk-5001', 'sc-2002']);
  assert.equal(result.calls.vkSearch.length, 3);
  assert.ok(result.calls.vkSearch.includes('Artist Two Song Beta'));
  assert.deepEqual(result.calls.scImport, ['Artist Two Song Beta', 'Artist Three Song Gamma']);
  await page.waitForTimeout(400);
  await page.screenshot({ path: 'qa/immersion-visual/yandex-import-result-1440.png' });
  assert.deepEqual(errors, []);

  // 2. Saved connection survives a restart: the card is already connected and can sign out.
  const second = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const secondErrors = []; second.on('pageerror', error => secondErrors.push(error.message));
  await second.addInitScript(mockScript, true);
  await second.goto('http://127.0.0.1:' + port + '/');
  await second.locator('.sidebar').waitFor();
  await second.locator('.sidebar').getByRole('button', { name: 'Настройки', exact: true }).click();
  await second.locator('.settings-nav').waitFor();
  await second.locator('.settings-nav button').filter({ hasText: 'Источники музыки' }).click();
  const restored = second.locator('.yandex-source');
  await restored.waitFor();
  await restored.getByRole('button', { name: 'Получить коллекцию' }).waitFor();
  assert.ok((await restored.innerText()).includes('Ваша Яндекс Музыка подключена'));
  await restored.getByRole('button', { name: 'Выйти' }).click();
  await restored.getByRole('button', { name: 'Войти в Яндекс Музыку' }).waitFor();
  assert.deepEqual(await second.evaluate(() => window.__qa.disconnect), ['yandex']);
  assert.deepEqual(secondErrors, []);
  console.log('PASS Yandex: settings card, sign-in, collection import, VK match, SoundCloud fallback, empty match reason, restored connection and sign-out');
} finally { await browser.close(); server.close() }
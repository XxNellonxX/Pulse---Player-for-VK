import { chromium } from 'playwright';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, resolve, sep } from 'node:path';
import assert from 'node:assert/strict';

const port = 5266;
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

const mockScript = initialConnected => {
  let scConnected = Boolean(initialConnected);
  const followed = new Map([['101', false]]);
  const followCalls = [];
  window.__scFollowCalls = followCalls;
  const now = Date.now();
  const settings = { theme: 'dark', palette: 'graphite', accent: '#bdff62', volume: .6, preferSoundCloud: true, visualizerEnabled: false, reducedMotion: false, autoSkip: true, autoplay: false, closeToTray: false, shuffle: false, repeat: 'off', style: 'minimal', textScale: 1, density: 'comfortable', networkBypass: false, equalizer: { enabled: false, preamp: 0, bands: Array(10).fill(0) } };
  const state = { version: 1, tracks: [], playlists: [], history: [], queue: [], currentTrackId: null, position: 0, settings };
  const status = () => ({ spotify: { configured: false, connected: false, message: '' }, yandex: { configured: false, connected: false, message: '' }, soundcloud: { configured: true, connected: scConnected, message: scConnected ? 'SoundCloud подключён. Доступны лайки и коллекции.' : 'Подключите аккаунт и разрешите чтение вашей музыки в SoundCloud.' } });
  const scArtist = (id, name, photoId) => ({ id: 'sc-' + id, name, photo: 'https://i1.sndcdn.com/avatars-' + photoId + '-large.jpg', followed: followed.get(id) === true, canFollow: scConnected });
  const releases = [{ id: 'sc-release-501', ownerId: 101, playlistId: 501, title: 'Midnight EP', artist: 'Moon Artist', artistRefs: [{ id: 'sc-101', name: 'Moon Artist', provider: 'soundcloud' }], kind: 'ep', year: 2026, trackCount: 4, releasedAt: now - 86400000 }];
  const scProfile = id => ({ id: 'sc-' + id, name: id === '101' ? 'Moon Artist' : 'Nova Kid', photo: 'https://i1.sndcdn.com/avatars-' + id + '-large.jpg', provider: 'soundcloud', bio: 'Независимый исполнитель SoundCloud.', followers: 12400, followed: followed.get(id) === true, canFollow: scConnected, tracks: [], releases: id === '101' ? releases : [], checkedAt: now });
  const artistMusic = async input => {
    if (input.provider === 'soundcloud') {
      if (input.action === 'updates') {
        if (!scConnected) return { artists: [], releases: [], checkedAt: now, requiresAuth: true, message: 'Войдите через SoundCloud, чтобы видеть новинки отслеживаемых артистов.' };
        return { artists: [scArtist('101', 'Moon Artist', '101'), scArtist('202', 'Nova Kid', '202')], releases, checkedAt: now, requiresAuth: false };
      }
      if (input.action === 'artist') return { artist: scProfile(String(input.artistId).replace(/^sc-/, '')), checkedAt: now };
      if (input.action === 'resolve') return { artists: [scArtist('101', 'Moon Artist', '101')], checkedAt: now };
      if (input.action === 'follow') {
        const id = String(input.artistId).replace(/^sc-/, ''); followed.set(id, Boolean(input.follow)); followCalls.push({ id, follow: Boolean(input.follow) });
        return { artist: scProfile(id), checkedAt: now };
      }
    }
    return { artists: [{ id: 'vk-1', name: 'VK Artist', provider: 'vk', followed: true, canFollow: true }], releases: [{ id: 'vk-release-1', ownerId: 1, playlistId: 1, title: 'VK Single', artist: 'VK Artist', kind: 'single', year: 2026, trackCount: 1 }], checkedAt: now, requiresAuth: false };
  };
  const noop = () => () => {};
  window.__setScConnected = value => { scConnected = value };
  window.desktop = {
    getState: async () => state, saveState: async () => {}, onCommand: noop, onVkUpdate: noop, onCloseRequest: noop, onPlayback: noop, onImportProgress: noop, onAppNotice: noop,
    getVkStatus: async () => ({ state: 'disconnected', capabilities: [] }), getEqualizerPreferences: async () => ({}), getAudioPreferences: async () => ({}),
    soundCloudStatus: async () => ({ configured: true, proxy: false, managed: false, mode: 'direct', message: 'Ключи сохранены.' }),
    serviceImportStatus: async () => status(),
    connectServiceImport: async input => { if (input.service === 'soundcloud') scConnected = true; return status() },
    disconnectServiceImport: async service => { if (service === 'soundcloud') scConnected = false; return status() },
    listServicePlaylists: async service => service === 'soundcloud' ? [{ service: 'soundcloud', sourceId: 'me:likes:1', sourceUrl: 'pulse:soundcloud:me:likes:1', title: 'Мне нравится', total: 3 }] : [],
    artistMusic,
  };
};

const browser = await chromium.launch({ channel: 'msedge', headless: true });
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.addInitScript(mockScript, true);
  await page.goto('http://127.0.0.1:' + port + '/');
  await page.locator('.sidebar').waitFor();

  await page.getByRole('button', { name: 'Новинки артистов', exact: true }).click();
  await page.locator('.artist-view').waitFor();
  await page.locator('.artist-source-switch button.active').filter({ hasText: 'VK' }).waitFor();
  await page.getByRole('heading', { name: 'Лента VK ждёт подключения', exact: true }).waitFor();
  assert.equal(await page.getByRole('button', { name: 'Подключить VK', exact: true }).isVisible(), true);
  await page.locator('.artist-source-switch button').filter({ hasText: 'SoundCloud' }).click();
  await page.locator('.artist-follows-strip').filter({ hasText: 'Moon Artist' }).waitFor();
  await page.locator('.artist-release-card').filter({ hasText: 'Midnight EP' }).waitFor();
  assert.equal(await page.locator('.artist-source-switch button.active').innerText(), 'SoundCloud');
  assert.match(await page.locator('.artist-hero p').first().innerText(), /SoundCloud/);
  await page.screenshot({ path: 'qa/immersion-visual/updates-soundcloud-1440.png' });

  await page.locator('.artist-follows-strip button').filter({ hasText: 'Moon Artist' }).click();
  await page.getByRole('heading', { name: 'Moon Artist', exact: true }).waitFor();
  const followButton = page.locator('.artist-follow');
  assert.equal((await followButton.innerText()).trim(), 'Подписаться на новинки');
  await followButton.click();
  await page.locator('.artist-follow').filter({ hasText: 'Вы подписаны' }).waitFor();
  assert.deepEqual(await page.evaluate(() => window.__scFollowCalls), [{ id: '101', follow: true }]);
  await page.screenshot({ path: 'qa/immersion-visual/artist-soundcloud-followed-1440.png' });

  await page.getByRole('button', { name: 'Настройки', exact: true }).click();
  await page.locator('.settings-nav button').filter({ hasText: 'Источники музыки' }).click();
  await page.getByRole('button', { name: 'Получить коллекцию', exact: true }).click();
  await page.locator('.service-collection-import').waitFor();
  await page.locator('.service-import-tabs button.active').filter({ hasText: 'SoundCloud' }).waitFor();
  await page.locator('.service-collection-selection').filter({ hasText: 'Мне нравится' }).waitFor();
  await page.screenshot({ path: 'qa/immersion-visual/soundcloud-collections-1440.png' });
  assert.deepEqual(errors, []);
  await page.close();

  // Disconnected scenario: the login button must be enabled with saved API keys,
  // and the updates page must connect and immediately refresh the feed.
  const page2 = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const errors2 = [];
  page2.on('pageerror', error => errors2.push(error.message));
  await page2.addInitScript(mockScript, false);
  await page2.goto('http://127.0.0.1:' + port + '/');
  await page2.locator('.sidebar').waitFor();
  await page2.getByRole('button', { name: 'Настройки', exact: true }).click();
  await page2.locator('.settings-nav button').filter({ hasText: 'Источники музыки' }).click();
  const login = page2.getByRole('button', { name: 'Войти через SoundCloud', exact: true });
  await login.waitFor();
  assert.equal(await login.isEnabled(), true, 'saved API keys must enable SoundCloud login');
  await page2.getByRole('button', { name: 'Новинки артистов', exact: true }).click();
  await page2.locator('.artist-view').waitFor();
  await page2.locator('.artist-source-switch button').filter({ hasText: 'SoundCloud' }).click();
  await page2.getByRole('heading', { name: 'Новинки SoundCloud ждут входа', exact: true }).waitFor();
  await page2.getByRole('button', { name: 'Войти через SoundCloud', exact: true }).click();
  await page2.locator('.artist-follows-strip').filter({ hasText: 'Moon Artist' }).waitFor();
  await page2.locator('.artist-release-card').filter({ hasText: 'Midnight EP' }).waitFor();
  assert.equal(await page2.getByRole('heading', { name: 'Новинки SoundCloud ждут входа', exact: true }).count(), 0);
  assert.deepEqual(errors2, []);
  console.log('PASS SoundCloud: OAuth button with saved keys, followed artists, updates feed, follow toggle, collections navigation');
} finally { await browser.close(); server.close() }

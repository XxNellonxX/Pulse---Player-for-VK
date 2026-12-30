// Full React App with isolated native IPC fixtures; no VK login, SoundCloud
// account, network or audio. Start Vite, then run with PULSE_QA_URL if needed.
import assert from 'node:assert/strict';
import { chromium } from 'playwright';

const base = process.env.PULSE_QA_URL || 'http://127.0.0.1:5191';
const browser = await chromium.launch({ channel: process.env.PULSE_BROWSER_CHANNEL || 'msedge', headless: true });
const page = await browser.newPage({ viewport: { width: 1360, height: 940 } });
const errors = [];
page.on('pageerror', error => errors.push(error.message));

await page.addInitScript(() => {
  const scTrack = (id, title, { inLibrary = false, searchResult = true, preview = false } = {}) => ({
    id: `sc-${id}`, title, artist: 't1de', album: '', duration: 180, source: 'soundcloud',
    url: `https://soundcloud.com/t1de/${id}`, addedAt: 1, available: !preview,
    artistCard: 'present', artistRefs: [{ id: 'sc-77', name: 't1de', provider: 'soundcloud', photo: 'https://i1.sndcdn.com/avatar.jpg' }],
    soundcloud: { id: String(id), streamable: !preview, searchResult, inLibrary, permalinkUrl: `https://soundcloud.com/t1de/${id}`, uploader: { id: '77', username: 't1de' } },
  });
  const mock = window.__scUi = {
    state: { version: 1, tracks: [], playlists: [], history: [], queue: [], currentTrackId: null, position: 0, settings: {} },
    searches: [], artistCalls: [], saved: [], links: [],
    makeTrack: scTrack,
    search: (query, cursor) => cursor
      ? { items: [scTrack(103, 'SC Search Three')] }
      : { items: [scTrack(101, 'SC Search One'), scTrack(102, 'SC Search Two')], nextHref: 'next:1' },
    profile: () => ({
      artist: {
        id: 'sc-77', name: 't1de', provider: 'soundcloud', photo: 'https://i1.sndcdn.com/avatar.jpg',
        bio: 'SoundCloud artist biography', followers: 4200,
        tracks: [scTrack(201, 'Popular Track'), scTrack(204, 'Preview Track', { searchResult: false, preview: true })],
        releases: [{ id: 'sc-release-301', ownerId: 77, playlistId: 301, title: 'Night EP', artist: 't1de', artistRefs: [{ id: 'sc-77', name: 't1de', provider: 'soundcloud' }], artwork: 'https://i1.sndcdn.com/art.jpg', kind: 'ep', year: 2026, trackCount: 3 }],
        checkedAt: Date.UTC(2026, 11, 25),
      },
    }),
  };
  const off = () => () => {};
  window.desktop = {
    getState: async () => mock.state,
    saveState: async state => { mock.state = state; },
    getVkStatus: async () => ({ state: 'disconnected', message: '', capabilities: [] }),
    onCommand: off, onVkUpdate: off, onVkPlayback: off, onAppNotice: off, onImportProgress: off, onCloseRequest: off,
    getVersion: async () => '0.5.3',
    checkAppRelease: async () => ({ currentVersion: '0.5.3', latestVersion: '0.5.3', available: false, notes: '', releaseUrl: null, downloadUrl: null }),
    searchSoundCloudTracks: async (query, cursor) => {
      mock.searches.push({ query, cursor: cursor || null });
      return mock.search(query, cursor);
    },
    saveSoundCloudTrack: async id => {
      mock.saved.push(id);
      const raw = id.replace(/^sc-/, '');
      return scTrack(raw, raw === '101' ? 'SC Search One' : 'Saved Track', { inLibrary: true, searchResult: false });
    },
    artistMusic: async input => {
      mock.artistCalls.push(input);
      if (input.action === 'artist') return mock.profile();
      if (input.action === 'artist-tracks') return input.cursor
        ? { tracks: [scTrack(203, 'Catalog Track Three')], artistId: 'sc-77', totalTracks: 3, checkedAt: Date.now() }
        : { tracks: [scTrack(201, 'Catalog Track One'), scTrack(202, 'Catalog Track Two')], artistId: 'sc-77', nextCursor: 'artist-next', totalTracks: 3, hasMore: true, checkedAt: Date.now() };
      if (input.action === 'release') return {
        release: { id: 'sc-release-301', ownerId: 77, playlistId: 301, title: 'Night EP', artist: 't1de', artistRefs: [{ id: 'sc-77', name: 't1de', provider: 'soundcloud' }], artwork: 'https://i1.sndcdn.com/art.jpg', kind: 'ep', year: 2026, trackCount: 3 },
        tracks: [scTrack(301, 'Release Track One')], checkedAt: Date.now(),
      };
      throw new Error('Unexpected SoundCloud artist action: ' + input.action);
    },
    openExternal: async url => { mock.links.push(url); },
  };
});

try {
  await page.goto(base);
  await page.locator('.app-shell').waitFor();
  await page.getByRole('button', { name: 'Поиск', exact: true }).click();
  await page.getByRole('button', { name: 'SoundCloud', exact: true }).click();
  await page.locator('#global-search').fill('t1de');
  await page.getByText('SC Search One', { exact: true }).waitFor();
  assert.deepEqual(await page.evaluate(() => window.__scUi.searches), [{ query: 't1de', cursor: null }]);
  const firstRow = page.locator('.track-row').filter({ hasText: 'SC Search One' });
  assert.equal(await firstRow.locator('.track-source').textContent(), 'SC'); assert.equal(await firstRow.locator('.track-source .source-mark').textContent(), 'SC');
  assert.equal(await firstRow.locator('.artist-link').getAttribute('title'), 'Открыть исполнителя в SoundCloud: t1de');

  await page.getByRole('button', { name: 'Показать ещё из SoundCloud', exact: true }).click();
  await page.getByText('SC Search Three', { exact: true }).waitFor();
  assert.deepEqual(await page.evaluate(() => window.__scUi.searches), [{ query: 't1de', cursor: null }, { query: 't1de', cursor: 'next:1' }]);

  await firstRow.getByRole('button', { name: 'Сохранить в мою музыку', exact: true }).click();
  await page.getByText('Трек сохранён в вашей музыке Pulse', { exact: true }).waitFor();
  assert.deepEqual(await page.evaluate(() => window.__scUi.saved), ['sc-101']);
  await firstRow.locator('.track-saved').waitFor();
  assert.equal(await page.evaluate(() => window.__scUi.state.tracks.find(track => track.id === 'sc-101')?.soundcloud?.inLibrary), true);

  await firstRow.locator('.artist-link').click();
  await page.getByRole('heading', { name: 't1de', exact: true }).waitFor();
  await page.getByText('Об исполнителе', { exact: true }).click();
  await page.getByText('SoundCloud artist biography', { exact: true }).waitFor();
  await page.getByRole('heading', { name: 'EP', exact: true }).waitFor();
  await page.getByText('Night EP', { exact: true }).waitFor();
  const previewRow = page.locator('.artist-track').filter({ hasText: 'Preview Track' });
  await previewRow.waitFor();
  assert.equal(await previewRow.locator('.artist-track-play').isDisabled(), true);
  assert.equal(await previewRow.getByText('Только превью', { exact: true }).count(), 1);
  assert.equal(await page.getByRole('button', { name: 'Подписаться на новинки', exact: true }).count(), 0);
  assert.equal(await page.locator('.artist-snippet-action').count(), 0);
  assert.deepEqual(await page.evaluate(() => ({ action: window.__scUi.artistCalls[0]?.action, provider: window.__scUi.artistCalls[0]?.provider, artistId: window.__scUi.artistCalls[0]?.artistId })), { action: 'artist', provider: 'soundcloud', artistId: '77' });

  await page.getByRole('button', { name: 'Все треки', exact: true }).click();
  await page.getByRole('heading', { name: 'Все треки', exact: true }).waitFor();
  await page.getByText('Catalog Track One', { exact: true }).waitFor();
  await page.getByText('Catalog Track Two', { exact: true }).waitFor();
  await page.getByRole('button', { name: 'Загрузить ещё треки', exact: true }).click();
  await page.getByText('Catalog Track Three', { exact: true }).waitFor();
  assert.equal(await page.getByText('Catalog Track Three', { exact: true }).count(), 1);

  await page.getByRole('button', { name: /Night EP/ }).first().click();
  await page.getByRole('heading', { name: 'Night EP', exact: true }).waitFor();
  await page.getByText('Release Track One', { exact: true }).waitFor();
  const releaseCall = await page.evaluate(() => window.__scUi.artistCalls.at(-1));
  assert.equal(releaseCall.action, 'release');
  assert.equal(releaseCall.provider, 'soundcloud');
  assert.equal(releaseCall.releaseId, 'release-301');

  await page.getByRole('button', { name: 'Поиск', exact: true }).click();
  await page.getByRole('button', { name: 'SoundCloud', exact: true }).click();
  await page.locator('#global-search').fill('slow');
  await page.getByText('SC Search One', { exact: true }).waitFor();
  await page.evaluate(() => {
    const original = window.__scUi.search;
    window.__scUi.search = (query, cursor) => {
      if (query === 'slow' && cursor) return new Promise(resolve => { window.__scUi.resolveSlow = resolve; });
      return original(query, cursor);
    };
  });
  await page.getByRole('button', { name: 'Показать ещё из SoundCloud', exact: true }).click();
  await page.waitForFunction(() => typeof window.__scUi.resolveSlow === 'function');
  await page.locator('#global-search').fill('fresh');
  await page.waitForFunction(() => window.__scUi.searches.some(entry => entry.query === 'fresh' && !entry.cursor));
  await page.waitForTimeout(50);
  await page.evaluate(() => window.__scUi.resolveSlow({ items: [window.__scUi.makeTrack(999, 'STALE SEARCH RESULT')] }));
  await page.waitForTimeout(40);
  assert.equal(await page.getByText('STALE SEARCH RESULT', { exact: true }).count(), 0);
  assert.equal(await page.getByRole('button', { name: 'Показать ещё из SoundCloud', exact: true }).isEnabled(), true);

  await page.setViewportSize({ width: 960, height: 800 });
  const overflow = await page.evaluate(() => ({
    body: document.body.scrollWidth > innerWidth,
    content: document.querySelector('.content-scroll').scrollWidth > document.querySelector('.content-scroll').clientWidth + 1,
  }));
  assert.deepEqual(overflow, { body: false, content: false });
  assert.deepEqual(errors, []);
  console.log('PASS: SoundCloud search, pagination, save, artist card, full tracks pagination, release card and 960px layout.');
} finally { await browser.close(); }

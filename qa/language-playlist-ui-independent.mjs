import { chromium } from 'playwright';
import assert from 'node:assert/strict';

// Real components, clean Edge, synthetic tracks. Never opens a native profile
// or calls VK; successful saves are inspected as narrow draft receipts.
const base = process.env.PULSE_QA_URL || 'http://127.0.0.1:5193';
const browser = await chromium.launch({ channel: 'msedge', headless: true });
const checks = [];
async function scenario(name, run) {
  const page = await browser.newPage({ viewport: { width: 1200, height: 900 } });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.setDefaultTimeout(5000);
  try {
    await page.route(base + '/__language-playlist-ui-qa', route => route.fulfill({ contentType: 'text/html', body: '<!doctype html><div id="root"></div>' }));
    await page.goto(base + '/__language-playlist-ui-qa');
    await page.evaluate(async () => {
      const runtime = (await import('/@react-refresh')).default;
      runtime.injectIntoGlobalHook(window); window.$RefreshReg$ = () => {}; window.$RefreshSig$ = () => type => type; window.__vite_plugin_react_preamble_installed__ = true;
      const [react, dom, composer, row, info] = await Promise.all([import('/node_modules/.vite/deps/react.js'), import('/node_modules/.vite/deps/react-dom_client.js'), import('/src/PlaylistComposer.tsx'), import('/src/TrackRow.tsx'), import('/src/TrackInfo.tsx'), import('/src/styles.css')]);
      const React = react.default || react, { createRoot } = dom.default || dom;
      const root = createRoot(document.getElementById('root'));
      window.__saved = [];
      window.__track = (id, language = 'unknown', extra = {}) => ({ id, language, languageConfidence: .9, languageEnglishShare: language === 'en' ? .8 : .2, languageSource: language === 'unknown' ? undefined : 'lyrics', title: `Song ${id}`, artist: 'Artist', album: '', duration: 120, url: '', source: 'vk', addedAt: 1, available: true, remote: { ownerId: 42, audioId: 1, inLibrary: true }, ...extra });
      window.__renderComposer = (tracks, props = {}) => root.render(React.createElement(composer.PlaylistComposer, { key: crypto.randomUUID(), tracks, canSyncVk: false, busy: false, accountId: 42, onClose() {}, onSave: async draft => { window.__saved.push(draft); return true; }, ...props }));
      window.__renderRows = tracks => root.render(React.createElement('div', { className: 'track-list' }, tracks.map((track, index) => React.createElement(row.TrackRow, { key: track.id, track, index, active: false, playing: false, onPlay() {}, onArtist() {}, onInfo() {}, onQueue() {} }))));
      window.__renderInfo = track => root.render(React.createElement(info.TrackInfo, { track, onClose() {}, onArtist() {} }));
    });
    await run(page);
    assert.deepEqual(errors, []);
    checks.push(name); console.log('PASS ' + name);
  } finally { await page.close(); }
}
try {
  await scenario('only confirmed RU/ENG badges appear; unknown, unsupported and metadata guesses stay unlabelled', async page => {
    await page.evaluate(() => window.__renderRows([window.__track('r', 'ru'), window.__track('e', 'en'), window.__track('unknown'), window.__track('metadata', 'en', { languageSource: 'metadata' }), window.__track('spanish', 'unknown', { title: 'English title and artist do not define lyrics' })]));
    await page.getByLabel('Язык: РУ', { exact: true }).waitFor();
    assert.equal(await page.getByLabel('Язык: ENG', { exact: true }).count(), 1);
    assert.equal(await page.locator('.track-language-badge').count(), 2);
  });
  await scenario('language filter excludes unknowns and title guesses without hiding their exclusion count', async page => {
    await page.evaluate(() => window.__renderComposer([window.__track('r', 'ru'), window.__track('e', 'en'), window.__track('u', 'unknown', { title: 'English track with no lyrics' }), window.__track('m', 'en', { languageSource: 'metadata' })]));
    await page.getByRole('button', { name: 'ENG', exact: true }).click();
    assert.deepEqual(await page.locator('.composer-library-row strong').allTextContents(), ['Song e']);
    assert.match(await page.locator('.composer-language-note').textContent(), /2 треков без отметки/);
    await page.getByRole('button', { name: 'РУ', exact: true }).click();
    assert.deepEqual(await page.locator('.composer-library-row strong').allTextContents(), ['Song r']);
    await page.getByRole('button', { name: 'Все', exact: true }).click();
    assert.equal(await page.locator('.composer-library-row').count(), 4);
  });
  await scenario('creating an English playlist preserves exact classified source order and saves no unknown recordings', async page => {
    await page.evaluate(() => window.__renderComposer([window.__track('e2', 'en'), window.__track('r', 'ru'), window.__track('e1', 'en'), window.__track('u')]));
    await page.getByLabel('Название', { exact: true }).fill('English selection');
    await page.getByRole('button', { name: 'ENG', exact: true }).click();
    await page.getByRole('button', { name: 'Добавить все (2)', exact: true }).click();
    await page.getByRole('button', { name: 'Создать плейлист', exact: true }).click();
    await page.waitForFunction(() => window.__saved.length === 1);
    assert.deepEqual(await page.evaluate(() => window.__saved[0].trackIds), ['e2', 'e1']);
    assert.equal(await page.evaluate(() => window.__saved[0].destination), 'local');
  });
  await scenario('a preselected track survives filter changes; batch action respects search and excludes duplicates', async page => {
    await page.evaluate(() => window.__renderComposer([window.__track('r', 'ru'), window.__track('e1', 'en', { title: 'Wanted English' }), window.__track('e2', 'en', { title: 'Other English' })], { initialPlaylist: { id: 'local', title: 'Existing', createdAt: 1, trackIds: ['r'] } }));
    await page.getByRole('button', { name: 'ENG', exact: true }).click();
    await page.getByLabel('Найти трек для плейлиста').fill('Wanted');
    await page.getByRole('button', { name: 'Добавить все (1)', exact: true }).click();
    await page.getByRole('button', { name: 'Все', exact: true }).click();
    await page.getByRole('button', { name: 'Сохранить изменения', exact: true }).click();
    await page.waitForFunction(() => window.__saved.length === 1);
    assert.deepEqual(await page.evaluate(() => window.__saved[0].trackIds), ['r', 'e1']);
  });
  await scenario('VK batch selection only includes available owned VK music, never global discoveries or local files', async page => {
    await page.evaluate(() => window.__renderComposer([window.__track('own', 'en'), window.__track('discovery', 'en', { remote: { ownerId: 9, audioId: 2, inLibrary: false } }), window.__track('local', 'en', { source: 'local', remote: undefined }), window.__track('missing', 'en', { available: false })], { canSyncVk: true }));
    await page.getByLabel('Название', { exact: true }).fill('VK English');
    await page.getByRole('button', { name: 'ENG', exact: true }).click();
    assert.equal(await page.locator('.composer-library-row:disabled').count(), 3);
    await page.getByRole('button', { name: 'Добавить все (1)', exact: true }).click();
    await page.getByRole('button', { name: 'Создать плейлист', exact: true }).click();
    await page.waitForFunction(() => window.__saved.length === 1);
    assert.deepEqual(await page.evaluate(() => window.__saved[0]), { title: 'VK English', description: '', trackIds: ['own'], destination: 'vk' });
  });
  await scenario('busy editor cannot change language or add a batch while a save is pending', async page => {
    await page.evaluate(() => window.__renderComposer([window.__track('e', 'en')], { busy: true }));
    assert.equal(await page.getByRole('button', { name: 'ENG', exact: true }).isDisabled(), true);
    assert.equal(await page.getByRole('button', { name: 'Все', exact: true }).isDisabled(), true);
    assert.deepEqual(await page.evaluate(() => window.__saved), []);
  });
  await scenario('local playlist initially offers every source, puts own music first, and accepts temporarily unavailable tracks', async page => {
    await page.evaluate(() => window.__renderComposer([
      window.__track('sc', 'unknown', { source: 'soundcloud', soundcloud: { id: '41', streamable: true, inLibrary: false } }),
      window.__track('discovery', 'unknown', { remote: { ownerId: 9, audioId: 2, inLibrary: false } }),
      window.__track('local', 'unknown', { source: 'local', available: false, remote: undefined }),
      window.__track('own', 'unknown', { remote: { ownerId: 42, audioId: 1, inLibrary: true } }),
    ], { initialDestination: 'local' }));
    assert.deepEqual(await page.locator('.composer-library-row strong').allTextContents(), ['Song local', 'Song own', 'Song sc', 'Song discovery']);
    assert.equal(await page.locator('.composer-library-row:disabled').count(), 0);
    await page.getByLabel('Название', { exact: true }).fill('Offline favourites');
    await page.locator('.composer-library-row').filter({ hasText: 'Song local' }).click();
    await page.locator('.composer-library-row').filter({ hasText: 'Song own' }).click();
    await page.locator('.composer-library-row').filter({ hasText: 'Song sc' }).click();
    await page.getByRole('button', { name: 'Создать плейлист', exact: true }).click();
    await page.waitForFunction(() => window.__saved.length === 1);
    assert.deepEqual(await page.evaluate(() => window.__saved[0]), { title: 'Offline favourites', description: '', trackIds: ['local', 'own', 'sc'], destination: 'local' });
  });
  console.log(JSON.stringify({ passed: checks.length, checks, realAccountMutation: false, nativeProfiles: false }));
} finally { await browser.close(); }

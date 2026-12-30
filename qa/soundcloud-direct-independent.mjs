import { chromium } from 'playwright';
import assert from 'node:assert/strict';

// Production usePlayback hook with synthetic native SoundCloud receipts and
// media elements. No account, real provider request or audio bytes are used.
const base = process.env.PULSE_QA_URL || 'http://127.0.0.1:5191';
const browser = await chromium.launch({ channel: 'msedge', headless: true });
const results = [];
const mockHls = `export default class Hls {
  static Events = {ERROR:'error'}; static isSupported(){return true;}
  constructor(config){this.config=config;this.handlers=new Map();this.destroyed=false;window.__engines.push(this);}
  on(event,fn){this.handlers.set(event,fn)}
  attachMedia(audio){this.audio=audio;audio.src='blob:qa-mse-'+window.__engines.length;}
  loadSource(url){this.url=url;this.audio.readyState=4;queueMicrotask(()=>{this.audio.dispatchEvent(new Event('loadedmetadata'));this.audio.dispatchEvent(new Event('canplay'));});}
  startLoad(){} stopLoad(){} destroy(){this.destroyed=true;}
}`;

async function run(name, action) {
  const page = await browser.newPage();
  const errors = [];
  page.setDefaultTimeout(3000);
  page.on('pageerror', error => errors.push(error.message));
  try {
    await page.route('**/node_modules/.vite/deps/hls__js.js*', route => route.fulfill({ contentType: 'application/javascript', body: mockHls }));
    await page.route(base + '/__sc-direct-qa', route => route.fulfill({ contentType: 'text/html', body: '<!doctype html><div id="root"></div>' }));
    await page.goto(base + '/__sc-direct-qa');
    await page.evaluate(async () => {
      const runtime = (await import('/@react-refresh')).default;
      runtime.injectIntoGlobalHook(window);
      window.$RefreshReg$ = () => {}; window.$RefreshSig$ = () => type => type;
      window.__vite_plugin_react_preamble_installed__ = true;
    });
    await page.evaluate(async () => {
      window.__audios = []; window.__engines = []; window.__resolve = []; window.__releases = []; window.__web = [];
      Object.defineProperty(navigator, 'mediaSession', { configurable: true, value: { metadata: null, setActionHandler() {} } });
      window.Audio = class extends EventTarget {
        constructor() { super(); Object.assign(this, { paused: true, error: null, currentTime: 0, duration: 180, readyState: 0, networkState: 2, src: '', volume: 0, plays: 0, buffered: { length: 0 } }); window.__audios.push(this); }
        getAttribute(name) { return name === 'src' ? this.src : null; }
        removeAttribute(name) { if (name === 'src') this.src = ''; }
        load() { if (!this.src) return; this.readyState = 4; queueMicrotask(() => { this.dispatchEvent(new Event('loadedmetadata')); this.dispatchEvent(new Event('canplay')); }); }
        play() { this.plays++; this.paused = false; queueMicrotask(() => this.dispatchEvent(new Event('playing'))); return Promise.resolve(); }
        pause() { this.paused = true; this.dispatchEvent(new Event('pause')); }
      };
      const track = (id, scId) => ({ id, title: 'SC Song ' + id, artist: 'SC Artist', album: '', duration: 180, source: 'soundcloud', url: 'https://soundcloud.com/sc-artist/song-' + scId, addedAt: 1, available: true, soundcloud: { id: scId, streamable: true, searchResult: true, inLibrary: true, permalinkUrl: 'https://soundcloud.com/sc-artist/song-' + scId } });
      window.desktop = {
        resolveSoundCloudTrack: async id => {
          window.__resolve.push(id);
          const hls = id === 'sc-101';
          return { url: 'http://pulse-media.localhost/' + id + '/' + window.__resolve.length, title: 'SC Song ' + id, sourceId: id.replace('sc-', ''), format: hls ? 'hls' : 'progressive' };
        },
        releaseSoundCloud: async url => { window.__releases.push(url); },
        vkWebControl: async command => { window.__web.push(command); return { accepted: true }; },
        onVkPlayback: () => () => {},
      };
      const [react, dom, { usePlayback }] = await Promise.all([
        import('/node_modules/.vite/deps/react.js'),
        import('/node_modules/.vite/deps/react-dom_client.js'),
        import('/src/usePlayback.ts'),
      ]);
      const { createElement, useState } = react.default || react;
      const { createRoot } = dom.default || dom;
      const initial = { version: 1, tracks: [track('sc-101', '101'), track('sc-102', '102')], playlists: [], history: [], queue: ['sc-101', 'sc-102'], currentTrackId: null, position: 0, settings: { theme: 'dark', style: 'minimal', accent: '#bdff62', density: 'comfortable', textScale: 1, reducedMotion: false, volume: .5, repeat: 'off', shuffle: false, closeToTray: false, autoplay: false, autoSkip: false, equalizer: { enabled: false, preset: 'flat', preamp: 0, bands: Array(10).fill(0) }, preferSoundCloud: true, preferExplicit: true } };
      function Harness() { const [state, setState] = useState(initial); window.__state = state; window.__playback = usePlayback(state, setState); return createElement('span', null, state.currentTrackId || 'empty'); }
      createRoot(document.getElementById('root')).render(createElement(Harness));
    });
    await page.waitForFunction(() => window.__playback);
    await action(page);
    assert.deepEqual(errors, []);
    results.push({ name, ok: true });
    console.log('PASS ' + name);
  } catch (error) {
    results.push({ name, ok: false, error: error.message });
    console.log(JSON.stringify({ name, ok: false, error: error.message, debug: await page.evaluate(() => ({ state: window.__state, playback: { playing: window.__playback?.playing, error: window.__playback?.error, label: window.__playback?.sourceLabel }, resolve: window.__resolve, releases: window.__releases, engines: window.__engines?.map(engine => ({ url: engine.url, destroyed: engine.destroyed })), audios: window.__audios?.map(audio => ({ src: audio.src, paused: audio.paused, plays: audio.plays })) })).catch(() => null) }));
  } finally { await page.close(); }
}

try {
  await run('direct SoundCloud HLS resolves only through SoundCloud and starts the HLS engine', async page => {
    await page.evaluate(() => window.__playback.playTrack('sc-101'));
    await page.waitForFunction(() => window.__playback.playing && window.__engines.length === 1);
    const actual = await page.evaluate(() => ({ resolve: window.__resolve, engine: window.__engines[0].url, label: window.__playback.sourceLabel, web: window.__web.length, audio: window.__audios.at(-1).src }));
    assert.deepEqual(actual.resolve, ['sc-101']);
    assert.match(actual.engine, /pulse-media\.localhost\/sc-101\/1$/);
    assert.match(actual.audio, /^blob:qa-mse-/);
    assert.equal(actual.label, 'SoundCloud');
    assert.equal(actual.web, 0, 'A direct SoundCloud track must never touch the VK web player');
  });

  await run('direct SoundCloud progressive receipt uses the native audio element and releases the old HLS session', async page => {
    await page.evaluate(() => window.__playback.playTrack('sc-101'));
    await page.waitForFunction(() => window.__playback.playing && window.__engines.length === 1);
    await page.evaluate(() => window.__playback.playTrack('sc-102'));
    await page.waitForFunction(() => window.__playback.playing && window.__state.currentTrackId === 'sc-102');
    const actual = await page.evaluate(() => ({ resolve: window.__resolve, engines: window.__engines.map(engine => ({ destroyed: engine.destroyed })), label: window.__playback.sourceLabel, audio: window.__audios.at(-1).src, releases: window.__releases }));
    assert.deepEqual(actual.resolve, ['sc-101', 'sc-102']);
    assert.equal(actual.engines.length, 1, 'A progressive SoundCloud stream must not create an HLS engine');
    assert.equal(actual.engines[0].destroyed, true);
    assert.equal(actual.audio, 'http://pulse-media.localhost/sc-102/2');
    assert.equal(actual.label, 'SoundCloud');
    assert.ok(actual.releases.includes('http://pulse-media.localhost/sc-101/1'));
  });

  await run('one direct SoundCloud media failure renews the exact same recording before showing an error', async page => {
    await page.evaluate(() => window.__playback.playTrack('sc-102'));
    await page.waitForFunction(() => window.__playback.playing);
    await page.evaluate(() => { const audio = window.__audios.at(-1); audio.error = { code: 2 }; audio.dispatchEvent(new Event('error')); });
    await page.waitForFunction(() => window.__resolve.length === 2 && window.__playback.playing);
    const actual = await page.evaluate(() => ({ resolve: window.__resolve, id: window.__state.currentTrackId, error: window.__playback.error, audio: window.__audios.at(-1).src }));
    assert.deepEqual(actual.resolve, ['sc-102', 'sc-102']);
    assert.equal(actual.id, 'sc-102');
    assert.equal(actual.error, '');
    assert.equal(actual.audio, 'http://pulse-media.localhost/sc-102/2');
  });
  console.log(JSON.stringify({ results, limits: ['Actual production React hook; mocked native receipts and media only', 'No real SoundCloud request, audio decode or physical macOS verification'] }));
} finally { await browser.close(); }

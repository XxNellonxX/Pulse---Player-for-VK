import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFile } from 'node:fs/promises';
import { installDirectFixture } from './vk-direct-fixture.mjs';

const source = await readFile(new URL('../src-tauri/src/vk_web_adapter.js', import.meta.url), 'utf8');
const settle = async () => { for (let turn = 0; turn < 12; turn++) await new Promise(resolve => setImmediate(resolve)); };
const saved = { id: 'vk-101-9000', title: 'Track 9000', artist: 'Artist', duration: 120, available: true, source: 'vk', url: 'vk-web://101/9000', remote: { ownerId: 101, audioId: 9000, inLibrary: true } };
const apiRow = () => ({ id: 9000, owner_id: 101, artist: 'Artist', title: 'Track 9000', duration: 120, url: 'https://audio.example.test/full.mp3', audio_streams: [{ type: 'hls_ts', url: 'https://audio.example.test/full.m3u8' }], access_key: 'page-private-key' });

function fixture(runtime, rspack = false) {
  const apiRequests = [], requests = [];
  const player = {};
  const window = {
    location: { href: 'https://vk.com/audio' }, vk: { id: 101 }, getAudioPlayer: () => player,
    ajax: { post(url, params, callbacks) { requests.push({ url, params }); /* Hold the catalogue so exact playback is independent. */ } },
  };
  window.top = window;
  if (rspack) window.rspackChunkvk = { push: chunk => chunk[2](runtime) };
  else window.webpackChunkvkweb = { push: chunk => chunk[2](runtime) };
  const direct = installDirectFixture(window);
  const sandbox = {
    window, URL, Date,
    document: { querySelector: () => null, createElement: () => ({ set innerHTML(value) { this.value = value; }, value: '' }) },
    setTimeout: () => ({ unref() {} }), clearTimeout() {},
  };
  vm.runInNewContext(source, sandbox);
  const api = window.__PULSE_VK_WEB__;
  api.start('webpack-rotation', { accountId: 101, tracks: [saved], playlists: [], index: {} });
  return { api, direct, apiRequests, requests };
}

test('playback discovers rotated AudioApi modules when known VK webpack ids are absent', async () => {
  const audio = { add: async () => {}, delete: async () => {}, getById: async params => { f.apiRequests.push(params); return [apiRow()]; } };
  const runtime = key => {
    const id = String(key);
    if (id === '900001') return { ensureDIRootWebContainer: () => ({ resolve: token => token === 'audio' ? audio : {} }) };
    if (id === '900002') return { AudioApi: 'audio' };
    throw new Error('unexpected module');
  };
  runtime.m = {
    900001: 'export function ensureDIRootWebContainer() {}',
    900002: 'export class AudioApi {}',
  };
  const f = fixture(runtime);
  await settle();
  const receipt = f.api.command({ operation: 'play', id: saved.id });
  await settle();
  assert.equal(receipt.accepted, true, receipt.error);
  assert.equal(f.direct.playCalls, 1);
  assert.equal(f.direct.loads[0][0], 9000);
  assert.deepEqual(f.apiRequests.map(request => request.audios), ['101_9000']);
});

test('playback ignores colliding known ids and verifies exports before selecting rotated modules', async () => {
  const audio = { getById: async () => [apiRow()] };
  const runtime = key => {
    const id = String(key);
    if (id === '217528') return { unrelated: true };
    if (id === '518943') return { NotAudioApi: true };
    if (id === '41001') return { ensureDIRootWebContainer: () => ({ resolve: token => token === 'audio' ? audio : {} }) };
    if (id === '41002') return { AudioApi: 'audio' };
    return {};
  };
  runtime.m = {
    217528: 'unrelated root module',
    518943: 'unrelated audio module',
    41001: 'ensureDIRootWebContainer',
    41002: 'AudioApi',
  };
  const f = fixture(runtime);
  await settle();
  const receipt = f.api.command({ operation: 'play', id: saved.id });
  await settle();
  assert.equal(receipt.accepted, true, receipt.error);
  assert.equal(f.direct.playCalls, 1);
});

test('playback discovers minified AudioApi through rspack when webpackChunkvkweb is absent', async () => {
  const audio = { add: async () => {}, delete: async () => {}, getById: async params => { f.apiRequests.push(params); return [apiRow()]; } };
  class AudioApiClass {}
  const runtime = key => {
    const id = String(key);
    if (id === '588653') return { ensureDIRootWebContainer: () => ({ resolve: token => token === AudioApiClass ? audio : {} }) };
    if (id === '313754') return { B: AudioApiClass };
    throw new Error('unexpected module ' + id);
  };
  runtime.m = {
    588653: 'function te(){Directory root ensureDIRootWebContainer}',
    313754: 'class D{get namespace(){return"audio"} getAudiosByArtist getSnippets searchArtists getById}',
  };
  const f = fixture(runtime, true);
  await settle();
  const receipt = f.api.command({ operation: 'play', id: saved.id });
  await settle();
  assert.equal(receipt.accepted, true, receipt.error);
  assert.equal(f.direct.playCalls, 1);
  assert.equal(f.direct.loads[0][0], 9000);
  assert.deepEqual(f.apiRequests.map(request => request.audios), ['101_9000']);
});

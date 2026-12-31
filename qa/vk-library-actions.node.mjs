import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';

const source = await readFile(new URL('../src-tauri/src/vk_library_actions.js', import.meta.url), 'utf8');
const settle = async () => { for (let n = 0; n < 12; n++) await new Promise(resolve => setImmediate(resolve)); };
function fixture({ missingModule = false, readbackError = false, defer = false, moduleProfile = 'legacy' } = {}) {
  const calls = [], timers = new Map(); let sequence = 0, complete;
  const audio = { id: 7, ownerId: 42, accessKey: 'stays-in-page', trackCode: 'local-context' };
  const owning = { currentUserId: 42, async add(input) { calls.push({ method: 'add', input }); return { ownerId: 42, id: 88 }; }, async delete(input) { calls.push({ method: 'delete', input }); } };
  const ids = {
    legacy: { ensure: 810213, identity: 522285, audio: 640547 },
    current: { ensure: 534171, identity: 907939, audio: 975829 },
    rotated: { ensure: 900001, identity: 900002, audio: 900003 },
    collision: { ensure: 900011, identity: 900012, audio: 900013 },
  }[moduleProfile];
  const service = { ensureAudioPageMusicService: () => ({ audioOwning: owning }) };
  const identity = { MusicAudioIdentity: class { constructor(value) { Object.assign(this, value); } } };
  const tuple = { audioTupleToAudioObject: () => audio };
  const exports = { [ids.ensure]: service, [ids.identity]: identity, [ids.audio]: tuple };
  const sources = {
    [ids.ensure]: 'function ensureAudioPageMusicService(){}',
    [ids.identity]: 'class MusicAudioIdentity {}',
    [ids.audio]: 'function audioTupleToAudioObject(x){return x}',
  };
  if (moduleProfile === 'collision') Object.assign(sources, { 810213: 'function unrelated(){return 1}', 522285: 'class OtherIdentity {}', 640547: 'function otherTuple(){}' });
  const require = key => exports[key]; require.m = missingModule ? {} : sources;
  const w = { vk: { id: 42 }, webpackChunkvkweb: [], __PULSE_VK_WEB__: { async libraryAction(operation, id, owner, perform) {
    if (defer) await new Promise(resolve => { complete = resolve; });
    const result = await perform([7, 42]);
    if (readbackError) throw new Error('mutation_not_verified');
    return { ownerId: owner, audioId: operation === 'add' ? result.id : 7 };
  } } }; w.top = w;
  w.webpackChunkvkweb.push = input => { input[2](require); };
  const context = vm.createContext({ window: w, location: { origin: 'https://vk.com' }, setTimeout(fn, delay) { const key = ++sequence; timers.set(key, { fn, delay }); return key; }, clearTimeout(key) { timers.delete(key); } });
  vm.runInContext(source, context);
  return { w, api: w.__PULSE_VK_LIBRARY_ACTIONS__, audio, owning, calls, timers, complete: () => complete?.() };
}
test('service add receives page-owned identity and only verified public identity leaves the document', async () => {
  const f = fixture(); assert.equal(f.api.start('r', 'add', 'vk-42-7', 42), true); await settle();
  const receipt = f.api.read('r', 42); assert.equal(receipt.verified, true); assert.equal(receipt.audioId, 88); assert.equal(receipt.ownerId, 42);
  assert.equal(f.calls.length, 1); assert.equal(f.calls[0].input.identity.accessKey, 'stays-in-page'); assert.equal(f.calls[0].input.trackCode, 'local-context'); assert.equal(f.calls[0].input.targetOwnerId, 42);
  assert.doesNotMatch(JSON.stringify(receipt), /stays-in-page|local-context|identity/);
});
test('service delete accepts void response only after adapter readback confirms absence', async () => {
  const f = fixture(); f.api.start('r', 'delete', 'vk-42-7', 42); await settle();
  assert.equal(f.calls[0].method, 'delete'); assert.equal(f.api.read('r', 42).verified, true);
  const failed = fixture({ readbackError: true }); failed.api.start('r', 'delete', 'vk-42-7', 42); await settle();
  const receipt = failed.api.read('r', 42); assert.equal(receipt.verified, false); assert.equal(receipt.uncertain, true); assert.match(receipt.error, /не подтвердила/);
});
test('session changes before a deferred callback prevent the service write', async () => {
  const f = fixture({ defer: true }); f.api.start('r', 'add', 'vk-42-7', 42); await settle(); f.w.vk.id = 43; f.complete(); await settle();
  assert.equal(f.calls.length, 0); assert.match(f.api.read('r', 42).error, /Аккаунт VK изменился/);
});
test('loaded website module changes fail closed without a write', async () => {
  const f = fixture({ missingModule: true }); f.api.start('r', 'add', 'vk-42-7', 42); await settle();
  assert.equal(f.calls.length, 0); assert.match(f.api.read('r', 42).error, /Интерфейс изменения музыки VK изменился/);
});
test('duplicate/parallel requests cannot issue a second service write', async () => {
  const f = fixture({ defer: true }); assert.equal(f.api.start('r', 'add', 'vk-42-7', 42), true); assert.equal(f.api.start('r', 'add', 'vk-42-7', 42), true); assert.equal(f.api.start('s', 'delete', 'vk-42-7', 42), false); await settle(); f.complete(); await settle(); assert.equal(f.calls.length, 1);
});
test('cancellation and timeout before callback prevent delayed service writes', async () => {
  for (const timeout of [false, true]) {
    const f = fixture({ defer: true }); f.api.start('r', 'add', 'vk-42-7', 42); await settle();
    if (timeout) [...f.timers.values()][0].fn(); else f.api.cancel('r', 42);
    f.complete(); await settle(); assert.equal(f.calls.length, 0);
    assert.notEqual(f.api.read('r', 42).verified, true);
  }
});
test('library service resolves current, renamed and colliding VK webpack modules', async () => {
  for (const moduleProfile of ['current', 'rotated', 'collision']) {
    const f = fixture({ moduleProfile });
    assert.equal(f.api.start('r', 'add', 'vk-42-7', 42), true);
    await settle();
    const receipt = f.api.read('r', 42);
    assert.equal(receipt.verified, true, moduleProfile);
    assert.equal(receipt.audioId, 88, moduleProfile);
    assert.equal(receipt.ownerId, 42, moduleProfile);
    assert.equal(f.calls.length, 1, moduleProfile);
  }
});

function directFixture({ clientOnly = false, brokenService = false, addReceipt = { items: [{ new_audio_id: 88 }] } } = {}) {
  const apiCalls = [], timers = new Map(); let sequence = 0;
  const responses = { 'audio.add': addReceipt, 'audio.delete': { audio_ids: ['42_7'] } };
  const audioApiInstance = {
    add: async params => { apiCalls.push({ method: 'audio.add', params }); return responses['audio.add']; },
    delete: async params => { apiCalls.push({ method: 'audio.delete', params }); return responses['audio.delete']; },
    getById: async () => [],
  };
  const clientInstance = {
    fetchWebToken: async () => '',
    request: async (method, params) => { apiCalls.push({ method, params }); return responses[method]; },
  };
  class AudioApiClass {}
  class ApiClientClass {}
  const container = { resolve: token => token === AudioApiClass ? audioApiInstance : token === ApiClientClass ? clientInstance : null };
  const exports = {}, sources = {};
  exports[942698] = { ensureDIRootWebContainer: () => container };
  sources[942698] = 'function ensureDIRootWebContainer(){}';
  if (!clientOnly) {
    exports[848973] = { AudioApi: AudioApiClass };
    sources[848973] = 'class AudioApi { getSnippets(){} getAudiosByArtist(){} searchArtists(){} }';
  }
  exports[700001] = { ApiClient: ApiClientClass };
  sources[700001] = 'class ApiClient { fetchWebToken(){} request(){} }';
  exports[975829] = { audioTupleToAudioObject: raw => ({ id: raw[0], ownerId: raw[1], accessKey: 'stays-in-page', trackCode: 'local-context' }) };
  sources[975829] = 'function audioTupleToAudioObject(x){return x}';
  if (brokenService) {
    exports[534171] = { ensureAudioPageMusicService: () => ({ audioOwning: null }) };
    sources[534171] = 'function ensureAudioPageMusicService(){}';
  }
  const require = key => exports[key]; require.m = sources;
  const w = { vk: { id: 42 }, webpackChunkvkweb: [], __PULSE_VK_WEB__: { async libraryAction(operation, id, owner, perform) {
    const result = await perform([7, 42]);
    return { ownerId: owner, audioId: operation === 'add' ? result.id : 7 };
  } } };
  w.top = w;
  w.webpackChunkvkweb.push = input => { input[2](require); };
  const context = vm.createContext({ window: w, location: { origin: 'https://vk.com' }, setTimeout(fn, delay) { const key = ++sequence; timers.set(key, { fn, delay }); return key; }, clearTimeout(key) { timers.delete(key); } });
  vm.runInContext(source, context);
  return { w, api: w.__PULSE_VK_LIBRARY_ACTIONS__, apiCalls, responses };
}
test('direct AudioApi add/delete is used when the owning service is missing or broken', async () => {
  for (const brokenService of [false, true]) {
    const f = directFixture({ brokenService });
    assert.equal(f.api.start('r', 'add', 'vk-42-7', 42), true); await settle();
    const receipt = f.api.read('r', 42);
    assert.equal(receipt.verified, true, `add ${brokenService}`); assert.equal(receipt.audioId, 88); assert.equal(receipt.ownerId, 42);
    assert.equal(f.apiCalls[0].method, 'audio.add'); assert.equal(f.apiCalls[0].params.audio_id, 7); assert.equal(f.apiCalls[0].params.owner_id, 42);
    assert.equal(f.apiCalls[0].params.access_key, 'stays-in-page'); assert.equal(f.apiCalls[0].params.track_code, 'local-context');
    assert.doesNotMatch(JSON.stringify(receipt), /stays-in-page|local-context|identity/);
    assert.equal(f.api.start('d', 'delete', 'vk-42-7', 42), true); await settle();
    const deleted = f.api.read('d', 42); assert.equal(deleted.verified, true); assert.equal(deleted.audioId, 7);
    assert.equal(f.apiCalls[1].method, 'audio.delete'); assert.equal(f.apiCalls[1].params.audio_id, 7); assert.equal(f.apiCalls[1].params.owner_id, 42);
  }
});

test('session API client namespace is a last-resort fallback when the AudioApi module is absent', async () => {
  const f = directFixture({ clientOnly: true });
  assert.equal(f.api.start('r', 'add', 'vk-42-7', 42), true); await settle();
  const receipt = f.api.read('r', 42);
  assert.equal(receipt.verified, true); assert.equal(receipt.audioId, 88); assert.equal(receipt.ownerId, 42);
  assert.equal(f.apiCalls[0].method, 'audio.add'); assert.equal(f.apiCalls[0].params.audio_id, 7); assert.equal(f.apiCalls[0].params.owner_id, 42);
  assert.equal(f.apiCalls[0].params.access_key, 'stays-in-page');
});

test('direct add without a new audio id fails closed and reports an unconfirmed receipt', async () => {
  const f = directFixture({ addReceipt: { items: [] } });
  assert.equal(f.api.start('r', 'add', 'vk-42-7', 42), true); await settle();
  const receipt = f.api.read('r', 42);
  assert.equal(receipt.verified, false); assert.equal(receipt.uncertain, true); assert.match(receipt.error, /не подтвердил идентификатор/);
  assert.equal(f.apiCalls[0].method, 'audio.add');
});

test('rspack page resolves AudioApi by method shape when webpack globals and export names are gone', async () => {
  const calls = [], timers = new Map(); let sequence = 0;
  class AudioApiClass {}
  const audioApi = {
    async add(params) { calls.push({ method: 'add', params }); return { items: [{ new_audio_id: 88 }] }; },
    async delete(params) { calls.push({ method: 'delete', params }); },
    async getById() { return []; },
  };
  const container = { resolve: token => token === AudioApiClass ? audioApi : null };
  const runtime = key => {
    const id = String(key);
    if (id === '588653') return { ensureDIRootWebContainer: () => container };
    if (id === '313754') return { B: AudioApiClass };
    throw new Error('unexpected module ' + id);
  };
  runtime.m = {
    588653: 'function te(){Directory root provider ensureDIRootWebContainer}',
    313754: 'class D{get namespace(){return"audio"} getAudiosByArtist getSnippets searchArtists getById}',
  };
  const w = { vk: { id: 42 }, rspackChunkvk: [], __PULSE_VK_WEB__: { async libraryAction(operation, id, owner, perform) {
    const result = await perform([7, 42]);
    return { ownerId: owner, audioId: operation === 'add' ? result.id : 7 };
  } } };
  w.top = w;
  w.rspackChunkvk.push = input => { input[2](runtime); };
  const context = vm.createContext({ window: w, location: { origin: 'https://vk.ru' }, setTimeout(fn, delay) { const key = ++sequence; timers.set(key, { fn, delay }); return key; }, clearTimeout(key) { timers.delete(key); } });
  vm.runInContext(source, context);
  const api = w.__PULSE_VK_LIBRARY_ACTIONS__;
  assert.equal(api.start('r', 'add', 'vk-42-7', 42), true);
  await settle();
  const receipt = api.read('r', 42);
  assert.equal(receipt.verified, true, receipt.error);
  assert.equal(receipt.audioId, 88);
  assert.equal(receipt.ownerId, 42);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].method, 'add');
  assert.equal(calls[0].params.audio_id, 7);
  assert.equal(calls[0].params.owner_id, 42);
});

/* Account-bound add/delete using VK's own MusicAudioOwningService. Inspected
 * public common/audioplayer bundles, 2026-12-29. No credentials leave VK. */
(() => {
  'use strict';
  const w = window;
  if (w.top !== w || !['https://vk.com', 'https://vk.ru'].includes(location.origin)) return;
  if (w.__PULSE_VK_LIBRARY_ACTIONS__?.version === 3) return;
  const receipts = new Map();
  let runtime = null;
  let resolved = null;
  let active = null;
  const account = () => Number.isSafeInteger(Number(w.vk?.id)) && Number(w.vk.id) > 0 ? Number(w.vk.id) : 0;
  const messages = {
    session_changed: 'Аккаунт VK изменился. Проверьте библиотеку перед повтором операции.',
    website_changed: 'Интерфейс изменения музыки VK изменился. Обновите приложение.',
    unknown_library_track: 'Трек VK не найден. Повторите поиск или синхронизацию.',
    not_owned_library_track: 'Удалять можно только треки из своей музыки VK.',
    already_in_library: 'Этот трек уже есть в вашей музыке VK.',
    mutation_not_verified: 'VK принял запрос, но библиотека ещё не подтвердила изменение. Обновите синхронизацию перед повтором.',
    invalid_mutation_receipt: 'VK не подтвердил идентификатор изменённого трека. Обновите библиотеку перед повтором.',
    request_timeout: 'VK не подтвердил изменение вовремя. Обновите библиотеку перед повтором.',
  };
  function valid(entry) {
    if (entry.cancelled || account() !== entry.account || active !== entry.key) throw new Error('session_changed');
  }
  const runtimeKey = id => /^\d+$/.test(String(id)) && Number.isSafeInteger(Number(id)) ? Number(id) : id;
  const namespaceApi = (client, namespace) => new Proxy(Object.create(null), { get(_target, method) {
    if (typeof method !== 'string' || method === 'then' || method === 'apiClient') return undefined;
    return (params, options) => client.request(`${namespace}.${method}`, params, options);
  } });
  // `audio.add` answers with `{ items: [{ new_audio_id }] }` (the same value
  // VK's own owning service reads). Accept a few equivalent receipt shapes so a
  // minor server change never loses a confirmed library change.
  const positiveId = value => {
    const number = typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : value;
    return Number.isSafeInteger(number) && number > 0 ? number : 0;
  };
  function addedAudioId(result) {
    if (result == null) return 0;
    if (typeof result === 'number' || typeof result === 'string') return positiveId(result);
    const item = Array.isArray(result.items) ? result.items[0] : null;
    for (const value of [item?.new_audio_id, item?.id, item?.audio_id, result.new_audio_id, result.audio_id, result.audioId, result.id]) {
      const id = positiveId(value);
      if (id) return id;
    }
    return 0;
  }
  function exportByName(name, knownIds, isValid) {
    if (typeof runtime !== 'function' || !runtime.m) return null;
    const tried = new Set();
    for (const id of knownIds) {
      if (!Object.prototype.hasOwnProperty.call(runtime.m, id)) continue;
      const key = runtimeKey(id);
      tried.add(String(key));
      try {
        const value = runtime(key)?.[name];
        if (isValid(value)) return { id: key, value };
      } catch { /* Lazy module may not be ready on this route. */ }
    }
    let ids;
    try { ids = Object.keys(runtime.m); } catch { return null; }
    for (const id of ids) {
      if (tried.has(String(id))) continue;
      let source = '';
      try { source = String(runtime.m[id]); } catch { /* Ignore an unreadable module. */ }
      if (!source.includes(name)) continue;
      const key = runtimeKey(id);
      try {
        const value = runtime(key)?.[name];
        if (isValid(value)) return { id: key, value };
      } catch { /* A lazy module may require a route that is not loaded yet. */ }
    }
    return null;
  }
  function modules() {
    if (!runtime) {
      // VK migrated its website bundle from webpack to rspack (rspackChunkvk).
      // The normal chunk callback exposes already-loaded modules in both
      // runtimes; never evaluate downloaded code or inspect API credentials.
      for (const global of [w.rspackChunkvk, w.webpackChunkvkweb, w.rspackChunkvkweb]) {
        if (!global || typeof global.push !== 'function') continue;
        try { global.push([[`pulse-library-${Date.now()}-${Math.random()}`], {}, require => { if (typeof require === 'function') runtime = require; }]); } catch { /* try the next runtime global */ }
        if (typeof runtime === 'function' && runtime.m) break;
      }
    }
    if (typeof runtime !== 'function' || !runtime.m) throw new Error('website_changed');
    // VK renumbers webpack modules between deployments. Prefer the last
    // verified ids, then the current ones, then scan loaded module sources by
    // exported service name. No downloaded code or credentials are inspected.
    const find = (name, knownIds, isValid) => {
      if (resolved && Object.prototype.hasOwnProperty.call(runtime.m, resolved[name])) {
        try {
          const id = runtimeKey(resolved[name]);
          const value = runtime(id)?.[name];
          if (isValid(value)) return { id, value };
        } catch { /* The cached module changed or is still lazy. */ }
      }
      return exportByName(name, knownIds, isValid);
    };
    const isFunction = value => typeof value === 'function';
    const service = find('ensureAudioPageMusicService', [534171, 810213], isFunction);
    const identity = find('MusicAudioIdentity', [907939, 522285], isFunction);
    const tuple = find('audioTupleToAudioObject', [975829, 640547], isFunction);
    // rspack mangles export names, so the tuple converter may not be found by
    // name. Read the same public tuple slots the website adapter already uses;
    // raw tuples and their access keys never leave this document.
    const rawValue = (raw, utilsKey, fallback, names) => {
      if (Array.isArray(raw)) { const configured = w.AudioUtils?.[utilsKey]; return raw[Number.isInteger(configured) ? configured : fallback]; }
      if (raw && typeof raw === 'object') for (const name of names) if (raw[name] != null) return raw[name];
      return undefined;
    };
    const fallbackToAudio = raw => {
      if (!raw) return null;
      const id = Number(rawValue(raw, 'AUDIO_ITEM_INDEX_ID', 0, ['id', 'audio_id', 'audioId']));
      const ownerId = Number(rawValue(raw, 'AUDIO_ITEM_INDEX_OWNER_ID', 1, ['owner_id', 'ownerId']));
      const accessKey = rawValue(raw, 'AUDIO_ITEM_INDEX_ACCESS_KEY', 24, ['access_key', 'accessKey']);
      const trackCode = rawValue(raw, 'AUDIO_ITEM_INDEX_TRACK_CODE', 20, ['track_code', 'trackCode']);
      return { id: Number.isSafeInteger(id) ? id : 0, ownerId: Number.isSafeInteger(ownerId) ? ownerId : 0, accessKey, trackCode };
    };
    const toAudio = tuple?.value || fallbackToAudio;
    // Preferred path: VK's owning service keeps its own pending cache and
    // emits the website's normal library events.
    let owning = null;
    if (service) {
      try {
        const candidate = service.value()?.audioOwning;
        if (candidate && typeof candidate.add === 'function' && typeof candidate.delete === 'function') owning = candidate;
      } catch { /* Fall through to the direct AudioApi path below. */ }
    }
    // Fallback: call the very same `audio.add` / `audio.delete` namespace
    // methods the owning service wraps. The website keeps the session and
    // credentials; only the public identity leaves this document, and the
    // native adapter still verifies the result by reading the library back.
    let api = null;
    if (!owning) {
      const root = find('ensureDIRootWebContainer', [942698, 217528], isFunction);
      let container = null;
      try { const candidate = root?.value?.(); if (candidate && typeof candidate.resolve === 'function') container = candidate; } catch { /* try another provider below */ }
      const resolve = value => { if (!container || value == null) return null; try { return container.resolve(value); } catch { return null; } };
      const isAudioApi = value => typeof value?.add === 'function' && typeof value?.delete === 'function' && typeof value?.getById === 'function';
      if (container) {
        const token = find('AudioApi', [848973, 518943], isFunction) || find('MusicAudioApi', [848973, 518943], isFunction);
        const instance = resolve(token?.value);
        if (isAudioApi(instance)) api = instance;
        if (!api) {
          // The export key can change without changing the API class. Only
          // resolve modules that still describe the audio API surface.
          let ids; try { ids = Object.keys(runtime.m); } catch { ids = []; }
          for (const id of ids) {
            let source = ''; try { source = String(runtime.m[id]); } catch { continue; }
            if (!source.includes('getAudiosByArtist') || !source.includes('getSnippets')) continue;
            let module; try { module = runtime(runtimeKey(id)); } catch { continue; }
            for (const value of Object.values(module || {})) {
              if (typeof value !== 'function') continue;
              const candidate = resolve(value);
              if (isAudioApi(candidate)) { api = candidate; break; }
            }
            if (api) break;
          }
        }
      }
      if (!api) {
        let ids; try { ids = Object.keys(runtime.m); } catch { ids = []; }
        for (const id of ids) {
          let source = ''; try { source = String(runtime.m[id]); } catch { continue; }
          if (!source.includes('fetchWebToken')) continue;
          let module; try { module = runtime(runtimeKey(id)); } catch { continue; }
          for (const value of Object.values(module || {})) {
            const candidate = typeof value === 'function' ? resolve(value) : value;
            if (candidate && typeof candidate.request === 'function' && typeof candidate.fetchWebToken === 'function') { api = namespaceApi(candidate, 'audio'); break; }
          }
          if (api) break;
        }
      }
    }
    if (!owning && !api) throw new Error('website_changed');
    resolved = {
      ...(service ? { ensureAudioPageMusicService: service.id } : {}),
      ...(identity ? { MusicAudioIdentity: identity.id } : {}),
      ...(tuple ? { audioTupleToAudioObject: tuple.id } : {}),
    };
    return { Identity: identity?.value, toAudio, owning, api };
  }
  function start(key, operation, id, expectedAccount) {
    if (typeof key !== 'string' || !key || key.length > 100 || !['add', 'delete'].includes(operation) || typeof id !== 'string' || !/^vk--?\d+-\d+$/.test(id) || id.length > 100 || account() !== expectedAccount || !expectedAccount) return false;
    if (!w.__PULSE_VK_WEB__?.libraryAction) return false;
    if (receipts.has(key)) return true;
    if (active) return false;
    if (receipts.size >= 8) receipts.delete(receipts.keys().next().value);
    const entry = { key, account: expectedAccount, complete: false, cancelled: false, mayHaveChanged: false };
    receipts.set(key, entry);
    active = key;
    const finish = result => {
      if (entry.complete) return;
      clearTimeout(entry.timer);
      delete entry.timer;
      Object.assign(entry, result, { complete: true });
      if (active === key) active = null;
    };
    entry.timer = setTimeout(() => {
      entry.cancelled = true;
      finish({ error: messages.request_timeout, uncertain: entry.mayHaveChanged });
    }, 85000);
    Promise.resolve().then(async () => {
      valid(entry);
      const result = await w.__PULSE_VK_WEB__.libraryAction(operation, id, expectedAccount, async raw => {
        valid(entry);
        const { Identity, toAudio, owning, api } = modules();
        const audio = toAudio(raw);
        if (!audio || !Number.isSafeInteger(audio.id) || audio.id <= 0 || !Number.isSafeInteger(audio.ownerId) || !audio.ownerId || `vk-${audio.ownerId}-${audio.id}` !== id) throw new Error('website_changed');
        if (owning) {
          if (Number(owning.currentUserId) !== expectedAccount) throw new Error('session_changed');
          if (typeof Identity !== 'function') throw new Error('website_changed');
          const identity = new Identity({ id: audio.id, ownerId: audio.ownerId, accessKey: audio.accessKey });
          valid(entry);
          entry.mayHaveChanged = true;
          const result = operation === 'add'
            ? await owning.add({ identity, trackCode: audio.trackCode, targetOwnerId: expectedAccount })
            : await owning.delete({ identity, targetOwnerId: expectedAccount });
          valid(entry);
          return result;
        }
        // Same fields the website's owning service sends to `audio.add` /
        // `audio.delete`. The target is always the signed-in own library.
        const params = { audio_id: audio.id, owner_id: audio.ownerId, access_key: audio.accessKey };
        valid(entry);
        entry.mayHaveChanged = true;
        if (operation === 'delete') {
          await api.delete(params);
          valid(entry);
          return undefined;
        }
        const result = await api.add(audio.trackCode ? { ...params, track_code: audio.trackCode } : params);
        valid(entry);
        const addedId = addedAudioId(result);
        if (!addedId) throw new Error('invalid_mutation_receipt');
        return { id: addedId, ownerId: expectedAccount };
      });
      valid(entry);
      finish({ verified: true, ownerId: result.ownerId, audioId: result.audioId });
    }).catch(error => {
      const message = messages[error?.message] || 'VK не подтвердил изменение. Проверьте соединение и обновите библиотеку перед повтором.';
      finish({ error: message, uncertain: entry.mayHaveChanged });
    });
    return true;
  }
  Object.defineProperty(w, '__PULSE_VK_LIBRARY_ACTIONS__', { configurable: true, value: Object.freeze({
    version: 3, start,
    read(key, expectedAccount) {
      const entry = receipts.get(key);
      if (!entry || account() !== expectedAccount || entry.account !== expectedAccount) return { complete: true, error: messages.session_changed };
      if (!entry.complete) return { complete: false, mayHaveChanged: entry.mayHaveChanged };
      receipts.delete(key);
      return { complete: true, verified: entry.verified === true, ownerId: entry.ownerId, audioId: entry.audioId, error: entry.error, uncertain: entry.uncertain === true };
    },
    cancel(key, expectedAccount) {
      const entry = receipts.get(key);
      if (!entry || entry.account !== expectedAccount) return;
      entry.cancelled = true;
      clearTimeout(entry.timer);
      receipts.delete(key);
      if (active === key) active = null;
    },
  }) });
})();

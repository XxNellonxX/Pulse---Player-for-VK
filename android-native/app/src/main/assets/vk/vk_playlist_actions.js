/* Uses the same page-owned AudioRepository/AudioApi as VK's playlist editor.
 * Request credentials and access keys stay inside the signed-in document. */
(() => {
  'use strict';
  const w = window;
  if (w.top !== w || !['https://vk.com', 'https://vk.ru'].includes(location.origin)) return;
  if (w.__PULSE_VK_PLAYLIST_ACTIONS__?.version === 2) return;
  const receipts = new Map();
  let runtime, active, resolved, serviceCache;
  const account = () => Number(w.vk?.id) || 0;
  const messages = {
    session_changed: 'Сеанс VK изменился. Проверьте плейлист перед повтором.',
    website_changed: 'VK изменил интерфейс плейлистов. Обновите приложение.',
    invalid_playlist_track: 'Для плейлиста VK выберите доступные треки из своей музыки.',
    foreign_playlist: 'Изменять можно только свои плейлисты VK.',
    playlist_not_verified: 'VK пока не подтвердил содержимое плейлиста. Обновите библиотеку перед повтором.',
    duplicate_playlist_track: 'Этот трек уже есть в плейлисте.',
    request_timeout: 'VK не подтвердил изменение вовремя. Проверьте плейлист перед повтором.',
  };
  const playlistIdentity = id => { const parts = /^vk-playlist-(\d+)-(\d+)$/.exec(id || ''); return parts ? { owner: Number(parts[1]), id: Number(parts[2]) } : null; };
  function valid(entry) { if (entry.cancelled || active !== entry.key || account() !== entry.account) throw new Error('session_changed'); }
  const runtimeKey = id => /^\d+$/.test(String(id)) && Number.isSafeInteger(Number(id)) ? Number(id) : id;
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
  function services() {
    if (serviceCache) return serviceCache;
    if (!runtime) {
      // VK now serves its website bundle through rspack (rspackChunkvk); older
      // pages still expose webpackChunkvkweb. Both offer the same chunk API.
      for (const global of [w.rspackChunkvk, w.webpackChunkvkweb, w.rspackChunkvkweb]) {
        if (!global || typeof global.push !== 'function') continue;
        try { global.push([[`pulse-playlist-${Date.now()}-${Math.random()}`], {}, require => { if (typeof require === 'function') runtime = require; }]); } catch { /* try the next runtime global */ }
        if (typeof runtime === 'function' && runtime.m) break;
      }
    }
    if (typeof runtime !== 'function' || !runtime.m) throw new Error('website_changed');
    // Prefer the last verified ids, then VK's current known ids, then scan the
    // loaded module registry by exported service name after webpack renumbers.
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
    const root = find('ensureDIRootWebContainer', [942698, 217528], value => typeof value === 'function');
    const repo = find('AudioRepository', [25815, 65615], value => value != null);
    const apiModule = find('AudioApi', [848973, 518943], value => value != null);
    const tuple = find('audioTupleToAudioObject', [975829, 640547], value => typeof value === 'function');
    if (!root) throw new Error('website_changed');
    let container = null;
    try { container = root.value(); } catch { /* provider changed */ }
    if (!container || typeof container.resolve !== 'function') throw new Error('website_changed');
    const resolve = value => { if (value == null) return null; try { return container.resolve(value); } catch { return null; } };
    const validRepository = value => typeof value?.audioCreatePlaylist === 'function' && typeof value?.audioEditPlaylist === 'function';
    const validApi = value => ['deletePlaylist', 'getPlaylistById', 'getIdsBySource', 'addToPlaylist', 'removeFromPlaylist'].every(key => typeof value?.[key] === 'function');
    let repository = resolve(repo?.value), api = resolve(apiModule?.value);
    if (!validRepository(repository) || !validApi(api)) {
      // rspack (VK's new website runtime) mangles exported class names. Resolve
      // the same service classes by their public method surface instead.
      const scan = (markers, check) => {
        let ids; try { ids = Object.keys(runtime.m); } catch { return null; }
        for (const id of ids) {
          let source = ''; try { source = String(runtime.m[id]); } catch { continue; }
          if (!markers.every(marker => source.includes(marker))) continue;
          let module; try { module = runtime(runtimeKey(id)); } catch { continue; }
          for (const value of Object.values(module || {})) {
            if (typeof value !== 'function') continue;
            const instance = resolve(value);
            if (instance && check(instance)) return instance;
          }
        }
        return null;
      };
      if (!validRepository(repository)) repository = scan(['audioCreatePlaylist', 'audioEditPlaylist'], validRepository);
      if (!validApi(api)) api = scan(['getAudiosByArtist', 'getSnippets'], validApi);
    }
    if (!validRepository(repository) || !validApi(api)) throw new Error('website_changed');
    // Read the public tuple slots when rspack hides VK's own converter.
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
      return { id: Number.isSafeInteger(id) ? id : 0, ownerId: Number.isSafeInteger(ownerId) ? ownerId : 0, accessKey };
    };
    const toAudio = tuple?.value || fallbackToAudio;
    resolved = { ensureDIRootWebContainer: root.id, ...(repo ? { AudioRepository: repo.id } : {}), ...(apiModule ? { AudioApi: apiModule.id } : {}), ...(tuple ? { audioTupleToAudioObject: tuple.id } : {}) };
    serviceCache = { repository, api, toAudio };
    return serviceCache;
  }
  async function perform(entry, input, raws) {
    valid(entry);
    const { repository, api, toAudio } = services();
    if (Number(repository.authService?.ensureUserId?.()) !== entry.account) throw new Error('session_changed');
    const target = input.operation === 'create' ? { owner: entry.account, id: 0 } : playlistIdentity(input.playlistId);
    if (!target || target.owner !== entry.account || (input.operation !== 'create' && target.id <= 0)) throw new Error('foreign_playlist');
    const expected = [];
    const access = raws.map(raw => {
      const audio = toAudio(raw);
      if (!audio || !Number.isSafeInteger(audio.id) || audio.id <= 0 || !Number.isSafeInteger(audio.ownerId) || !audio.ownerId) throw new Error('invalid_playlist_track');
      expected.push(`vk-${audio.ownerId}-${audio.id}`);
      return [audio.ownerId, audio.id, audio.accessKey].filter(value => value !== undefined && value !== null && value !== '').join('_');
    });
    valid(entry);
    const params = { owner_id: target.owner, playlist_id: target.id };
    let previous, previousIds = [];
    if (input.operation !== 'create') {
      previous = await api.getPlaylistById(params);
      valid(entry);
      if (Number(previous?.owner_id) !== target.owner || Number(previous?.id) !== target.id) throw new Error('playlist_not_verified');
      if (input.operation !== 'delete') {
        const ids = await api.getIdsBySource({ source: 'playlist', entity_id: `${target.owner}_${target.id}` });
        valid(entry);
        // VK returns a bare [] for an empty playlist and { audios: [...] } otherwise.
        const rawIds = Array.isArray(ids) ? ids : ids?.audios;
        if (!Array.isArray(rawIds)) throw new Error('playlist_not_verified');
        previousIds = rawIds.map(item => {
          const value = typeof item === 'string' ? item : (item?.audio_id || '');
          const match = /^(-?\d+)_(\d+)(?:_[a-zA-Z0-9]+)?$/.exec(value);
          if (!match) throw new Error('playlist_not_verified');
          return `vk-${match[1]}-${match[2]}`;
        });
      }
    }
    if (['create', 'edit'].includes(input.operation) && expected.some(id => !id.startsWith(`vk-${entry.account}-`) && !previousIds.includes(id))) throw new Error('invalid_playlist_track');
    let expectedIds = expected, addedId, title = input.title, description = input.description;
    if (input.operation === 'create') {
      entry.mayHaveChanged = true;
      const created = await repository.audioCreatePlaylist({ owner_id: entry.account, title, description, audio_ids: access.join(',') });
      if (Number(created?.owner_id) !== entry.account || !Number.isSafeInteger(Number(created?.id)) || Number(created.id) <= 0) throw new Error('playlist_not_verified');
      target.id = Number(created.id);
    } else if (input.operation === 'edit' || input.operation === 'rename') {
      const edit = { ...params, title, ...(input.operation === 'edit' ? { description, audio_ids: access.join(',') } : {}) };
      if (input.operation === 'rename') expectedIds = previousIds;
      entry.mayHaveChanged = true;
      await repository.audioEditPlaylist(edit);
    } else if (input.operation === 'delete') {
      entry.mayHaveChanged = true;
      await api.deletePlaylist(params);
      valid(entry);
      return { ownerId: target.owner, playlistId: target.id, deleted: true };
    } else {
      expectedIds = previousIds;
      title = previous.title;
      description = previous.description || '';
      if (input.operation === 'add-track') {
        if (expectedIds.includes(expected[0])) throw new Error('duplicate_playlist_track');
        entry.mayHaveChanged = true;
        const result = await api.addToPlaylist({ ...params, audio_ids: access[0] });
        const audioId = Number(result?.[0]?.audio_id);
        if (!Number.isSafeInteger(audioId) || audioId <= 0) throw new Error('playlist_not_verified');
        // The API may copy an external identity to the playlist owner's music.
        addedId = `vk-${entry.account}-${audioId}`;
      } else {
        entry.mayHaveChanged = true;
        await api.removeFromPlaylist({ ...params, audio_ids: access[0].split('_').slice(0, 2).join('_') });
        expectedIds = expectedIds.filter(id => id !== expected[0]);
      }
    }
    valid(entry);
    const metadata = await api.getPlaylistById({ owner_id: target.owner, playlist_id: target.id });
    valid(entry);
    if (Number(metadata?.owner_id) !== target.owner || Number(metadata?.id) !== target.id
      || metadata.title !== title || (input.operation === 'edit' || input.operation === 'create') && (metadata.description || '') !== description) throw new Error('playlist_not_verified');
    return { ownerId: target.owner, playlistId: target.id, title, description: metadata.description || '',
      trackIds: expectedIds, ...(addedId ? { addedId } : {}), deleted: false };
  }
  function start(key, input, expectedAccount) {
    if (typeof key !== 'string' || !key || key.length > 100 || !input || !['create', 'edit', 'rename', 'delete', 'add-track', 'remove-track'].includes(input.operation)
      || expectedAccount !== account() || !expectedAccount || !w.__PULSE_VK_WEB__?.playlistAction) return false;
    if (receipts.has(key)) return true;
    if (active) return false;
    while (receipts.size >= 8) receipts.delete(receipts.keys().next().value);
    const entry = { key, account: expectedAccount, complete: false, cancelled: false, mayHaveChanged: false };
    active = key;
    receipts.set(key, entry);
    const finish = value => { if (entry.complete) return; clearTimeout(entry.timer); delete entry.timer; Object.assign(entry, value, { complete: true }); if (active === key) active = null; };
    entry.timer = setTimeout(() => { entry.cancelled = true; finish({ error: messages.request_timeout, uncertain: entry.mayHaveChanged }); }, 115000);
    Promise.resolve().then(async () => {
      valid(entry);
      const result = await w.__PULSE_VK_WEB__.playlistAction(input, expectedAccount, raws => perform(entry, input, raws));
      valid(entry);
      finish({ verified: true, ...result });
    }).catch(error => finish({ error: messages[error?.message] || 'VK не подтвердил изменение плейлиста. Проверьте библиотеку перед повтором.', uncertain: entry.mayHaveChanged }));
    return true;
  }
  Object.defineProperty(w, '__PULSE_VK_PLAYLIST_ACTIONS__', { configurable: true, value: Object.freeze({ version: 2, start,
    read(key, expectedAccount) { const entry = receipts.get(key); if (!entry || entry.account !== expectedAccount || account() !== expectedAccount) return { complete: true, error: messages.session_changed }; if (!entry.complete) return { complete: false }; receipts.delete(key); return { ...entry, timer: undefined, key: undefined, account: undefined }; },
    cancel(key, expectedAccount) { const entry = receipts.get(key); if (!entry || entry.account !== expectedAccount) return; entry.cancelled = true; clearTimeout(entry.timer); receipts.delete(key); if (active === key) active = null; },
  }) });
})();

/* Session-bound artist catalog. Only bounded public metadata leaves this
 * document. Website APIs retain credentials, resource keys and media URLs. */
(() => {
  'use strict';
  const w = window;
  if (w.top !== w || !['https://vk.com', 'https://vk.ru'].includes(location.origin)) return;
  if (w.__PULSE_VK_ARTISTS__?.version === 5) return;
  const requests = new Map(), releases = new Map(), hydrated = new Map(), artistPages = new Map();
  let runtime, serviceCache;
  const current = () => Number(w.vk?.id) || 0;
  const identity = value => typeof value === 'string' && /^\d{1,30}$/.test(value) ? value : Number.isSafeInteger(value) && value > 0 ? String(value) : '';
  const clean = (value, max = 500) => {
    if (typeof value !== 'string') return '';
    const node = document.createElement('textarea'); node.innerHTML = value;
    return node.value.replace(/<[^>]*>/g, '').replace(/[\u0000-\u001f\u007f-\u009f]/g, '').slice(0, max);
  };
  const count = value => Number.isSafeInteger(value) && value >= 0 ? value : undefined;
  const photo = value => {
    const candidate = typeof value === 'string' ? value : Array.isArray(value) ? [...value].sort((a, b) => (b.width || 0) - (a.width || 0))[0]?.url : value?.photo_600 || value?.photo_300 || value?.photo_200 || value?.photo_135;
    try { const u = new URL(candidate); return candidate.length <= 4096 && u.protocol === 'https:' && !u.username && !u.password && !/^(localhost|\d+\.\d+\.\d+\.\d+)$/.test(u.hostname) && !u.hostname.endsWith('.localhost') && !u.hostname.endsWith('.local') && !u.hostname.includes(':') && (!u.port || u.port === '443') ? u.href : undefined; } catch { return undefined; }
  };
  const runtimeKey = id => /^\d+$/.test(String(id)) && Number.isSafeInteger(Number(id)) ? Number(id) : id;
  function services() {
    if (serviceCache) return serviceCache;
    // VK migrated its website bundle from webpack to rspack (rspackChunkvk).
    // Both runtimes expose the same chunk callback and module registry.
    if (!runtime) for (const global of [w.rspackChunkvk, w.webpackChunkvkweb, w.rspackChunkvkweb]) { if (!global || typeof global.push !== 'function') continue; try { global.push([[`pulse-artists-${Date.now()}-${Math.random()}`], {}, require => { if (typeof require === 'function') runtime = require; }]); } catch { /* try the next runtime global */ } if (typeof runtime === 'function' && runtime.m) break; }
    if (typeof runtime !== 'function' || !runtime.m) throw new Error('Интерфейс артистов VK изменился. Повторите загрузку страницы VK.');
    const moduleWith = (names, knownIds, isValid) => {
      const wanted = Array.isArray(names) ? names : [names], tried = new Set();
      for (const id of knownIds) {
        if (!Object.prototype.hasOwnProperty.call(runtime.m, id)) continue;
        tried.add(String(id));
        try {
          const module = runtime(runtimeKey(id));
          for (const name of wanted) if (isValid(module?.[name])) return module[name];
        } catch { /* a lazy module may require a route that is not loaded yet */ }
      }
      let ids; try { ids = Object.keys(runtime.m); } catch { return null; }
      for (const id of ids) {
        if (tried.has(String(id))) continue;
        let source = '';
        try { source = String(runtime.m[id]); } catch { /* ignore an unreadable module */ }
        if (!wanted.some(name => source.includes(name))) continue;
        try {
          const module = runtime(runtimeKey(id));
          for (const name of wanted) if (isValid(module?.[name])) return module[name];
        } catch { /* a lazy module may require a route that is not loaded yet */ }
      }
      return null;
    };
    const root = moduleWith(['ensureDIRootWebContainer'], [942698, 217528], value => typeof value === 'function');
    let container = null;
    try { container = root?.(); } catch { /* try a renamed provider below */ }
    if (!container || typeof container.resolve !== 'function') {
      // The export key can change without changing the provider module. Only
      // call zero-argument functions in a module that still names the VK root.
      for (const id of Object.keys(runtime.m)) {
        let source = ''; try { source = String(runtime.m[id]); } catch { continue; }
        if (!source.includes('ensureDIRootWebContainer') || !source.includes('DIRootWebProvider')) continue;
        let module; try { module = runtime(runtimeKey(id)); } catch { continue; }
        for (const value of Object.values(module || {})) {
          if (typeof value !== 'function') continue;
          try { const candidate = value(); if (candidate && typeof candidate.resolve === 'function') { container = candidate; break; } } catch { /* constructor or unrelated export */ }
        }
        if (container) break;
      }
    }
    const resolve = value => { if (!container || value == null) return null; try { return container.resolve(value); } catch { return null; } };
    const isAudio = value => ['searchArtists', 'getAudiosByArtist', 'getSnippets', 'getById'].every(name => typeof value?.[name] === 'function');
    const isCatalog = value => ['getAudio', 'getAudioArtist', 'getSection', 'getBlockItems'].every(name => typeof value?.[name] === 'function');
    const byShape = (signatures, methods, valid) => {
      if (!container) return null;
      let ids; try { ids = Object.keys(runtime.m); } catch { return null; }
      for (const id of ids) {
        let source = ''; try { source = String(runtime.m[id]); } catch { continue; }
        if (!signatures.every(signature => source.includes(signature))) continue;
        let module; try { module = runtime(runtimeKey(id)); } catch { continue; }
        for (const value of Object.values(module || {})) {
          if (typeof value !== 'function') continue;
          const instance = resolve(value);
          if (instance && methods.every(name => typeof instance[name] === 'function') && valid(instance)) return instance;
        }
      }
      return null;
    };
    const audioToken = moduleWith(['AudioApi', 'MusicAudioApi'], [848973, 518943], value => value != null);
    const catalogToken = moduleWith(['CatalogApi', 'MusicCatalogApi'], [662858, 751716], value => value != null);
    let audio = resolve(audioToken), catalog = resolve(catalogToken);
    // A token resolved by its exported service name is VK's own namespace
    // object even if a particular route exposes only part of its methods, so
    // keep it. Shape discovery is only for modules VK exported under new names.
    if (!audio) audio = byShape(['getAudiosByArtist', 'getSnippets'], ['searchArtists', 'getSnippets', 'getById'], isAudio);
    if (!catalog) catalog = byShape(['getAudioArtist', 'getAudio'], ['getAudio', 'getAudioArtist', 'getSection', 'getBlockItems'], isCatalog);
    // Every ApiNamespace method is just apiClient.request('<namespace>.<method>')
    // on VK's own session-bound client. If one service class moved to another
    // lazy chunk, reuse the client exposed by the service that did load.
    let apiClient = [audio?.apiClient, catalog?.apiClient].find(value => value && typeof value.request === 'function');
    if (!apiClient && container) {
      let ids; try { ids = Object.keys(runtime.m); } catch { ids = []; }
      for (const id of ids) {
        let source = ''; try { source = String(runtime.m[id]); } catch { continue; }
        if (!source.includes('fetchWebToken') || !source.includes('request')) continue;
        let module; try { module = runtime(runtimeKey(id)); } catch { continue; }
        for (const value of Object.values(module || {})) {
          const candidate = typeof value === 'function' ? resolve(value) : value;
          if (candidate && typeof candidate.request === 'function' && typeof candidate.fetchWebToken === 'function') { apiClient = candidate; break; }
        }
        if (apiClient) break;
      }
    }
    const namespaceApi = (namespace, client) => new Proxy(Object.create(null), { get(_target, method) {
      if (typeof method !== 'string' || method === 'then' || method === 'apiClient') return undefined;
      return (params, options) => client.request(`${namespace}.${method}`, params, options);
    } });
    if (!audio && apiClient) audio = namespaceApi('audio', apiClient);
    if (!catalog && apiClient) catalog = namespaceApi('catalog', apiClient);
    if (!audio || !catalog) throw new Error('Интерфейс артистов VK изменился. Повторите загрузку страницы VK.');
    serviceCache = { audio, catalog };
    return serviceCache;
  }
  async function servicesWhenReady() {
    let lastError;
    for (let attempt = 0; attempt < 8; attempt++) {
      try { return services(); } catch (error) { lastError = error; }
      if (attempt < 7) await new Promise(done => setTimeout(done, 250));
    }
    throw lastError || new Error('Интерфейс артистов VK изменился. Повторите загрузку страницы VK.');
  }
  function artist(raw) {
    const id = identity(raw?.id), name = clean(raw?.name, 200);
    if (!id || !name) return null;
    return { id, name, ...(photo(raw.photo) ? { photo: photo(raw.photo) } : {}), ...(typeof raw.is_followed === 'boolean' ? { followed: raw.is_followed } : {}), ...(typeof raw.can_follow === 'boolean' ? { canFollow: raw.can_follow } : {}) };
  }
  function release(raw) {
    if (!Number.isSafeInteger(raw?.owner_id) || !raw.owner_id || !Number.isSafeInteger(raw.id) || raw.id < 1) return null;
    const id = `vk-playlist-${raw.owner_id}-${raw.id}`;
    releases.delete(id); releases.set(id, raw);
    while (releases.size > 1000) releases.delete(releases.keys().next().value);
    const refs = (raw.main_artists || []).map(artist).filter(Boolean).slice(0, 20);
    const type = raw.album?.type;
    return { id, ownerId: raw.owner_id, playlistId: raw.id, title: clean(raw.title) || 'Без названия', artist: refs.map(item => item.name).join(', ') || clean(raw.subtitle), ...(refs.length ? { artistRefs: refs } : {}), ...(photo(raw.photo) ? { artwork: photo(raw.photo) } : {}), kind: type === 'album' ? 'album' : type === 'ep' ? 'ep' : type === 'single' ? 'single' : type === 'collection' ? 'compilation' : 'release', trackCount: count(raw.count) || 0, ...(count(raw.plays) != null ? { plays: raw.plays } : {}), ...(Number.isSafeInteger(raw.year) && raw.year > 1800 && raw.year < 2200 ? { year: raw.year } : {}), ...(count(raw.create_time) ? { releasedAt: raw.create_time * 1000 } : {}) };
  }
  function register(rows) {
    if (!Array.isArray(rows) || rows.length > 500) throw new Error('VK вернул некорректный список треков.');
    const account = current(), { audio } = serviceCache || services();
    const toTuple = raw => {
      if (Array.isArray(raw)) return raw;
      const tuple = [];
      tuple[0] = raw.id; tuple[1] = raw.owner_id; tuple[2] = raw.url; tuple[3] = raw.title; tuple[4] = raw.artist; tuple[5] = raw.duration;
      tuple[6] = raw.album?.id; tuple[9] = raw.has_lyrics; tuple[10] = 0; tuple[12] = { audio_streams: raw.audio_streams || [] }; tuple[13] = '';
      tuple[14] = photo(raw.thumb) || photo(raw.album?.thumb) || ''; tuple[16] = raw.subtitle; tuple[17] = raw.main_artists; tuple[18] = raw.featured_artists;
      tuple[19] = raw.album; tuple[20] = raw.track_code; tuple[21] = raw.restriction_status || 0; tuple[24] = raw.access_key;
      Object.defineProperty(tuple, '__pulseRecordingMetadata', { value: {
        ...(typeof raw.is_explicit === 'boolean' ? { is_explicit: raw.is_explicit } : typeof raw.explicit === 'boolean' ? { explicit: raw.explicit } : {}),
        ...(typeof raw.isrc === 'string' ? { isrc: raw.isrc } : {}),
      } });
      // API audio objects do not carry the website's old reload hashes. Keep
      // their exact source refresh inside this account-bound document so a
      // queued artist track can recover after its signed URL expires.
      Object.defineProperty(tuple, '__pulseResolveSource', { value: async () => {
        if (!account || current() !== account) throw new Error('Аккаунт VK изменился. Повторите запуск.');
        const result = await audio.getById({ audios: `${raw.owner_id}_${raw.id}${raw.access_key ? `_${raw.access_key}` : ''}` });
        if (current() !== account) throw new Error('Аккаунт VK изменился. Повторите запуск.');
        const refreshed = Array.isArray(result) && result.find(item => item.owner_id === raw.owner_id && item.id === raw.id);
        if (!refreshed) throw new Error('VK не подтвердил источник выбранного трека.');
        return toTuple(refreshed);
      } });
      return tuple;
    };
    for (const raw of rows) if (!Array.isArray(raw)) {
      const id = `vk-${raw.owner_id}-${raw.id}`;
      hydrated.delete(id); hydrated.set(id, { account, at: Date.now(), raw });
      while (hydrated.size > 500) hydrated.delete(hydrated.keys().next().value);
    }
    const tuples = rows.map(toTuple);
    return w.__PULSE_VK_WEB__.acceptSearch(tuples);
  }
  async function run(input, expected, valid) {
    const { audio, catalog } = await servicesWhenReady();
    const call = async task => { valid(); const result = await task(); valid(); return result; };
    const expandReleases = async data => {
      const rows = [...(data.playlists || [])], seen = new Set(); let hasMore = false;
      for (const initial of data.section?.blocks || []) {
        if (initial.data_type !== 'music_playlists' || !initial.next_from) continue;
        let block = initial;
        while (block.next_from && rows.length < 200) {
          const cursor = `${block.id}:${block.next_from}`;
          if (seen.has(cursor) || typeof block.id !== 'string' || typeof block.next_from !== 'string') { hasMore = true; break; }
          seen.add(cursor);
          const next = await call(() => catalog.getBlockItems({ block_id: block.id, start_from: block.next_from, count: Math.min(100, 200 - rows.length) }));
          if (!Array.isArray(next.playlists) || !next.block) { hasMore = true; break; }
          rows.push(...next.playlists); block = next.block;
        }
        if (block.next_from) hasMore = true;
      }
      return { rows: rows.slice(0, 200), hasMore };
    };
    const resolve = async query => {
      const result = await call(() => audio.searchArtists({ q: query, count: 20 }));
      if (!Array.isArray(result?.items)) throw new Error('VK не подтвердил результаты поиска артистов.');
      return result.items.map(artist).filter(Boolean).slice(0, 20);
    };
    if (input.action === 'hydrate') {
      // This action is emitted only by native code after validating its
      // account-scoped public cache. Recreate the page-owned exact tuple
      // registry after a restart without refetching artist/catalog sections.
      if (!Array.isArray(input.ids) || input.ids.length > 500 || input.ids.some(id => typeof id !== 'string' || !/^vk--?\d+-\d+$/.test(id))) throw new Error('Некорректный сохранённый каталог.');
      const ids = [...new Set(input.ids)], rows = [], missing = [], allowed = new Set(ids);
      for (const id of ids) {
        const entry = hydrated.get(id);
        if (entry?.account === expected && Date.now() - entry.at < 600_000) rows.push(entry.raw);
        else missing.push(id);
      }
      for (let offset = 0; offset < missing.length; offset += 100) {
        const part = missing.slice(offset, offset + 100);
        const raw = await call(() => audio.getById({ audios: part.map(id => /^vk-(-?\d+)-(\d+)$/.exec(id)).map(match => `${match[1]}_${match[2]}`).join(',') }));
        if (!Array.isArray(raw)) throw new Error('VK не подтвердил сохранённые треки.');
        rows.push(...raw.filter(item => allowed.has(`vk-${item.owner_id}-${item.id}`)));
      }
      const unique = [...new Map(rows.map(item => [`vk-${item.owner_id}-${item.id}`, item])).values()];
      if (unique.length !== ids.length) throw new Error('VK не подтвердил все сохранённые треки. Обновите карточку.');
      return { tracks: register(unique), checkedAt: Date.now() };
    }
    if (input.action === 'resolve') return { artists: await resolve(input.query), checkedAt: Date.now() };
    if (input.action === 'recommendations') {
      if (typeof audio.getRecommendations !== 'function') throw new Error('VK пока не предоставил персональные рекомендации.');
      const page = await call(() => audio.getRecommendations({ user_id: expected, count: 100, offset: 0 }));
      if (!Array.isArray(page?.items) || page.items.length > 100) throw new Error('VK не подтвердил персональные рекомендации.');
      const rows = [...new Map(page.items.map(row => [`${row.owner_id}_${row.id}`, row])).values()];
      return { tracks: register(rows), checkedAt: Date.now(), message: rows.length ? undefined : 'VK пока не подобрал рекомендации для вашего аккаунта.' };
    }
    if (input.action === 'artist-tracks') {
      if (!identity(input.artistId)) throw new Error('Выберите артиста из каталога VK.');
      if (typeof audio.getAudiosByArtist !== 'function') throw new Error('VK пока не предоставил полный список треков артиста.');
      for (const [key, session] of artistPages) if (session.account !== expected || Date.now() - session.updatedAt > 600_000) artistPages.delete(key);
      const token = () => `at-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}-${Math.random().toString(36).slice(2)}`;
      let session;
      if (input.cursor != null) {
        if (typeof input.cursor !== 'string' || !/^at-[a-z0-9-]{10,100}$/.test(input.cursor)) throw new Error('Некорректная страница треков артиста.');
        session = [...artistPages.values()].find(item => item.artistId === input.artistId && item.account === expected && (item.nextCursor === input.cursor || item.lastCursor === input.cursor));
        if (!session) throw new Error('VK больше не хранит эту страницу. Откройте все треки заново.');
        if (session.lastCursor === input.cursor && session.lastResult) return session.lastResult;
        if (session.pending) return session.pending;
      } else {
        const key = token();
        session = { account: expected, artistId: input.artistId, offset: 0, seen: new Set(), updatedAt: Date.now() };
        artistPages.set(key, session);
        while (artistPages.size > 8) artistPages.delete(artistPages.keys().next().value);
      }
      const load = async () => {
        const page = await call(() => audio.getAudiosByArtist({ artist_id: input.artistId, offset: session.offset, count: 100 }));
        if (!Array.isArray(page?.items) || page.items.length > 100 || page.items.some(row => !Number.isSafeInteger(row?.owner_id) || !row.owner_id || !Number.isSafeInteger(row.id) || row.id < 1)) throw new Error('VK не подтвердил список треков артиста.');
        const total = count(page.count), rows = [...new Map(page.items.map(row => [`${row.owner_id}_${row.id}`, row])).values()].filter(row => !session.seen.has(`${row.owner_id}_${row.id}`));
        const offset = session.offset + page.items.length;
        const providerHasMore = typeof page.has_more === 'boolean' ? page.has_more : total != null ? offset < total : page.items.length === 100;
        const repeated = rows.length === 0 && (page.items.length > 0 || providerHasMore), limited = offset >= 50_000;
        // The cursor is page-owned state, never a VK section/access key or URL.
        // Keep at most one prior receipt for safe double-click/retry replay.
        const nextCursor = providerHasMore && !repeated && !limited ? token() : undefined;
        const incomplete = !nextCursor && total != null && session.seen.size + rows.length < total;
        const result = { artistId: input.artistId, tracks: register(rows), checkedAt: Date.now(), hasMore: Boolean(nextCursor), ...(nextCursor ? { nextCursor } : {}), ...(total != null ? { totalTracks: total } : {}), ...(repeated ? { message: 'VK повторил страницу. Показаны полученные треки; обновите список для повторной проверки.' } : limited ? { message: 'Достигнут предел одного просмотра: 50 000 треков.' } : incomplete ? { message: 'VK вернул не все заявленные треки. Список мог измениться; обновите его для повторной проверки.' } : {}) };
        valid();
        for (const row of rows) session.seen.add(`${row.owner_id}_${row.id}`);
        session.offset = offset; session.lastCursor = input.cursor; session.lastResult = result; session.nextCursor = nextCursor; session.updatedAt = Date.now();
        return result;
      };
      session.pending = load();
      try { return await session.pending; } finally { session.pending = undefined; }
    }
    if (input.action === 'artist' || input.action === 'follow') {
      if (!identity(input.artistId)) throw new Error('Выберите артиста из каталога VK.');
      if (input.action === 'follow') {
        if (typeof input.follow !== 'boolean') throw new Error('Некорректное состояние подписки.');
        await call(() => input.follow ? audio.followArtist({ artist_id: input.artistId }) : audio.unfollowArtist({ artist_id: input.artistId }));
      }
      const initial = await call(() => catalog.getAudioArtist({ artist_id: input.artistId }));
      const sectionId = initial?.catalog?.default_section;
      if (typeof sectionId !== 'string' || sectionId.length > 4000) throw new Error('VK не предоставил страницу артиста.');
      const data = await call(() => catalog.getSection({ section_id: sectionId }));
      const raw = data.artists?.find(item => identity(item.id) === input.artistId), summary = artist(raw);
      if (!summary || !Array.isArray(data.section?.blocks)) throw new Error('VK изменил формат карточки артиста.');
      if (input.action === 'follow' && summary.followed !== input.follow) throw new Error('VK пока не подтвердил подписку. Обновите страницу перед повтором.');
      const rawReleases = [...(data.playlists || [])]; let hasMore = false;
      const releaseHeader = data.section.blocks.find(block => /^(Релизы|Releases)$/i.test(block.title || '') && Array.isArray(block.actions));
      const allSection = releaseHeader?.actions?.find(action => typeof action.section_id === 'string')?.section_id;
      if (allSection) {
        const all = await call(() => catalog.getSection({ section_id: allSection }));
        if (Array.isArray(all.playlists)) { const expanded = await expandReleases(all); rawReleases.unshift(...expanded.rows); hasMore = expanded.hasMore; }
      }
      const all = [...new Map(rawReleases.map(item => [`${item.owner_id}_${item.id}`, item])).values()];
      const ownReleases = all.filter(item => item.type === 'album' && item.main_artists?.some(ref => identity(ref.id) === input.artistId)).map(release).filter(Boolean).slice(0, 200);
      const tracks = register((data.audios || []).slice(0, 100));
      return { artist: { ...summary, bio: clean(raw.bio, 3000), ...(count(raw.listeners_count) != null ? { listeners: raw.listeners_count } : {}), ...(count(raw.followers_count) != null ? { followers: raw.followers_count } : {}), tracks, releases: ownReleases, checkedAt: Date.now() }, checkedAt: Date.now(), hasMore };
    }
    if (input.action === 'release') {
      const match = /^vk-playlist-(-?\d+)-(\d+)$/.exec(input.releaseId || '');
      if (!match || !Number.isSafeInteger(Number(match[1])) || !Number.isSafeInteger(Number(match[2]))) throw new Error('Некорректный релиз.');
      const known = releases.get(input.releaseId);
      const raw = await call(() => audio.getPlaylistById({ owner_id: Number(match[1]), playlist_id: Number(match[2]), ...(known?.access_key ? { access_key: known.access_key } : {}) }));
      const card = release(raw);
      if (!card || card.id !== input.releaseId) throw new Error('VK не подтвердил выбранный релиз.');
      const rows = [], seen = new Set(), expectedCount = count(raw.count);
      if (expectedCount == null || expectedCount > 500) throw new Error('Слишком большой релиз. Откройте его в VK.');
      while (rows.length < expectedCount) {
        const page = await call(() => audio.get({ owner_id: raw.owner_id, album_id: raw.id, access_key: raw.access_key, count: 100, offset: rows.length }));
        if (!Array.isArray(page?.items) || !page.items.length || page.count !== expectedCount || rows.length + page.items.length > expectedCount) throw new Error('Релиз VK прочитан не полностью. Повторите запрос.');
        const signature = page.items.map(item => `${item.owner_id}_${item.id}`).join(',');
        if (seen.has(signature)) throw new Error('Релиз VK прочитан не полностью. Повторите запрос.');
        seen.add(signature);
        rows.push(...page.items);
      }
      return { release: card, tracks: register(rows), checkedAt: Date.now() };
    }
    if (input.action === 'updates') {
      const [base, followed] = await Promise.all([call(() => catalog.getAudio({})), call(() => audio.getFollowedArtists({ count: 200 }))]);
      const updates = base?.catalog?.sections?.find(item => typeof item.url === 'string' && /[?&]section=updates(?:&|$)/.test(item.url));
      if (!updates?.id) throw new Error('VK пока не предоставил раздел обновлений.');
      const data = await call(() => catalog.getSection({ section_id: updates.id }));
      if (!data.section || !Array.isArray(data.section.blocks)) throw new Error('VK не подтвердил ленту обновлений.');
      const expanded = await expandReleases(data);
      let nextFrom = data.section.next_from; const seen = new Set();
      while (nextFrom && expanded.rows.length < 200) {
        if (typeof nextFrom !== 'string' || seen.has(nextFrom)) break;
        seen.add(nextFrom);
        const page = await call(() => catalog.getSection({ section_id: updates.id, start_from: nextFrom, count: Math.min(100, 200 - expanded.rows.length) }));
        if (!page.section || !Array.isArray(page.playlists)) break;
        const extra = await expandReleases(page); expanded.rows.push(...extra.rows.slice(0, 200 - expanded.rows.length)); expanded.hasMore ||= extra.hasMore;
        nextFrom = page.section.next_from;
      }
      return { artists: (followed.artists || []).map(artist).filter(Boolean).slice(0, 500).map(item => ({ ...item, followed: true })), releases: [...new Map(expanded.rows.map(item => [`${item.owner_id}_${item.id}`, item])).values()].map(release).filter(Boolean), checkedAt: Date.now(), hasMore: Boolean(nextFrom) || expanded.hasMore || Boolean(followed.has_next) };
    }
    if (input.action === 'snippets') {
      const groups = await call(() => audio.getSnippets({ count: 12 }));
      if (!Array.isArray(groups)) throw new Error('VK не предоставил сниппеты.');
      const rows = [...new Map(groups.flatMap(group => Array.isArray(group.audios) ? group.audios : []).map(item => [`${item.owner_id}_${item.id}`, item])).values()].slice(0, 60);
      if (!rows.length) return { tracks: [], checkedAt: Date.now(), message: 'VK пока не подобрал сниппеты.' };
      // A snippet source must never replace a full track's source in the queue.
      const full = await call(() => audio.getById({ audios: rows.map(item => `${item.owner_id}_${item.id}${item.access_key ? `_${item.access_key}` : ''}`).join(',') }));
      if (!Array.isArray(full)) throw new Error('VK не подтвердил полные треки сниппетов.');
      const allowed = new Set(rows.map(item => `${item.owner_id}_${item.id}`));
      return { tracks: register(full.filter(item => allowed.has(`${item.owner_id}_${item.id}`)).slice(0, 60)), checkedAt: Date.now() };
    }
    if (input.action === 'snippet') {
      const match = /^vk-(-?\d+)-(\d+)$/.exec(input.trackId || '');
      if (!match) throw new Error('Для локального файла сниппет VK недоступен.');
      const clip = await call(() => audio.getAudioPreviewUrl({ audio_id: `${match[1]}_${match[2]}` }));
      const from = Number(clip?.clip_from) / 1000, to = Number(clip?.clip_to) / 1000;
      if (!photo(clip?.url) || !Number.isFinite(from) || !Number.isFinite(to) || from < 0 || to <= from || to - from > 120) throw new Error('Для этого трека VK не предоставил сниппет.');
      return { clip: { trackId: input.trackId, from, to }, checkedAt: Date.now() };
    }
    throw new Error('Неизвестный раздел музыки.');
  }
  Object.defineProperty(w, '__PULSE_VK_ARTISTS__', { configurable: true, value: Object.freeze({ version: 5,
    start(key, input, expected) {
      if (!expected || current() !== expected || typeof key !== 'string' || key.length > 100 || !input || typeof input !== 'object' || !w.__PULSE_VK_WEB__?.acceptSearch) return false;
      if (requests.has(key)) return true;
      if (requests.size >= 8) { const first = requests.keys().next().value; const old = requests.get(first); old.cancelled = true; clearTimeout(old.timer); requests.delete(first); }
      const state = { account: expected, complete: false, cancelled: false }; requests.set(key, state);
      const valid = () => { if (state.cancelled || current() !== expected || requests.get(key) !== state) throw new Error('Аккаунт VK изменился. Повторите запрос.'); };
      const timer = state.timer = setTimeout(() => { if (!state.complete) { state.complete = true; state.cancelled = true; state.error = input.action === 'follow' ? 'VK не подтвердил подписку вовремя. Обновите карточку перед повтором.' : 'VK не ответил вовремя. Попробуйте ещё раз.'; } }, 40000);
      Promise.resolve().then(() => { valid(); return run(input, expected, valid); }).then(result => { valid(); Object.assign(state, { complete: true, result }); }, error => { if (requests.get(key) === state && !state.complete) Object.assign(state, { complete: true, error: /^VK |^Для |^Выберите |^Некоррект|^Аккаунт|^Интерфейс|^Релиз|^Слишком/.test(error?.message || '') ? error.message : 'Не удалось получить данные VK. Проверьте соединение и повторите.' }); }).finally(() => clearTimeout(timer));
      return true;
    },
    read(key, expected) { const item = requests.get(key); if (!item || expected !== current() || item.account !== expected) return { complete: true, error: 'Аккаунт VK изменился. Повторите запрос.' }; if (!item.complete) return { complete: false }; requests.delete(key); return item.error ? { complete: true, error: item.error } : { complete: true, result: item.result }; },
  }) });
})();

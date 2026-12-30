/* First-party page bridge for Yandex Music search and playback. It requests
 * only the same public search/stream resources the official web player uses.
 * No cookies, tokens, passwords or request headers are read or copied. */
(() => {
  'use strict';
  const origins = ['https://music.yandex.ru', 'https://music.yandex.com', 'https://music.yandex.by', 'https://music.yandex.kz', 'https://music.yandex.uz'];
  if (window.top !== window.self || !origins.includes(location.origin) || window.__PULSE_YANDEX_PLAYER__) return;
  const MAX_ITEMS = 50;
  let active = null;
  const clean = (value, max = 500) => typeof value === 'string' ? value.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, max) : '';
  const numericId = value => /^(?:[1-9]\d{0,18}|0)$/.test(String(value)) ? String(value) : '';
  const alive = task => active === task && !task.cancelled && location.origin === task.origin;
  const check = task => { if (!alive(task)) throw new Error('Запрос к Яндекс Музыке отменён или окно закрыто.'); };
  const bounded = async (task, work, seconds = 18) => {
    let timer;
    try {
      return await Promise.race([
        Promise.resolve().then(work),
        new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('Яндекс Музыка не ответила вовремя. Повторите попытку.')), seconds * 1000); }),
      ]);
    } catch (error) {
      check(task);
      const message = clean(error?.message, 300);
      if (message) throw new Error(message);
      const code = error?.statusCode;
      throw new Error(code === 401 ? 'Завершите обычный вход в Яндекс Музыку в открытом окне.' : code === 429 ? 'Яндекс ограничил частоту запросов. Повторите попытку позднее.' : 'Яндекс Музыка не разрешила это действие. Повторите попытку или войдите в аккаунт.');
    } finally { clearTimeout(timer); }
  };
  const resources = () => {
    const starts = [];
    for (const element of [document, document.body, document.getElementById('__next'), ...document.querySelectorAll('main,header,nav')].filter(Boolean).slice(0, 12)) {
      for (const key of Object.keys(element)) if (/^__react(?:Fiber|Container)\$/.test(key)) { const fiber = element[key]; if (fiber) starts.push(fiber); }
    }
    const seen = new Set(), todo = starts;
    while (todo.length && seen.size < 8000) {
      const node = todo.pop(); if (!node || seen.has(node)) continue; seen.add(node);
      const value = node.memoizedProps?.value;
      if (value && typeof value.get === 'function') {
        try {
          const search = value.get('SearchResource'), fileInfo = value.get('GetFileInfoResource'), tracks = value.get('TracksResource');
          if (typeof search?.getInstantMixedSearch === 'function' && typeof fileInfo?.getFileInfo === 'function' && typeof tracks?.getTracksMeta === 'function') return { search, fileInfo, tracks };
        } catch { /* An unrelated React context is not a music container. */ }
      }
      if (node.return) todo.push(node.return); if (node.child) todo.push(node.child); if (node.sibling) todo.push(node.sibling);
    }
    throw new Error('Официальная страница Яндекс Музыки ещё не готова. Повторите попытку через пару секунд.');
  };
  const image = raw => {
    let value = clean(raw?.coverUri ?? raw?.cover?.uri ?? raw?.ogImage, 2000).replace('%%', '400x400');
    if (!value) return null; if (!value.startsWith('https://')) value = 'https://' + value;
    try { const url = new URL(value); return url.protocol === 'https:' && !url.username && !url.password && /(?:^|\.)yandex\.(?:net|ru)$/.test(url.hostname) ? url.href : null; } catch { return null; }
  };
  const mapTrack = raw => {
    const track = raw?.track ?? raw; const sourceId = numericId(track?.realId ?? track?.id);
    const title = clean(track?.title, 1000), version = clean(track?.version, 300);
    const artists = Array.isArray(track?.artists) ? track.artists.map(item => clean(item?.name, 200)).filter(Boolean).slice(0, 30) : [];
    const album = Array.isArray(track?.albums) ? clean(track.albums[0]?.title, 500) : '';
    const albumId = Array.isArray(track?.albums) ? numericId(track.albums[0]?.id) : '';
    const durationMs = Number(track?.durationMs), previewMs = Number(track?.previewDurationMs);
    if (!sourceId || !title || !artists.length) return null;
    const duration = Number.isFinite(durationMs) && durationMs >= 0 && durationMs <= 864000000 ? durationMs / 1000 : 0;
    const explicit = track?.contentWarning === 'explicit' || (Array.isArray(track?.disclaimers) && track.disclaimers.includes('explicit'));
    return {
      sourceId, title: version ? title + ' (' + version + ')' : title, artists, album, albumId,
      duration, artwork: image(track), available: track?.available !== false,
      explicit, previewDuration: Number.isFinite(previewMs) && previewMs > 0 ? Math.min(previewMs / 1000, duration || previewMs / 1000) : 0,
      webUrl: albumId ? 'https://music.yandex.ru/album/' + albumId + '/track/' + sourceId : 'https://music.yandex.ru/track/' + sourceId,
    };
  };
  const search = async (task, api, input) => {
    const text = clean(input?.text, 200); const page = Number.isInteger(Number(input?.page)) ? Math.max(0, Math.min(200, Number(input.page))) : 0;
    if (!text) return { items: [], hasMore: false, page };
    const raw = await bounded(task, () => api.search.getInstantMixedSearch({ text, type: 'track', page, pageSize: 20, nocorrect: true }), 20);
    const rows = Array.isArray(raw?.results) ? raw.results : [];
    const items = rows.map(row => mapTrack(row?.track ?? row)).filter(Boolean).slice(0, MAX_ITEMS);
    return { items, hasMore: raw?.lastPage === false && items.length > 0, page };
  };
  const hmac = async (secret, data) => {
    const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
    const signature = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(data));
    return btoa(String.fromCharCode(...new Uint8Array(signature))).slice(0, -1);
  };
  const validStream = value => {
    try { const url = new URL(value); return url.protocol === 'https:' && !url.username && !url.password && /(?:^|\.)yandex\.net$/.test(url.hostname); } catch { return false; }
  };
  const resolve = async (task, api, input) => {
    const trackId = numericId(input?.trackId); if (!trackId || trackId === '0') throw new Error('Некорректный идентификатор трека Яндекса.');
    // The web player signs its own file-info request with this public client key.
    // The key is embedded in the official page bundle, not a user credential.
    const secret = '7tvSmFbyf5hJnIHhCimDDD';
    const codecs = ['flac', 'aac', 'he-aac', 'mp3', 'flac-mp4', 'aac-mp4', 'he-aac-mp4'];
    const transports = ['raw']; const ts = Math.floor(Date.now() / 1000);
    let lastError = '';
    for (const quality of ['balanced', 'efficient', 'preview']) {
      check(task);
      const sign = await hmac(secret, String(ts) + trackId + quality + codecs.join('') + transports.join(''));
      try {
        const response = await bounded(task, () => api.fileInfo.getFileInfo({ tsInSeconds: ts, trackId, quality, codecs, transports, sign }), 20);
        const info = response?.downloadInfo ?? response?.fileInfo ?? response;
        const urls = Array.isArray(info?.urls) ? info.urls : [];
        const url = urls.find(validStream);
        if (url && !info?.error) {
          const returned = clean(info?.quality, 40) || quality;
          return {
            trackId, url, codec: clean(info?.codec, 30), quality: returned,
            bitrate: Number.isFinite(Number(info?.bitrate)) ? Math.max(0, Math.min(20000, Number(info.bitrate))) : 0,
            preview: quality === 'preview' || /preview/i.test(returned),
          };
        }
        lastError = clean(info?.error, 300) || 'Яндекс не выдал ссылку на поток.';
      } catch (error) { lastError = clean(error?.message, 300) || 'Яндекс не выдал ссылку на поток.'; }
    }
    throw new Error(lastError || 'Не удалось получить поток трека. Войдите в Яндекс Музыку и повторите попытку.');
  };
  window.__PULSE_YANDEX_PLAYER__ = {
    start(key, input) {
      if (typeof key !== 'string' || !/^[a-zA-Z0-9-]{8,100}$/.test(key) || !['search', 'resolve'].includes(input?.action)) return false;
      if (active) active.cancelled = true;
      const task = { key, origin: location.origin, cancelled: false, complete: false }; active = task;
      (async () => {
        try { const api = resources(); task.result = input.action === 'search' ? await search(task, api, input) : await resolve(task, api, input); }
        catch (error) { task.error = clean(error?.message, 500) || 'Не удалось выполнить запрос к Яндекс Музыке.'; }
        finally { task.complete = true; }
      })();
      return true;
    },
    read(key) { return active?.key === key && alive(active) ? { complete: active.complete, result: active.result, error: active.error } : { complete: true, error: 'Окно Яндекс Музыки изменилось. Повторите попытку.' }; },
    cancel(key) { if (active?.key === key) { active.cancelled = true; active = null; } },
  };
})();

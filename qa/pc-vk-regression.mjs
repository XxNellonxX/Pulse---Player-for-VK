// Live regression smoke test for the Windows build of Pulse.
//
// Run after every build while Pulse is open with the WebView2 debugging port:
//   WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=--remote-debugging-port=9222
//   node qa/pc-vk-regression.mjs [--roundtrip]
//
// It covers the three regressions that returned after earlier updates:
// the clipped VK account in the sidebar, the Snippets tab, and adding a track
// to the VK library. --roundtrip adds a search result to the real account and
// removes it again, so the library ends in its original state.
import { chromium } from 'playwright';

const port = Number(process.env.PULSE_CDP_PORT || 9222);
const roundtrip = process.argv.includes('--roundtrip');
const report = { checks: [], ok: true };
function check(name, pass, detail) {
  report.checks.push({ name, pass: Boolean(pass), detail });
  if (!pass) report.ok = false;
}

const browser = await chromium.connectOverCDP('http://127.0.0.1:' + port, { timeout: 8000 });
try {
  const page = browser.contexts().flatMap(context => context.pages()).find(item => /tauri\.localhost/.test(item.url()));
  if (!page) throw new Error('Pulse page (tauri.localhost) not found on CDP port ' + port);

  const layout = await page.evaluate(() => {
    const box = selector => {
      const node = document.querySelector(selector);
      if (!node) return null;
      const rect = node.getBoundingClientRect();
      return { top: Math.round(rect.top), bottom: Math.round(rect.bottom), height: Math.round(rect.height) };
    };
    return { viewport: innerHeight, sidebar: box('.sidebar'), footer: box('.sidebar-footer'), account: box('.account-shortcut'), width: innerWidth };
  });
  check('sidebar fits viewport', layout.sidebar && layout.sidebar.bottom <= layout.viewport, layout);
  check('VK account shortcut is fully visible', layout.account && layout.account.bottom <= layout.viewport && layout.account.top >= 0, layout.account);

  const status = await page.evaluate(async () => {
    const value = await window.desktop?.getVkStatus?.();
    return value ? { state: value.state, message: value.message, user: value.user?.id || null } : null;
  });
  check('VK status is readable', Boolean(status), status);

  if (status?.state === 'connected') {
    const snippets = await page.evaluate(async () => {
      const started = Date.now();
      try {
        const result = await window.desktop.artistMusic({ action: 'snippets' });
        return { ms: Date.now() - started, tracks: (result?.tracks || []).length, error: null };
      } catch (error) { return { ms: Date.now() - started, tracks: 0, error: String(error?.message || error) }; }
    });
    check('Snippets return tracks', snippets.tracks > 0 && !snippets.error, snippets);

    const search = await page.evaluate(async () => {
      try {
        const result = await window.desktop.searchVk('Мияги');
        const list = Array.isArray(result) ? result : (result?.tracks || []);
        return { count: list.length, error: null };
      } catch (error) { return { count: 0, error: String(error?.message || error) }; }
    });
    check('VK search returns tracks', search.count > 0 && !search.error, search);

    if (roundtrip) {
      const mutation = await page.evaluate(async () => {
        const result = await window.desktop.searchVk('Мияги');
        const list = Array.isArray(result) ? result : (result?.tracks || []);
        const track = list.find(item => item.remote?.inLibrary === false && item.remote?.searchResult === true);
        if (!track) return { error: 'no search result outside the library' };
        const before = (await window.desktop.getVkStatus())?.counts?.tracks ?? null;
        try {
          const added = await window.desktop.addVkTrack(track);
          const ownedId = added?.addedTrack?.ownedId;
          if (!ownedId) return { error: 'add returned no ownedId', addedKeys: Object.keys(added || {}) };
          const afterAdd = (await window.desktop.getVkStatus())?.counts?.tracks ?? null;
          await window.desktop.deleteVkTrack(ownedId);
          const afterDelete = (await window.desktop.getVkStatus())?.counts?.tracks ?? null;
          return { track: track.id, ownedId, before, afterAdd, afterDelete, cleaned: true };
        } catch (error) { return { error: String(error?.message || error), track: track.id }; }
      });
      check('add + delete roundtrip in VK library', !mutation.error && mutation.cleaned === true && (mutation.before == null || mutation.afterDelete === mutation.before), mutation);
    }
  } else {
    report.checks.push({ name: 'VK-dependent checks', pass: true, detail: 'skipped: VK is not connected in this profile' });
  }
} finally {
  await browser.close();
}

console.log(JSON.stringify(report, null, 2));
process.exit(report.ok ? 0 : 1);

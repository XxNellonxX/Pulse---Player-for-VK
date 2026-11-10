import { chromium } from 'playwright';
import { spawn, execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, mkdir, readFile, rm } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { assertIsolatedNativeBinary } from './assert-isolated-native.mjs';

// No real profile, credentials or remote provider is used. Embedded USLT tags
// exercise acquisition -> Rust analysis -> private cache -> IPC -> restart.
const execute = promisify(execFile);
const executable = process.env.TAURI_QA_EXE;
assert.ok(executable, 'Set TAURI_QA_EXE to a separately built VK Player QA executable.');
await assertIsolatedNativeBinary(executable);
const ffmpeg = path.resolve('src-tauri/resources/import-tools/ffmpeg.exe');
assert.ok(existsSync(ffmpeg), 'Prepare the pinned bundled import tools first.');
const root = await mkdtemp(path.join(os.tmpdir(), 'pulse-language-native-'));
const profile = path.join(root, 'profile'); await mkdir(profile);
const lyrics = {
  en: 'I love you and I will come back home tonight\nI love you and I will come back home tonight\nI love you and I will come back home tonight',
  ru: 'Я люблю этот город и снова иду домой\nЯ люблю этот город и снова иду домой\nЯ люблю этот город и снова иду домой',
  other: 'Me miras y te vas a bailar conmigo esta noche amor\nMe miras y te vas a bailar conmigo esta noche amor\nMe miras y te vas a bailar conmigo esta noche amor',
};
const files = [];
for (const [language, text] of Object.entries(lyrics)) {
  const file = path.join(root, `Language ${language}.mp3`);
  await execute(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'anullsrc=r=8000:cl=mono', '-t', '12', '-c:a', 'libmp3lame', '-b:a', '32k', '-id3v2_version', '3', '-metadata', `title=Language ${language}`, '-metadata', 'artist=Pulse QA Fictional Artist', '-metadata', `lyrics=${text}`, '-y', file], { windowsHide: true });
  files.push(file);
}
const port = Number(process.env.PULSE_LANGUAGE_QA_CDP_PORT || 9246);
const results = [], errors = [], output = [];
let child, browser, page;
const sleep = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds));
function pass(name) { results.push(name); console.log('PASS ' + name); }
async function start() {
  child = spawn(executable, [], { windowsHide: true, env: { ...process.env, VK_PLAYER_QA_PROFILE: profile, VK_PLAYER_QA_FILES: JSON.stringify(files), WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${port} --autoplay-policy=no-user-gesture-required` }, stdio: ['ignore', 'pipe', 'pipe'] });
  child.stdout.on('data', bytes => output.push(String(bytes))); child.stderr.on('data', bytes => output.push(String(bytes))); child.on('error', error => output.push(error.message));
  for (let attempt = 0; attempt < 120; attempt++) {
    try { browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`, { timeout: 1000 }); break; } catch {}
    if (child.exitCode !== null) throw Error('QA player exited ' + child.exitCode);
    await sleep(250);
  }
  assert.ok(browser, 'Isolated native WebView2 did not open');
  for (let attempt = 0; attempt < 80; attempt++) { page = browser.contexts().flatMap(context => context.pages()).find(item => /localhost|127\.0\.0\.1|tauri/.test(item.url())); if (page) break; await sleep(100); }
  assert.ok(page); page.on('pageerror', error => errors.push(error.message));
  await page.locator('.app-shell').waitFor({ timeout: 20_000 });
}
async function stop() {
  if (browser) { await browser.close().catch(() => {}); browser = null; }
  if (child && child.exitCode === null) { child.kill(); await Promise.race([new Promise(resolve => child.once('exit', resolve)), sleep(3000)]); }
  child = null; await sleep(300);
}
try {
  await start();
  const imported = await page.evaluate(() => window.desktop.importFiles());
  assert.equal(imported.length, 3); pass('real tagged MP3 files import through the isolated native bridge');
  const returned = [];
  for (const track of imported) returned.push(await page.evaluate(id => window.desktop.analyzeTrackLanguage(id), track.id));
  for (const [title, language] of [['Language en', 'en'], ['Language ru', 'ru'], ['Language other', 'unknown']]) {
    const result = returned.find(value => value.title === title); assert.ok(result); assert.equal(result.language, language); assert.equal(result.languageSource, 'lyrics');
  }
  pass('native commands classify embedded English/Russian and abstain on Spanish without a remote lookup');
  const state = await page.evaluate(() => window.desktop.getState());
  assert.equal(state.tracks.find(track => track.title === 'Language en').language, 'en');
  assert.equal(state.tracks.find(track => track.title === 'Language ru').language, 'ru'); pass('get_state overlays compact authoritative language fields');
  const diskPath = path.join(profile, 'track-languages.json');
  const before = await readFile(diskPath, 'utf8'); const cached = JSON.parse(before);
  assert.equal(Object.keys(cached.entries).length, 3);
  for (const text of Object.values(lyrics)) assert.ok(!before.includes(text));
  assert.ok(!before.includes('I love you and')); assert.ok(!before.includes('Я люблю этот город')); pass('private disk cache stores only compact evidence and no full lyrics');
  const checkedAt = returned.map(value => value.languageCheckedAt);
  await stop(); await start();
  const restored = await page.evaluate(() => window.desktop.getState());
  for (const receipt of returned) {
    const track = restored.tracks.find(value => value.id === receipt.trackId); assert.ok(track); assert.equal(track.language, receipt.language); assert.equal(track.languageCheckedAt, receipt.languageCheckedAt);
  }
  pass('a real native process restart restores language labels without reclassification');
  const repeat = await page.evaluate(id => window.desktop.analyzeTrackLanguage(id), returned[0].trackId);
  assert.equal(repeat.languageCheckedAt, checkedAt[0]); assert.equal(await readFile(diskPath, 'utf8'), before); pass('repeated analysis uses the persisted cache without rewriting or refreshing the result');
  assert.deepEqual(errors, []); pass('no renderer exceptions during import, analysis and restart');
  console.log(JSON.stringify({ passed: results.length, total: results.length, binaryHash: createHash('sha256').update(await readFile(executable)).digest('hex'), results, liveProviderUsed: false, realAccountUsed: false, physicalMac: false }));
} catch (error) { console.error(error.stack); console.log(JSON.stringify({ passed: results.length, results, errors, output: output.join('').slice(-2000) })); process.exitCode = 1; }
finally { await stop(); const resolved = path.resolve(root); assert.ok(resolved.startsWith(path.resolve(os.tmpdir()) + path.sep) && path.basename(resolved).startsWith('pulse-language-native-')); await rm(resolved, { recursive: true, force: true }).catch(() => {}); }

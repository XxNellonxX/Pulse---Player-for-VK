// Fixture audio in isolated Edge. Does not contact VK, SoundCloud, or a VPS.
import { chromium } from 'playwright';
import assert from 'node:assert/strict';
const browser=await chromium.launch({channel:'msedge',headless:true});
try {
  const page=await browser.newPage(); const errors=[]; page.on('pageerror',e=>errors.push(e.message));
  const sample=Buffer.alloc(44+16000); sample.write('RIFF');sample.writeUInt32LE(16000+36,4);sample.write('WAVE',8);sample.write('fmt ',12);sample.writeUInt32LE(16,16);sample.writeUInt16LE(1,20);sample.writeUInt16LE(1,22);sample.writeUInt32LE(8000,24);sample.writeUInt32LE(16000,28);sample.writeUInt16LE(2,32);sample.writeUInt16LE(16,34);sample.write('data',36);sample.writeUInt32LE(16000,40);
  const track=(id,url)=>({id,title:id,artist:'Fixture',album:'',duration:2,source:'local',url,available:true,addedAt:1});
  const seed={version:1,tracks:[track('broken','data:audio/wav;base64,AAAA'),track('working','data:audio/wav;base64,'+sample.toString('base64'))],queue:['broken','working'],queueSource:['broken','working'],currentTrackId:null,history:[],position:0,playlists:[],settings:{theme:'dark',style:'minimal',volume:0,shuffle:false,repeat:'off',autoSkip:true,preferSoundCloud:false}};
  await page.addInitScript(x=>{if(!localStorage.getItem('pulse-qa-seeded')){localStorage.setItem('pulse-preview',JSON.stringify(x));localStorage.setItem('pulse-qa-seeded','1')}},seed);
  await page.goto('http://127.0.0.1:5193');
  await page.locator('.track-list .track-title-button').filter({hasText:'broken'}).first().click();
  await page.waitForFunction(()=>JSON.parse(localStorage.getItem('pulse-preview')||'{}').currentTrackId==='working',{},{timeout:8000});
  const state=await page.evaluate(()=>JSON.parse(localStorage.getItem('pulse-preview')));
  assert.equal(state.currentTrackId,'working'); assert.deepEqual(errors,[]);
  console.log('PASS invalid WAV → working fixture track, no renderer exception');
  const stalled={...seed,currentTrackId:null,tracks:[{...seed.tracks[1],id:'silent',title:'silent',url:'http://127.0.0.1:5194/audio'},seed.tracks[1]],queue:['silent','working'],queueSource:['silent','working']};
  const replacement={id:'sc:999',sourceId:'999',source:'soundcloud',title:'Другая версия',artist:'Fixture',album:'',duration:2,available:true,url:'data:audio/wav;base64,'+sample.toString('base64'),addedAt:2};
  const status=await page.request.get('http://127.0.0.1:5194/status'); console.log('fixture server',status.status(),await status.text());
  const slow=await browser.newPage(); slow.on('pageerror',e=>errors.push(e.message));
  await slow.addInitScript(({seed,replacement})=>{let state=seed;localStorage.setItem('pulse-preview',JSON.stringify(seed));const noop=()=>()=>{};const api={getState:async()=>structuredClone(state),saveState:async s=>{state=structuredClone(s);localStorage.setItem('pulse-preview',JSON.stringify(state))},onCommand:noop,onVkUpdate:noop,onAppNotice:noop,getVkStatus:async()=>({state:'disconnected',capabilities:[]}),soundCloudStatus:async()=>({configured:false,connected:false}),serviceImportStatus:async()=>({}),searchSoundCloudEditions:async query=>query.includes('silent')?[{...replacement,url:'https://soundcloud.com/fixture/other'}]:[],saveSoundCloudTrack:async id=>{state={...state,tracks:state.tracks.map(t=>t.id===id?{...replacement}:t)};return structuredClone(replacement)}};Object.defineProperty(window,'desktop',{configurable:true,value:new Proxy(api,{get:(target,name)=>name in target?target[name]:name==='then'?undefined:name.startsWith('on')?noop:async()=>null})})},{seed:stalled,replacement});
  await slow.goto('http://127.0.0.1:5193'); const start=Date.now();
  await slow.locator('.track-list .track-title-button').filter({hasText:'working'}).first().waitFor({timeout:15000});
  await slow.locator('.track-list .track-title-button').filter({hasText:'silent'}).first().click();
  await slow.waitForFunction(()=>document.querySelector('.track-row.active')?.getAttribute('data-track-id')==='working' && document.querySelector('.player-bar .play-button')?.getAttribute('aria-label')==='Пауза',{},{timeout:17000});
  const waited=Date.now()-start;
  assert.ok(waited>=6000 && waited<17000); assert.deepEqual(errors,[]);
  console.log('PASS frozen audio request → next working track',{waitedMs:waited});
  await slow.getByRole('button',{name:'Скрыть уведомление о пропуске'}).waitFor();
  assert.equal(await slow.getByLabel('Название пропущенного трека').inputValue(),'Fixture silent');
  await slow.getByRole('button',{name:'Найти другую версию'}).click();
  await slow.getByRole('button',{name:/Попробовать/}).waitFor(); assert.match(await slow.locator('.skip-feedback').innerText(),/Другая версия/);
  await slow.screenshot({path:'qa/stability/skip-recovery.png'});
  await slow.getByRole('button',{name:/Попробовать/}).click();
  await slow.waitForFunction(()=>document.querySelector('.player-bar .track-title-button')?.textContent?.includes('Другая версия') && document.querySelector('.player-bar .play-button')?.getAttribute('aria-label')==='Пауза',{},{timeout:6000});
  // A known-good local fixture uses the same playback path as the main queue.
  // The SoundCloud edition above is exercised separately with a mocked bridge.
  await slow.locator('.track-list .track-title-button').filter({hasText:'working'}).first().click();
  await slow.waitForFunction(()=>document.querySelector('.player-bar .track-title-button')?.textContent?.includes('working') && document.querySelector('.player-bar .play-button')?.getAttribute('aria-label')==='Пауза',{},{timeout:6000});
  assert.deepEqual(errors,[]); console.log('PASS skip notification → search → choose a different fixture edition');
} finally { await browser.close(); }

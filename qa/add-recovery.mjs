import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, resolve, sep } from 'node:path';

// Built renderer with an isolated IPC mock. No SoundCloud or VK requests.
const audio='data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YQAAAAA=';
const sc=(id,title='Extended SC')=>({id:'sc-'+id,title,artist:'Independent',album:'',duration:180,addedAt:1,available:true,url:audio,source:'soundcloud',soundcloud:{id:String(id),streamable:true,inLibrary:false,searchResult:true}});
const settings={preferSoundCloud:true,visualizerEnabled:false,ambientEffects:false,autoSkip:true};
const own=t=>({title:t,artist:'Own',album:'',duration:180,addedAt:1,available:true,url:audio,...t});
const initialTracks=[own({id:'local-1',title:'Own record',source:'local'}),own({id:'vk-1-2',title:'Own VK',source:'vk',remote:{ownerId:1,audioId:2,inLibrary:true}}),own({id:'sc-3',title:'Own SC',source:'soundcloud',soundcloud:{id:'3',streamable:true,inLibrary:true}})];
const state=()=>({version:1,tracks:initialTracks,playlists:[],history:[],queue:[],currentTrackId:null,position:0,settings});
let current=state(),saveCalls=[],resolveSave;
const server=createServer(async(req,res)=>{
  if(req.url==='/get'){res.setHeader('Content-Type','application/json');res.end(JSON.stringify(current));return}
  if(req.url==='/state'&&req.method==='POST'){let data='';for await(const c of req)data+=c;const parsed=JSON.parse(data);if(parsed.version===1&&Array.isArray(parsed.tracks))current=parsed;res.end();return}
  if(req.url==='/calls'||req.url.startsWith('/soundcloud/search')){res.setHeader('Content-Type','application/json');res.end(JSON.stringify({items:[sc(41),sc(42,'Rejected SC')]}));return}
  if(req.url==='/search'){res.setHeader('Content-Type','application/json');res.end(JSON.stringify({tracks:[sc(42,'Rejected SC')]}));return}
  if(req.url==='/vk-calls'){res.setHeader('Content-Type','application/json');res.end(JSON.stringify({tracks:[]}));return}
  if(req.url==='/vk-status'){res.setHeader('Content-Type','application/json');res.end(JSON.stringify({state:'disconnected'}));return}
  if(req.url==='/sample'){res.setHeader('Content-Type','application/json');res.end(JSON.stringify(state()));return}
  if(req.url==='/info'){res.setHeader('Content-Type','application/json');res.end(JSON.stringify({saveCalls,tracks:current.tracks}));return}
  const path=resolve('dist',decodeURIComponent(req.url.split('?')[0]).replace(/^\/+/,'')||'index.html');
  if(!path.startsWith(resolve('dist')+sep)){res.statusCode=403;res.end();return}
  try{const x=await readFile(path);res.setHeader('Content-Type',extname(path)==='.js'?'text/javascript':extname(path)==='.css'?'text/css':extname(path)==='.html'?'text/html':'application/octet-stream');res.end(x)}catch{res.statusCode=404;res.end()}
});
await new Promise(r=>server.listen(5197,'127.0.0.1',r));
const browser=await chromium.launch({channel:'msedge',headless:true});
try{
  const page=await browser.newPage();page.setDefaultTimeout(5000);
  const errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.addInitScript(()=>{
    if(!/^https?:/.test(location.protocol))return;
    localStorage.setItem('pulse.mix.source.v1','extended');
    const e=()=>()=>{};
    window.desktop={
      getState:async()=>await(await fetch('/get')).json(),
      saveState:async s=>{await fetch('/state',{method:'POST',body:JSON.stringify(s)})},
      onCommand:e,onVkUpdate:e,onCloseRequest:e,onPlayback:e,
      getVkStatus:async()=>await(await fetch('/vk-status')).json(),
      checkSoundCloudConnection:async()=>({connected:false}),
      searchSoundCloudTracks:async()=>await(await fetch('/calls')).json(),
      scBrowseTracks:async()=>await(await fetch('/search')).json(),
      artistMusic:async()=>await(await fetch('/vk-calls')).json(),
      getEqualizerPreferences:async()=>await(await fetch('/sample')).json(),
      getAudioPreferences:async()=>({}),getAutoStart:async()=>false,
      saveSoundCloudTrack:async key=>{
        window.__saveCalls=[...(window.__saveCalls||[]),key];
        await new Promise(r=>setTimeout(r,180));
        if(key==='sc-42')throw new Error('SoundCloud отклонил сохранение');
        const saved={...await(await fetch('/calls')).json().then(x=>x.items[0]),soundcloud:{id:'41',streamable:true,inLibrary:true,searchResult:false}};
        await fetch('/saved',{method:'POST',body:JSON.stringify(saved)});return saved;
      }
    };
  });
  server.on('request',(req,res)=>{if(req.url!=='/saved')return;let d='';req.on('data',c=>d+=c);req.on('end',()=>{saveCalls.push(JSON.parse(d));res.end()})});
  await page.goto('http://127.0.0.1:5197');await page.locator('.sidebar').waitFor();
  await page.locator('.main-nav .nav-item').filter({hasText:/^Миксы$/}).click();await page.locator('.mix-entry').first().waitFor();
  const first=page.locator('.mix-entry').filter({hasText:'Extended SC'});
  await first.locator('button[aria-label="Сохранить в мою музыку"]').click({clickCount:2});
  await first.locator('.track-saved').waitFor();
  await page.waitForTimeout(250);
  const info=await(await page.request.get('http://127.0.0.1:5197/info')).json();
  assert.deepEqual(await page.evaluate(()=>window.__saveCalls),['sc-41'],'uses one canonical native ID and blocks a duplicate click');
  assert.equal(info.tracks.filter(t=>t.id==='sc-41').length,1,'one persistent library copy');
  assert.equal(info.tracks.find(t=>t.id==='sc-41').soundcloud.inLibrary,true);
  const star=first.locator('button[aria-label^="Нравится"]');await star.click();
  assert.equal(await star.getAttribute('aria-pressed'),'true');
  assert((await page.evaluate(()=>localStorage.getItem('pulse.sound-preferences.v2')))?.includes('sc-41'),'rating saved locally');
  await page.screenshot({path:'qa/add-recovery.png'});
  await page.reload();await page.locator('.sidebar').waitFor();await page.locator('.main-nav .nav-item').filter({hasText:/^Миксы$/}).click();
  await page.locator('.mix-entry').first().waitFor();await page.waitForTimeout(250);
  const rejected=page.locator('.mix-entry').filter({hasText:'Rejected SC'});
  const add=rejected.locator('button[aria-label="Сохранить в мою музыку"]');await add.click();await add.click();
  await page.locator('.notification-error').waitFor();
  assert((await page.locator('.notification-error').textContent())?.includes('SoundCloud отклонил сохранение'),'shows native error');
  assert.equal(await rejected.locator('.track-saved').count(),0,'failed save does not pretend to succeed');
  assert.equal((await (await page.request.get('http://127.0.0.1:5197/info')).json()).saveCalls.filter(x=>x.id==='sc-42').length,0,'rejected track never persisted');
  assert.deepEqual(errors,[]);
  console.log('PASS: SC save uses sc-<id>, deduplicates, persists once, reports errors; rating action updates UI and storage');
}finally{await browser.close();server.close()}

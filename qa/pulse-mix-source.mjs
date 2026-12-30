import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, resolve, sep } from 'node:path';

// Built renderer, fake native bridge and local-only metadata. No real service data.

const audio='data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YQAAAAA=';
const T=(id,title,source='local',extra={})=>({id,title,artist:'Own',album:'',duration:180,addedAt:1,available:true,url:audio,source,...extra});
const seed=()=>({version:1,tracks:[T('local-1','Own record'),T('vk-1-2','Own VK','vk',{remote:{ownerId:1,audioId:2,inLibrary:true}}),T('sc-3','Own SC','soundcloud',{soundcloud:{id:'3',streamable:true,inLibrary:true}}),T('vk-1-9','Extended VK','vk',{remote:{ownerId:1,audioId:9,inLibrary:false},artist:'Extended Own',artistRefs:[{id:'vk-1',name:'Extended Own',provider:'vk'}]})],playlists:[],history:[],queue:[],currentTrackId:null,position:0,settings:{preferSoundCloud:true,visualizerEnabled:false}});
const vkExternal=(id,title,artist)=>T('vk-1-'+id,title,'vk',{artist,remote:{ownerId:1,audioId:id,inLibrary:false}});
const recommendation = {...vkExternal(17,'VK recommendations','Suggested VK'),duration:213};
const artistFixture = {tracks:[vkExternal(10,'Extended VK','Own'),vkExternal(9,'Extended VK2','Own')]};

let state=seed(), calls=0, artistCalls=0;
const sample={version:1,tracks:[],playlists:[],history:[],queue:[],currentTrackId:null,position:0,settings:{preferSoundCloud:true,visualizerEnabled:false}};
const server=createServer(async(req,res)=>{
  if(req.url==='/state' && req.method==='POST'){let data='';for await (const chunk of req)data+=chunk;const parsed=JSON.parse(data);if(parsed.version===1 && Array.isArray(parsed.tracks))state=parsed;res.end();return}
  if(req.url==='/state' || req.url==='/get'){res.setHeader('Content-Type','application/json');res.end(JSON.stringify(state));return}
  if(req.url==='/sample'){res.setHeader('Content-Type','application/json');res.end(JSON.stringify(sample));return}
  if(req.url==='/vk-calls'){calls++;res.setHeader('Content-Type','application/json');res.end(JSON.stringify({tracks:[recommendation]}));return}
  if(req.url==='/calls'){calls++;res.setHeader('Content-Type','application/json');res.end(JSON.stringify({items:[{...seed().tracks[2],id:'sc-41',title:'Extended SC',soundcloud:{id:'41',streamable:true,inLibrary:false,searchResult:true}}]}));return}
  if(req.url.startsWith('/soundcloud/search')){calls++;res.setHeader('Content-Type','application/json');res.end(JSON.stringify({items:[{...seed().tracks[2],id:'sc-41',title:'Extended SC',soundcloud:{id:'41',streamable:true,inLibrary:false,searchResult:true}}]}));return}
  if(req.url.startsWith('/search')){calls++;res.setHeader('Content-Type','application/json');res.end(JSON.stringify({tracks:[{...seed().tracks[2],id:'sc-42',title:'Extended SC2',soundcloud:{id:'42',streamable:true,inLibrary:false,searchResult:true}}]}));return}
  if(req.url==='/vk-status'){res.setHeader('Content-Type','application/json');res.end(JSON.stringify({state:'connected',user:{id:1,name:'Own'},capabilities:[{id:'library',status:'verified'},{id:'mutations',status:'verified'},{id:'track-mutations',status:'verified'}]}));return}
  if(req.url==='/artist'){artistCalls++;res.setHeader('Content-Type','application/json');res.end(JSON.stringify(artistFixture));return}
  if(req.url==='/info')res.end(JSON.stringify({calls,artistCalls,length:state.tracks.length}));
  if(req.url==='/init'){const files=await (await import('node:fs/promises')).readdir('dist/assets');res.end(JSON.stringify({files}))}
  const path=resolve('dist',decodeURIComponent(req.url.split('?')[0]).replace(/^\/+/,'')||'index.html');
  if(!path.startsWith(resolve('dist')+sep)){res.statusCode=403;res.end();return}
  try{const x=await readFile(path);res.setHeader('Content-Type',extname(path)==='.js'?'text/javascript':extname(path)==='.css'?'text/css':extname(path)==='.html'?'text/html':'application/octet-stream');res.end(x)}catch{res.statusCode=404;res.end()}
});
await new Promise(r=>server.listen(5196,'127.0.0.1',r));
const b=await chromium.launch({channel:'msedge',headless:true});
try {
  const p=await b.newPage();p.setDefaultTimeout(5000);p.on('pageerror',e=>console.log('ERR',e.stack));
  await p.addInitScript((artist) => {
    if(!/^https?:/.test(location.protocol))return;
    if(!localStorage.getItem('pulse.mix.source.v1')) localStorage.setItem('pulse.mix.source.v1','own');
    const e=()=>()=>{};
    window.desktop={getState:async()=>await(await fetch('/get')).json(),saveState:async s=>{await fetch('/state',{method:'POST',body:JSON.stringify(s)})},onCommand:e,onVkUpdate:e,onCloseRequest:e,onPlayback:e,getVkStatus:async()=>await(await fetch('/vk-status')).json(),checkSoundCloudConnection:async()=>({connected:false}),searchSoundCloudTracks:async()=>await(await fetch('/calls')).json(),artistMusic:async query=>{if(query.action==='artist')return await(await fetch('/artist')).json();return await(await fetch('/vk-calls')).json()},scBrowseTracks:async()=>await(await fetch('/search')).json(),getEqualizerPreferences:async()=>await(await fetch('/sample')).json(),getAudioPreferences:async()=>({}),getAutoStart:async()=>false};
  });
  const nav=p.locator('.nav-item').filter({hasText:/^Миксы$/});
  await p.goto('http://127.0.0.1:5196'); await p.locator('.sidebar').waitFor(); await nav.click();
  const labels=()=>p.locator('.mix-entry').allTextContents(), opt=name=>p.locator('.mix-source-options button').filter({hasText:new RegExp('^'+name)});
  await p.locator('.mix-source-options').waitFor(); await p.waitForTimeout(240);
  assert(!(await labels()).some(x=>x.includes('Extended')),'own mode hides discovered catalogues');
  assert.equal(await opt('Из моей').getAttribute('aria-pressed'),'true');
  await opt('Расширенный').click(); await p.waitForTimeout(440);
  await p.waitForTimeout(250);
  assert.equal(calls,2,'one VK recommendations request and one SoundCloud search');
  const rows=await labels();
  assert(rows.some(x=>x.includes('Extended VK')),'external VK visible: '+rows);
  assert(rows.some(x=>x.includes('Extended SC')),'external SC visible: '+rows);
  assert(rows.some(x=>x.includes('VK recommendations')),'external VK recommendations visible: '+rows);
  assert(rows.some(x=>x.includes('Own ')),'own track retained: '+rows);
  assert.equal(await opt('Расширенный').getAttribute('aria-pressed'),'true');
  await p.reload(); await p.locator('.sidebar').waitFor(); await nav.click(); await p.locator('.mix-source-options').waitFor();
  assert.equal(await opt('Расширенный').getAttribute('aria-pressed'),'true');
  await opt('Из моей').click(); await p.waitForTimeout(320);
  assert(!(await labels()).some(x=>x.includes('Extended')),'strict mode hides catalogues immediately');
  await p.reload(); await p.locator('.sidebar').waitFor(); await nav.click(); await p.locator('.mix-source-options').waitFor();
  assert.equal(await opt('Из моей').getAttribute('aria-pressed'),'true');
  const callsBefore=calls; await p.waitForTimeout(160); assert.equal(calls,callsBefore,'reopen own mode makes no catalogue request');
  console.log('PASS: strict / extended with VK + SC / persistence in both directions / no refresh while browsing own');
} catch (error) { await b.close(); console.error(error); process.exitCode=1; }
finally { await b.close(); server.close(); }
// Clean exit even if the browser left an IPC handle open.
process.exit(process.exitCode ?? 0);









// Real Edge range input + local startup profile. No VK or SoundCloud requests.
import { chromium } from '@playwright/test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import { extname, resolve } from 'node:path'

const port = 5299
const tracks = Array.from({length:40},(_,i)=>({id:`t${i}`,title:`Trace ${i}`,artist:'Test',duration:240,addedAt:1,available:true,url:'',source:'local'}))
const state = {version:1,tracks,queue:tracks.map(t=>t.id),history:[],settings:{theme:'dark',volume:.7,shuffle:false,repeat:'off',autoSkip:false,visualizerEnabled:false}}
const server = createServer(async(req,res)=>{
  try {
    const path=req.url.split('?')[0]
    if(path.startsWith('/assets/')) {
      res.setHeader('Content-Type',extname(path)==='.css'?'text/css':extname(path)==='.js'?'text/javascript':'font/ttf')
      res.end(await readFile(resolve('dist','assets',path.split('/').at(-1))))
    } else { res.setHeader('Content-Type','text/html'); res.end(await readFile('dist/index.html')) }
  } catch { res.statusCode=404; res.end() }
})
await new Promise(r=>server.listen(port,'127.0.0.1',r))
const browser=await chromium.launch({channel:'msedge',headless:true})
try {
  const page=await browser.newPage({viewport:{width:1440,height:960}})
  page.setDefaultTimeout(5000)
  const errors=[]; page.on('pageerror',e=>{errors.push(e.message);console.log('PAGEERROR',e.message)})
  await page.addInitScript(state=>{
    const noop=()=>()=>{}
    window.desktop={getState:async()=>JSON.parse(localStorage.getItem('pulse-preview')),saveState:async s=>localStorage.setItem('pulse-preview',JSON.stringify(s)),onCommand:noop,onVkUpdate:noop,onCloseRequest:noop,onImportProgress:noop,onAppNotice:noop,onPlayback:noop,getVkStatus:async()=>({state:'disconnected'}),soundCloudStatus:async()=>({configured:false}),serviceImportStatus:async()=>({spotify:{},yandex:{},soundcloud:{}}),getEqualizerPreferences:async()=>({}),getAudioPreferences:async()=>({}),checkSoundCloudConnection:async()=>({configured:false}),artistMusic:async()=>({tracks:[]}),getTrackLyrics:async()=>({text:''})}
    if(!localStorage.getItem('pulse-preview'))localStorage.setItem('pulse-preview',JSON.stringify(state))
  },state)
  await page.goto(`http://127.0.0.1:${port}`); await page.locator('.sidebar').waitFor()
  console.log('READY');await page.evaluate(()=>{window.addEventListener('pulse-dial-session',()=>console.log('SESSION'));window.addEventListener('pulse-dial-input',()=>console.log('PREVIEW'));const orig=Storage.prototype.setItem;let count=0;Storage.prototype.setItem=function(k,v){if(k.includes('dial'))console.log('DIALSTORAGE',k,v);return orig.call(this,k,v)};const s=window.desktop.saveState;window.desktop.saveState=async v=>{console.log('PERSIST',JSON.stringify(v).slice(0,160));return s(v)}});page.on('console',m=>console.log('CONSOLE',m.text()))
  const gotoMix=async()=>{await page.locator('.main-nav .nav-item').filter({hasText:/^Миксы$/}).click();await page.locator('.pulse-dial').waitFor();await page.waitForTimeout(220)}
  const dial=()=>page.locator('.dial-slider input'), saved=()=>page.evaluate(()=>JSON.parse(localStorage.getItem('pulse.dial.v1')||'null'))
  await gotoMix();const inputs=dial();await inputs.nth(1).focus({preventScroll:true});
  for(let i=0;i<4;i++)await page.keyboard.press('ArrowLeft');await page.waitForTimeout(260)
  console.log('KEYBOARD',await saved(),await inputs.evaluateAll(es=>es.map(e=>e.value)))
  assert.deepEqual(await saved(),{energy:.58,dark:.34,novelty:.35})
  assert.deepEqual(await inputs.evaluateAll(es=>es.map(e=>Number(e.value))),[.58,.34,.35])
  await page.locator('.dial-shuffle').click();await page.waitForTimeout(450)
  const random=await saved(); await inputs.nth(1).focus({preventScroll:true});await page.keyboard.press('ArrowLeft');await page.waitForTimeout(200)
  const afterRandom=await saved();assert.deepEqual(afterRandom,{...random,dark:Number((random.dark-.01).toFixed(2))});assert.deepEqual(await inputs.evaluateAll(es=>es.map(e=>Number(e.value))),Object.values(afterRandom))
  const stage=page.locator('.dial-hits');
  for(const [x,y] of [[-1,0],[-.75,-.5],[-.5,-.75],[0,-1],[1,0]]){
    const b=await stage.boundingBox(),r=b.width*.405
    await page.mouse.move(b.x+b.width/2+r*x,b.y+b.height/2+r*y);await page.mouse.down();await page.mouse.move(b.x+b.width/2+r*.95*x,b.y+b.height/2+r*.95*y,{steps:3});await page.mouse.up();await page.waitForTimeout(160)
    console.log('DIAL',x,y,await saved(),await inputs.evaluateAll(es=>es.map(e=>e.value)))
  }
  const ratio=await page.evaluate(()=>{const e=document.querySelector('.dial-slider input');const r=e.getBoundingClientRect(),p=r.left+r.width*.65;return {x:p,y:r.y+r.height/2}})
  await page.mouse.move(ratio.x,ratio.y);await page.mouse.down();await page.mouse.move(ratio.x-70,ratio.y,{steps:5});await page.keyboard.press('Escape');await page.mouse.up();await page.waitForTimeout(160)
  console.log('RANGE',await inputs.nth(0).inputValue(),await saved())
  await page.locator('.volume-button').click();await page.waitForTimeout(400);
  const vol=page.locator('.volume-slider input'),box=await vol.boundingBox();console.log('VOLUME_BOX',box)
  await page.mouse.move(box.x+box.width*.65,box.y+box.height/2);await page.mouse.down();await page.mouse.move(box.x+box.width*.15,box.y+box.height/2,{steps:10});await page.mouse.up();await page.waitForTimeout(180);console.log('VOLUME',await vol.inputValue(),await page.evaluate(()=>JSON.parse(localStorage.getItem('pulse-preview')).settings.volume))
  await page.reload();await page.locator('.sidebar').waitFor();await gotoMix();console.log('RELOAD',await inputs.evaluateAll(es=>es.map(e=>e.value)),await saved())
  assert.deepEqual(errors,[])
} finally {await browser.close();server.close()}


// Built UI + isolated fixtures. Inspect the real selectors in each theme.
import { chromium } from 'playwright'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { readFile, mkdir } from 'node:fs/promises'
import { extname, resolve, sep } from 'node:path'
const server=createServer(async(req,res)=>{const path=resolve('dist',decodeURIComponent(req.url.split('?')[0]).replace(/^\/+/,'')||'index.html');if(!path.startsWith(resolve('dist')+sep)){res.statusCode=403;res.end();return}try{const data=await readFile(path);res.setHeader('Content-Type',extname(path)==='.js'?'text/javascript':extname(path)==='.css'?'text/css':extname(path)==='.html'?'text/html':extname(path)==='.ttf'?'font/ttf':'application/octet-stream');res.end(data)}catch{res.statusCode=404;res.end()}})
await new Promise(r=>server.listen(5250,'127.0.0.1',r))
const browser=await chromium.launch({channel:'msedge',headless:true});await mkdir('qa/mix-header',{recursive:true})
try{
 // Only ids from THEME_PALETTES in src/themes.ts: an unknown id silently falls back to graphite.
 for(const [width,height,palette] of [[1440,1000,'glass'],[1440,1000,'midnight'],[1440,1000,'porcelain'],[1440,1000,'y2k'],[1440,1000,'retro'],[960,880,'glass'],[960,880,'porcelain'],[960,880,'y2k']]){
  const page=await browser.newPage({viewport:{width,height}});const errors=[];page.on('pageerror',e=>errors.push(e.message))
  await page.addInitScript(({palette})=>{const settings={theme:'dark',palette,accent:'#bdff62',volume:.7,preferSoundCloud:true,visualizerEnabled:false,reducedMotion:false,autoSkip:true,autoplay:false,closeToTray:false,shuffle:false,repeat:'off',style:'minimal',textScale:1,density:'comfortable',networkBypass:false}; const state={version:1,tracks:[],playlists:[],history:[],queue:[],currentTrackId:null,position:0,settings}; const noop=()=>()=>{};window.desktop=new Proxy({getState:async()=>state,onCommand:noop,getVkStatus:async()=>({state:'disconnected'}),soundCloudStatus:async()=>({configured:false,connected:false}),serviceImportStatus:async()=>({}),searchVk:async()=>[],searchSoundCloudTracks:async()=>({items:[]}),getEqualizerPreferences:async()=>({}),getAudioPreferences:async()=>({})},{get:(target,name)=>name in target?target[name]:name==='then'?undefined:async()=>null})},{palette})
  await page.goto('http://127.0.0.1:5250/');await page.locator('.sidebar').waitFor();await page.locator('.main-nav .nav-item').filter({hasText:/^Миксы$/}).click();await page.locator('.mix-modes').waitFor();await page.waitForTimeout(320)
  const data=await page.evaluate(()=>({theme:document.documentElement.dataset.palette,modes:[...document.querySelectorAll('.mix-modes button')].map(b=>({box:b.getBoundingClientRect().toJSON(),style:getComputedStyle(b).backgroundImage, color:getComputedStyle(b).color,labels:[...b.children].map(e=>({tag:e.tagName,text:e.textContent,box:e.getBoundingClientRect().toJSON(),lineHeight:getComputedStyle(e).lineHeight}))})), filters:[...document.querySelectorAll('.mix-taste-filters button')].map(e=>({label:e.textContent,bg:getComputedStyle(e).backgroundColor,color:getComputedStyle(e).color,pressed:e.getAttribute('aria-pressed')})),overflow:document.documentElement.scrollWidth>innerWidth,dial:[...document.querySelectorAll('.dial-slider-top, .dial-slider-hint')].map(row=>{const kids=[...row.children].map(e=>e.getBoundingClientRect());return {row:row.className,gap:kids.length===2?Math.round((kids[1].left-kids[0].right)*10)/10:null,overlap:kids.length===2&&kids[0].right>kids[1].left}})}))
  assert.equal(data.theme,palette,`palette ${palette} did not apply (got ${data.theme})`)
  assert.deepEqual(errors,[],`page errors in ${palette} ${width}`)
  assert.equal(data.overflow,false,`horizontal overflow in ${palette} ${width}`)
  assert.ok(data.dial.every(row=>!row.overlap&&row.gap>=8),`PulseDial labels overlap or stick in ${palette} ${width}: ${JSON.stringify(data.dial)}`)
  console.log(JSON.stringify({width,height,palette:data.theme,modes:data.modes.map(b=>({box:b.box,style:b.style,color:b.color,labels:b.labels.map(l=>({text:l.text,box:l.box}))})),filters:data.filters,overflow:data.overflow,dial:data.dial,errors}));await page.screenshot({path:`qa/mix-header/${palette}-${width}.png`});await page.close()
 }
}finally{await browser.close();server.close()}

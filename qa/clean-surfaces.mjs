import { chromium } from 'playwright'; import assert from 'node:assert/strict';
const browser=await chromium.launch({channel:'msedge',headless:true}); const page=await browser.newPage({viewport:{width:1440,height:900}});
const state={version:1,tracks:Array.from({length:10},(_,i)=>({id:`qa-${i}`,title:`Проверка ${i}`,artist:'Pulse',album:'',duration:180,source:'local',addedAt:Date.now(),available:true,url:'data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YQAAAAA='})),playlists:[],queue:[],history:[],currentTrackId:'qa-0',position:0,settings:{theme:'dark',palette:'graphite',accent:'#bdff62',style:'minimal',density:'comfortable',textScale:1,reducedMotion:false,volume:.54,repeat:'off',shuffle:false,closeToTray:false,autoplay:false,autoSkip:true,visualizerEnabled:true,equalizer:{enabled:false,preamp:0,bands:[0,0,0,0,0,0,0,0,0,0]}}};
await page.addInitScript(v=>localStorage.setItem('pulse-preview',JSON.stringify(v)),state); await page.goto('http://127.0.0.1:5193'); await page.locator('.track-row').nth(1).waitFor();
for(const palette of ['graphite','glass','y2k','aurora','contrast']) {
 await page.evaluate(p=>document.documentElement.setAttribute('data-palette',p),palette); await page.waitForTimeout(260);
 const ring=await page.locator('.brand .app-logo').evaluate(el=>getComputedStyle(el).boxShadow); assert(!ring.includes('inset'),ring);
 const cover=page.locator('.track-row .artwork-container'); await page.locator('.track-row').nth(2).hover(); await page.waitForTimeout(270);
 for(const c of await cover.evaluateAll(es=>es.map(el=>getComputedStyle(el).boxShadow))) assert(!/^rgb[a]?\(.*?\) 0px 0px 0px [1-3]px/.test(c),`${palette}: ${c}`);
}
await page.evaluate(()=>document.documentElement.setAttribute('data-palette','graphite')); await page.waitForTimeout(360); await page.screenshot({path:'qa/immersion-visual/clean-surfaces-1440.png'});
const sources = await page.locator('.track-row').evaluateAll(rows=>rows.map(row=>({source:row.dataset.source,icons:row.querySelectorAll('.track-source > svg').length,markers:getComputedStyle(row.querySelector('.track-source'),'::before').content})));
assert.equal(sources.length,10); assert(sources.every(x=>x.icons===1 && (x.markers==='none'||x.markers==='normal')));
await page.locator('.track-row').nth(1).screenshot({path:'qa/immersion-visual/source-glyph.png'});
await page.getByRole('button',{name:'Настройки',exact:true}).click(); await page.locator('.settings-nav button').filter({hasText:'Оформление'}).click();
for (const el of await page.locator('.style-preview').all()) assert.equal(await el.evaluate(node=>getComputedStyle(node).borderTopWidth),'0px');
await page.locator('.settings-nav button').filter({hasText:'Темы'}).click(); await page.locator('.theme-option.selected').hover();
assert.equal(await page.locator('.theme-option.selected').evaluate(node=>getComputedStyle(node).boxShadow.includes('0px 0px 0px 1px')),false);
await page.locator('#global-search').focus(); await page.keyboard.press('Tab'); const focus=await page.locator('#global-search').evaluate(node=>getComputedStyle(node.closest('.topbar-search')).outlineWidth); assert(parseFloat(focus)>=2);
assert.deepEqual(await page.locator('.app-shell').evaluate(el=>[...el.querySelectorAll('*')].flatMap(n=>[n,...n.childNodes]).filter(n=>n.nodeType===3 && (n.textContent||'').includes('·')).length),0);
console.log('PASS clean surfaces, source glyphs and type, no bullet separators'); await browser.close();

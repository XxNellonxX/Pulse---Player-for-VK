import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { extname, resolve, sep } from 'node:path'
import { chromium } from 'playwright'

// Render the real Windows/macOS shared frontend. Native calls and account data are local fixtures.
const dist = resolve('dist')
const audio = 'data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YQAAAAA='
const shell = {version:1,tracks:[],playlists:[],queue:[],history:[],currentTrackId:null,position:0,settings:{theme:'dark',palette:'graphite',accent:'#bdff62',style:'minimal',density:'comfortable',textScale:1,reducedMotion:true,visualizerEnabled:false,volume:.7,repeat:'off',shuffle:false,closeToTray:false,autoplay:false,autoSkip:true}}
const browser = await chromium.launch({channel:'msedge',headless:true})
const gallery = process.env.PULSE_ACCOUNT_SCREENSHOT
try {
  const page = await browser.newPage({viewport:{width:1280,height:840}})
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  await page.route('https://**/*', route => route.abort())
  await page.route('http://**/*', async route => {
    const request = route.request()
    const url = new URL(request.url())
    if (url.origin !== 'http://127.0.0.1:5198') return route.abort()
    const file = resolve(dist, '.' + (decodeURIComponent(url.pathname) === '/' ? '/index.html' : decodeURIComponent(url.pathname)))
    try {await readFile(file)} catch {console.log('missing',url.pathname,file);return route.fulfill({status:404})}
    if (!file.startsWith(dist+sep)) return route.fulfill({status:404})
    const type=extname(file)
    if(!['.js','.css','.html','.svg','.ttf','.woff2'].includes(type)) return route.fulfill({status:404})
    const body=await readFile(file)
    return route.fulfill({status:200,body,contentType:type==='.js'?'text/javascript':type==='.css'?'text/css':type==='.html'?'text/html':type==='.svg'?'image/svg+xml':'application/octet-stream'})
  })
  await page.exposeFunction('qaStatus', () => ({...(page._accountStatus || {state:'disconnected',capabilities:[]})}))
  await page.exposeFunction('qaConnect', async () => {(page._connections = (page._connections || 0)+1); return {status:{state:'not-configured',capabilities:[],message:''},tracks:[],playlists:[],complete:false}})
  await page.exposeFunction('qaSave', s => { page._saved=s })
  await page.addInitScript(initial => {
    document.addEventListener('error', event => { const el = event.target; if (el instanceof HTMLScriptElement) document.documentElement.dataset.qa = el.src }, true)
    localStorage.setItem('pulse-preview', JSON.stringify(initial))
    const event = () => () => {}
    window.desktop = {
      getState: async () => JSON.parse(localStorage.getItem('pulse-preview')),
      saveState: async s => window.qaSave(s),
      getVkStatus: () => window.qaStatus(), connectVk: () => window.qaConnect(),
      onCommand: event, onVkUpdate: event, onCloseRequest: event, onPlayback: event,
      getEqualizerPreferences: async () => initial,
    }
  }, shell)
  page.setDefaultTimeout(5000)
  await page.goto('http://127.0.0.1:5198/',{waitUntil:'domcontentloaded'})
  const footer = page.locator('.sidebar-account')
  const trigger = page.locator('.account-shortcut')
  await footer.waitFor()
  const setAccount = async state => { page._accountStatus = state; await page.reload(); await trigger.waitFor() }
  const cap = [{id:'library',status:'verified'}]
  await setAccount({state:'connected',capabilities:cap,user:{id:527739811,name:'VK 527739811'}})
  assert.equal(await trigger.innerText(), 'Аккаунт VK')
  assert.equal(await trigger.getAttribute('aria-label'),'Аккаунт VK, открыть настройки')
  assert.equal(await page.locator('.sidebar-account').innerText(),'Настройки\nАккаунт VK')
  assert(!(await footer.innerText()).includes('527739811'), 'numeric identifier stays out of the sidebar')
  assert.equal(await page.locator('.sidebar-account').evaluate(el => getComputedStyle(el).borderTopWidth),'1px','only the sidebar divider, no nested card')
  assert.equal(await page.locator('.sidebar-account .account-prism').count(),1,'connected account marker is shown')
  assert.equal(await trigger.evaluate(el => el.getBoundingClientRect().height), 38,'matches the settings row')
  if(gallery)await page.screenshot({path:gallery})
  await trigger.click()
  await page.locator('.settings-nav button.active').filter({hasText:'Аккаунт VK'}).waitFor()
  await page.locator('.settings-content .settings-section-heading h2').first().click()
  await page.locator('.settings-nav button').filter({hasText:'Оформление'}).click()
  await trigger.click()
  await page.locator('.settings-nav button.active').filter({hasText:'Аккаунт VK'}).waitFor()
  assert.equal(page._connections || 0,0)
  await setAccount({state:'disconnected',capabilities:cap})
  assert.equal(await trigger.innerText(), 'Войти в VK')
  assert.equal((await trigger.getAttribute('class') || '').split(' ').includes('connected'), false,'disconnected shortcut is not marked connected')
  await trigger.focus(); await page.keyboard.press('Enter')
  assert.equal(page._connections ,1,'native VK sign in is invoked')
  await page.exposeFunction('qaHoldConnect', () => new Promise(() => {}))
  await page.addInitScript(() => {window.desktop.connectVk = () => window.qaHoldConnect()})
  await setAccount({state:'disconnected',capabilities:cap})
  await trigger.click()
  assert.equal(await trigger.getAttribute('aria-busy'),'true')
  assert.equal(await trigger.isDisabled(),true)
  await setAccount({state:'error',capabilities:cap,message:'Не удалось войти'})
  assert.equal(await trigger.innerText(), 'Войти в VK')
  assert.deepEqual(errors,[])
  console.log('PASS: compact account row; connected / error / pending / login; no ID; settings shortcut; no nested card')
} finally { await browser.close() }



// Evaluate a JavaScript expression inside the debuggable Android WebView.
// Requires: adb forward tcp:9223 localabstract:webview_devtools_remote_<pid>
// Usage: node qa/android-cdp-eval.mjs [--target=<url substring>] <expression>
// Without --target the player page (tauri.localhost) is preferred.
const args = process.argv.slice(2)
let wanted = 'tauri.localhost'
if (args[0]?.startsWith('--target=')) { wanted = args.shift().slice('--target='.length) }
const expression = args.join(' ')
if (!expression) throw new Error('Pass a JavaScript expression to evaluate.')

const targets = await (await fetch('http://127.0.0.1:9223/json')).json()
const pages = targets.filter(item => item.type === 'page')
const target = pages.find(item => item.url.includes(wanted)) || (wanted === 'any' ? pages[0] : undefined)
if (!target) throw new Error('No Android WebView target for ' + wanted + '. Pages: ' + pages.map(item => item.url).join(', '))

const socket = new WebSocket(target.webSocketDebuggerUrl)
const result = await new Promise((resolve, reject) => {
  const timer = setTimeout(() => reject(new Error('CDP evaluation timed out.')), 15000)
  socket.addEventListener('open', () => socket.send(JSON.stringify({
    id: 1, method: 'Runtime.evaluate',
    params: { expression, awaitPromise: true, returnByValue: true, userGesture: true },
  })))
  socket.addEventListener('message', event => {
    const message = JSON.parse(event.data)
    if (message.id !== 1) return
    clearTimeout(timer)
    if (message.error) reject(new Error(message.error.message))
    else if (message.result?.exceptionDetails) {
      const details = message.result.exceptionDetails
      reject(new Error(details.exception?.description || details.text || 'Evaluation failed.'))
    }
    else resolve(message.result?.result?.value)
  })
  socket.addEventListener('error', () => reject(new Error('CDP WebSocket failed.')))
})
socket.close()
console.log(typeof result === 'string' ? result : JSON.stringify(result, null, 2))

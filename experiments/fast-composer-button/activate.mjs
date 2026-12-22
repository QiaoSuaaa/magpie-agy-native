// Load the local prototype into one already-enabled Antigravity desktop Hub.
import { readFileSync } from 'node:fs'
import path from 'node:path'

const mode = process.argv[2] ?? '--load'
const report = mode === '--load' && process.argv[3] === '--report'
if (!['--check', '--load', '--ensure', '--remove'].includes(mode) || process.argv.length > (report ? 4 : 3)) {
  console.error('Usage: node activate.mjs [--check | --load [--report] | --ensure | --remove]')
  process.exit(2)
}

const uuidPath = /^\/devtools\/browser\/[a-f\d-]+$/i
const pagePath = /^\/devtools\/page\/[a-f\d-]+$/i
const hubEntry = /\[AuthBootstrap\] Loading Hub window URL: (http:\/\/127\.0\.0\.1:\d{1,5})\//g

function wsUrl(raw, port, expected) {
  const url = new URL(raw)
  if (url.protocol !== 'ws:' || url.hostname !== '127.0.0.1' || url.port !== String(port)
    || url.username || url.password || url.search || url.hash || !expected.test(url.pathname)) {
    throw new Error('Unexpected bridge address; nothing was loaded.')
  }
  return url
}

async function hubSocket() {
  if (process.platform !== 'win32' || !process.env.APPDATA) throw new Error('This prototype only targets the Windows desktop Hub.')
  const dir = path.join(process.env.APPDATA, 'Antigravity')
  let portFile, log
  try {
    portFile = readFileSync(path.join(dir, 'DevToolsActivePort'), 'utf8')
    log = readFileSync(path.join(dir, 'logs', 'main.log'), 'utf8')
  } catch {
    throw new Error('No existing Antigravity debug bridge or Hub log was found. Nothing was enabled.')
  }
  const [rawPort, browserPath] = portFile.trim().split(/\r?\n/)
  const port = Number(rawPort)
  if (!/^\d{1,5}$/.test(rawPort) || port < 1024 || port > 65535 || !uuidPath.test(browserPath ?? '')) {
    throw new Error('The Antigravity bridge discovery file is invalid.')
  }
  const origin = [...log.matchAll(hubEntry)].at(-1)?.[1]
  if (!origin) throw new Error('The latest desktop Hub could not be identified.')

  const get = async route => {
    const response = await fetch(`http://127.0.0.1:${port}${route}`, { redirect: 'error', signal: AbortSignal.timeout(2500) })
    if (!response.ok) throw new Error('The local debug bridge did not respond successfully.')
    return response.json()
  }
  const version = await get('/json/version')
  const browser = wsUrl(version.webSocketDebuggerUrl, port, uuidPath)
  if (browser.pathname !== browserPath) throw new Error('The bridge does not match the Antigravity discovery file.')
  const pages = await get('/json/list')
  const candidates = Array.isArray(pages) ? pages.filter(page => page?.type === 'page' && URL.canParse(page.url) && new URL(page.url).origin === origin) : []
  if (candidates.length !== 1) throw new Error('Expected exactly one matching desktop Hub window. Nothing was loaded.')
  const page = candidates[0]
  const socket = wsUrl(page.webSocketDebuggerUrl, port, pagePath)
  if (socket.pathname !== `/devtools/page/${page.id}`) throw new Error('The page target does not match its bridge address.')
  return { socket, origin }
}

function evaluate(url, expression) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url)
    const timer = setTimeout(() => finish(new Error('Timed out talking to the local Hub.')), 4000)
    function finish(error, value) {
      clearTimeout(timer)
      ws.close()
      if (error) reject(error)
      else resolve(value)
    }
    ws.addEventListener('open', () => ws.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { expression, returnByValue: true } })), { once: true })
    ws.addEventListener('error', () => finish(new Error('Could not connect to the existing local Hub bridge.')), { once: true })
    ws.addEventListener('close', () => finish(new Error('The local Hub connection closed.')), { once: true })
    ws.addEventListener('message', event => {
      let reply
      try { reply = JSON.parse(event.data) } catch { return }
      if (reply?.id !== 1) return
      if (reply.error || reply.result?.exceptionDetails || reply.result?.result?.type !== 'string') finish(new Error('The Hub rejected prototype evaluation.'))
      else finish(null, reply.result.result.value)
    })
  })
}

try {
  const { socket, origin } = await hubSocket()
  if (mode === '--check') {
    console.log('Found one matching Antigravity desktop Hub. No script was run.')
  } else {
    const code = mode === '--remove' ? 'globalThis.agyWinNativeFastPrototype?.remove?.()' : readFileSync(new URL('./fast-button.js', import.meta.url), 'utf8')
    const guard = mode === '--ensure' ? "if (globalThis.agyWinNativeFastPrototype) return 'already-loaded';" : ''
    const expression = `(() => {\nif (location.origin !== ${JSON.stringify(origin)}) return 'changed';\n${guard}\n${code}\nreturn document.querySelector('[data-testid="win-native-fast-prototype"]') ? 'visible' : globalThis.agyWinNativeFastPrototype ? 'loaded' : 'removed';\n})()`
    const state = await evaluate(socket, expression)
    if (state === 'changed') throw new Error('The Hub navigated before activation. Nothing was loaded.')
    if (state === 'visible') console.log(report ? state : 'Fast prototype loaded; the button is visible next to the current model.')
    else if (state === 'loaded') console.log(report ? state : 'Fast prototype loaded. Select a GPT model with a matching Fast option.')
    else if (state === 'already-loaded' && mode === '--ensure') console.log(state)
    else if (state === 'removed') console.log('Fast prototype is not running in the current Hub.')
    else throw new Error('Unexpected response from the local Hub.')
  }
} catch (error) {
  console.error(`Fast prototype: ${error.message}`)
  process.exitCode = 1
}

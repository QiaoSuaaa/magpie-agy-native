// The endpoint process in a home of its own, with no supervisor: when magpie switches
// the row off (as it does before removing the plugin), the endpoint takes its own
// shell block out, so no block is left behind once the plugin's files are gone.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import net from 'node:net'
import http from 'node:http'
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { blockFor, withBlock } from '../lib/shell.mjs'
import { request } from './request.mjs'
import { tempDir } from './tempdir.mjs'

const DAEMON = fileURLToPath(new URL('../daemon.mjs', import.meta.url))

const freePort = () => new Promise(resolve => {
  const server = net.createServer().listen(0, '127.0.0.1', () => {
    const { port } = server.address()
    server.close(() => resolve(port))
  })
})

async function waitFor(check, ms = 10000) {
  const end = Date.now() + ms
  for (;;) {
    const value = await check()
    if (value) return value
    if (Date.now() > end) throw new Error('timed out')
    await new Promise(r => setTimeout(r, 50))
  }
}

test('switched off with no supervisor left, the endpoint takes its own block out and keeps serving', async t => {
  const home = tempDir('agy-native-daemon-')
  const data = path.join(home, 'data')
  const state = path.join(home, 'agy-native.json')
  fs.mkdirSync(data)
  fs.writeFileSync(state, JSON.stringify({ enabled: true, gatewayUrl: 'http://127.0.0.1:9', gatewayKey: 'k', models: [] }))
  const google = http.createServer((_req, res) => res.end('{"ok":"google"}'))
  await new Promise(resolve => google.listen(0, '127.0.0.1', resolve))
  t.after(() => google.close())
  const port = await freePort()
  const optionsFile = path.join(data, 'options.json')
  const options = { port, upstream: `http://127.0.0.1:${google.address().port}` }
  fs.writeFileSync(optionsFile, JSON.stringify(options))
  const zshrc = path.join(home, '.zshrc')
  const ours = withBlock('# mine\n', blockFor('sh', port))
  fs.writeFileSync(zshrc, ours)
  // another endpoint's block, on another port, is left alone
  const profile = path.join(home, '.profile')
  const theirs = withBlock('# theirs\n', blockFor('sh', port + 1))
  fs.writeFileSync(profile, theirs)

  // os.homedir() reads USERPROFILE on Windows
  const env = {
    PATH: process.env.PATH, HOME: home, USERPROFILE: home, SystemRoot: process.env.SystemRoot,
    AGY_NATIVE_STATE: state, AGY_NATIVE_DATA: data, AGY_NATIVE_CHECK_MS: '100', AGY_NATIVE_WINDOWS_ENV: '0',
  }
  const child = spawn(process.execPath, [DAEMON], { env, stdio: 'ignore' })
  t.after(() => child.kill())
  const health = () => request(`http://127.0.0.1:${port}/__agy-native/health`).then(r => r.json()).catch(() => undefined)
  await waitFor(async () => (await health())?.googleTransport === 'go')

  await new Promise(r => setTimeout(r, 400))
  assert.match(fs.readFileSync(zshrc, 'utf8'), /CLOUD_CODE_URL/, 'the block stays while the row is on')

  fs.writeFileSync(optionsFile, JSON.stringify({ ...options, nativeEnabled: false }))
  await waitFor(async () => (await health())?.connected === false)
  await waitFor(() => fs.readFileSync(zshrc, 'utf8') === '# mine\n')
  const nativeResponse = await request(`http://127.0.0.1:${port}/v1internal:loadCodeAssist`)
  assert.equal(nativeResponse.status, 200)
  assert.deepEqual(await nativeResponse.json(), { ok: 'google' })
  const staleModel = await request(`http://127.0.0.1:${port}/v1internal:streamGenerateContent?alt=sse`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ model: 'magpie-stale', request: { contents: [] } }),
  })
  assert.equal(staleModel.status, 400)
  assert.match((await staleModel.json()).error.message, /switched off in magpie/)

  fs.writeFileSync(optionsFile, JSON.stringify(options))
  assert.equal((await health()).connected, true)
  // Let the daemon observe the enabled state on its periodic cleanup check.
  await new Promise(r => setTimeout(r, 400))
  fs.writeFileSync(zshrc, ours)
  fs.writeFileSync(state, '{}')
  await waitFor(() => fs.readFileSync(zshrc, 'utf8') === '# mine\n')
  assert.equal(fs.readFileSync(profile, 'utf8'), theirs)
  const after = await health()
  assert.equal(after.pid, child.pid, 'it still serves the language servers started before')
  assert.equal(after.connected, false)
  assert.equal(after.googleTransport, 'go', 'the real daemon uses Go, not a test-only module')
  const log = fs.readFileSync(path.join(data, 'daemon.log'), 'utf8')
  assert.match(log, /switched off in magpie: CLOUD_CODE_URL block taken out of .*\.zshrc/)
})

test('switching off native integration drains an active Google stream before retiring', { timeout: 30000 }, async t => {
  const home = tempDir('agy-native-daemon-')
  const data = path.join(home, 'data')
  const state = path.join(home, 'agy-native.json')
  fs.mkdirSync(data)
  fs.writeFileSync(state, JSON.stringify({ enabled: true, gatewayUrl: 'http://127.0.0.1:9', gatewayKey: 'k', models: [] }))
  const first = 'data: {"part":1}\n\n'
  const last = 'data: {"part":2}\n\n'
  let upstreamResponse
  const google = http.createServer((_req, res) => {
    res.writeHead(200, { 'content-type': 'text/event-stream' })
    res.flushHeaders()
    res.write(first)
    upstreamResponse = res
  })
  await new Promise(resolve => google.listen(0, '127.0.0.1', resolve))
  t.after(() => { google.closeAllConnections(); google.close() })

  const port = await freePort()
  const optionsFile = path.join(data, 'options.json')
  const options = { port, upstream: `http://127.0.0.1:${google.address().port}` }
  fs.writeFileSync(optionsFile, JSON.stringify(options))
  const zshrc = path.join(home, '.zshrc')
  fs.writeFileSync(zshrc, withBlock('# mine\n', blockFor('sh', port)))
  const idleMs = 500
  const env = {
    PATH: process.env.PATH, HOME: home, USERPROFILE: home, SystemRoot: process.env.SystemRoot,
    AGY_NATIVE_STATE: state, AGY_NATIVE_DATA: data, AGY_NATIVE_CHECK_MS: '100',
    AGY_NATIVE_IDLE_MS: String(idleMs), AGY_NATIVE_WINDOWS_ENV: '0',
  }
  const child = spawn(process.execPath, [DAEMON], { env, stdio: 'ignore' })
  t.after(() => child.kill())
  let gone = false
  const exited = new Promise(resolve => child.once('exit', code => { gone = true; resolve(code) }))
  const url = `http://127.0.0.1:${port}`
  const health = () => request(`${url}/__agy-native/health`).then(r => r.json()).catch(() => undefined)
  await waitFor(async () => (await health())?.googleTransport === 'go')

  let body = ''
  let receivedFirst = false
  const stream = new Promise((resolve, reject) => {
    const req = http.request(`${url}/v1internal:streamGenerateContent?alt=sse`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
    }, res => {
      res.on('data', chunk => { body += chunk; receivedFirst = body.includes(first) })
      res.on('error', reject)
      res.on('end', () => resolve({ status: res.statusCode, body }))
    })
    req.on('error', reject)
    t.after(() => req.destroy())
    req.end(JSON.stringify({ model: 'gemini-3-flash', request: { contents: [] } }))
  }).catch(error => error)
  await waitFor(() => receivedFirst)
  fs.writeFileSync(optionsFile, JSON.stringify({ ...options, nativeEnabled: false }))
  await waitFor(() => fs.readFileSync(zshrc, 'utf8') === '# mine\n')
  await new Promise(resolve => setTimeout(resolve, idleMs + 500))
  assert.equal(gone, false, 'an open stream prevents idle retirement')
  assert.equal((await health())?.inFlight, 1)

  upstreamResponse.end(last)
  assert.deepEqual(await stream, { status: 200, body: first + last })
  await waitFor(() => gone)
  assert.equal(await exited, 0)
})

test('with magpie gone and nothing using it, the endpoint takes its block out and goes; magpie’s checks or requests keep it', { timeout: 60000 }, async t => {
  const home = tempDir('agy-native-daemon-')
  const data = path.join(home, 'data')
  const state = path.join(home, 'agy-native.json')
  fs.mkdirSync(data)
  // Don't arm the short retirement window until the test host is connected.
  fs.writeFileSync(state, '{}')
  // Leave room for scheduler delays on Windows/Bun. The long request must
  // still outlast both retirement thresholds.
  const idleMs = process.platform === 'win32' && process.versions.bun ? 3000 : 300
  const google = http.createServer((req, res) => setTimeout(() => res.end('{}'), req.url.includes('Generate') ? idleMs + 1200 : 0))
  await new Promise(resolve => google.listen(0, '127.0.0.1', resolve))
  t.after(() => google.close())
  const port = await freePort()
  fs.writeFileSync(path.join(data, 'options.json'), JSON.stringify({ port, upstream: `http://127.0.0.1:${google.address().port}` }))
  const zshrc = path.join(home, '.zshrc')

  const env = {
    PATH: process.env.PATH, HOME: home, USERPROFILE: home, SystemRoot: process.env.SystemRoot, AGY_NATIVE_STATE: state, AGY_NATIVE_DATA: data,
    AGY_NATIVE_CHECK_MS: '100', AGY_NATIVE_GONE_MS: String(idleMs), AGY_NATIVE_RETIRE_MS: String(idleMs), AGY_NATIVE_WINDOWS_ENV: '0',
  }
  const child = spawn(process.execPath, [DAEMON], { env, stdio: 'ignore' })
  t.after(() => child.kill())
  let gone = false
  const exited = new Promise(resolve => child.on('exit', code => resolve((gone = true) && code)))
  const ask = (pathname, headers = {}) => request(`http://127.0.0.1:${port}${pathname}`, { headers }).catch(() => undefined)
  const health = () => ask('/__agy-native/health').then(r => r?.json())
  const supervisorHeaders = { 'x-agy-native-supervisor': '1' }
  // The host is present from the first probe. Keep checking while the helper
  // starts so setup delays don't consume the test's short retirement window.
  await waitFor(async () => {
    const up = await ask('/__agy-native/health', supervisorHeaders).then(r => r?.json())
    if (gone || up?.googleTransport === 'bun-fallback') {
      const log = path.join(data, 'daemon.log')
      throw new Error(`endpoint did not start with the Go transport:\n${fs.existsSync(log) ? fs.readFileSync(log, 'utf8') : '(no daemon log)'}`)
    }
    return up?.googleTransport === 'go'
  })
  fs.writeFileSync(zshrc, withBlock('# mine\n', blockFor('sh', port)))
  fs.writeFileSync(state, JSON.stringify({ enabled: true, gatewayUrl: 'http://127.0.0.1:9', gatewayKey: 'k', models: [] }))
  const keep = async (ms, pathname, headers) => {
    for (const end = Date.now() + ms; Date.now() < end && !gone;) {
      await ask(pathname, headers)
      await new Promise(r => setTimeout(r, 100))
    }
  }

  // magpie's plugin host checks on it
  await keep(idleMs + 700, '/__agy-native/health', { 'x-agy-native-supervisor': '1' })
  assert.equal((await health())?.pid, child.pid, 'magpie’s checks keep it')
  // magpie gone, a language server still using it
  await keep(idleMs + 700, '/v1internal:loadCodeAssist')
  assert.equal((await health())?.pid, child.pid, 'requests keep it')
  // and a request in flight for longer than it waits
  const long = await request(`http://127.0.0.1:${port}/v1internal:streamGenerateContent?alt=sse`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ model: 'gemini-3-flash', request: { contents: [] } }),
  })
  assert.equal(long?.status, 200)
  assert.equal((await health())?.pid, child.pid, 'a request in flight keeps it')
  assert.match(fs.readFileSync(zshrc, 'utf8'), /CLOUD_CODE_URL/)

  // nothing but the shell block's own checks, which don't count
  const watching = keep(idleMs + 2700, '/__agy-native/health')
  const code = await Promise.race([exited, new Promise(r => setTimeout(r, idleMs + 4700, 'still running'))])
  await watching
  assert.equal(code, 0)
  assert.equal(fs.readFileSync(zshrc, 'utf8'), '# mine\n')
  assert.match(fs.readFileSync(path.join(data, 'daemon.log'), 'utf8'), /stopping: magpie gone for \d+ min, and nothing used the endpoint for \d+ min/)
})

// A computer that sleeps stops every process while the clock goes on. SIGSTOP and
// SIGCONT do the same to the endpoint alone (not on Windows, which has no such signals).
test('time asleep counts neither as magpie gone nor as idle: after a wake the endpoint waits for magpie’s next check', { timeout: 30000, skip: process.platform === 'win32' && 'no SIGSTOP on Windows' }, async t => {
  const home = tempDir('agy-native-daemon-')
  const data = path.join(home, 'data')
  const state = path.join(home, 'agy-native.json')
  fs.mkdirSync(data)
  fs.writeFileSync(state, JSON.stringify({ enabled: true, gatewayUrl: 'http://127.0.0.1:9', gatewayKey: 'k', models: [] }))
  const port = await freePort()
  fs.writeFileSync(path.join(data, 'options.json'), JSON.stringify({ port, upstream: 'http://127.0.0.1:9' }))
  const zshrc = path.join(home, '.zshrc')
  fs.writeFileSync(zshrc, withBlock('# mine\n', blockFor('sh', port)))

  const env = {
    PATH: process.env.PATH, HOME: home, USERPROFILE: home, AGY_NATIVE_STATE: state, AGY_NATIVE_DATA: data,
    AGY_NATIVE_CHECK_MS: '100', AGY_NATIVE_GONE_MS: '300', AGY_NATIVE_RETIRE_MS: '300', AGY_NATIVE_SLEEP_MS: '400',
  }
  const child = spawn(process.execPath, [DAEMON], { env, stdio: 'ignore' })
  t.after(() => {
    child.kill('SIGCONT')
    child.kill()
  })
  let gone = false
  const exited = new Promise(resolve => child.on('exit', code => resolve((gone = true) && code)))
  const ask = (pathname, headers = {}) => request(`http://127.0.0.1:${port}${pathname}`, { headers }).catch(() => undefined)
  const health = () => ask('/__agy-native/health').then(r => r?.json())
  const magpieChecks = async ms => {
    for (const end = Date.now() + ms; Date.now() < end && !gone;) {
      await ask('/__agy-native/health', { 'x-agy-native-supervisor': '1' })
      await new Promise(r => setTimeout(r, 100))
    }
  }
  await waitFor(health)
  await magpieChecks(500)

  // asleep for longer than magpie may be gone and the endpoint idle
  child.kill('SIGSTOP')
  await new Promise(r => setTimeout(r, 1500))
  child.kill('SIGCONT')
  await magpieChecks(1000)
  assert.equal(gone, false, 'still there after the wake')
  assert.equal((await health())?.pid, child.pid)
  assert.match(fs.readFileSync(zshrc, 'utf8'), /CLOUD_CODE_URL/, 'its block stays')
  const log = () => fs.readFileSync(path.join(data, 'daemon.log'), 'utf8')
  assert.match(log(), /the computer slept for about \d+ min: that time counts neither as magpie gone nor as idle/)
  assert.doesNotMatch(log(), /stopping/)

  // magpie really gone after the wake: it goes as before
  const code = await Promise.race([exited, new Promise(r => setTimeout(r, 5000, 'still running'))])
  assert.equal(code, 0)
  assert.equal(fs.readFileSync(zshrc, 'utf8'), '# mine\n')
  assert.match(log(), /stopping: magpie gone for \d+ min, and nothing used the endpoint for \d+ min/)
})

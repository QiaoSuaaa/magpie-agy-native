// The supervisor in a home of its own: it starts the real daemon and writes the
// shell block while the row is on, and takes the block out when it goes off.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import net from 'node:net'
import { startSupervisor, compareVersions } from '../lib/supervisor.mjs'
import { request } from './request.mjs'

test('compareVersions orders plugin versions', () => {
  assert.equal(compareVersions('0.1.1', '0.1.0'), 1)
  assert.equal(compareVersions('0.1.0', '0.1.10'), -1)
  assert.equal(compareVersions('0.2.0', '0.2.0'), 0)
  assert.equal(compareVersions('1.0.0', '0.9.9'), 1)
})

const freePort = () => new Promise(resolve => {
  const server = net.createServer().listen(0, '127.0.0.1', () => {
    const { port } = server.address()
    server.close(() => resolve(port))
  })
})

async function waitFor(check, ms = 8000) {
  const end = Date.now() + ms
  for (;;) {
    const value = await check()
    if (value) return value
    if (Date.now() > end) throw new Error('timed out')
    await new Promise(r => setTimeout(r, 100))
  }
}

const health = port => request(`http://127.0.0.1:${port}/__agy-native/health`).then(r => r.json()).catch(() => undefined)

test('the row switched on starts the endpoint and the block; switched off takes the block out', async t => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-native-home-'))
  const zshrc = path.join(home, '.zshrc')
  fs.writeFileSync(zshrc, '# mine\n')
  const state = path.join(home, '.config', 'magpie', 'agy-native.json')
  const data = path.join(home, '.config', 'magpie', 'agy-native')
  fs.mkdirSync(path.dirname(state), { recursive: true })
  fs.writeFileSync(state, JSON.stringify({ enabled: true, gatewayUrl: 'http://127.0.0.1:9', gatewayKey: 'k', models: [{ id: 'a/b', name: 'B' }] }))
  const port = await freePort()
  const env = { PATH: process.env.PATH, HOME: home, USERPROFILE: home, AGY_NATIVE_STATE: state, AGY_NATIVE_DATA: data, AGY_NATIVE_WINDOWS_ENV: '0' }
  const logs = []
  const supervisor = startSupervisor({
    // "all" by name: the block is what this test is about, and not the default
    // (optionsOf leaves shell profiles alone unless asked). Run as darwin since
    // Windows intentionally disables shell-profile injection for agy CLI.
    options: { port, upstream: 'http://127.0.0.1:9', shell: 'all' }, env, home, platform: 'darwin', loginShell: '/bin/zsh',
    execPath: process.execPath, checkEvery: 200, log: (level, message) => logs.push(`${level} ${message}`),
  })
  t.after(() => {
    supervisor.stop()
    try {
      process.kill(Number(fs.readFileSync(path.join(data, 'daemon.pid'), 'utf8')))
    } catch {}
  })

  const up = await waitFor(() => health(port))
  assert.equal(up.connected, true)
  assert.equal(up.models, 1)
  await waitFor(() => fs.readFileSync(zshrc, 'utf8').includes(`export CLOUD_CODE_URL=http://127.0.0.1:${port}`))
  assert.ok(fs.existsSync(path.join(data, 'backups', 'zshrc.' + path.basename(home) + '.before-agy-native')))

  fs.writeFileSync(state, '{}')
  await supervisor.ensure()
  await waitFor(() => fs.readFileSync(zshrc, 'utf8') === '# mine\n')
  assert.equal((await health(port)).connected, false, 'the endpoint stays up for language servers started before')

  // a second supervisor (another plugin host) finds the endpoint there and starts no other
  const token = fs.readFileSync(path.join(data, 'control.token'), 'utf8').trim()
  const bye = await request(`http://127.0.0.1:${port}/__agy-native/exit`, { method: 'POST', headers: { 'x-agy-native-token': token } })
  assert.equal(bye.status, 204)
  await waitFor(async () => !(await health(port)))
  assert.ok(logs.some(line => line.includes('started the magpie-agy-native endpoint')), logs.join('\n'))
})

test('options changed: the endpoint hands over to a new one instead of being stopped', async t => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-native-home-'))
  const state = path.join(home, '.config', 'magpie', 'agy-native.json')
  const data = path.join(home, '.config', 'magpie', 'agy-native')
  fs.mkdirSync(path.dirname(state), { recursive: true })
  fs.writeFileSync(state, JSON.stringify({ enabled: true, gatewayUrl: 'http://127.0.0.1:9', gatewayKey: 'k', models: [] }))
  const port = await freePort()
  const env = { PATH: process.env.PATH, HOME: home, USERPROFILE: home, AGY_NATIVE_STATE: state, AGY_NATIVE_DATA: data, AGY_NATIVE_WINDOWS_ENV: '0' }
  const logs = []
  const start = options => startSupervisor({
    options, env, home, loginShell: '/bin/zsh', execPath: process.execPath, checkEvery: 200,
    log: (level, message) => logs.push(`${level} ${message}`),
  })
  let supervisor = start({ port, upstream: 'http://127.0.0.1:9', shell: 'off' })
  t.after(() => {
    supervisor.stop()
    try {
      process.kill(Number(fs.readFileSync(path.join(data, 'daemon.pid'), 'utf8')))
    } catch {}
  })
  const first = await waitFor(() => health(port))
  supervisor.stop()

  // the plugin host comes back with other options
  supervisor = start({ port, upstream: 'http://127.0.0.1:9', shell: 'off', maxEntries: 50 })
  const next = await waitFor(async () => {
    const now = await health(port)
    return now && now.pid !== first.pid && now
  }, 15000)
  assert.match(next.optionsKey, /"maxEntries":50/)
  assert.ok(logs.some(line => line.includes('updating the endpoint') && line.includes('options changed')), logs.join('\n'))
  assert.ok(!logs.some(line => line.includes('restarting the endpoint')), logs.join('\n'))
})

// The default: a shell profile is not written unless "shell" asks for it, so agy
// in a terminal, which takes the environment of the shell it is started from,
// goes on to Google as before. The endpoint runs all the same, for what reaches
// it another way (CLOUD_CODE_URL set by hand, or by a launcher).
test('by default no shell profile is written, and agy is left alone', async t => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-native-home-'))
  const zshrc = path.join(home, '.zshrc')
  fs.writeFileSync(zshrc, '# mine\n')
  const state = path.join(home, '.config', 'magpie', 'agy-native.json')
  const data = path.join(home, '.config', 'magpie', 'agy-native')
  fs.mkdirSync(path.dirname(state), { recursive: true })
  fs.writeFileSync(state, JSON.stringify({ enabled: true, gatewayUrl: 'http://127.0.0.1:9', gatewayKey: 'k', models: [{ id: 'a/b', name: 'B' }] }))
  const port = await freePort()
  const env = { PATH: process.env.PATH, HOME: home, USERPROFILE: home, AGY_NATIVE_STATE: state, AGY_NATIVE_DATA: data, AGY_NATIVE_WINDOWS_ENV: '0' }
  const logs = []
  const supervisor = startSupervisor({
    options: { port, upstream: 'http://127.0.0.1:9' }, env, home, loginShell: '/bin/zsh',
    execPath: process.execPath, checkEvery: 200, log: (level, message) => logs.push(`${level} ${message}`),
  })
  t.after(() => {
    supervisor.stop()
    try {
      process.kill(Number(fs.readFileSync(path.join(data, 'daemon.pid'), 'utf8')))
    } catch {}
  })

  const up = await waitFor(() => health(port))
  assert.equal(up.connected, true, 'the endpoint runs all the same')
  assert.match(up.optionsKey, /"shell":"off"/)
  // long enough for a check to have found the row on, and for one more
  await new Promise(r => setTimeout(r, 900))
  assert.equal(fs.readFileSync(zshrc, 'utf8'), '# mine\n', 'the profile that is there is not touched')
  for (const name of ['.bash_profile', '.bash_login', '.profile', '.bashrc']) {
    assert.equal(fs.existsSync(path.join(home, name)), false, `${name} is not made`)
  }
  assert.ok(!fs.existsSync(path.join(data, 'backups')), 'nothing is backed up, as nothing is changed')
  assert.ok(!logs.some(line => line.includes('CLOUD_CODE_URL block written')), logs.join('\n'))
})

test('on Windows, shell profile injection for agy CLI is disabled even if shell is set to all', async t => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-native-home-'))
  const bashProfile = path.join(home, '.bash_profile')
  fs.writeFileSync(bashProfile, '# mine\n')
  const state = path.join(home, '.config', 'magpie', 'agy-native.json')
  const data = path.join(home, '.config', 'magpie', 'agy-native')
  fs.mkdirSync(path.dirname(state), { recursive: true })
  fs.writeFileSync(state, JSON.stringify({ enabled: true, gatewayUrl: 'http://127.0.0.1:9', gatewayKey: 'k', models: [{ id: 'a/b', name: 'B' }] }))
  const port = await freePort()
  const env = { PATH: process.env.PATH, HOME: home, USERPROFILE: home, AGY_NATIVE_STATE: state, AGY_NATIVE_DATA: data, AGY_NATIVE_WINDOWS_ENV: '0' }
  const logs = []
  const supervisor = startSupervisor({
    options: { port, upstream: 'http://127.0.0.1:9', shell: 'all' }, env, home, platform: 'win32', loginShell: 'E:\\Git\\bin\\bash.exe',
    execPath: process.execPath, checkEvery: 200, log: (level, message) => logs.push(`${level} ${message}`),
  })
  t.after(() => {
    supervisor.stop()
    try {
      process.kill(Number(fs.readFileSync(path.join(data, 'daemon.pid'), 'utf8')))
    } catch {}
  })

  const up = await waitFor(() => health(port))
  assert.equal(up.connected, true)
  await new Promise(r => setTimeout(r, 900))
  assert.equal(fs.readFileSync(bashProfile, 'utf8'), '# mine\n', 'Windows must not inject into shell profiles for agy CLI')
  assert.ok(!fs.existsSync(path.join(data, 'backups')), 'nothing is backed up on Windows')
  assert.ok(!logs.some(line => line.includes('CLOUD_CODE_URL block written')), logs.join('\n'))
})

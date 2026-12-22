// Exercise the bundled installer in isolated homes, without touching a running app.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fastButtonVersions, installReceipt, restoreFastButton, runFastButtonInstall } from '../lib/fast-button-install.mjs'
import { tempDir } from './tempdir.mjs'

const target = home => path.join(home, '.gemini', 'config', 'plugins', 'win-native-fast-button')

test('Fast button installation is opt-in, Windows-only, and does not overwrite', async () => {
  const home = tempDir('agy-fast-install-')
  const dir = path.join(home, 'data')
  fs.mkdirSync(dir)
  const logs = []
  const run = (request, platform = 'win32') => runFastButtonInstall({ request, platform, home, dir, execPath: process.execPath, log: (...entry) => logs.push(entry) })
  await run(undefined)
  await run('action-test-00', 'darwin')
  assert.equal(fs.existsSync(target(home)), false)
  assert.equal(installReceipt(dir), undefined)
  assert.deepEqual(fastButtonVersions(home), { bundled: '0.0.3', installed: undefined })

  await run('action-test-01')
  const installed = path.join(target(home), 'plugin.json')
  assert.equal(JSON.parse(fs.readFileSync(installed)).version, '0.0.3')
  assert.deepEqual(installReceipt(dir), { id: 'action-test-01', state: 'installed', activation: 'manual' })
  await run('action-test-01')
  assert.equal(logs.filter(([, message]) => message.startsWith('Fast button installer')).length, 1, 'the same action is not executed twice')
  const original = fs.readFileSync(installed)
  await run('action-test-02')
  assert.deepEqual(installReceipt(dir), { id: 'action-test-02', state: 'exists' })
  assert.deepEqual(fs.readFileSync(installed), original)
  assert.deepEqual(fastButtonVersions(home), { bundled: '0.0.3', installed: '0.0.3' })
  fs.writeFileSync(installed, JSON.stringify({ ...JSON.parse(original), version: '0.0.2' }))
  assert.deepEqual(fastButtonVersions(home), { bundled: '0.0.3', installed: '0.0.2', upgradeAvailable: true })
  fs.writeFileSync(installed, '{broken')
  assert.deepEqual(fastButtonVersions(home), { bundled: '0.0.3', installed: undefined })
})

test('upgrades and reinstalls with a recoverable copy outside the plugin directory', async () => {
  const home = tempDir('agy-fast-reinstall-')
  const dir = path.join(home, 'data')
  fs.mkdirSync(dir)
  const logs = []
  const run = request => runFastButtonInstall({ request, platform: 'win32', home, dir, execPath: process.execPath, log: (...entry) => logs.push(entry) })
  await run('install-first-01')
  await run('upgrade-current-01')
  assert.equal(installReceipt(dir).state, 'failed')

  const installed = path.join(target(home), 'plugin.json')
  fs.writeFileSync(installed, JSON.stringify({ ...JSON.parse(fs.readFileSync(installed)), version: '0.0.2' }))
  await run('upgrade-older-01')
  assert.equal(installReceipt(dir).state, 'installed')
  assert.equal(fastButtonVersions(home).installed, '0.0.3')

  const button = path.join(target(home), 'fast-button.js')
  fs.writeFileSync(button, 'old local script')
  await run('reinstall-current-01')
  assert.equal(installReceipt(dir).state, 'installed')
  assert.notEqual(fs.readFileSync(button, 'utf8'), 'old local script')

  const config = path.join(home, '.gemini', 'config')
  const backups = fs.readdirSync(config).filter(name => name.startsWith('win-native-fast-button-'))
    .map(name => path.join(config, name, 'previous'))
  assert.equal(backups.length, 2)
  assert.ok(backups.some(dir => JSON.parse(fs.readFileSync(path.join(dir, 'plugin.json'))).version === '0.0.2'))
  assert.ok(backups.some(dir => fs.readFileSync(path.join(dir, 'fast-button.js'), 'utf8') === 'old local script'))
  assert.ok(logs.some(([, message]) => message.includes('Previous installation backed up:')))
})

test('successful install actions run the bundled activator once and report its outcome separately', async () => {
  const home = tempDir('agy-fast-load-')
  const appData = path.join(home, 'AppData')
  for (const [action, stdout, error, activation] of [
    ['install', 'visible\n', null, 'visible'],
    ['upgrade', 'loaded\n', null, 'loaded'],
    ['reinstall', '', new Error('No existing bridge'), 'manual'],
  ]) {
    const calls = []
    const logs = []
    const request = `${action}-load-test`
    const options = { request, platform: 'win32', dir: home, home, appData, execPath: process.execPath,
      log: (...entry) => logs.push(entry), execute: (_exe, args, child, done) => {
        calls.push(args)
        assert.equal(child.env.APPDATA, appData)
        if (calls.length === 1) done(null, 'Installed', '')
        else done(error, stdout, '')
      } }
    await runFastButtonInstall(options)
    await runFastButtonInstall(options)
    assert.equal(calls.length, 2)
    assert.equal(path.basename(calls[0][0]), 'install.mjs')
    assert.deepEqual(calls[0].slice(1), action === 'install' ? [] : [`--${action}`])
    assert.equal(path.basename(calls[1][0]), 'activate.mjs')
    assert.deepEqual(calls[1].slice(1), ['--load', '--report'])
    assert.deepEqual(installReceipt(home), { id: request, state: 'installed', activation })
    if (error) assert.ok(logs.some(([, message]) => message.includes(error.message)))
  }
})

test('window recovery requires both the installed plugin and existing bridge discovery', async () => {
  const home = tempDir('agy-fast-restore-')
  const appData = path.join(home, 'appdata')
  const desktop = path.join(appData, 'Antigravity')
  fs.mkdirSync(desktop, { recursive: true })
  const calls = [], logs = []
  const options = { platform: 'win32', home, appData, execPath: process.execPath, log: (...entry) => logs.push(entry),
    execute: (_exe, args, _env, done) => {
      calls.push(args)
      done(null, calls.length === 1 ? 'already-loaded\n' : 'Fast prototype loaded\n')
    } }
  await restoreFastButton(options)
  const discovery = path.join(desktop, 'DevToolsActivePort')
  fs.writeFileSync(discovery, 'test')
  await restoreFastButton(options)
  assert.equal(calls.length, 0)
  fs.mkdirSync(target(home), { recursive: true })
  fs.writeFileSync(path.join(target(home), 'plugin.json'), JSON.stringify({ name: 'win-native-fast-button', version: '0.0.3' }))
  await restoreFastButton(options)
  await restoreFastButton(options)
  assert.equal(calls.length, 2)
  assert.deepEqual(calls[0].map(value => path.basename(value)), ['activate.mjs', '--ensure'])
  assert.equal(logs.length, 1, 'the already loaded window is left alone')
})

test('installer errors are logged and exposed as a safe failure state', async () => {
  const dir = tempDir('agy-fast-failure-')
  const logs = []
  await runFastButtonInstall({ request: 'action-error-01', platform: 'win32', dir, home: dir, execPath: process.execPath,
    log: (...args) => logs.push(args), execute: (_execPath, _args, _options, cb) => cb({ code: 1 }, '', 'EACCES: cannot write') })
  assert.deepEqual(installReceipt(dir), { id: 'action-error-01', state: 'failed' })
  assert.match(logs[0][1], /EACCES/)
})

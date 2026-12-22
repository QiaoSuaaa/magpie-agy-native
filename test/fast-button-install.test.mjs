// Exercise the bundled installer in isolated homes, without touching a running app.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fastButtonVersions, installReceipt, runFastButtonInstall } from '../lib/fast-button-install.mjs'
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
  assert.deepEqual(installReceipt(dir), { id: 'action-test-01', state: 'installed' })
  await run('action-test-01')
  assert.equal(logs.length, 1, 'the same action is not executed twice')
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

test('installer errors are logged and exposed as a safe failure state', async () => {
  const dir = tempDir('agy-fast-failure-')
  const logs = []
  await runFastButtonInstall({ request: 'action-error-01', platform: 'win32', dir, home: dir, execPath: process.execPath,
    log: (...args) => logs.push(args), execute: (_execPath, _args, _options, cb) => cb({ code: 1 }, '', 'EACCES: cannot write') })
  assert.deepEqual(installReceipt(dir), { id: 'action-error-01', state: 'failed' })
  assert.match(logs[0][1], /EACCES/)
})

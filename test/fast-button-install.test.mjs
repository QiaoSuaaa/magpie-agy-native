// Exercise the bundled installer in isolated homes, without touching a running app.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { installReceipt, runFastButtonInstall } from '../lib/fast-button-install.mjs'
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

  await run('action-test-01')
  const installed = path.join(target(home), 'plugin.json')
  assert.equal(JSON.parse(fs.readFileSync(installed)).version, '0.0.2')
  assert.deepEqual(installReceipt(dir), { id: 'action-test-01', state: 'installed' })
  await run('action-test-01')
  assert.equal(logs.length, 1, 'the same action is not executed twice')
  const original = fs.readFileSync(installed)
  await run('action-test-02')
  assert.deepEqual(installReceipt(dir), { id: 'action-test-02', state: 'exists' })
  assert.deepEqual(fs.readFileSync(installed), original)
})

test('installer errors are logged and exposed as a safe failure state', async () => {
  const dir = tempDir('agy-fast-failure-')
  const logs = []
  await runFastButtonInstall({ request: 'action-error-01', platform: 'win32', dir, home: dir, execPath: process.execPath,
    log: (...args) => logs.push(args), execute: (_execPath, _args, _options, cb) => cb({ code: 1 }, '', 'EACCES: cannot write') })
  assert.deepEqual(installReceipt(dir), { id: 'action-error-01', state: 'failed' })
  assert.match(logs[0][1], /EACCES/)
})

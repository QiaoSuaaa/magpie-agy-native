import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { syncWindowsEnvironment } from '../lib/windows-env.mjs'

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'agy-native-winenv-'))

function memoryStore(initial = undefined) {
  let value = initial
  const calls = []
  return {
    get value() { return value },
    calls,
    async get() {
      calls.push(['get'])
      return value
    },
    async set(next) {
      calls.push(['set', next])
      value = next
    },
    async remove() {
      calls.push(['remove'])
      value = undefined
    },
  }
}

test('syncWindowsEnvironment does nothing off Windows or when AGY_NATIVE_WINDOWS_ENV=0', async () => {
  const dir = tmp()
  const store = memoryStore()
  assert.equal(await syncWindowsEnvironment({ enabled: true, port: 47390, dir, platform: 'darwin', env: {}, store }), null)
  assert.equal(await syncWindowsEnvironment({ enabled: true, port: 47390, dir, platform: 'win32', env: { AGY_NATIVE_WINDOWS_ENV: '0' }, store }), null)
  assert.deepEqual(store.calls, [])
})

test('syncWindowsEnvironment sets CLOUD_CODE_URL when enabled, is idempotent, and removes it when disabled', async () => {
  const dir = tmp()
  const store = memoryStore(undefined)

  const onMsg = await syncWindowsEnvironment({ enabled: true, port: 47390, dir, platform: 'win32', env: {}, store })
  assert.match(onMsg, /http:\/\/127\.0\.0\.1:47390/)
  assert.equal(store.value, 'http://127.0.0.1:47390')
  assert.equal(fs.existsSync(path.join(dir, 'windows-env.json')), true)

  // Second call is a no-op: no extra set() call or broadcast
  const again = await syncWindowsEnvironment({ enabled: true, port: 47390, dir, platform: 'win32', env: {}, store })
  assert.equal(again, null)
  assert.equal(store.calls.filter(c => c[0] === 'set').length, 1)

  // Switched off: removes the variable and deletes the state record
  const offMsg = await syncWindowsEnvironment({ enabled: false, port: 47390, dir, platform: 'win32', env: {}, store })
  assert.match(offMsg, /removed/)
  assert.equal(store.value, undefined)
  assert.equal(fs.existsSync(path.join(dir, 'windows-env.json')), false)
})

test('syncWindowsEnvironment preserves a prior value across port changes and restores it when disabled', async () => {
  const dir = tmp()
  const store = memoryStore('http://127.0.0.1:6846')

  await syncWindowsEnvironment({ enabled: true, port: 47390, dir, platform: 'win32', env: {}, store })
  assert.equal(store.value, 'http://127.0.0.1:47390')

  // Port changes while enabled: original backup must not be overwritten with 47390
  const portMsg = await syncWindowsEnvironment({ enabled: true, port: 47395, dir, platform: 'win32', env: {}, store })
  assert.match(portMsg, /http:\/\/127\.0\.0\.1:47395/)
  assert.equal(store.value, 'http://127.0.0.1:47395')

  const offMsg = await syncWindowsEnvironment({ enabled: false, port: 47395, dir, platform: 'win32', env: {}, store })
  assert.match(offMsg, /restored.*6846/)
  assert.equal(store.value, 'http://127.0.0.1:6846')
})

test('syncWindowsEnvironment leaves the variable alone if the user changed it or never enabled the plugin', async () => {
  const dir = tmp()
  const store = memoryStore('http://127.0.0.1:9999')

  // Never written by the plugin: disabling touches nothing
  assert.equal(await syncWindowsEnvironment({ enabled: false, port: 47390, dir, platform: 'win32', env: {}, store }), null)
  assert.equal(store.value, 'http://127.0.0.1:9999')
  assert.deepEqual(store.calls, [])

  // Written by the plugin, then changed by the user to something else
  await syncWindowsEnvironment({ enabled: true, port: 47390, dir, platform: 'win32', env: {}, store })
  await store.set('https://custom.example.com')
  const offMsg = await syncWindowsEnvironment({ enabled: false, port: 47390, dir, platform: 'win32', env: {}, store })
  assert.equal(offMsg, null)
  assert.equal(store.value, 'https://custom.example.com')
  assert.equal(fs.existsSync(path.join(dir, 'windows-env.json')), false)
})

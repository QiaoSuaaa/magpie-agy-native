import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { syncWindowsEnvironment, parseRegQueryOutput, createWindowsEnvStore } from '../lib/windows-env.mjs'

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

  const offMsg = await syncWindowsEnvironment({ enabled: false, port: 47395, dir, platform: 'win32', env: {}, store, isReachable: async () => true })
  assert.match(offMsg, /restored.*6846/)
  assert.equal(store.value, 'http://127.0.0.1:6846')
})

test('syncWindowsEnvironment removes CLOUD_CODE_URL instead of restoring an unreachable local endpoint', async () => {
  const dir = tmp()
  const store = memoryStore('http://127.0.0.1:6846')

  await syncWindowsEnvironment({ enabled: true, port: 47390, dir, platform: 'win32', env: {}, store })
  assert.equal(store.value, 'http://127.0.0.1:47390')

  const offMsg = await syncWindowsEnvironment({ enabled: false, port: 47390, dir, platform: 'win32', env: {}, store, isReachable: async () => false })
  assert.match(offMsg, /removed.*not reachable/)
  assert.equal(store.value, undefined)
  assert.equal(fs.existsSync(path.join(dir, 'windows-env.json')), false)

  // Non-loopback prior URL is restored directly without probing
  const dir2 = tmp()
  const store2 = memoryStore('https://custom.example.com')
  let probed = false
  await syncWindowsEnvironment({ enabled: true, port: 47390, dir: dir2, platform: 'win32', env: {}, store: store2 })
  const offMsg2 = await syncWindowsEnvironment({
    enabled: false,
    port: 47390,
    dir: dir2,
    platform: 'win32',
    env: {},
    store: store2,
    isReachable: async () => { probed = true; return false },
  })
  assert.match(offMsg2, /restored.*custom\.example\.com/)
  assert.equal(store2.value, 'https://custom.example.com')
  assert.equal(probed, false)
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

test('parseRegQueryOutput parses REG_SZ and REG_EXPAND_SZ lines cleanly', () => {
  const sample = '\r\nHKEY_CURRENT_USER\\Environment\r\n    CLOUD_CODE_URL    REG_SZ    http://127.0.0.1:47390\r\n\r\n'
  assert.equal(parseRegQueryOutput(sample), 'http://127.0.0.1:47390')
  assert.equal(parseRegQueryOutput('    CLOUD_CODE_URL    REG_EXPAND_SZ    http://127.0.0.1:6846\n'), 'http://127.0.0.1:6846')
  assert.equal(parseRegQueryOutput('HKEY_CURRENT_USER\\Environment\n'), undefined)
})

test('createWindowsEnvStore uses reg.exe for fast reads and falls back to PowerShell on unexpected errors', async () => {
  const seen = []
  const store = createWindowsEnvStore({
    run: async (cmd, args) => {
      seen.push([cmd, args[0]])
      if (cmd === 'reg.exe') return { stdout: '\r\nHKEY_CURRENT_USER\\Environment\r\n    CLOUD_CODE_URL    REG_SZ    http://127.0.0.1:47390\r\n' }
      return { stdout: '' }
    },
  })
  assert.equal(await store.get(), 'http://127.0.0.1:47390')
  assert.deepEqual(seen, [['reg.exe', 'query']])

  const missingStore = createWindowsEnvStore({
    run: async () => {
      const err = new Error('not found')
      err.code = 1
      throw err
    },
  })
  assert.equal(await missingStore.get(), undefined)

  const fallbackCalls = []
  const fallbackStore = createWindowsEnvStore({
    run: async cmd => {
      fallbackCalls.push(cmd)
      if (cmd === 'reg.exe') {
        const err = new Error('ENOENT')
        err.code = 'ENOENT'
        throw err
      }
      return { stdout: 'http://127.0.0.1:47399' }
    },
  })
  assert.equal(await fallbackStore.get(), 'http://127.0.0.1:47399')
  assert.deepEqual(fallbackCalls, ['reg.exe', 'powershell.exe'])
})

test('createWindowsEnvStore uses reg.exe + fast broadcast for set/remove and falls back to PowerShell on error', async () => {
  const calls = []
  let broadcasts = 0
  const store = createWindowsEnvStore({
    run: async (cmd, args) => {
      calls.push([cmd, ...args])
      return { stdout: '' }
    },
    broadcast: async () => {
      broadcasts++
    },
  })

  await store.set('http://127.0.0.1:47390')
  assert.deepEqual(calls[0], ['reg.exe', 'add', 'HKCU\\Environment', '/v', 'CLOUD_CODE_URL', '/t', 'REG_SZ', '/d', 'http://127.0.0.1:47390', '/f'])
  assert.equal(broadcasts, 1)

  await store.remove()
  assert.deepEqual(calls[1], ['reg.exe', 'delete', 'HKCU\\Environment', '/v', 'CLOUD_CODE_URL', '/f'])
  assert.equal(broadcasts, 2)

  // Already absent (reg.exe exit code 1): no broadcast, no PowerShell fallback
  let absentBroadcasts = 0
  const absentCalls = []
  const absentStore = createWindowsEnvStore({
    run: async cmd => {
      absentCalls.push(cmd)
      const err = new Error('not found')
      err.code = 1
      throw err
    },
    broadcast: async () => {
      absentBroadcasts++
    },
  })
  await absentStore.remove()
  assert.deepEqual(absentCalls, ['reg.exe'])
  assert.equal(absentBroadcasts, 0)

  // Unexpected reg.exe error falls back to PowerShell SetEnvironmentVariable
  const fbCalls = []
  const fbStore = createWindowsEnvStore({
    run: async cmd => {
      fbCalls.push(cmd)
      if (cmd === 'reg.exe') {
        const err = new Error('ENOENT')
        err.code = 'ENOENT'
        throw err
      }
      return { stdout: '' }
    },
    broadcast: async () => {},
  })
  await fbStore.set('http://127.0.0.1:47390')
  assert.deepEqual(fbCalls, ['reg.exe', 'powershell.exe'])
})

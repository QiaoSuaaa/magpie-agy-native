import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { findAntigravityApps, resolveTargetApp, configuredPort, checkEndpoint, buildLaunchEnv } from '../lib/launcher.mjs'
import { NAME, DEFAULT_PORT } from '../lib/paths.mjs'

test('findAntigravityApps detects both Antigravity and Antigravity IDE', () => {
  const existing = new Set([
    'C:\\Users\\Me\\AppData\\Local\\Programs\\Antigravity\\Antigravity.exe',
    'C:\\Users\\Me\\AppData\\Local\\Programs\\Antigravity IDE\\Antigravity IDE.exe',
  ])
  const apps = findAntigravityApps({
    env: { LOCALAPPDATA: 'C:\\Users\\Me\\AppData\\Local' },
    exists: p => existing.has(p),
  })
  assert.deepEqual(apps.map(a => a.id), ['antigravity', 'antigravity-ide'])
  assert.equal(apps[0].name, 'Antigravity')
  assert.equal(apps[1].name, 'Antigravity IDE')
})

test('resolveTargetApp picks by alias, default first, or custom exe path', () => {
  const apps = [
    { id: 'antigravity', name: 'Antigravity', exe: 'C:\\Apps\\Antigravity.exe' },
    { id: 'antigravity-ide', name: 'Antigravity IDE', exe: 'C:\\Apps\\Antigravity IDE.exe' },
  ]
  assert.equal(resolveTargetApp('', apps).id, 'antigravity')
  assert.equal(resolveTargetApp('antigravity', apps).id, 'antigravity')
  assert.equal(resolveTargetApp('ide', apps).id, 'antigravity-ide')
  assert.equal(resolveTargetApp('antigravity-ide', apps).id, 'antigravity-ide')
  assert.equal(resolveTargetApp('D:\\Custom\\MyAgy.exe', apps, { exists: p => p === 'D:\\Custom\\MyAgy.exe' }).id, 'custom')
  assert.equal(resolveTargetApp('D:\\Missing\\No.exe', apps, { exists: () => false }), undefined)
})

test('checkEndpoint trusts only magpie-agy-native on the port', async () => {
  const good = await checkEndpoint(47390, {
    ask: async () => ({ status: 200, json: { ok: true, name: NAME, connected: true, models: 9, version: '0.1.11' } }),
  })
  assert.deepEqual(good, {
    healthy: true,
    url: 'http://127.0.0.1:47390',
    connected: true,
    models: 9,
    version: '0.1.11',
  })

  const impostor = await checkEndpoint(47390, {
    ask: async () => ({ status: 200, json: { ok: true, name: 'other-service' } }),
  })
  assert.deepEqual(impostor, { healthy: false })

  const down = await checkEndpoint(47390, {
    ask: async () => undefined,
  })
  assert.deepEqual(down, { healthy: false })
})

test('buildLaunchEnv sets CLOUD_CODE_URL when healthy and strips stale values when offline', () => {
  const withStale = { PATH: 'C:\\Windows', CLOUD_CODE_URL: 'http://127.0.0.1:6846', cloud_code_url: 'http://127.0.0.1:9999' }
  const offlineEnv = buildLaunchEnv(withStale, { healthy: false })
  assert.equal('CLOUD_CODE_URL' in offlineEnv, false)
  assert.equal('cloud_code_url' in offlineEnv, false)
  assert.equal(offlineEnv.PATH, 'C:\\Windows')

  const onlineEnv = buildLaunchEnv(withStale, { healthy: true, url: 'http://127.0.0.1:47390' })
  assert.equal(onlineEnv.CLOUD_CODE_URL, 'http://127.0.0.1:47390')
  assert.equal('cloud_code_url' in onlineEnv, false)
})

test('configuredPort reads options.json or falls back to the default port', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-native-launcher-'))
  assert.equal(configuredPort({ AGY_NATIVE_DATA: dir }), DEFAULT_PORT)
  fs.writeFileSync(path.join(dir, 'options.json'), JSON.stringify({ port: 47401 }))
  assert.equal(configuredPort({ AGY_NATIVE_DATA: dir }), 47401)
  fs.rmSync(dir, { recursive: true, force: true })
})

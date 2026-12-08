import { once } from 'node:events'
import fs from 'node:fs'
import path from 'node:path'
import http from 'node:http'
import vm from 'node:vm'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { tempDir } from './tempdir.mjs'
import { writeRuntimeStatus } from '../lib/status-page.mjs'
import { HEALTH_PATH, NAME } from '../lib/paths.mjs'

test('runtime snapshot contains only allowlisted status and does not keep the daemon alive', async t => {
  let probe
  const endpoint = http.createServer((req, res) => {
    probe = req
    res.end(JSON.stringify({
      name: NAME, version: '0.1.17', connected: true, models: 3, googleTransport: 'go',
      lastCatalogueAt: 1700000000000, lastCatalogueModels: 3, cataloguePending: true,
      optionsKey: 'must-not-appear',
      googleDiagnostics: { outcome: 'completed', at: Date.now(), connectionMs: 0, headersMs: 42, reused: true },
      googleFailure: { outcome: 'upstream-interrupted', at: Date.now(), message: 'must-not-appear' },
    }))
  }).listen(0, '127.0.0.1')
  t.after(() => endpoint.close())
  await once(endpoint, 'listening')
  const file = path.join(tempDir('agy-native-status-'), 'runtime.js')
  await writeRuntimeStatus({ file, options: { port: endpoint.address().port, nativeEnabled: true }, on: true, platform: 'win32', windowsAttached: false })
  const script = fs.readFileSync(file, 'utf8')
  assert.doesNotMatch(script, /must-not-appear/)
  const context = {}
  vm.runInNewContext(script, context)
  assert.equal(context.agyRuntimeStatus.integration, 'active')
  assert.equal(context.agyRuntimeStatus.lastCatalogueAt, 1700000000000)
  assert.equal(context.agyRuntimeStatus.lastCatalogueModels, 3)
  assert.equal(context.agyRuntimeStatus.cataloguePending, true)
  assert.equal(context.agyRuntimeStatus.windowsAttached, false)
  assert.equal(context.agyRuntimeStatus.latest.connectionMs, 0)
  assert.equal(context.agyRuntimeStatus.failure.outcome, 'upstream-interrupted')
  assert.equal(probe.url, HEALTH_PATH)
  assert.equal(probe.headers['x-agy-native-supervisor'], undefined)
})

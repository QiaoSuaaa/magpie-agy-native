import { once } from 'node:events'
import http from 'node:http'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { request } from './request.mjs'
import { startStatusPage } from '../lib/status-page.mjs'
import { HEALTH_PATH, NAME } from '../lib/paths.mjs'

test('status page shows local health and only renders diagnostic fields', async t => {
  let probe
  const endpoint = http.createServer((req, res) => {
    probe = req
    res.end(JSON.stringify({
      name: NAME, version: '<unexpected>', connected: true, models: 3, googleTransport: 'go',
      optionsKey: 'must-not-appear',
      googleDiagnostics: { outcome: 'completed', at: Date.now(), connectionMs: 0, headersMs: 42, reused: true },
      googleFailure: { outcome: 'upstream-interrupted', at: Date.now(), message: 'must-not-appear' },
    }))
  }).listen(0, '127.0.0.1')
  t.after(() => endpoint.close())
  await once(endpoint, 'listening')
  const page = startStatusPage({ port: 0, options: { port: endpoint.address().port, nativeEnabled: false }, platform: 'linux', log: () => {} })
  t.after(() => page.close())
  await once(page, 'listening')
  const url = `http://127.0.0.1:${page.address().port}`
  const response = await request(`${url}/?lang=zh`)
  assert.equal(response.status, 200)
  assert.equal(response.headers['cache-control'], 'no-store')
  const html = await response.text()
  assert.match(html, /控制台已关闭/)
  assert.match(html, /<dd>Go<\/dd>/)
  assert.match(html, /&lt;unexpected&gt;/)
  assert.match(html, /0 ms/)
  assert.match(html, /42 ms/)
  assert.match(html, /上游响应中断/)
  assert.doesNotMatch(html, /must-not-appear/)
  assert.equal(probe.url, HEALTH_PATH)
  assert.equal(probe.headers['x-agy-native-supervisor'], undefined)
  assert.equal((await request(`${url}/`, { headers: { Host: 'unknown.invalid' } })).status, 403)
  assert.equal((await request(`${url}/`, { method: 'POST' })).status, 404)
})

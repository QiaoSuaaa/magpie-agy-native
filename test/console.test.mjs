import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import vm from 'node:vm'

const html = fs.readFileSync(new URL('../ui/console.html', import.meta.url), 'utf8')
const script = fs.readFileSync(new URL('../ui/console.js', import.meta.url), 'utf8')
const flush = () => new Promise(setImmediate)

function open(bridge, runtimeScript) {
  const makeNode = tag => ({
    tag, textContent: '', children: [], events: {},
    addEventListener(type, handler) { this.events[type] = handler },
    appendChild(child) { this.children.push(child); return child },
    remove() { this.removed = true },
  })
  const elements = Object.fromEntries([...html.matchAll(/id="([^"]+)"/g)].map(([, id]) => [id, makeNode(id)]))
  const context = {
    window: { magpie: bridge, location: { href: 'https://magpie.example.test/plugin/' } },
    document: {
      getElementById: id => elements[id],
      createElement: tag => makeNode(tag),
      head: {
        appendChild(tag) {
          if (typeof runtimeScript === 'function') runtimeScript(tag, context)
          else queueMicrotask(() => tag.onerror?.())
          return tag
        },
      },
    },
    URL, Date,
    setTimeout: fn => setTimeout(fn, 20), clearTimeout,
  }
  context.globalThis = context
  vm.runInNewContext(script, context)
  return elements
}

test('console saves the native model visibility directly and renders inline runtime status', async () => {
  assert.match(html, /id="save" type="button"/)
  let saved = { port: 47390 }
  const snapshot = {
    at: Date.now(), integration: 'active', version: '0.1.17', models: 4,
    lastCatalogueAt: Date.now() - 30000, lastCatalogueModels: 4, cataloguePending: false,
    transport: 'go', windowsAttached: true,
    latest: { outcome: 'completed', status: 200, connectionMs: 0, firstByteMs: 38, reused: true },
  }
  const elements = open({
    ready: Promise.resolve({ lang: 'zh' }),
    options: { get: async () => saved, set: async next => { saved = next; return saved } },
  }, (tag, context) => {
    assert.match(tag.src, /^runtime\.local\.js\?t=\d+$/)
    context.agyRuntimeStatus = snapshot
    queueMicrotask(() => tag.onload?.())
  })
  await flush()
  await flush()
  assert.equal(elements.google.checked, true)
  assert.equal(elements['gpt-fast'].checked, true)
  assert.equal(elements['gpt-fast-standalone'].checked, false)
  elements['gpt-fast-standalone'].checked = true
  assert.equal(elements['gpt-unified'].checked, false)
  elements['gpt-unified'].checked = true
  assert.equal(elements['runtime-details'].hidden, false)
  const text = elements['runtime-details'].children.map(node => node.textContent)
  assert.ok(text.includes('运行中'))
  assert.ok(text.includes('0.1.17'))
  assert.ok(text.includes('模型目录同步'))
  assert.ok(text.some(line => line.includes('已同步')))
  assert.ok(text.includes('Go 转发器'))
  assert.ok(text.includes('已注入'))
  elements.google.checked = false
  elements['gpt-fast'].checked = false
  await elements.save.events.click()
  assert.equal(saved.showGoogleModels, false)
  assert.equal(saved.gptFastModels, false)
  assert.equal(saved.gptFastStandalone, true)
  assert.equal(elements['gpt-fast-standalone'].checked, true)
  assert.equal(saved.gptUnifiedResponses, true)
  assert.equal(elements['gpt-unified'].checked, true)
  assert.equal(saved.port, 47390)
  assert.match(elements.status.textContent, /已保存/)
})

test('missing runtime snapshot shows an inline note instead of broken navigation', async () => {
  const elements = open({ ready: Promise.resolve({ lang: 'en' }), options: { get: async () => ({}), set: async x => x } })
  await flush()
  await flush()
  assert.equal(elements['runtime-details'].hidden, true)
  assert.match(elements['runtime-note'].textContent, /Runtime snapshot not available/)
})

test('a stalled save reports failure and re-enables the controls', async () => {
  const elements = open({ ready: Promise.resolve(), options: { get: async () => ({}), set: () => new Promise(() => {}) } })
  await flush()
  await elements.save.events.click()
  assert.match(elements.status.textContent, /Could not save/)
  assert.equal(elements.controls.disabled, false)
  assert.equal(elements.save.disabled, false)
})

test('a save that times out during plugin reload still reports saved when options.get confirms the write', async () => {
  let persisted = { showGoogleModels: true }
  const elements = open({
    ready: Promise.resolve({ lang: 'zh' }),
    options: {
      get: async () => persisted,
      set: next => { persisted = next; return new Promise(() => {}) },
    },
  })
  await flush()
  elements.google.checked = false
  await elements.save.events.click()
  assert.match(elements.status.textContent, /已保存/)
  assert.equal(elements.controls.disabled, false)
  assert.equal(elements.save.disabled, false)
})


test('optional Windows install only submits on click and displays a matching result', async () => {
  let settings = { gptFastModels: false }, writes = 0
  const elements = open({
    ready: Promise.resolve({ lang: 'zh' }),
    options: { get: async () => settings, set: async next => { writes++; settings = next; return next } },
  }, (tag, context) => {
    context.agyRuntimeStatus = { at: Date.now(), fastButtonAvailable: true,
      fastButtonInstall: writes ? { id: settings.fastButtonInstallRequest, state: 'installed' } : undefined }
    queueMicrotask(() => tag.onload?.())
  })
  await flush()
  await flush()
  assert.equal(writes, 0)
  assert.equal(elements['fast-button-section'].hidden, false)
  await elements['fast-button-install'].events.click()
  assert.equal(writes, 1)
  assert.equal(settings.gptFastModels, false, 'installation does not change model settings')
  assert.match(elements['fast-button-note'].textContent, /安装成功/)
})

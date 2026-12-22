// Run the manual snippet against a stub composer; no desktop app is launched.
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import { test } from 'node:test'
import assert from 'node:assert/strict'

const source = readFileSync(new URL('./fast-button.js', import.meta.url), 'utf8')
const standard = { modelId: 'magpie-codex-gpt-6.2-sol-medium', label: 'GPT-6.2 Sol · ChatGPT (Medium)' }
const fast = { modelId: 'magpie-codex-gpt-6.2-sol-medium-fast', label: 'GPT-6.2 Sol · ChatGPT (Medium · Fast)' }

function launch({ current = standard, options = [standard, fast], confirm = true, reject = false } = {}) {
  let button, refresh, now = 1, busy = false
  const selected = []
  const picker = { modelOptions: options, selectedModel: current, setSelectedModel() { assert.fail('must use the scoped setter when available') } }
  const view = { querySelectorAll: () => busy ? [{ getClientRects: () => [1] }] : [] }
  const anchor = {
    getClientRects: () => [1], closest: () => view,
    after(element) { button = element; element.previousElementSibling = anchor },
    '__reactFiber$test': { memoizedProps: picker, return: { memoizedProps: { conversationId: 'test-conversation', value: {
      setModelConfigByLabelForConversation(label, id) {
        selected.push([label, id])
        if (reject) return Promise.reject(new Error('selection rejected'))
        if (confirm) picker.selectedModel = options.find(o => o.label === label)
      },
    } } } },
  }
  const context = {
    document: {
      querySelectorAll: () => [anchor],
      createElementNS: (_, tag) => ({ tag, setAttribute() {}, append(child) { this.child = child } }),
      createElement: () => ({ style: {}, dataset: {}, attributes: {}, setAttribute(k, v) { this.attributes[k] = v },
        append(child) { this.child = child },
        addEventListener(_, fn) { this.click = () => fn({ preventDefault() {}, stopPropagation() {} }) },
        remove() { button = undefined },
      }),
    },
    Date: { now: () => now }, setInterval: fn => { refresh = fn; return 1 }, clearInterval: () => { refresh = undefined },
    console: { info() {}, warn() {} },
  }
  runInNewContext(source, context)
  return { get button() { return button }, selected, picker, setBusy: v => { busy = v }, tick: () => { now += 800; refresh?.() }, remove: () => context.agyWinNativeFastPrototype.remove() }
}

test('switches both ways in the same conversation and updates the button from selection', () => {
  const app = launch()
  assert.equal(app.button.attributes['aria-pressed'], 'false')
  assert.equal(app.button.child.tag, 'svg')
  assert.equal(app.button.style.fill, 'none')
  app.button.click()
  app.tick()
  assert.equal(app.button.attributes['aria-pressed'], 'true')
  assert.equal(app.button.style.fill, 'currentColor')
  app.button.click()
  app.tick()
  assert.equal(app.button.attributes['aria-pressed'], 'false')
  assert.deepEqual(app.selected, [[fast.label, 'test-conversation'], [standard.label, 'test-conversation']])
  app.remove()
  app.tick()
  assert.equal(app.button, undefined)
})

test('hides on unrelated models or efforts', () => {
  const app = launch({ current: { modelId: 'gemini-neon', label: 'Gemini Neon' } })
  assert.equal(app.button, undefined)
  app.picker.selectedModel = { modelId: 'magpie-codex-gpt-6.2-sol-high', label: 'GPT-6.2 Sol · ChatGPT (High)' }
  app.tick()
  assert.equal(app.button, undefined)
})

test('does not select a missing, hidden or conflicting target, or switch while busy', () => {
  for (const target of [null, { ...fast, hidden: true }, { ...fast, modelId: 'magpie-some-other-model' }]) {
    const app = launch({ options: [standard, ...(target ? [target] : [])] })
    assert.equal(app.button.disabled, true)
    app.button.click()
    assert.deepEqual(app.selected, [])
  }
  const app = launch()
  app.setBusy(true)
  app.button.click()
  app.tick()
  assert.equal(app.button.disabled, true)
  assert.deepEqual(app.selected, [])
})


test('suppresses duplicate clicks until the actual selection is confirmed', () => {
  const app = launch({ confirm: false })
  app.button.click()
  app.tick()
  app.button.click()
  assert.equal(app.button.disabled, true)
  assert.equal(app.button.attributes['aria-busy'], 'true')
  assert.equal(app.button.attributes['aria-pressed'], 'false')
  assert.equal(app.selected.length, 1)
  app.picker.selectedModel = fast
  app.tick()
  assert.equal(app.button.disabled, false)
  assert.equal(app.button.attributes['aria-pressed'], 'true')
})

test('a timed-out or rejected selection requires action in the original picker, not a retry', async () => {
  for (const reject of [false, true]) {
    const app = launch({ confirm: false, reject })
    app.button.click()
    if (reject) await new Promise(setImmediate)
    else for (let i = 0; i < 4; i++) app.tick()
    assert.equal(app.button.disabled, true)
    assert.equal(app.button.attributes['aria-busy'], 'false')
    assert.match(app.button.title, /Switch not confirmed/)
    app.button.click()
    assert.equal(app.selected.length, 1)
    app.picker.selectedModel = fast
    app.tick()
    assert.equal(app.button.disabled, false)
  }
})

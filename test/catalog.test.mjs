import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { normalizeModel, groupsFor, resolveVariant, slugOf } from '../lib/models.mjs'
import { injectCatalogue, modelProviderFor, DEFAULT_API_PROVIDER, CAPPED_API_PROVIDERS } from '../lib/catalog.mjs'
import { PlaceholderPool, BAND } from '../lib/placeholders.mjs'
import { injectRoles, roleIds, keepMendelOnCloudCode } from '../lib/flags.mjs'
import { tempDir } from './tempdir.mjs'

const tmp = () => tempDir('agy-native-catalog-')
const pool = () => new PlaceholderPool(path.join(tmp(), 'placeholders.json'))
const numberOf = entry => Number(entry.model.slice('MODEL_PLACEHOLDER_M'.length))

function googleCatalogue() {
  return {
    models: {
      'gemini-4-neon-low': { displayName: 'Gemini 4 Neon (Low)', model: 'MODEL_PLACEHOLDER_M534', apiProvider: 'API_PROVIDER_GOOGLE_GEMINI', maxTokens: 1048576 },
      'gemini-4-neon-high': { displayName: 'Gemini 4 Neon (High)', model: 'MODEL_PLACEHOLDER_M1200', apiProvider: 'API_PROVIDER_GOOGLE_GEMINI' },
      'gpt-oss-120b-medium': { displayName: 'GPT-OSS 120B (Medium)', model: 'MODEL_OPENAI_GPT_OSS_120B_MEDIUM' },
    },
    groupedModels: { 'gemini-4-neon': { displayName: 'Gemini 4 Neon' } },
    agentModelSorts: [
      { displayName: 'Other', groups: [{ modelIds: ['gpt-oss-120b-medium'] }] },
      { displayName: 'Recommended', groups: [{ modelIds: ['gemini-4-neon-low', 'gemini-4-neon-high'] }, { modelIds: ['x'] }] },
    ],
    defaultAgentModelId: 'gemini-4-neon-high',
  }
}

const MODELS = [
  { id: 'acme/gpt-6.2-sol', name: 'GPT-6.2 Sol', context: 922000, output: 128000, images: true, efforts: ['low', 'high', 'xhigh'] },
  { id: 'deepseek/deepseek-v4-pro', name: 'DeepSeek V4 Pro', context: 1048576, output: 65536, images: false, efforts: [] },
  { id: 'acme/auto/gemini-tts', name: 'TTS', context: 8192, output: 8192, efforts: [] },
]

test('normalizeModel reads the agent connect shape and /v1/models shape', () => {
  assert.deepEqual(normalizeModel(MODELS[0]), { id: 'acme/gpt-6.2-sol', name: 'GPT-6.2 Sol', context: 922000, output: 128000, images: true, efforts: ['low', 'high', 'xhigh'] })
  assert.deepEqual(normalizeModel({
    id: 'acme/grok-4.7', display_name: 'Grok 4.7', context_window: 500000, max_output_tokens: 500000,
    reasoning_levels: ['low', 'high'], modalities: { input: ['text', 'image'] },
  }), { id: 'acme/grok-4.7', name: 'Grok 4.7', context: 500000, output: 500000, images: true, efforts: ['low', 'high'] })
  assert.equal(normalizeModel({ name: 'no id' }), undefined)
})

test('groupsFor makes one family per model, one variant per level, and skips speech-sized models', () => {
  const [sol, deepseek, ...rest] = groupsFor(MODELS)
  assert.equal(rest.length, 0)
  assert.equal(sol.group, 'magpie-acme-gpt-6.2-sol')
  assert.deepEqual(sol.variants.map(v => v.id), ['magpie-acme-gpt-6.2-sol-low', 'magpie-acme-gpt-6.2-sol-high', 'magpie-acme-gpt-6.2-sol-xhigh'])
  assert.equal(sol.variants[2].label, 'GPT-6.2 Sol · acme (Extra High)')
  assert.deepEqual(deepseek.variants, [{ id: 'magpie-deepseek-deepseek-v4-pro', effort: '', label: 'DeepSeek V4 Pro · deepseek' }])
})

test("groupsFor keeps magpie's own label when it names the provider", () => {
  const [grok] = groupsFor([{ id: 'acme/grok-4.7', name: "Grok 4.7 · Acme's API", context: 500000, efforts: ['high'] }])
  assert.equal(grok.label, "Grok 4.7 · Acme's API")
  assert.equal(grok.variants[0].label, "Grok 4.7 · Acme's API (High)")
})

test('groupsFor gives colliding models distinct, stable ids', () => {
  const a = groupsFor([{ id: 'a/b-c', name: 'one' }, { id: 'a-b/c', name: 'two' }])
  const b = groupsFor([{ id: 'a-b/c', name: 'two' }, { id: 'a/b-c', name: 'one' }])
  const ids = families => Object.fromEntries(families.map(f => [f.ref, f.group]))
  assert.deepEqual(ids(a), ids(b))
  assert.notEqual(ids(a)['a/b-c'], ids(a)['a-b/c'])
  assert.equal(slugOf('Acme/GPT 6.2_Sol'), 'acme-gpt-6.2-sol')
})

test('groupsFor skips providers named in excludeProviders (loop guard)', () => {
  const input = [
    { id: 'agy-cli/gemini-4-neon', name: 'Gemini 4 Neon', context: 1000000, efforts: ['high'] },
    { id: 'AGY-CLI/claude-opus-5-5', name: 'Claude Opus 5.5', context: 200000, efforts: ['high'] },
    { id: 'workbuddy/glm-5.4', name: 'GLM-5.4', context: 200000, efforts: ['high'] },
  ]
  const filtered = groupsFor(input, { excludeProviders: ['agy-cli'] })
  assert.deepEqual(filtered.map(f => f.ref), ['workbuddy/glm-5.4'])
  const all = groupsFor(input, { excludeProviders: [] })
  assert.equal(all.length, 3)
})

test('resolveVariant maps an entry back to the magpie model and level', () => {
  const families = groupsFor(MODELS)
  const sol = resolveVariant('magpie-acme-gpt-6.2-sol-high', families)
  assert.deepEqual({ ref: sol.ref, effort: sol.effort }, { ref: 'acme/gpt-6.2-sol', effort: 'high' })
  assert.equal(resolveVariant('magpie-deepseek-deepseek-v4-pro', families).effort, '')
  assert.equal(resolveVariant('gemini-4-neon-high', families), undefined)
  assert.equal(resolveVariant('magpie-unknown', families), undefined)
})

test("injectCatalogue adds magpie entries after Google's and leaves Google's as they were", () => {
  const google = googleCatalogue()
  const before = structuredClone(google)
  const { catalogue, added } = injectCatalogue(google, groupsFor(MODELS), pool())
  assert.deepEqual(google, before, 'the catalogue passed in is not changed')
  for (const [id, entry] of Object.entries(before.models)) assert.deepEqual(catalogue.models[id], entry)
  assert.deepEqual(catalogue.groupedModels['gemini-4-neon'], before.groupedModels['gemini-4-neon'])
  assert.equal(catalogue.defaultAgentModelId, 'gemini-4-neon-high')
  assert.equal(added.length, 4)
  const entry = catalogue.models['magpie-acme-gpt-6.2-sol-high']
  assert.equal(entry.apiProvider, DEFAULT_API_PROVIDER)
  assert.equal(entry.modelProvider, 'MODEL_PROVIDER_OPENAI')
  assert.equal(catalogue.models['magpie-deepseek-deepseek-v4-pro'].modelProvider, 'MODEL_PROVIDER_DEEPSEEK')
  assert.ok(!CAPPED_API_PROVIDERS.has(entry.apiProvider), 'the default provider is not one the 256K cap applies to')
  assert.equal(entry.maxTokens, 922000)
  assert.equal(entry.maxOutputTokens, 128000)
  assert.equal(entry.supportsImages, true)
  assert.equal(entry.supportsThinking, true)
  assert.equal(entry.tagTitle, 'magpie')
  assert.equal(catalogue.models['magpie-deepseek-deepseek-v4-pro'].supportsThinking, false)
  const family = catalogue.groupedModels['magpie-acme-gpt-6.2-sol']
  assert.deepEqual(family.supportedThinkingLevels.map(l => l.thinkingSuffix), ['low', 'high', 'xhigh'])
  assert.equal(family.defaultThinkingSuffix, 'high')
  // into the first group of "Recommended" only, after Google's
  assert.deepEqual(catalogue.agentModelSorts[0], before.agentModelSorts[0])
  assert.deepEqual(catalogue.agentModelSorts[1].groups[0].modelIds, ['gemini-4-neon-low', 'gemini-4-neon-high', ...added])
  assert.deepEqual(catalogue.agentModelSorts[1].groups[1], { modelIds: ['x'] })
})

// The declared output is also each turn's output limit, and the language server compacts
// at maxTokens − max(maxOutputTokens, 40000). A model whose output equals its window
// (grok-4.7, 500K/500K) declares half of it, leaving the other half to the conversation.
// A fixed 64K cap was proposed for this repo and declined (2026-11-30).
test('modelProviderFor maps known model vendors to Antigravity ModelProvider enums', () => {
  assert.equal(modelProviderFor({ ref: 'agy-cli/claude-opus-5-5', label: 'Claude Opus 5.5 · agy-cli' }), 'MODEL_PROVIDER_ANTHROPIC')
  assert.equal(modelProviderFor({ ref: 'agy-cli/gemini-4-neon', label: 'Gemini 4 Neon · agy-cli' }), 'MODEL_PROVIDER_GOOGLE')
  assert.equal(modelProviderFor({ ref: 'qlcoderFast/gpt-6.2-sol', label: 'GPT-6.2 Sol · qlcoderFast' }), 'MODEL_PROVIDER_OPENAI')
  assert.equal(modelProviderFor({ ref: 'acme/grok-4.7', label: 'Grok 4.7' }), 'MODEL_PROVIDER_XAI')
  assert.equal(modelProviderFor({ ref: 'workbuddy/deepseek-v4.1-flash', label: 'DeepSeek V4.1 Flash · WorkBuddy' }), 'MODEL_PROVIDER_DEEPSEEK')
  assert.equal(modelProviderFor({ ref: 'workbuddy/glm-5.4', label: 'GLM-5.4 · WorkBuddy' }), 'MODEL_PROVIDER_GLM')
  assert.equal(modelProviderFor({ ref: 'workbuddy/kimi-k3.1-pro', label: 'Kimi K3.1 Pro · WorkBuddy' }), 'MODEL_PROVIDER_KIMI')
  assert.equal(modelProviderFor({ ref: 'workbuddy/hy4', label: 'Hy4 · WorkBuddy' }), 'MODEL_PROVIDER_GOOGLE')
})

test('magpie-only mode removes native entries, families and sort references without leaving an empty picker', () => {
  const native = googleCatalogue()
  const { catalogue, added } = injectCatalogue(native, groupsFor(MODELS), pool(), { showGoogleModels: false })
  assert.deepEqual(Object.keys(catalogue.models), added)
  assert.ok(Object.keys(catalogue.groupedModels).every(id => id.startsWith('magpie-')))
  assert.equal(catalogue.defaultAgentModelId, added[0])
  const sorted = catalogue.agentModelSorts.flatMap(sort => sort.groups.flatMap(group => group.modelIds))
  assert.deepEqual(sorted, added)
  assert.deepEqual(injectCatalogue(native, [], pool(), { showGoogleModels: false }).catalogue, native)
})

test('an entry declares the model’s own output, at most half its window', () => {
  const families = groupsFor([
    { id: 'acme/grok-4.7', name: 'Grok 4.7', context: 500000, output: 500000, efforts: [] },
    { id: 'acme/short', name: 'Short', context: 400000, output: 32000, efforts: [] },
  ])
  const { catalogue } = injectCatalogue({ models: {} }, families, pool())
  assert.equal(catalogue.models['magpie-acme-grok-4.7'].maxOutputTokens, 250000)
  assert.equal(catalogue.models['magpie-acme-short'].maxOutputTokens, 32000)
})

test("magpie's entries take placeholder enums Google doesn't use, one each", () => {
  const { catalogue } = injectCatalogue(googleCatalogue(), groupsFor(MODELS), pool())
  const numbers = Object.values(catalogue.models).filter(e => e.tagTitle === 'magpie').map(numberOf)
  assert.ok(numbers.every(n => n >= BAND.from && n <= BAND.to && n !== 1200))
  assert.equal(new Set(numbers).size, numbers.length)
})

test('an entry keeps its placeholder across restarts, and moves only off one Google starts using', () => {
  const file = path.join(tmp(), 'placeholders.json')
  const first = injectCatalogue(googleCatalogue(), groupsFor(MODELS), new PlaceholderPool(file)).catalogue
  const again = injectCatalogue(googleCatalogue(), groupsFor([...MODELS].reverse()), new PlaceholderPool(file)).catalogue
  for (const id of Object.keys(first.models).filter(id => id.startsWith('magpie-'))) assert.equal(again.models[id].model, first.models[id].model)
  const taken = first.models['magpie-deepseek-deepseek-v4-pro'].model
  const later = googleCatalogue()
  later.models['gemini-new'] = { model: taken }
  const moved = injectCatalogue(later, groupsFor(MODELS), new PlaceholderPool(file)).catalogue
  assert.notEqual(moved.models['magpie-deepseek-deepseek-v4-pro'].model, taken)
  assert.equal(moved.models['gemini-new'].model, taken)
  assert.equal(moved.models['magpie-acme-gpt-6.2-sol-low'].model, first.models['magpie-acme-gpt-6.2-sol-low'].model)
})

test('PlaceholderPool keeps the number of an id not shown now, for when it comes back', () => {
  const file = path.join(tmp(), 'placeholders.json')
  const first = new PlaceholderPool(file).bind(['magpie-acme-gpt-6.2-sol-xhigh', 'magpie-gone'])
  // a new id, so the file is written again while magpie-gone isn't shown
  new PlaceholderPool(file).bind(['magpie-acme-gpt-6.2-sol-xhigh', 'magpie-other'])
  const saved = JSON.parse(fs.readFileSync(file, 'utf8'))
  assert.equal(saved.v, 1)
  assert.equal(saved.bindings['magpie-gone'].n, first.get('magpie-gone'), 'kept while it is away')
  const back = new PlaceholderPool(file).bind(['magpie-acme-gpt-6.2-sol-xhigh', 'magpie-gone', 'magpie-new'])
  assert.equal(back.get('magpie-gone'), first.get('magpie-gone'), 'and its own again when it comes back')
  assert.equal(back.get('magpie-acme-gpt-6.2-sol-xhigh'), first.get('magpie-acme-gpt-6.2-sol-xhigh'), 'a saved Orchestrator setting still names the same entry')
  assert.ok(![first.get('magpie-gone'), first.get('magpie-acme-gpt-6.2-sol-xhigh')].includes(back.get('magpie-new')))
})

test('PlaceholderPool starts each new id at a number of its own, and reuses the stalest when full', () => {
  const a = new PlaceholderPool(undefined).bind(['magpie-a', 'magpie-b', 'magpie-c'])
  assert.equal(new Set(a.values()).size, 3)
  assert.equal(new PlaceholderPool(undefined).bind(['magpie-b']).get('magpie-b'), a.get('magpie-b'), 'not the next free one after the others')
  const full = new PlaceholderPool(undefined)
  full.bind(Array.from({ length: BAND.to - BAND.from + 1 }, (_, i) => `magpie-${i}`))
  full.bindings['magpie-0'].seen = '2000-01-01'
  const reused = full.bind(['magpie-extra']).get('magpie-extra')
  assert.ok(Number.isInteger(reused))
  assert.equal('magpie-0' in full.bindings, false, 'the binding seen longest ago made way')
})

test('injectCatalogue skips what has no placeholder left', () => {
  const models = Array.from({ length: BAND.to - BAND.from + 1 }, (_, i) => ({ id: `p/m${String(i).padStart(3, '0')}`, name: `M${i}`, context: 100000 }))
  const { added, skipped } = injectCatalogue(googleCatalogue(), groupsFor(models), pool(), { maxEntries: 5000 })
  assert.equal(added.length, BAND.to - BAND.from, 'all but the one number Google holds in the band')
  assert.equal(skipped.length, 1)
  assert.equal(skipped[0].why, 'placeholders')
})

test('injectCatalogue stops at maxEntries, whole models at a time', () => {
  const { added, skipped } = injectCatalogue(googleCatalogue(), groupsFor(MODELS), pool(), { maxEntries: 2 })
  assert.deepEqual(added, ['magpie-deepseek-deepseek-v4-pro'])
  assert.deepEqual(skipped, [{ ref: 'acme/gpt-6.2-sol', why: 'maxEntries' }])
})

test('Fast uses only slots left after all standard models, including later families', () => {
  const models = [MODELS[0], MODELS[1], { id: 'acme/gpt-plain', efforts: [] }]
  const families = groupsFor(models, { gptFastModels: true })
  const standard = groupsFor(models).flatMap(f => f.variants.map(v => v.id))
  const bindings = pool()
  const full = injectCatalogue(googleCatalogue(), families, bindings)
  for (const room of [5, 6, 7, 8, 9]) {
    const { catalogue, added } = injectCatalogue(googleCatalogue(), families, bindings, { maxEntries: room })
    assert.equal(added.length, room)
    assert.deepEqual(added.filter(id => !id.endsWith('-fast')), standard)
    for (const id of standard) assert.equal(catalogue.models[id].model, full.catalogue.models[id].model)
    for (const [group, menu] of Object.entries(catalogue.groupedModels)) {
      if (!group.startsWith('magpie-')) continue
      assert.ok(!menu.defaultThinkingSuffix.endsWith('fast'))
      for (const level of menu.supportedThinkingLevels) assert.ok(added.includes(`${group}-${level.thinkingSuffix}`))
    }
  }
  assert.equal(injectCatalogue(googleCatalogue(), families, bindings).added.length, 9)
})

test('standalone Fast keeps the same model IDs, sort entries, placeholders and tiers', () => {
  const models = [MODELS[0], MODELS[1], { id: 'acme/gpt-plain' }]
  const groups = groupsFor(models, { gptFastModels: true })
  const bindings = pool()
  const grouped = injectCatalogue(googleCatalogue(), groups, bindings)
  const separate = injectCatalogue(googleCatalogue(), groups, bindings, { gptFastStandalone: true })
  assert.deepEqual(separate.added, grouped.added)
  assert.deepEqual(separate.catalogue.models, grouped.catalogue.models)
  assert.deepEqual(separate.catalogue.agentModelSorts, grouped.catalogue.agentModelSorts)
  for (const { group, variants } of groups) {
    const menu = separate.catalogue.groupedModels[group]
    if (!menu) continue
    assert.deepEqual(menu.supportedThinkingLevels.map(level => level.thinkingSuffix),
      variants.filter(v => v.suffix && !v.serviceTier).map(v => v.suffix))
    assert.equal(menu.defaultThinkingSuffix, grouped.catalogue.groupedModels[group].defaultThinkingSuffix)
  }
  const fastIds = separate.added.filter(id => id.endsWith('-fast'))
  assert.equal(fastIds.length, 4)
  for (const id of fastIds) {
    assert.match(separate.catalogue.models[id].displayName, /Fast/)
    assert.equal(resolveVariant(id, groups).serviceTier, 'priority')
  }
  const disabled = injectCatalogue(googleCatalogue(), groupsFor(models), bindings, { gptFastStandalone: true })
  assert.ok(disabled.added.every(id => !id.endsWith('-fast')))
})

test('old plain GPT conversations keep their standard placeholder and resolve across Fast toggles', () => {
  const file = path.join(tmp(), 'placeholders.json')
  const models = [{ id: 'acme/gpt-plain' }]
  const bare = 'magpie-acme-gpt-plain'
  const id = `${bare}-standard`
  const oldNumber = new PlaceholderPool(file).bind([bare], [1200]).get(bare)
  for (const enabled of [true, false, true]) {
    const groups = groupsFor(models, { gptFastModels: enabled })
    const { added, catalogue } = injectCatalogue(googleCatalogue(), groups, new PlaceholderPool(file))
    assert.deepEqual(added, enabled ? [id, `${bare}-fast`] : [id])
    assert.equal(numberOf(catalogue.models[id]), oldNumber)
    assert.equal(resolveVariant(bare, groups).ref, models[0].id)
    assert.equal(resolveVariant(id, groups).serviceTier, undefined)
    assert.equal(resolveVariant(`${bare}-fast`, groups).serviceTier, enabled ? 'priority' : undefined)
    assert.equal(resolveVariant(`${bare}-missing`, groups), undefined)
  }
})

test('a Fast clash or an occupied placeholder cannot displace standard levels', () => {
  const groups = groupsFor([MODELS[0]], { gptFastModels: true })
  const google = googleCatalogue()
  const clash = groups[0].variants[3].id
  google.models[clash] = { displayName: 'native' }
  const first = injectCatalogue(google, groups, pool())
  assert.equal(first.added.length, 5)
  assert.equal(first.catalogue.models[clash].displayName, 'native')
  const bindings = pool()
  const fastIds = groups[0].variants.slice(3).map(v => v.id)
  const held = new Set(bindings.bind(fastIds).values())
  const limited = { models: {} }
  for (let i = BAND.from; i <= BAND.to; i++) {
    if (!held.has(i)) limited.models[`native-${i}`] = { model: `MODEL_PLACEHOLDER_M${i}` }
  }
  const { added } = injectCatalogue(limited, groups, bindings)
  assert.deepEqual(added, groups[0].variants.slice(0, 3).map(v => v.id))
})

test('injectCatalogue never shadows an id Google uses', () => {
  const google = googleCatalogue()
  google.models['magpie-deepseek-deepseek-v4-pro'] = { displayName: 'Google’s own', model: 'MODEL_PLACEHOLDER_M50' }
  const { catalogue, skipped } = injectCatalogue(google, groupsFor(MODELS), pool())
  assert.equal(catalogue.models['magpie-deepseek-deepseek-v4-pro'].displayName, 'Google’s own')
  assert.deepEqual(skipped, [{ ref: 'deepseek/deepseek-v4-pro', why: 'clash' }])
})

test('injectCatalogue: no magpie models, or a catalogue without sorts', () => {
  const google = googleCatalogue()
  assert.equal(injectCatalogue(google, [], pool()).catalogue, google)
  const { catalogue, added } = injectCatalogue({ models: {} }, groupsFor(MODELS), pool())
  assert.equal(added.length, 4)
  assert.equal(catalogue.agentModelSorts, undefined, 'no sort is made up: the picker then lists every model')
})

const experiments = () => ({
  experimentIds: [1, 2],
  flags: [
    { name: 'enable-orchestrator-model-selection', boolValue: true },
    { name: 'orchestrator-model-roles', stringValue: JSON.stringify({ orchestrators: ['gemini-4-neon', 'claude-opus-5-5'], executors: ['gemini-4-hydrogen'] }) },
  ],
})

// The Orchestrator filter in Antigravity's UI (renderer main.js, 2.36.0).
const offered = (ids, roles) => ids.filter(id => new Set(roles).has(id.replace(/-(low|medium|high|xhigh|max)$/, '')))

test("injectRoles offers magpie's entries in both Orchestrator roles, after Google's", () => {
  const families = groupsFor([MODELS[0], MODELS[1], { id: 'x/y', name: 'Y', context: 400000, efforts: ['none', 'ultra', 'high'] }])
  const before = experiments()
  const { response, found, added } = injectRoles(before, families)
  assert.equal(found, true)
  assert.equal(added, roleIds(families).length)
  const roles = JSON.parse(response.flags[1].stringValue)
  assert.deepEqual(roles.orchestrators.slice(0, 2), ['gemini-4-neon', 'claude-opus-5-5'], "Google's own stay first")
  assert.equal(roles.executors[0], 'gemini-4-hydrogen')
  const ids = families.flatMap(f => f.variants.map(v => v.id))
  assert.deepEqual(offered(ids, roles.orchestrators), ids, 'every magpie entry passes the UI filter, -ultra and -none too')
  assert.deepEqual(offered(ids, roles.executors), ids)
  assert.deepEqual(response.flags[0], before.flags[0])
  assert.equal(JSON.parse(before.flags[1].stringValue).orchestrators.length, 2, 'the response passed in is not changed')
  assert.deepEqual(JSON.parse(injectRoles(response, families).response.flags[1].stringValue), roles, 'twice: no duplicates')
})

test('injectRoles: executors only, off, and a response without the flag', () => {
  const families = groupsFor(MODELS)
  const executorsOnly = JSON.parse(injectRoles(experiments(), families, 'executors').response.flags[1].stringValue)
  assert.deepEqual(executorsOnly.orchestrators, ['gemini-4-neon', 'claude-opus-5-5'])
  assert.ok(executorsOnly.executors.includes('magpie-acme-gpt-6.2-sol'))
  const off = experiments()
  assert.equal(injectRoles(off, families, 'off').response, off)
  const none = { flags: [{ name: 'other', boolValue: true }] }
  assert.deepEqual(injectRoles(none, families), { response: none, found: false, added: 0 })
  const broken = { flags: [{ name: 'orchestrator-model-roles', stringValue: 'not json' }] }
  assert.equal(injectRoles(broken, families).response, broken)
})

test('keepMendelOnCloudCode keeps flag polls on Cloud Code and touches nothing else', () => {
  const response = { flags: [
    { name: 'use-aicode-mendel', boolValue: true },
    { name: 'shadow-call-aicode-mendel', boolValue: true },
    { name: 'orchestrator-model-roles', stringValue: '{}' },
  ] }
  const { response: out, changed } = keepMendelOnCloudCode(response)
  assert.equal(changed, true)
  assert.deepEqual(out.flags[0], { name: 'use-aicode-mendel', boolValue: false })
  assert.deepEqual(out.flags.slice(1), response.flags.slice(1))
  assert.equal(response.flags[0].boolValue, true, 'the response passed in is not changed')
  assert.equal(keepMendelOnCloudCode(out).changed, false)
  assert.equal(keepMendelOnCloudCode({ flags: [] }).changed, false)
  assert.equal(keepMendelOnCloudCode(undefined).changed, false)
})

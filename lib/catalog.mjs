// magpie's models in the model catalogue Google sends Antigravity's language server
// (v1internal:fetchAvailableModels). The response is a FetchAvailableModelsResponse,
// as the language server's own protobuf descriptors name its fields (2.36.0):
//
//   models           entry id → ModelDetails: displayName, model (the enum),
//                    apiProvider, modelProvider, maxTokens, maxOutputTokens, …
//   groupedModels    family id → ModelVariantList: the families the picker gives a
//                    level menu, as {thinkingSuffix, thinkingDisplayName} levels
//   agentModelSorts  the picker's lists; it shows the first group of the one named
//                    "Recommended" (the model selector in the app's renderer)
//
// Google's entries pass as they are, and magpie's come after them.
import { levelName } from './models.mjs'
import { placeholderEnum, placeholderNumber, BAND } from './placeholders.mjs'

// The language server sets a conversation's compaction point at maxTokens -
// max(maxOutputTokens, 40000), and takes at most 256000 of it for an entry whose
// apiProvider is GOOGLE_VERTEX, GOOGLE_GEMINI or ANTHROPIC_VERTEX
// (utils.GetCheckpointConfig, 2.36.0). Under this provider the model's window counts.
export const DEFAULT_API_PROVIDER = 'API_PROVIDER_OPENAI_RESPONSES_VERTEX'
export const CAPPED_API_PROVIDERS = new Set([
  'API_PROVIDER_GOOGLE_VERTEX', 'API_PROVIDER_GOOGLE_GEMINI', 'API_PROVIDER_ANTHROPIC_VERTEX',
])
export const DEFAULT_MAX_ENTRIES = 120

// Map a magpie model family to Antigravity's ModelProvider enum so clients that
// render built-in vendor icons by modelProvider can recognize it.
export function modelProviderFor(family) {
  const ref = String(family?.ref ?? '')
  const model = ref.includes('/') ? ref.slice(ref.indexOf('/') + 1) : ref
  const hay = `${model} ${family?.label ?? ''}`.toLowerCase()
  if (/claude|anthropic/.test(hay)) return 'MODEL_PROVIDER_ANTHROPIC'
  if (/gemini|gemma/.test(hay)) return 'MODEL_PROVIDER_GOOGLE'
  if (/(?:^|[^a-z])gpt(?:[^a-z]|$)|(?:^|[^a-z])o[134](?:[-.\s]|$)|codex|openai/.test(hay)) return 'MODEL_PROVIDER_OPENAI'
  if (/grok|(?:^|[^a-z])xai(?:[^a-z]|$)/.test(hay)) return 'MODEL_PROVIDER_XAI'
  if (/deepseek/.test(hay)) return 'MODEL_PROVIDER_DEEPSEEK'
  if (/(?:^|[^a-z])glm(?:[^a-z]|$)|chatglm|zhipu/.test(hay)) return 'MODEL_PROVIDER_GLM'
  if (/kimi|moonshot/.test(hay)) return 'MODEL_PROVIDER_KIMI'
  return 'MODEL_PROVIDER_GOOGLE'
}

// ModelDetails for one variant. maxOutputTokens leaves at least half the window to
// the conversation.
function describe(family, variant, n, apiProvider) {
  return {
    displayName: variant.label,
    model: placeholderEnum(n),
    apiProvider,
    modelProvider: modelProviderFor(family),
    maxTokens: family.context,
    maxOutputTokens: Math.max(1024, Math.min(family.output, Math.floor(family.context / 2))),
    supportsImages: family.images,
    supportsThinking: variant.effort !== '',
    recommended: true,
    // magpie keeps its own allowances; Google's quota has nothing to say of these
    quotaInfo: { remainingFraction: 1 },
    tagTitle: 'magpie',
    tagDescription: `magpie · ${family.ref}`,
  }
}

// The level a family's menu starts on: high, else the one in the middle.
function startLevel(efforts) {
  return efforts.includes('high') ? 'high' : efforts[Math.floor((efforts.length - 1) / 2)]
}

// The sorts with ids added to the first group of "Recommended" (else of the first
// sort). A catalogue without sorts is left without: the picker then lists every
// model, magpie's among them.
function intoRecommended(sorts, ids) {
  if (!Array.isArray(sorts) || !sorts.length || !ids.length) return sorts
  let at = sorts.findIndex(s => String(s?.displayName ?? '').toLowerCase() === 'recommended')
  if (at < 0) at = 0
  return sorts.map((sort, i) => {
    if (i !== at) return sort
    const groups = Array.isArray(sort?.groups) && sort.groups.length ? sort.groups : [{ modelIds: [] }]
    const [head, ...rest] = groups
    const have = new Set(head?.modelIds ?? [])
    return { ...sort, groups: [{ ...head, modelIds: [...(head?.modelIds ?? []), ...ids.filter(id => !have.has(id))] }, ...rest] }
  })
}

export function injectCatalogue(catalogue, families, pool, options = {}) {
  const apiProvider = options.apiProvider || DEFAULT_API_PROVIDER
  const limit = Math.min(
    Number.isInteger(options.maxEntries) && options.maxEntries > 0 ? options.maxEntries : DEFAULT_MAX_ENTRIES,
    BAND.to - BAND.from + 1)
  const google = catalogue?.models && typeof catalogue.models === 'object' ? catalogue.models : {}
  const googleFamilies = catalogue?.groupedModels && typeof catalogue.groupedModels === 'object' ? catalogue.groupedModels : {}

  // Reserve whole standard families first, including those later in the list.
  // Account for Google's enums up front so saved Fast bindings cannot crowd them out.
  const googleNumbers = new Set(Object.values(google).map(e => placeholderNumber(e?.model))
    .filter(n => Number.isInteger(n) && n >= BAND.from && n <= BAND.to))
  const capacity = BAND.to - BAND.from + 1 - googleNumbers.size
  const full = capacity < limit ? 'placeholders' : 'maxEntries'
  let room = Math.min(limit, capacity)
  const chosen = []
  const skipped = []
  const previousIds = new Map()
  for (const f of families) {
    const standard = f.variants.filter(v => !v.serviceTier)
    if (Object.hasOwn(googleFamilies, f.group) || standard.some(v => Object.hasOwn(google, v.id))) {
      skipped.push({ ref: f.ref, why: 'clash' })
    } else if (standard.length > room) {
      skipped.push({ ref: f.ref, why: full })
    } else {
      chosen.push({ family: f, variants: standard })
      room -= standard.length
      for (const v of standard) if (v.previousId) previousIds.set(v.id, v.previousId)
    }
  }
  if (!chosen.length) return { catalogue, added: [], skipped, offered: [] }

  // Bind all ordinary IDs before optional ones, but keep each menu together.
  const ids = chosen.flatMap(({ variants }) => variants.map(v => v.id))
  for (const { family, variants } of chosen) {
    for (const v of family.variants) {
      if (!v.serviceTier) continue
      if (!room || Object.hasOwn(google, v.id)) {
        skipped.push({ ref: family.ref, id: v.id, why: room ? 'clash' : full })
        continue
      }
      variants.push(v)
      ids.push(v.id)
      room--
    }
  }
  const numbers = pool.bind(ids, googleNumbers, previousIds)
  const models = { ...google }
  const groupedModels = { ...googleFamilies }
  const added = []
  const offered = []
  for (const { family: f, variants } of chosen) {
    const placed = variants.filter(v => numbers.has(v.id))
    if (placed.length < variants.length) skipped.push({ ref: f.ref, why: 'placeholders' })
    if (!placed.length) continue
    offered.push({ ...f, variants: placed, efforts: placed.map(v => v.effort).filter(Boolean) })
    for (const v of placed) {
      models[v.id] = describe(f, v, numbers.get(v.id), apiProvider)
      added.push(v.id)
    }
    // Ungroup Fast entries for pickers that only recognize standard thinking suffixes.
    // Keep their IDs, enum bindings and display names identical to the grouped mode.
    const menuVariants = placed.filter(v => v.suffix && !(options.gptFastStandalone && v.serviceTier))
    if (menuVariants.length) {
      const standardSuffixes = menuVariants.filter(v => !v.serviceTier).map(v => v.suffix)
      const defaultSuffix = standardSuffixes.length
        ? startLevel(standardSuffixes)
        : startLevel(menuVariants.map(v => v.suffix))
      groupedModels[f.group] = {
        displayName: f.label,
        supportedThinkingLevels: menuVariants.map(v => ({
          thinkingSuffix: v.suffix,
          thinkingDisplayName: v.thinkingLabel || levelName(v.effort),
        })),
        defaultThinkingSuffix: defaultSuffix,
      }
    }
  }
  const hideGoogle = options.showGoogleModels === false && added.length > 0
  const sorts = hideGoogle && Array.isArray(catalogue.agentModelSorts)
    ? catalogue.agentModelSorts.map(sort => ({ ...sort, groups: Array.isArray(sort?.groups)
      ? sort.groups.map(group => ({ ...group, modelIds: [] })) : [] }))
    : catalogue.agentModelSorts
  if (hideGoogle) {
    for (const id of Object.keys(google)) delete models[id]
    for (const id of Object.keys(googleFamilies)) delete groupedModels[id]
  }
  return {
    catalogue: {
      ...catalogue, models, groupedModels, agentModelSorts: intoRecommended(sorts, added),
      ...(hideGoogle ? { defaultAgentModelId: added[0] } : {}),
    },
    added,
    skipped,
    offered,
  }
}

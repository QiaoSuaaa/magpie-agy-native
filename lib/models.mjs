// magpie's models as catalogue families: one family per magpie model, one variant
// per reasoning level, each variant one entry of Antigravity's model picker.
import { createHash } from 'node:crypto'

export const ID_PREFIX = 'magpie-'
const DEFAULT_CONTEXT = 200000
const DEFAULT_OUTPUT = 32768
// Smaller windows are speech, embedding or image models, not ones an agent can run on.
const MIN_CONTEXT = 16000
const LEVEL_NAMES = {
  none: 'None', minimal: 'Minimal', low: 'Low', medium: 'Medium', high: 'High',
  xhigh: 'Extra High', max: 'Max', ultra: 'Ultra',
}

function positive(value) {
  const n = Number(value)
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0
}

export function levelName(level) {
  return LEVEL_NAMES[level] ?? level.charAt(0).toUpperCase() + level.slice(1)
}

// One model as magpie describes it: the agent connect() shape
// ({id, name, context, output, images, efforts}) or the gateway's /v1/models shape.
export function normalizeModel(m) {
  if (!m || typeof m.id !== 'string' || !m.id.trim()) return undefined
  const efforts = Array.isArray(m.efforts) ? m.efforts
    : Array.isArray(m.reasoning_levels) ? m.reasoning_levels : []
  const images = typeof m.images === 'boolean' ? m.images
    : Array.isArray(m.modalities?.input) ? m.modalities.input.includes('image') : false
  const name = typeof m.name === 'string' && m.name.trim() ? m.name.trim()
    : typeof m.display_name === 'string' && m.display_name.trim() ? m.display_name.trim() : m.id
  const rawTiers = Array.isArray(m.serviceTiers) ? m.serviceTiers
    : Array.isArray(m.service_tiers) ? m.service_tiers : undefined
  const serviceTiers = rawTiers
    ? [...new Set(rawTiers.map(t => (typeof t === 'string' ? t : t?.id)).filter(t => typeof t === 'string' && t.trim()).map(t => t.trim().toLowerCase()))]
    : undefined
  return {
    id: m.id.trim(),
    name,
    context: positive(m.context ?? m.context_window ?? m.context_length),
    output: positive(m.output ?? m.max_output_tokens),
    images,
    efforts: [...new Set(efforts.filter(e => typeof e === 'string' && /^[a-z0-9_-]{1,20}$/.test(e)))],
    ...(serviceTiers ? { serviceTiers } : {}),
  }
}

export function isGptFastCandidate(m) {
  if (!m || typeof m.id !== 'string') return false
  const modelPart = m.id.includes('/') ? m.id.slice(m.id.indexOf('/') + 1) : m.id
  if (!/(?:^|[-_./])gpt(?:[-_.\d]|$)/i.test(modelPart)) return false
  if (Array.isArray(m.serviceTiers)) return m.serviceTiers.includes('priority')
  return true
}

export function slugOf(ref) {
  return ref.toLowerCase().replace(/[^a-z0-9.]+/g, '-').replace(/-{2,}/g, '-').replace(/^-+|-+$/g, '') || 'model'
}

// The families of magpie's models. A family's id is `magpie-<provider>-<model>`; a
// variant is `<family>-<suffix>`, the way Antigravity's picker joins a family and a
// thinking level, or the family id itself for a model without levels. Ids depend on
// the model alone, so they stay put across restarts and model list changes.
export function groupsFor(models, { excludeProviders = [], gptFastModels = false } = {}) {
  const excluded = new Set(
    (Array.isArray(excludeProviders) ? excludeProviders : [])
      .filter(p => typeof p === 'string' && p.trim())
      .map(p => p.trim().toLowerCase()),
  )
  const seen = new Set()
  const families = []
  for (const raw of models || []) {
    const m = normalizeModel(raw)
    if (!m || seen.has(m.id)) continue
    if (m.context && m.context < MIN_CONTEXT) continue
    const provider = m.id.includes('/') ? m.id.slice(0, m.id.indexOf('/')) : 'magpie'
    if (excluded.has(provider.toLowerCase())) continue
    seen.add(m.id)
    const label = m.name.includes(' · ') ? m.name : `${m.name} · ${provider}`
    families.push({
      ref: m.id,
      // magpie's label names the provider already ("Grok 4.7 · Acme's API")
      label,
      context: m.context || DEFAULT_CONTEXT,
      output: m.output || DEFAULT_OUTPUT,
      images: m.images,
      efforts: m.efforts,
      fastEligible: isGptFastCandidate(m),
    })
  }
  // Named in ref order, so a clash always renames the same model.
  const taken = new Set()
  const buildVariants = (f, base) => {
    if (f.efforts.length) {
      const standard = f.efforts.map(e => ({
        id: `${base}-${e}`,
        effort: e,
        suffix: e,
        thinkingLabel: levelName(e),
        label: `${f.label} (${levelName(e)})`,
      }))
      if (!f.fastEligible) return standard
      const fast = f.efforts.map(e => ({
        id: `${base}-${e}-fast`,
        effort: e,
        suffix: `${e}-fast`,
        thinkingLabel: `${levelName(e)} (Fast)`,
        serviceTier: 'priority',
        label: `${f.label} (${levelName(e)} · Fast)`,
      }))
      return [...standard, ...fast]
    }
    if (f.fastEligible) {
      return [
        { id: `${base}-standard`, previousId: base, effort: '', suffix: 'standard', thinkingLabel: 'Standard', label: f.label },
        { id: `${base}-fast`, effort: '', suffix: 'fast', thinkingLabel: 'Fast', serviceTier: 'priority', label: `${f.label} (Fast)` },
      ]
    }
    return [{ id: base, effort: '', label: f.label }]
  }
  for (const f of [...families].sort((a, b) => (a.ref < b.ref ? -1 : a.ref > b.ref ? 1 : 0))) {
    let id = ID_PREFIX + slugOf(f.ref)
    let variants = buildVariants(f, id)
    if ([id, ...variants.map(v => v.id)].some(x => taken.has(x))) {
      id = `${id}-${createHash('sha256').update(f.ref).digest('hex').slice(0, 6)}`
      variants = buildVariants(f, id)
    }
    // Reserve the same names with Fast on or off. A stale picker may still
    // send a hidden Fast ID, but it must never select a different model.
    f.group = id
    f.variants = gptFastModels ? variants : variants.filter(v => !v.serviceTier)
    taken.add(id)
    for (const v of variants) taken.add(v.id)
  }
  return families
}

const indexes = new WeakMap()

// The magpie model and level an entry id stands for, if it is one of these families'.
export function resolveVariant(modelId, families) {
  if (typeof modelId !== 'string' || !modelId.startsWith(ID_PREFIX)) return undefined
  let index = indexes.get(families)
  if (!index) {
    index = new Map()
    for (const f of families) {
      for (const v of f.variants) {
        const route = { ref: f.ref, effort: v.effort, ...(v.serviceTier ? { serviceTier: v.serviceTier } : {}), group: f }
        index.set(v.id, route)
        if (v.previousId) index.set(v.previousId, route)
        // Standard variants come first. An enabled Fast route replaces this
        // fallback, otherwise a saved Fast selection resumes at ordinary rates.
        if (f.fastEligible && !v.serviceTier) index.set(`${v.previousId || v.id}-fast`, route)
      }
    }
    indexes.set(families, index)
  }
  return index.get(modelId)
}

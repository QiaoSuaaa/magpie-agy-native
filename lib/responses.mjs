// Translation between Antigravity's inner Gemini GenerateContentRequest/Response
// and magpie's OpenAI Responses endpoint (/v1/responses). Used for model variants
// that carry an explicit service_tier (such as GPT Fast = "priority"), since
// magpie's Gemini bridge does not forward service_tier.
import { numericSchemas, toolResultsFromUser } from './gemini.mjs'

export const RESPONSES_PATH = '/v1/responses'

const SCHEMA_TYPES = {
  OBJECT: 'object',
  STRING: 'string',
  NUMBER: 'number',
  INTEGER: 'integer',
  BOOLEAN: 'boolean',
  ARRAY: 'array',
  NULL: 'null',
}

export function sanitizeSchema(node) {
  if (Array.isArray(node)) return node.map(sanitizeSchema)
  if (!node || typeof node !== 'object') return node
  const out = {}
  for (const [key, value] of Object.entries(node)) {
    if (key === 'type' && typeof value === 'string' && Object.hasOwn(SCHEMA_TYPES, value.toUpperCase())) {
      out[key] = SCHEMA_TYPES[value.toUpperCase()]
    } else {
      out[key] = sanitizeSchema(value)
    }
  }
  return numericSchemas(out)
}

function textFromParts(parts) {
  if (!Array.isArray(parts)) return ''
  return parts.map(p => (typeof p?.text === 'string' ? p.text : '')).filter(Boolean).join('\n\n')
}

function safeJsonParse(raw) {
  if (raw && typeof raw === 'object') return raw
  if (typeof raw !== 'string' || !raw.trim()) return {}
  try {
    const parsed = JSON.parse(raw)
    return parsed && typeof parsed === 'object' ? parsed : { value: parsed }
  } catch {
    return {}
  }
}

export function responsesRequest(request, { model, effort = '', serviceTier = '', stream = true } = {}) {
  const out = {
    model,
    input: [],
    stream: Boolean(stream),
    store: false,
  }
  if (serviceTier) out.service_tier = serviceTier
  if (effort) {
    out.reasoning = effort === 'none' ? { effort: 'none' } : { effort, summary: 'auto' }
  }

  const instructions = textFromParts(request?.systemInstruction?.parts)
  if (instructions) out.instructions = instructions

  const contents = Array.isArray(request?.contents) ? toolResultsFromUser(structuredClone(request.contents)) : []
  const pendingByName = new Map()
  let callSeq = 0

  const nextCallId = (name, givenId) => {
    const id = typeof givenId === 'string' && givenId.trim() ? givenId.trim() : `call_${++callSeq}`
    const queue = pendingByName.get(name) || []
    queue.push(id)
    pendingByName.set(name, queue)
    return id
  }

  const matchCallId = (name, givenId) => {
    if (typeof givenId === 'string' && givenId.trim()) return givenId.trim()
    const queue = pendingByName.get(name)
    if (queue && queue.length) return queue.shift()
    return `call_${++callSeq}`
  }

  for (const content of contents) {
    const role = content?.role === 'model' ? 'assistant' : 'user'
    const parts = Array.isArray(content?.parts) ? content.parts : []
    let buffer = []
    const flush = () => {
      if (!buffer.length) return
      out.input.push({ type: 'message', role, content: buffer })
      buffer = []
    }
    for (const part of parts) {
      if (!part || typeof part !== 'object') continue
      if (role === 'assistant') {
        if (part.thought) continue
        if (typeof part.text === 'string' && part.text.length > 0) {
          buffer.push({ type: 'output_text', text: part.text })
        } else if (part.functionCall && typeof part.functionCall.name === 'string') {
          flush()
          const callId = nextCallId(part.functionCall.name, part.functionCall.id)
          out.input.push({
            type: 'function_call',
            call_id: callId,
            name: part.functionCall.name,
            arguments: JSON.stringify(part.functionCall.args ?? {}),
          })
        }
      } else {
        if (typeof part.text === 'string' && part.text.length > 0) {
          buffer.push({ type: 'input_text', text: part.text })
        } else if (part.inlineData?.data) {
          const mime = part.inlineData.mimeType || 'image/png'
          buffer.push({ type: 'input_image', image_url: `data:${mime};base64,${part.inlineData.data}` })
        } else if (part.functionResponse && typeof part.functionResponse.name === 'string') {
          flush()
          const callId = matchCallId(part.functionResponse.name, part.functionResponse.id)
          const payload = part.functionResponse.response
          const output = typeof payload === 'string' ? payload : JSON.stringify(payload ?? {})
          out.input.push({
            type: 'function_call_output',
            call_id: callId,
            output,
          })
        }
      }
    }
    flush()
  }

  if (Array.isArray(request?.tools)) {
    const tools = []
    for (const entry of request.tools) {
      for (const decl of entry?.functionDeclarations || []) {
        if (!decl?.name) continue
        const params = decl.parameters ?? decl.parametersJsonSchema ?? { type: 'object', properties: {} }
        tools.push({
          type: 'function',
          name: decl.name,
          description: typeof decl.description === 'string' ? decl.description : '',
          parameters: sanitizeSchema(structuredClone(params)),
        })
      }
    }
    if (tools.length) out.tools = tools
  }

  const mode = String(request?.toolConfig?.functionCallingConfig?.mode || '').toUpperCase()
  if (mode === 'NONE') out.tool_choice = 'none'
  else if (mode === 'ANY') out.tool_choice = 'required'
  else if (mode === 'AUTO') out.tool_choice = 'auto'

  const cfg = request?.generationConfig
  if (cfg && typeof cfg === 'object') {
    if (Number.isInteger(cfg.maxOutputTokens) && cfg.maxOutputTokens > 0) out.max_output_tokens = cfg.maxOutputTokens
    if (typeof cfg.temperature === 'number' && Number.isFinite(cfg.temperature)) out.temperature = cfg.temperature
    if (typeof cfg.topP === 'number' && Number.isFinite(cfg.topP)) out.top_p = cfg.topP
  }

  return out
}

export function usageFromResponses(usage) {
  if (!usage || typeof usage !== 'object') return undefined
  const out = {}
  if (Number.isFinite(usage.input_tokens)) out.promptTokenCount = usage.input_tokens
  if (Number.isFinite(usage.output_tokens)) out.candidatesTokenCount = usage.output_tokens
  if (Number.isFinite(usage.total_tokens)) out.totalTokenCount = usage.total_tokens
  const cached = usage.input_tokens_details?.cached_tokens
  if (Number.isFinite(cached) && cached > 0) out.cachedContentTokenCount = cached
  const reasoning = usage.output_tokens_details?.reasoning_tokens
  if (Number.isFinite(reasoning) && reasoning > 0) out.thoughtsTokenCount = reasoning
  return Object.keys(out).length ? out : undefined
}

export function responsesToGemini(resp) {
  const parts = []
  for (const item of resp?.output || []) {
    if (!item || typeof item !== 'object') continue
    if (item.type === 'reasoning') {
      for (const s of item.summary || []) {
        if (typeof s?.text === 'string' && s.text) parts.push({ text: s.text, thought: true })
      }
    } else if (item.type === 'message') {
      for (const c of item.content || []) {
        if ((c?.type === 'output_text' || c?.type === 'text') && typeof c.text === 'string' && c.text) {
          parts.push({ text: c.text })
        }
      }
    } else if (item.type === 'function_call' && typeof item.name === 'string') {
      parts.push({
        functionCall: {
          ...(item.call_id || item.id ? { id: item.call_id || item.id } : {}),
          name: item.name,
          args: safeJsonParse(item.arguments),
        },
      })
    }
  }
  const usageMetadata = usageFromResponses(resp?.usage)
  return {
    candidates: [{ content: { role: 'model', parts }, finishReason: 'STOP', index: 0 }],
    ...(usageMetadata ? { usageMetadata } : {}),
  }
}

export class ResponsesStreamConverter {
  constructor() {
    this.calls = new Map()
  }

  push(raw) {
    let evt
    try {
      evt = JSON.parse(raw)
    } catch {
      return []
    }
    if (!evt || typeof evt !== 'object') return []
    const type = evt.type || ''

    if (evt.error || type === 'error' || type === 'response.failed') {
      const msg = evt.error?.message || evt.response?.error?.message || 'Responses stream failed'
      return [{ error: { message: msg } }]
    }

    if ((type === 'response.reasoning_summary_text.delta' || type === 'response.reasoning_text.delta') && typeof evt.delta === 'string' && evt.delta) {
      return [{ candidates: [{ content: { role: 'model', parts: [{ text: evt.delta, thought: true }] }, index: 0 }] }]
    }

    if (type === 'response.output_text.delta' && typeof evt.delta === 'string' && evt.delta) {
      return [{ candidates: [{ content: { role: 'model', parts: [{ text: evt.delta }] }, index: 0 }] }]
    }

    if (type === 'response.output_item.added' && evt.item?.type === 'function_call') {
      const key = evt.item.id || evt.item.call_id || `idx_${evt.output_index ?? this.calls.size}`
      this.calls.set(key, {
        id: evt.item.call_id || evt.item.id || key,
        name: evt.item.name || '',
        args: typeof evt.item.arguments === 'string' ? evt.item.arguments : '',
        emitted: false,
      })
      return []
    }

    if (type === 'response.function_call_arguments.delta' && typeof evt.delta === 'string') {
      const key = evt.item_id || `idx_${evt.output_index ?? 0}`
      const entry = this.calls.get(key)
      if (entry) entry.args += evt.delta
      return []
    }

    if (type === 'response.output_item.done' && evt.item?.type === 'function_call') {
      const key = evt.item.id || evt.item.call_id || `idx_${evt.output_index ?? 0}`
      const entry = this.calls.get(key)
      if (entry?.emitted) return []
      const name = evt.item.name || entry?.name || ''
      if (!name) return []
      const id = evt.item.call_id || evt.item.id || entry?.id
      const rawArgs = typeof evt.item.arguments === 'string' && evt.item.arguments.length ? evt.item.arguments : (entry?.args || '')
      if (entry) entry.emitted = true
      return [{
        candidates: [{
          content: {
            role: 'model',
            parts: [{ functionCall: { ...(id ? { id } : {}), name, args: safeJsonParse(rawArgs) } }],
          },
          index: 0,
        }],
      }]
    }

    if (type === 'response.completed') {
      const chunks = []
      for (const entry of this.calls.values()) {
        if (!entry.emitted && entry.name) {
          entry.emitted = true
          chunks.push({
            candidates: [{
              content: {
                role: 'model',
                parts: [{ functionCall: { ...(entry.id ? { id: entry.id } : {}), name: entry.name, args: safeJsonParse(entry.args) } }],
              },
              index: 0,
            }],
          })
        }
      }
      const usageMetadata = usageFromResponses(evt.response?.usage)
      chunks.push({
        candidates: [{ content: { role: 'model', parts: [] }, finishReason: 'STOP', index: 0 }],
        ...(usageMetadata ? { usageMetadata } : {}),
      })
      return chunks
    }

    return []
  }
}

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

// Invalid or partial JSON must never become a call with default arguments.
function toolPart(item) {
  if (!item.name || (item.status && item.status !== 'completed')) return
  let args = item.arguments
  if (typeof args === 'string') {
    try { args = JSON.parse(args) } catch { return }
  }
  if (!args || typeof args !== 'object' || Array.isArray(args)) return
  const id = item.call_id || item.id
  return { functionCall: { ...(id ? { id } : {}), name: item.name, args } }
}

const FILE_EXTENSIONS = new Map([
  ['text/plain', 'txt'], ['text/markdown', 'md'], ['application/msword', 'doc'],
  ['application/vnd.ms-excel', 'xls'], ['application/vnd.ms-powerpoint', 'ppt'],
  ['application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'docx'],
  ['application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'xlsx'],
  ['application/vnd.openxmlformats-officedocument.presentationml.presentation', 'pptx'],
])

function inlinePartToResponses(inlineData) {
  if (!inlineData?.data) return undefined
  const mime = typeof inlineData.mimeType === 'string' && inlineData.mimeType.trim()
    ? inlineData.mimeType.trim()
    : 'image/png'
  const dataUrl = `data:${mime};base64,${inlineData.data}`
  if (/^image\//i.test(mime)) {
    return { type: 'input_image', image_url: dataUrl }
  }
  const type = mime.split(';')[0].trim().toLowerCase()
  const ext = FILE_EXTENSIONS.get(type) || /\/([a-z0-9]{1,12})$/.exec(type)?.[1]
  const suffix = ext || /\.([a-z0-9]{1,12})$/i.exec(inlineData.displayName || '')?.[1]
  const filename = suffix ? `attachment.${suffix}` : 'attachment'
  return { type: 'input_file', filename, file_data: dataUrl }
}

function finishReasonFromResponses(resp) {
  if (resp?.status === 'incomplete') {
    const reason = resp?.incomplete_details?.reason
    if (reason === 'max_output_tokens') return 'MAX_TOKENS'
    if (reason === 'content_filter') return 'SAFETY'
  }
  return 'STOP'
}

export function responsesRequest(request, { model, effort = '', serviceTier = '', stream = true } = {}) {
  const out = {
    model,
    input: [],
    stream: Boolean(stream),
    store: false,
  }
  if (serviceTier) out.service_tier = serviceTier
  if (typeof request?.sessionId === 'string' && request.sessionId.trim()) {
    out.prompt_cache_key = `agy-${request.sessionId.trim()}`
  }
  if (effort) {
    out.reasoning = effort === 'none' ? { effort: 'none' } : { effort, summary: 'auto' }
  }

  const instructions = textFromParts(request?.systemInstruction?.parts)
  if (instructions) out.instructions = instructions

  const contents = Array.isArray(request?.contents) ? toolResultsFromUser(structuredClone(request.contents)) : []
  const pendingByName = new Map()
  const reservedIds = new Set()
  for (const content of contents) {
    for (const part of Array.isArray(content?.parts) ? content.parts : []) {
      const id = part?.functionCall?.id ?? part?.functionResponse?.id
      if (typeof id === 'string') reservedIds.add(id.trim())
    }
  }
  let callSeq = 0
  const generateId = () => {
    let id
    do { id = `call_${++callSeq}` } while (reservedIds.has(id))
    return id
  }

  const nextCallId = (name, givenId) => {
    const id = typeof givenId === 'string' && givenId.trim() ? givenId.trim() : generateId()
    const queue = pendingByName.get(name) || []
    queue.push(id)
    pendingByName.set(name, queue)
    return id
  }

  const matchCallId = (name, givenId) => {
    const queue = pendingByName.get(name)
    if (typeof givenId === 'string' && givenId.trim()) {
      const id = givenId.trim()
      const index = queue?.indexOf(id) ?? -1
      if (index >= 0) queue.splice(index, 1)
      return id
    }
    return queue?.shift() ?? generateId()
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
          const item = inlinePartToResponses(part.inlineData)
          if (item) buffer.push(item)
        } else if (part.functionResponse && typeof part.functionResponse.name === 'string') {
          flush()
          const callId = matchCallId(part.functionResponse.name, part.functionResponse.id)
          const payload = part.functionResponse.response
          const textOutput = typeof payload === 'string' ? payload : JSON.stringify(payload ?? {})
          const extraItems = []
          if (Array.isArray(part.functionResponse.parts)) {
            for (const fp of part.functionResponse.parts) {
              if (fp?.inlineData?.data) {
                const item = inlinePartToResponses(fp.inlineData)
                if (item) extraItems.push(item)
              } else if (typeof fp?.text === 'string' && fp.text.length > 0) {
                extraItems.push({ type: 'input_text', text: fp.text })
              }
            }
          }
          const output = extraItems.length
            ? [{ type: 'input_text', text: textOutput }, ...extraItems]
            : textOutput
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
  // Responses includes reasoning in output_tokens. Gemini reports it separately.
  const reasoning = usage.output_tokens_details?.reasoning_tokens
  if (Number.isFinite(reasoning) && reasoning > 0) out.thoughtsTokenCount = reasoning
  if (Number.isFinite(usage.output_tokens)) {
    out.candidatesTokenCount = Math.max(0, usage.output_tokens - (out.thoughtsTokenCount ?? 0))
  }
  if (Number.isFinite(usage.total_tokens)) out.totalTokenCount = usage.total_tokens
  const cached = usage.input_tokens_details?.cached_tokens
  if (Number.isFinite(cached) && cached > 0) out.cachedContentTokenCount = cached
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
    } else if (item.type === 'function_call' && (!resp.status || resp.status === 'completed')) {
      const part = toolPart(item)
      if (part) parts.push(part)
    }
  }
  const usageMetadata = usageFromResponses(resp?.usage)
  return {
    candidates: [{ content: { role: 'model', parts }, finishReason: finishReasonFromResponses(resp), index: 0 }],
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

    // Wait for the response status before handing any calls to the client. An
    // output_item.done event can still be followed by response.incomplete.
    if ((type === 'response.output_item.added' || type === 'response.output_item.done') && evt.item?.type === 'function_call') {
      const key = evt.item.id || evt.item.call_id || `idx_${evt.output_index ?? 0}`
      const prior = this.calls.get(key)
      this.calls.set(key, {
        ...prior, ...evt.item,
        status: evt.item.status,
        arguments: evt.item.arguments || prior?.arguments || '',
      })
      return []
    }

    if (type === 'response.function_call_arguments.delta' || type === 'response.function_call_arguments.done') {
      const entry = this.calls.get(evt.item_id || `idx_${evt.output_index ?? 0}`)
      if (entry && typeof evt.delta === 'string') entry.arguments += evt.delta
      if (entry && typeof evt.arguments === 'string') entry.arguments = evt.arguments
      return []
    }

    if (type === 'response.completed' || type === 'response.incomplete') {
      const chunks = []
      if (type === 'response.completed' && (!evt.response?.status || evt.response.status === 'completed')) {
        const calls = evt.response?.output?.filter(item => item?.type === 'function_call')
        for (const item of calls?.length ? calls : this.calls.values()) {
          const part = toolPart(item)
          if (part) chunks.push({ candidates: [{ content: { role: 'model', parts: [part] }, index: 0 }] })
        }
      }
      this.calls.clear()
      const usageMetadata = usageFromResponses(evt.response?.usage)
      const finishReason = finishReasonFromResponses(
        type === 'response.incomplete' && evt.response && !evt.response.status
          ? { ...evt.response, status: 'incomplete' }
          : evt.response,
      )
      chunks.push({
        candidates: [{ content: { role: 'model', parts: [] }, finishReason, index: 0 }],
        ...(usageMetadata ? { usageMetadata } : {}),
      })
      return chunks
    }

    return []
  }
}

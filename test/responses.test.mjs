import { test } from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'
import { once } from 'node:events'
import { groupsFor, resolveVariant } from '../lib/models.mjs'
import { injectCatalogue } from '../lib/catalog.mjs'
import { PlaceholderPool } from '../lib/placeholders.mjs'
import { responsesRequest, responsesToGemini, ResponsesStreamConverter, RESPONSES_PATH } from '../lib/responses.mjs'
import { createProxy } from '../lib/proxy.mjs'
import { request } from './request.mjs'
import { tempDir } from './tempdir.mjs'

test('groupsFor adds GPT Fast thinking-level variants inside the GPT family when gptFastModels is enabled', () => {
  const models = [
    { id: 'codex/gpt-6.2-sol', name: 'GPT-6.2 Sol · ChatGPT', efforts: ['medium', 'high'], context: 272000, output: 64000, images: true },
    { id: 'codex/gpt-5-plain', name: 'GPT-5 Plain · ChatGPT', efforts: [] },
    { id: 'agy-cli/gemini-4-neon', name: 'Gemini 4 Neon · Antigravity', efforts: ['medium', 'high'] },
    { id: 'custom/gpt-no-priority', name: 'GPT Local · Custom', efforts: ['high'], service_tiers: [{ id: 'flex' }] },
  ]
  const plain = groupsFor(models, { gptFastModels: false })
  assert.equal(plain.length, 4)
  assert.deepEqual(plain[0].variants.map(v => v.id), [
    'magpie-codex-gpt-6.2-sol-medium',
    'magpie-codex-gpt-6.2-sol-high',
  ])

  const withFast = groupsFor(models, { gptFastModels: true })
  assert.equal(withFast.length, 4)
  assert.equal(withFast[0].label, 'GPT-6.2 Sol · ChatGPT')
  assert.equal(withFast[0].group, 'magpie-codex-gpt-6.2-sol')
  assert.deepEqual(withFast[0].variants.map(v => v.id), [
    'magpie-codex-gpt-6.2-sol-medium',
    'magpie-codex-gpt-6.2-sol-high',
    'magpie-codex-gpt-6.2-sol-medium-fast',
    'magpie-codex-gpt-6.2-sol-high-fast',
  ])
  assert.deepEqual(withFast[1].variants.map(v => v.id), [
    'magpie-codex-gpt-5-plain-standard',
    'magpie-codex-gpt-5-plain-fast',
  ])

  const resolvedFast = resolveVariant('magpie-codex-gpt-6.2-sol-high-fast', withFast)
  assert.equal(resolvedFast.ref, 'codex/gpt-6.2-sol')
  assert.equal(resolvedFast.effort, 'high')
  assert.equal(resolvedFast.serviceTier, 'priority')

  const resolvedNormal = resolveVariant('magpie-codex-gpt-6.2-sol-high', withFast)
  assert.equal(resolvedNormal.ref, 'codex/gpt-6.2-sol')
  assert.equal(resolvedNormal.serviceTier, undefined)

  const dir = tempDir('agy-native-fast-cat-')
  const pool = new PlaceholderPool(path.join(dir, 'placeholders.json'))
  const { catalogue } = injectCatalogue({ models: {}, groupedModels: {}, agentModelSorts: [] }, withFast, pool)
  for (const suffix of ['high', 'high-fast']) {
    const model = catalogue.models[`magpie-codex-gpt-6.2-sol-${suffix}`]
    assert.equal(model.maxTokens, 272000)
    assert.equal(model.maxOutputTokens, 64000)
    assert.equal(model.supportsImages, true)
    assert.equal(model.apiProvider, 'API_PROVIDER_OPENAI_RESPONSES_VERTEX')
  }
  assert.deepEqual(catalogue.groupedModels['magpie-codex-gpt-6.2-sol'], {
    displayName: 'GPT-6.2 Sol · ChatGPT',
    supportedThinkingLevels: [
      { thinkingSuffix: 'medium', thinkingDisplayName: 'Medium' },
      { thinkingSuffix: 'high', thinkingDisplayName: 'High' },
      { thinkingSuffix: 'medium-fast', thinkingDisplayName: 'Medium (Fast)' },
      { thinkingSuffix: 'high-fast', thinkingDisplayName: 'High (Fast)' },
    ],
    defaultThinkingSuffix: 'high',
  })
  assert.deepEqual(catalogue.groupedModels['magpie-codex-gpt-5-plain'], {
    displayName: 'GPT-5 Plain · ChatGPT',
    supportedThinkingLevels: [
      { thinkingSuffix: 'standard', thinkingDisplayName: 'Standard' },
      { thinkingSuffix: 'fast', thinkingDisplayName: 'Fast' },
    ],
    defaultThinkingSuffix: 'standard',
  })
})

test('responsesRequest translates Gemini contents, tools, schemas, effort, and service_tier', () => {
  const req = responsesRequest({
    systemInstruction: { parts: [{ text: 'Be concise.' }] },
    contents: [
      { role: 'user', parts: [{ text: 'Check file' }, { inlineData: { mimeType: 'image/png', data: 'AAAA' } }] },
      { role: 'model', parts: [{ text: 'thinking...', thought: true }, { functionCall: { name: 'read_file', args: { path: 'a.txt' } } }] },
      { role: 'model', parts: [{ functionResponse: { name: 'read_file', response: { content: 'hello' } } }] },
    ],
    tools: [{
      functionDeclarations: [{
        name: 'read_file',
        description: 'Read a file',
        parameters: {
          type: 'OBJECT',
          properties: { path: { type: 'STRING', minLength: '1' } },
          required: ['path'],
        },
      }],
    }],
    toolConfig: { functionCallingConfig: { mode: 'AUTO' } },
    generationConfig: { maxOutputTokens: 2048, temperature: 0.2 },
  }, { model: 'codex/gpt-6.2-sol', effort: 'high', serviceTier: 'priority', stream: true })

  assert.equal(req.model, 'codex/gpt-6.2-sol')
  assert.equal(req.service_tier, 'priority')
  assert.equal(req.stream, true)
  assert.equal(req.store, false)
  assert.deepEqual(req.reasoning, { effort: 'high', summary: 'auto' })
  assert.equal(req.instructions, 'Be concise.')
  assert.equal(req.max_output_tokens, 2048)
  assert.equal(req.temperature, 0.2)
  assert.equal(req.tool_choice, 'auto')
  assert.equal(req.tools[0].parameters.type, 'object')
  assert.equal(req.tools[0].parameters.properties.path.type, 'string')
  assert.equal(req.tools[0].parameters.properties.path.minLength, 1)

  assert.equal(req.input[0].role, 'user')
  assert.equal(req.input[0].content[1].type, 'input_image')
  assert.equal(req.input[1].type, 'function_call')
  assert.equal(req.input[2].type, 'function_call_output')
  assert.equal(req.input[2].call_id, req.input[1].call_id)
})

test('responsesRequest sets prompt_cache_key, handles non-image inlineData and tool images', () => {
  const req = responsesRequest({
    sessionId: '1581920093145752352',
    contents: [
      {
        role: 'user',
        parts: [
          { text: 'Read this PDF' },
          { inlineData: { mimeType: 'application/pdf', data: 'JVBERi0=' } },
        ],
      },
      { role: 'model', parts: [{ functionCall: { id: 'call_shot', name: 'screenshot', args: {} } }] },
      {
        role: 'user',
        parts: [{
          functionResponse: {
            id: 'call_shot',
            name: 'screenshot',
            response: { ok: true },
            parts: [{ inlineData: { mimeType: 'image/png', data: 'iVBORw==' } }],
          },
        }],
      },
    ],
  }, { model: 'codex/gpt-6.2-sol', serviceTier: 'priority', stream: true })

  assert.equal(req.prompt_cache_key, 'agy-1581920093145752352')
  assert.deepEqual(req.input[0].content[1], {
    type: 'input_file',
    filename: 'attachment.pdf',
    file_data: 'data:application/pdf;base64,JVBERi0=',
  })
  assert.equal(req.input[2].type, 'function_call_output')
  assert.equal(req.input[2].call_id, 'call_shot')
  assert.deepEqual(req.input[2].output, [
    { type: 'input_text', text: '{"ok":true}' },
    { type: 'input_image', image_url: 'data:image/png;base64,iVBORw==' },
  ])
})

test('Fast matches repeated tools with mixed IDs and keeps file types on their results', () => {
  const call = id => ({ role: 'model', parts: [{ functionCall: { id, name: 'read' } }] })
  const result = (id, mimeType) => ({ role: 'model', parts: [{ functionResponse: {
    id, name: 'read', response: { ok: true }, parts: [{ inlineData: { mimeType, data: 'QQ==' } }],
  } }] })
  const req = responsesRequest({ sessionId: ' ', contents: [
    call('call_1'), result('call_1', 'text/plain; charset=utf-8'),
    call('second'), result(undefined, 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'),
    call(undefined), result(undefined, 'application/pdf'),
  ] })
  assert.equal(req.prompt_cache_key, undefined)
  const results = req.input.filter(i => i.type === 'function_call_output')
  assert.deepEqual(results.map(i => i.call_id), req.input.filter(i => i.type === 'function_call').map(i => i.call_id))
  assert.equal(new Set(results.map(i => i.call_id)).size, 3)
  assert.deepEqual(results.map(i => i.output[1].filename), ['attachment.txt', 'attachment.docx', 'attachment.pdf'])
})

test('Fast never turns a truncated or filtered tool call into an executable call', () => {
  for (const [reason, finish] of [['max_output_tokens', 'MAX_TOKENS'], ['content_filter', 'SAFETY']]) {
    const item = { type: 'function_call', name: 'read', id: 'f', call_id: 'c', arguments: '{"path":', status: 'incomplete' }
    const response = { status: 'incomplete', incomplete_details: { reason }, output: [item], usage: { total_tokens: 456 } }
    const json = responsesToGemini(response)
    assert.equal(json.candidates[0].finishReason, finish)
    assert.deepEqual(json.candidates[0].content.parts, [])
    const converter = new ResponsesStreamConverter()
    const chunks = [
      { type: 'response.output_item.added', item: { ...item, arguments: '', status: 'in_progress' } },
      { type: 'response.function_call_arguments.delta', item_id: 'f', delta: item.arguments },
      { type: 'response.output_item.done', item },
      { type: 'response.incomplete', response: { ...response, status: undefined } },
    ].flatMap(event => converter.push(JSON.stringify(event)))
    assert.deepEqual(chunks, [json])
    assert.equal(chunks[0].usageMetadata.totalTokenCount, 456)
  }
})

test('Fast accepts a complete no-argument call once and rejects broken arguments', () => {
  const item = { type: 'function_call', name: 'ping', id: 'f', call_id: 'c', arguments: '{}' }
  const bad = { ...item, id: 'g', call_id: 'd', arguments: '{' }
  const response = { status: 'completed', output: [item, bad] }
  const expected = [{ functionCall: { id: 'c', name: 'ping', args: {} } }]
  assert.deepEqual(responsesToGemini(response).candidates[0].content.parts, expected)
  const converter = new ResponsesStreamConverter()
  const chunks = [
    { type: 'response.output_item.added', item },
    { type: 'response.output_item.done', item },
    { type: 'response.completed', response },
  ].flatMap(event => converter.push(JSON.stringify(event)))
  assert.deepEqual(chunks.flatMap(c => c.candidates[0].content.parts), expected)
})

test('responsesToGemini and ResponsesStreamConverter convert text, reasoning, function calls, and usage', () => {
  const nonStream = responsesToGemini({
    output: [
      { type: 'reasoning', summary: [{ text: 'step 1' }] },
      { type: 'message', content: [{ type: 'output_text', text: 'done' }] },
      { type: 'function_call', call_id: 'c1', name: 'ping', arguments: '{"x":1}' },
    ],
    usage: { input_tokens: 100, output_tokens: 20, total_tokens: 120, input_tokens_details: { cached_tokens: 80 } },
  })
  assert.deepEqual(nonStream.candidates[0].content.parts, [
    { text: 'step 1', thought: true },
    { text: 'done' },
    { functionCall: { id: 'c1', name: 'ping', args: { x: 1 } } },
  ])
  assert.equal(nonStream.usageMetadata.promptTokenCount, 100)
  assert.equal(nonStream.usageMetadata.cachedContentTokenCount, 80)

  const conv = new ResponsesStreamConverter()
  const out = [
    ...conv.push(JSON.stringify({ type: 'response.reasoning_summary_text.delta', delta: 'plan' })),
    ...conv.push(JSON.stringify({ type: 'response.output_text.delta', delta: 'hi' })),
    ...conv.push(JSON.stringify({ type: 'response.output_item.added', item: { id: 'fc_1', call_id: 'call_9', type: 'function_call', name: 'ls' } })),
    ...conv.push(JSON.stringify({ type: 'response.function_call_arguments.delta', item_id: 'fc_1', delta: '{"dir":' })),
    ...conv.push(JSON.stringify({ type: 'response.function_call_arguments.delta', item_id: 'fc_1', delta: '"."}' })),
    ...conv.push(JSON.stringify({ type: 'response.output_item.done', item: { id: 'fc_1', call_id: 'call_9', type: 'function_call', name: 'ls', arguments: '{"dir":"."}' } })),
    ...conv.push(JSON.stringify({ type: 'response.completed', response: { usage: { input_tokens: 10, output_tokens: 5, total_tokens: 15 } } })),
  ]
  assert.equal(out.length, 4)
  assert.deepEqual(out[0].candidates[0].content.parts, [{ text: 'plan', thought: true }])
  assert.deepEqual(out[1].candidates[0].content.parts, [{ text: 'hi' }])
  assert.deepEqual(out[2].candidates[0].content.parts, [{ functionCall: { id: 'call_9', name: 'ls', args: { dir: '.' } } }])
  assert.equal(out[3].candidates[0].finishReason, 'STOP')
  assert.equal(out[3].usageMetadata.totalTokenCount, 15)

  const truncated = responsesToGemini({
    status: 'incomplete',
    incomplete_details: { reason: 'max_output_tokens' },
    output: [{ type: 'message', content: [{ type: 'output_text', text: 'cut' }] }],
  })
  assert.equal(truncated.candidates[0].finishReason, 'MAX_TOKENS')

  const incConv = new ResponsesStreamConverter()
  const incOut = incConv.push(JSON.stringify({
    type: 'response.incomplete',
    response: {
      status: 'incomplete',
      incomplete_details: { reason: 'max_output_tokens' },
      usage: { input_tokens: 20, output_tokens: 4096, total_tokens: 4116 },
    },
  }))
  assert.equal(incOut.length, 1)
  assert.equal(incOut[0].candidates[0].finishReason, 'MAX_TOKENS')
  assert.equal(incOut[0].usageMetadata.candidatesTokenCount, 4096)
})

test('proxy routes Fast GPT variants to /v1/responses with service_tier=priority and streams Gemini SSE back', async t => {
  const seen = []
  const magpie = http.createServer(async (req, res) => {
    const chunks = []
    for await (const c of req) chunks.push(c)
    const body = JSON.parse(Buffer.concat(chunks).toString('utf8'))
    seen.push({ url: req.url, session: req.headers['x-magpie-session'], body })
    if (req.url === RESPONSES_PATH && !body.stream) {
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify({
        status: 'incomplete', incomplete_details: { reason: 'max_output_tokens' },
        output: [{ type: 'message', content: [{ type: 'output_text', text: 'partial' }] }],
        usage: { input_tokens: 100, input_tokens_details: { cached_tokens: 80 },
          output_tokens: 20, output_tokens_details: { reasoning_tokens: 5 }, total_tokens: 120 },
      }))
      return
    }
    if (req.url === RESPONSES_PATH) {
      res.writeHead(200, { 'content-type': 'text/event-stream' })
      res.write(`event: response.output_text.delta\ndata: ${JSON.stringify({ type: 'response.output_text.delta', delta: 'fast-ok' })}\n\n`)
      res.write(`event: response.completed\ndata: ${JSON.stringify({ type: 'response.completed', response: { usage: { input_tokens: 12, output_tokens: 3, total_tokens: 15 } } })}\n\n`)
      res.end()
      return
    }
    res.writeHead(200, { 'content-type': 'text/event-stream' })
    res.write(`data: ${JSON.stringify({ candidates: [{ content: { role: 'model', parts: [{ text: 'normal-ok' }] }, finishReason: 'STOP' }] })}\n\n`)
    res.end()
  }).listen(0, '127.0.0.1')
  t.after(() => magpie.close())
  await once(magpie, 'listening')

  const dir = tempDir('agy-native-fast-')
  const stateFile = path.join(dir, 'agy-native.json')
  fs.writeFileSync(stateFile, JSON.stringify({
    enabled: true,
    gatewayUrl: `http://127.0.0.1:${magpie.address().port}`,
    gatewayKey: 'test-key',
    models: [{ id: 'codex/gpt-6.2-sol', name: 'GPT-6.2 Sol · ChatGPT', efforts: ['high'] }],
  }))
  const proxy = createProxy({ stateFile, dataDir: dir, options: { port: 0, upstream: 'http://127.0.0.1:9', gptFastModels: true } })
  const { port } = await proxy.listen(0)
  t.after(() => proxy.close())

  const fastRes = await request(`http://127.0.0.1:${port}/v1internal:streamGenerateContent?alt=sse`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      model: 'magpie-codex-gpt-6.2-sol-high-fast',
      request: { sessionId: 'test-conversation', contents: [{ role: 'user', parts: [{ text: 'hello' }] }] },
    }),
  })
  assert.equal(fastRes.status, 200)
  const fastText = await fastRes.text()
  assert.match(fastText, /fast-ok/)
  assert.equal(seen[0].url, RESPONSES_PATH)
  assert.equal(seen[0].body.model, 'codex/gpt-6.2-sol')
  assert.equal(seen[0].body.service_tier, 'priority')
  assert.deepEqual(seen[0].body.reasoning, { effort: 'high', summary: 'auto' })

  const normalRes = await request(`http://127.0.0.1:${port}/v1internal:streamGenerateContent?alt=sse`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      model: 'magpie-codex-gpt-6.2-sol-high',
      request: { sessionId: 'test-conversation', contents: [{ role: 'user', parts: [{ text: 'hello' }] }] },
    }),
  })
  assert.equal(normalRes.status, 200)
  assert.match(await normalRes.text(), /normal-ok/)
  assert.match(seen[1].url, /^\/v1beta\/models\//)
  assert.equal(seen[0].session, 'agy-test-conversation')
  assert.equal(seen[0].body.prompt_cache_key, seen[0].session)
  assert.equal(seen[1].session, seen[0].session)
  assert.equal(seen[1].body.prompt_cache_key, undefined)
  assert.equal(seen[1].body.service_tier, undefined)

  const partial = await request(`http://127.0.0.1:${port}/v1internal:generateContent`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      model: 'magpie-codex-gpt-6.2-sol-high-fast',
      request: { sessionId: 'test-conversation', contents: [{ role: 'user', parts: [
        { inlineData: { mimeType: 'image/png', data: 'iVBORw==' } },
        { inlineData: { mimeType: 'application/pdf', data: 'JVBERi0=' } },
      ] }] },
    }),
  })
  assert.equal(partial.status, 200)
  assert.equal(seen[2].body.prompt_cache_key, seen[0].body.prompt_cache_key)
  assert.deepEqual(seen[2].body.input[0].content.map(p => p.type), ['input_image', 'input_file'])
  const { response } = await partial.json()
  assert.equal(response.candidates[0].finishReason, 'MAX_TOKENS')
  assert.equal(response.candidates[0].content.parts[0].text, 'partial')
  assert.equal(response.usageMetadata.totalTokenCount, 120)
  assert.equal(response.usageMetadata.promptTokenCount, 100)
  assert.equal(response.usageMetadata.candidatesTokenCount, 15)
  assert.equal(response.usageMetadata.thoughtsTokenCount, 5)
  assert.equal(response.usageMetadata.cachedContentTokenCount, 80)
})

async function switchingProxy(t) {
  const seen = []
  const magpie = http.createServer(async (req, res) => {
    const data = []
    for await (const chunk of req) data.push(chunk)
    const body = JSON.parse(Buffer.concat(data).toString())
    seen.push({ path: req.url, body, session: req.headers['x-magpie-session'] })
    if (body.model === 'acme/gpt-reject') {
      res.writeHead(400, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ error: { message: 'Unsupported tier' } }))
      return
    }
    const tier = {
      'codex/gpt-demo': 'default', 'acme/gpt-remote': 'default', 'acme/gpt-auto': 'auto',
      'acme/gpt-invalid': 'unexpected-tier-value', 'codex/gpt-confirmed': 'priority',
    }[body.model]
    if (body.model === 'acme/gpt-remote') {
      res.setHeader('X-Magpie-Tier-Sent', 'priority')
      res.setHeader('X-Magpie-Tier-Unsaid', '1')
    }
    if (body.model === 'acme/gpt-invalid') res.setHeader('X-Magpie-Tier-Sent', 'unexpected-header-value')
    if (body.model === 'acme/gpt-auto') res.setHeader('X-Magpie-Tier-Sent', 'none')
    if (body.stream) {
      const response = { status: 'completed', service_tier: tier ?? 'default', usage: { input_tokens: 100, input_tokens_details: { cached_tokens: 0 } } }
      res.writeHead(200, { 'content-type': 'text/event-stream' })
      res.end(`data: ${JSON.stringify({ type: 'response.completed', response })}\n\n`)
      return
    }
    const text = `answer ${seen.length}`
    res.writeHead(200, { 'content-type': 'application/json' })
    res.end(JSON.stringify(req.url === RESPONSES_PATH
      ? { status: 'completed', service_tier: tier, output: [{ type: 'message', content: [{ type: 'output_text', text }] }] }
      : { candidates: [{ content: { role: 'model', parts: [{ text }] }, finishReason: 'STOP' }] }))
  }).listen(0, '127.0.0.1')
  t.after(() => magpie.close())
  await once(magpie, 'listening')
  const dir = tempDir('agy-switch-')
  const stateFile = path.join(dir, 'state.json')
  const optionsFile = path.join(dir, 'options.json')
  fs.writeFileSync(stateFile, JSON.stringify({
    enabled: true, gatewayUrl: `http://127.0.0.1:${magpie.address().port}`, gatewayKey: 'test-key',
    models: [
      { id: 'acme/gpt-demo', efforts: ['low', 'high'], images: true },
      ...['codex/gpt-demo', 'codex/gpt-confirmed', 'acme/gpt-remote', 'acme/gpt-auto', 'acme/gpt-invalid']
        .map(id => ({ id, efforts: ['low'] })),
      { id: 'acme/gpt-reject', efforts: ['low'] },
      { id: 'acme/gpt-limited', efforts: ['low'], service_tiers: [] },
      { id: 'acme/other', efforts: ['low'] },
    ],
  }))
  const logs = []
  const proxy = createProxy({ stateFile, optionsFile, dataDir: dir, log: (_, line) => logs.push(line), options: { upstream: 'http://127.0.0.1:9' } })
  const { port } = await proxy.listen(0)
  t.after(() => proxy.close())
  const contents = [
    { role: 'user', parts: [{ text: 'read a picture' }, { inlineData: { mimeType: 'image/png', data: 'AAAA' } }] },
    { role: 'model', parts: [{ functionCall: { name: 'read', id: 'call_a', args: {} } }] },
    { role: 'user', parts: [{ functionResponse: { name: 'read', id: 'call_a', response: { value: 'green' } } }] },
  ]
  return { port, contents, optionsFile, seen, logs }
}

test('Responses logs distinguish requested, sent and served tiers for JSON and SSE', async t => {
  const { port, logs } = await switchingProxy(t)
  for (const method of ['generateContent', 'streamGenerateContent?alt=sse']) {
    for (const [model, expected] of [
      ['codex-gpt-demo', 'sent=?, reported=default, served=?'],
      ['codex-gpt-confirmed', 'sent=?, reported=priority, served=priority'],
      ['acme-gpt-remote', 'sent=priority, reported=default, served=?'],
      ['acme-gpt-auto', 'sent=none, reported=auto, served=?'],
      ['acme-gpt-invalid', 'sent=?, reported=?, served=?'],
    ]) {
      const from = logs.length
      const res = await request(`http://127.0.0.1:${port}/v1internal:${method}`, {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ model: `magpie-${model}-low-fast`, request: {
          sessionId: 'private-session', contents: [{ role: 'user', parts: [{ text: 'private-prompt' }] }],
        } }),
      })
      assert.equal(res.status, 200)
      const line = logs.slice(from).find(s => s.includes('requested=priority'))
      assert.ok(line?.includes(expected), `${method} ${model}: ${line}`)
    }
  }
  assert.doesNotMatch(logs.join('\n'), /private-session|private-prompt|unexpected-header-value|unexpected-tier-value/)
})

test('unified GPT keeps identical payloads across tiers, respects opt-out and never retries', async t => {
  const { port, contents, optionsFile, seen, logs } = await switchingProxy(t)
  const send = async (entry, stream = false, status = 200) => {
    const before = seen.length
    const method = stream ? 'streamGenerateContent?alt=sse' : 'generateContent'
    const res = await request(`http://127.0.0.1:${port}/v1internal:${method}`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ model: `magpie-acme-${entry}`, request: {
        sessionId: 'same-chat', contents, systemInstruction: { parts: [{ text: 'test instructions' }] },
        tools: [{ functionDeclarations: [{ name: 'read', description: 'read a file' }] }],
      } }),
    })
    assert.equal(res.status, status)
    assert.equal(seen.length, before + 1)
    return seen.at(-1)
  }
  fs.writeFileSync(optionsFile, JSON.stringify({ gptUnifiedResponses: true }))
  const standard = await send('gpt-demo-low')
  const fast = await send('gpt-demo-low-fast')
  assert.equal(standard.path, RESPONSES_PATH)
  assert.equal(standard.session, 'agy-same-chat')
  assert.equal(standard.body.prompt_cache_key, standard.session)
  assert.equal(standard.body.service_tier, 'default')
  assert.deepEqual(fast, { ...standard, body: { ...standard.body, service_tier: 'priority' } })
  assert.deepEqual(await send('gpt-demo-low'), standard)
  assert.ok(logs.some(line => line.includes('sent=?, reported=?, served=?, cached=?')))
  const streamed = await send('gpt-demo-low', true)
  assert.equal(streamed.body.service_tier, 'default')
  assert.ok(logs.some(line => line.includes('reported=default, served=default, cached=0')))
  await send('gpt-demo-low-fast', true)
  assert.ok(logs.some(line => line.includes('requested=priority') && line.includes('reported=default')))
  assert.ok(!logs.join('\n').includes('same-chat'))
  assert.match((await send('other-low')).path, /^\/v1beta\/models\//)
  assert.match((await send('gpt-limited-low')).path, /^\/v1beta\/models\//)
  await send('gpt-reject-low', false, 400)
  fs.writeFileSync(optionsFile, JSON.stringify({ gptUnifiedResponses: true, gptFastModels: false }))
  assert.deepEqual(await send('gpt-demo-low-fast'), standard)
  fs.writeFileSync(optionsFile, JSON.stringify({ gptUnifiedResponses: false }))
  assert.match((await send('gpt-demo-low')).path, /^\/v1beta\/models\//)
})

test('one conversation can switch standard → Fast → standard and survive disabling Fast', async t => {
  const { port, contents, optionsFile, seen } = await switchingProxy(t)
  const turn = async suffix => {
    contents.push({ role: 'user', parts: [{ text: `question ${seen.length + 1}` }] })
    const res = await request(`http://127.0.0.1:${port}/v1internal:generateContent`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ model: `magpie-acme-gpt-demo-${suffix}`, request: { sessionId: 'same-chat', contents } }),
    })
    assert.equal(res.status, 200)
    const reply = (await res.json()).response.candidates[0].content
    assert.equal(reply.parts[0].text, `answer ${seen.length}`)
    contents.push(reply)
    return seen.at(-1)
  }
  const standard = await turn('low')
  const fast = await turn('low-fast')
  assert.equal(fast.path, RESPONSES_PATH)
  assert.equal(fast.body.model, 'acme/gpt-demo')
  assert.equal(fast.body.service_tier, 'priority')
  assert.equal(fast.body.reasoning.effort, 'low')
  assert.equal(fast.body.input[0].content[1].image_url, 'data:image/png;base64,AAAA')
  assert.equal(fast.body.input[2].call_id, 'call_a')
  assert.equal(fast.body.input[2].output, '{"value":"green"}')
  assert.equal(fast.body.input[4].content[0].text, 'answer 1')
  const back = await turn('low')
  assert.deepEqual(back.body.contents, contents.slice(0, -1))
  fs.writeFileSync(optionsFile, JSON.stringify({ gptFastModels: false }))
  const stale = await turn('low-fast')
  assert.deepEqual(stale.body.contents, contents.slice(0, -1))
  for (const req of [standard, back, stale]) {
    assert.equal(req.path, '/v1beta/models/acme/gpt-demo:generateContent')
    assert.equal(req.body.generationConfig.thinkingConfig.thinkingLevel, 'low')
    assert.equal(req.body.service_tier, undefined)
  }
  assert.ok(seen.every(req => req.session === 'agy-same-chat'))
})

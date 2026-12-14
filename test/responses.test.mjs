import { test } from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'
import { once } from 'node:events'
import { groupsFor, resolveVariant } from '../lib/models.mjs'
import { responsesRequest, responsesToGemini, ResponsesStreamConverter, RESPONSES_PATH } from '../lib/responses.mjs'
import { createProxy } from '../lib/proxy.mjs'
import { request } from './request.mjs'
import { tempDir } from './tempdir.mjs'

test('groupsFor splits GPT Fast entries only when gptFastModels is enabled', () => {
  const models = [
    { id: 'codex/gpt-6.2-sol', name: 'GPT-6.2 Sol · ChatGPT', efforts: ['medium', 'high'] },
    { id: 'agy-cli/gemini-4-neon', name: 'Gemini 4 Neon · Antigravity', efforts: ['medium', 'high'] },
    { id: 'custom/gpt-no-priority', name: 'GPT Local · Custom', efforts: ['high'], service_tiers: [{ id: 'flex' }] },
  ]
  const plain = groupsFor(models, { gptFastModels: false })
  assert.equal(plain.length, 3)

  const split = groupsFor(models, { gptFastModels: true })
  assert.equal(split.length, 4)
  assert.equal(split[0].label, 'GPT-6.2 Sol · ChatGPT')
  assert.equal(split[0].serviceTier, undefined)
  assert.equal(split[1].label, 'GPT-6.2 Sol (Fast) · ChatGPT')
  assert.equal(split[1].serviceTier, 'priority')
  assert.equal(split[1].group, 'magpie-codex-gpt-6.2-sol-fast')
  assert.deepEqual(split[1].variants.map(v => v.id), [
    'magpie-codex-gpt-6.2-sol-fast-medium',
    'magpie-codex-gpt-6.2-sol-fast-high',
  ])

  const resolvedFast = resolveVariant('magpie-codex-gpt-6.2-sol-fast-high', split)
  assert.equal(resolvedFast.ref, 'codex/gpt-6.2-sol')
  assert.equal(resolvedFast.effort, 'high')
  assert.equal(resolvedFast.serviceTier, 'priority')

  const resolvedNormal = resolveVariant('magpie-codex-gpt-6.2-sol-high', split)
  assert.equal(resolvedNormal.ref, 'codex/gpt-6.2-sol')
  assert.equal(resolvedNormal.serviceTier, undefined)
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
})

test('proxy routes Fast GPT variants to /v1/responses with service_tier=priority and streams Gemini SSE back', async t => {
  const seen = []
  const magpie = http.createServer(async (req, res) => {
    const chunks = []
    for await (const c of req) chunks.push(c)
    const body = JSON.parse(Buffer.concat(chunks).toString('utf8'))
    seen.push({ url: req.url, body })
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
      model: 'magpie-codex-gpt-6.2-sol-fast-high',
      request: { contents: [{ role: 'user', parts: [{ text: 'hello' }] }] },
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
      request: { contents: [{ role: 'user', parts: [{ text: 'hello' }] }] },
    }),
  })
  assert.equal(normalRes.status, 200)
  assert.match(await normalRes.text(), /normal-ok/)
  assert.match(seen[1].url, /^\/v1beta\/models\//)
})

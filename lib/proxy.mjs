// The local Cloud Code endpoint Antigravity's language server is pointed at with
// CLOUD_CODE_URL. Requests go on to Google with their bodies unchanged (sent again by
// its own Go net/http helper, google-transport.mjs), with three exceptions:
//
// - v1internal:fetchAvailableModels: magpie's models are added to Google's catalogue,
//   whose own entries stay as they are (catalog.mjs);
// - v1internal:listExperiments: magpie's entries join the Orchestrator roles, and flag
//   polls are kept on Cloud Code (flags.mjs);
// - a generation for one of magpie's entries: magpie's gateway serves it, and it never
//   reaches Google. It is rebuilt from the inner Gemini request alone: the Cloud Code
//   envelope (project, labels) and every header of the language server's, its Google
//   token included, stay behind (gemini.mjs).
//
// Nothing is logged of a request but the model each turn went to and its outcome.
//
// Only Antigravity and agy on this computer may use it (callerRefusal): a web page
// can reach 127.0.0.1 as well, and would otherwise spend magpie's models through it.
import http from 'node:http'
import { timingSafeEqual } from 'node:crypto'
import path from 'node:path'
import fs from 'node:fs'
import { ID_PREFIX, groupsFor, resolveVariant } from './models.mjs'
import { injectCatalogue } from './catalog.mjs'
import { ROLES_FLAG, AICODE_MENDEL_FLAG, injectRoles, inheritTeamworkModel, keepMendelOnCloudCode } from './flags.mjs'
import { PlaceholderPool } from './placeholders.mjs'
import { SignatureVault } from './signatures.mjs'
import { magpieRequest, magpiePath, sseEvent, SSEParser, partsOf, errorMessage, cloudCodeError } from './gemini.mjs'
import { RESPONSES_PATH, responsesRequest, responsesToGemini, ResponsesStreamConverter } from './responses.mjs'
import { send, proxyFrom, requestHeaders, responseHeaders, pipeBody, drained } from './upstream.mjs'
import { createGoogleTransport } from './google-transport.mjs'
import { NAME, VERSION, HEALTH_PATH, EXIT_PATH, HANDOVER_PATH, SUPERVISOR_HEADER, readJSON, connected, optionsOf, daemonOptionsKey } from './paths.mjs'

const MAX_BODY = 64 * 1024 * 1024
const CATALOGUE_PATH = '/v1internal:fetchAvailableModels'
const EXPERIMENTS_PATH = '/v1internal:listExperiments'
const GENERATE_PATH = /^\/v1internal:(streamGenerateContent|generateContent)$/
// The plugin's own routes, which don't count as Antigravity's requests in flight.
const CONTROL_PATHS = new Set([HEALTH_PATH, EXIT_PATH, HANDOVER_PATH])

async function readBody(req) {
  const chunks = []
  let size = 0
  for await (const chunk of req) {
    size += chunk.length
    if (size > MAX_BODY) throw new Error('request body over 64 MiB')
    chunks.push(chunk)
  }
  return Buffer.concat(chunks)
}

function parseJSON(buffer) {
  try {
    return JSON.parse(buffer.toString('utf8'))
  } catch {
    return undefined
  }
}

function sendError(res, status, message) {
  if (res.headersSent) {
    res.destroy()
    return
  }
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8' })
  res.end(cloudCodeError(status, message))
}

function pathOf(url) {
  try {
    return new URL(url || '/', 'http://localhost').pathname
  } catch {
    return ''
  }
}

function causeOf(error) {
  return error?.cause?.code || error?.code || error?.cause?.message || error?.message || String(error)
}

// Antigravity's language server and agy (Go clients) name the endpoint by the address
// in CLOUD_CODE_URL, 127.0.0.1 and its port, and send none of a browser's marks; their
// requests carry Content-Type application/json (both seen through a recording port,
// 2026-11-29 and 2026-12-01). The plugin's own requests go through node:http
// (local.mjs), which adds nothing either. A browser's requests do carry the marks:
// Origin on every POST, Sec-Fetch-* on every request to loopback in Chrome, Firefox
// and Safari, and a page behind a name rebound to 127.0.0.1 sends that name as Host.
// A browser can POST without asking first only as text/plain, a form or no type at
// all, so a generation has to be JSON as well.
const LOOPBACK_NAMES = ['127.0.0.1', 'localhost']

function isJSON(contentType) {
  return String(contentType ?? '').split(';')[0].trim().toLowerCase() === 'application/json'
}

const canonical = name => name.replace(/(^|-)([a-z])/g, (_, dash, letter) => dash + letter.toUpperCase())

// Why a request is refused, or undefined when it may be served. port: the port the
// endpoint listens on, which Host has to name; pathname: the path asked for.
export function callerRefusal(headers = {}, { port, pathname = '' } = {}) {
  const host = String(headers.host ?? '').trim().toLowerCase()
  if (!LOOPBACK_NAMES.some(name => host === `${name}:${port}`)) return `Host ${JSON.stringify(String(headers.host ?? ''))}`
  if (headers.origin !== undefined) return `Origin ${JSON.stringify(String(headers.origin))}`
  const mark = Object.keys(headers).filter(name => name.startsWith('sec-fetch-')).sort()[0]
  if (mark) return `${canonical(mark)} ${JSON.stringify(String(headers[mark]))}`
  if (GENERATE_PATH.test(pathname) && !isJSON(headers['content-type'])) {
    return `Content-Type ${JSON.stringify(String(headers['content-type'] ?? ''))} on a generation`
  }
  return undefined
}

// Magpie's Codex backend can say default even on priority turns. Do not
// infer upstream dispatch from our request or delivery from dispatch.
const LOG_TIERS = new Set(['default', 'auto', 'priority', 'flex', 'scale', 'ultrafast'])
function responseDiagnostics(ref, headers, reportedTier, usage) {
  const sentHeader = headers.get('x-magpie-tier-sent')
  const sent = sentHeader === 'none' || LOG_TIERS.has(sentHeader) ? sentHeader : '?'
  const reported = LOG_TIERS.has(reportedTier) ? reportedTier : '?'
  const ambiguous = headers.get('x-magpie-tier-unsaid') === '1' || /^codex\//i.test(ref)
  const served = reported === 'auto' || (ambiguous && reported === 'default') ? '?' : reported
  return `, sent=${sent}, reported=${reported}, served=${served}, cached=${usage?.cachedContentTokenCount ?? '?'}`
}

function sameToken(given, token) {
  if (typeof given !== 'string' || typeof token !== 'string' || !token) return false
  const a = Buffer.from(given)
  const b = Buffer.from(token)
  return a.length === b.length && timingSafeEqual(a, b)
}

// onExit: asked to stop now. onHandover: asked to hand over to a successor (see
// handover.mjs). onIdle: the last of Antigravity's requests in flight has finished.
export function createProxy({ stateFile, dataDir, options: rawOptions = {}, optionsFile, log = () => {}, token, onExit, onHandover, onIdle, heartbeatMs = 15000, googleTransport, nativeEnabled } = {}) {
  const baseOptions = optionsOf(rawOptions)
  const fixedDaemonKey = daemonOptionsKey(baseOptions)
  let optionsCache = { key: '', options: baseOptions }
  function currentOptions() {
    if (!optionsFile) return baseOptions
    let stat
    try {
      stat = fs.statSync(optionsFile)
    } catch {
      return optionsCache.options
    }
    const key = `${stat.mtimeMs}:${stat.size}`
    if (key !== optionsCache.key) {
      const next = optionsOf(readJSON(optionsFile, baseOptions))
      optionsCache = {
        key,
        options: { ...next, port: baseOptions.port, upstream: baseOptions.upstream, proxy: baseOptions.proxy },
      }
    }
    return optionsCache.options
  }
  const isConnected = (state, opts = currentOptions()) => (nativeEnabled?.() ?? opts.nativeEnabled) && connected(state)
  const upstream = new URL(baseOptions.upstream)
  const proxy = proxyFrom(baseOptions.proxy)
  const google = googleTransport || createGoogleTransport({ origin: upstream.origin, proxy, log })
  const pool = new PlaceholderPool(path.join(dataDir, 'placeholders.json'))
  const vault = new SignatureVault(path.join(dataDir, 'signature-vault.json'))
  // lastSupervisor: the last health check from magpie's plugin host, which counts as
  // one at the start (daemon.mjs retires an endpoint magpie has left behind).
  const stats = { started: Date.now(), lastRequest: 0, lastSupervisor: Date.now(), forwarded: 0, served: 0, catalogues: 0, lastCatalogueAt: 0, lastCatalogueModels: 0 }
  let inFlight = 0
  let leaving = 0
  let cache = { key: '', stateKey: '', state: {}, groups: [] }
  let lastCatalogueRevision = ''
  // The catalogue and the flags are fetched again every minute or so; their lines
  // are written when what they say changes, not each time.
  const said = new Map()
  function logChange(key, level, message) {
    if (said.get(key) === message) return
    said.set(key, message)
    log(level, message)
  }

  function catalogueRevision(stateKey, opts) {
    const enabled = nativeEnabled?.() ?? opts.nativeEnabled
    return `${stateKey}|${enabled ? 1 : 0}|${opts.showGoogleModels ? 1 : 0}|${opts.gptFastModels ? 1 : 0}|${opts.gptFastStandalone ? 1 : 0}|${opts.excludeProviders.join(',')}|${opts.maxEntries ?? ''}|${opts.apiProvider ?? ''}`
  }

  // magpie rewrites the state file when the row is switched or its models change.
  function current() {
    const opts = currentOptions()
    let stat
    try {
      stat = fs.statSync(stateFile)
    } catch {
      cache = { key: '', stateKey: '', state: {}, groups: [] }
      return { ...cache, options: opts }
    }
    const stateKey = `${stat.mtimeMs}:${stat.size}`
    const key = `${stateKey}|${opts.gptFastModels ? 1 : 0}|${opts.excludeProviders.join(',')}`
    if (key !== cache.key) {
      const state = readJSON(stateFile, {})
      cache = {
        key,
        stateKey,
        state,
        groups: groupsFor(Array.isArray(state?.models) ? state.models : [], {
          excludeProviders: opts.excludeProviders,
          gptFastModels: opts.gptFastModels,
        }),
      }
    }
    return { ...cache, options: opts }
  }

  function rewriteCatalogue(text) {
    const { state, groups, stateKey, options: opts } = current()
    const rev = catalogueRevision(stateKey, opts)
    if (!isConnected(state, opts) || !groups.length) {
      stats.lastCatalogueAt = Date.now()
      stats.lastCatalogueModels = 0
      lastCatalogueRevision = rev
      return undefined
    }
    let catalogue
    try {
      catalogue = JSON.parse(text)
    } catch {
      log('warn', 'the model catalogue is not JSON; passed on as it is')
      return undefined
    }
    if (!catalogue || typeof catalogue !== 'object' || !catalogue.models || typeof catalogue.models !== 'object') {
      log('warn', 'the model catalogue has no models map; passed on as it is')
      return undefined
    }
    try {
      const result = injectCatalogue(catalogue, groups, pool, { apiProvider: opts.apiProvider, maxEntries: opts.maxEntries, showGoogleModels: opts.showGoogleModels, gptFastStandalone: opts.gptFastStandalone })
      cache.offered = result.offered
      stats.catalogues++
      stats.lastCatalogueAt = Date.now()
      stats.lastCatalogueModels = groups.length
      lastCatalogueRevision = rev
      const left = result.skipped.length ? `, ${result.skipped.length} left out (${[...new Set(result.skipped.map(s => s.why))].join(', ')})` : ''
      logChange('catalogue', 'info', `catalogue: ${Object.keys(catalogue.models).length} Google entries, ${result.added.length} magpie entries added${left}`)
      return JSON.stringify(result.catalogue)
    } catch (error) {
      log('error', `catalogue passed on unchanged: ${error.message}`)
      return undefined
    }
  }

  function rewriteExperiments(text) {
    const { state, groups, offered, options: opts } = current()
    const roles = opts.orchestrator !== 'off'
    const inherit = opts.teamwork === 'inherit'
    if (!isConnected(state, opts) || !groups.length || (!roles && !inherit)) return undefined
    let response
    try {
      response = JSON.parse(text)
    } catch {
      return undefined
    }
    const visible = offered ?? groups
    if (!visible.length) return undefined
    const result = injectRoles(response, visible, opts.orchestrator)
    if (roles && !result.added) {
      logChange('roles', 'warn', `listExperiments sent no usable ${ROLES_FLAG} flag; Orchestrator roles left as Google sent them`)
    }
    const out = inherit ? inheritTeamworkModel(result.response) : result.response
    if (inherit) {
      const active = out !== result.response
      logChange('teamwork', active ? 'info' : 'warn', active
        ? 'Teamwork: children can inherit the parent model'
        : 'Teamwork: no supported model choice in listExperiments, keeping native behaviour')
    }
    if (out === response) return undefined
    // Without this, the next flag poll goes to AICode and takes magpie's entries away.
    const kept = keepMendelOnCloudCode(out)
    if (result.added) {
      const count = visible.reduce((n, f) => n + f.variants.length, 0)
      logChange('roles', 'info', `Orchestrator roles: ${count} magpie entries offered as ${opts.orchestrator === 'both' ? 'orchestrator and executor' : 'executor'}` +
        (kept.changed ? `; ${AICODE_MENDEL_FLAG} kept false, so flag polls stay on Cloud Code` : ''))
    }
    return JSON.stringify(kept.response)
  }

  const REWRITERS = { [CATALOGUE_PATH]: rewriteCatalogue, [EXPERIMENTS_PATH]: rewriteExperiments }

  let googleDiagnostics
  let googleFailure

  async function forward(req, res, body, pathname) {
    const started = performance.now()
    let response
    const record = (outcome, problem) => {
      const timing = response?.timing ?? problem?.timing
      googleDiagnostics = {
        outcome, at: Date.now(), status: response?.status,
        connectionMs: timing?.connectionMs, firstByteMs: timing?.firstByteMs,
        reused: timing?.reused, headersMs, elapsedMs: Math.round(performance.now() - started),
      }
      if (outcome !== 'completed' && outcome !== 'client-disconnected') googleFailure = googleDiagnostics
    }
    let headersMs
    const controller = new AbortController()
    let finished = false
    res.on('close', () => {
      if (!finished) {
        controller.abort()
        record('client-disconnected')
      }
    })
    try {
      response = await google.send({
        method: req.method, pathAndQuery: req.url, headers: requestHeaders(req.rawHeaders), body, signal: controller.signal,
      })
    } catch (error) {
      if (controller.signal.aborted) return
      finished = true
      record(error.timing?.connectionMs != null ? 'before-headers' : 'transport-error', error)
      log('warn', `${req.method} ${pathname}: Cloud Code endpoint unreachable (${causeOf(error)})`)
      sendError(res, 502, `${NAME} could not reach ${upstream.origin}: ${causeOf(error)}`)
      return
    }
    headersMs = Math.round(performance.now() - started)
    stats.forwarded++
    const headers = responseHeaders(response.headers)
    const rewrite = REWRITERS[pathname]
    if (rewrite && response.status === 200) {
      let text
      try {
        text = await response.text()
      } catch (error) {
        if (!controller.signal.aborted) {
          finished = true
          record('upstream-interrupted', error)
          log('warn', `${req.method} ${pathname}: reply from Google broke off (${causeOf(error)})`)
          sendError(res, 502, `${NAME}: Google response interrupted`)
        }
        return
      }
      if (controller.signal.aborted) return
      record('completed')
      const out = rewrite(text) ?? text
      finished = true
      res.writeHead(200, { ...headers, 'content-length': Buffer.byteLength(out) })
      res.end(out)
      return
    }
    res.writeHead(response.status, headers)
    res.flushHeaders?.()
    try {
      await pipeBody(response.body, res, controller.signal)
    } catch (error) {
      if (!controller.signal.aborted) {
        finished = true
        record('upstream-interrupted', error)
        log('warn', `${req.method} ${pathname}: reply from Google broke off (${causeOf(error)})`)
      }
      res.destroy()
      return
    }
    if (controller.signal.aborted) return
    finished = true
    record('completed')
    res.end()
  }

  async function serveMagpie(res, envelope, variant, stream, state, opts) {
    // Reuse the Fast serializer even after hiding Fast, but always request
    // standard processing for an ordinary selection, independent of project defaults.
    const unified = variant.group.fastEligible && opts.gptUnifiedResponses
    const serviceTier = variant.serviceTier || (unified ? 'default' : undefined)
    const useResponses = Boolean(serviceTier)
    const label = `${envelope.requestType || 'request'} ${envelope.model} → ${variant.ref}${variant.effort ? ' @' + variant.effort : ''}${serviceTier ? ' [requested=' + serviceTier + ']' : ''}`
    if (!isConnected(state, opts)) {
      sendError(res, 400, `${variant.ref} is a magpie model, and ${NAME} is switched off in magpie. Pick another model.`)
      return
    }
    const request = envelope.request
    if (!request || typeof request !== 'object' || !Array.isArray(request.contents)) {
      sendError(res, 400, `${NAME}: the request has no contents`)
      return
    }
    const scope = { sessionId: request.sessionId, model: variant.ref }
    let body
    let url
    if (useResponses) {
      const cloned = structuredClone(request)
      vault.restore(cloned.contents, scope)
      body = responsesRequest(cloned, { model: variant.ref, effort: variant.effort, serviceTier, stream })
      url = state.gatewayUrl.replace(/\/+$/, '') + RESPONSES_PATH
    } else {
      body = magpieRequest(request, variant.effort)
      vault.restore(body.contents, scope)
      url = state.gatewayUrl.replace(/\/+$/, '') + magpiePath(variant.ref, stream)
    }
    const headers = {
      'content-type': 'application/json',
      authorization: `Bearer ${state.gatewayKey}`,
      'user-agent': `${NAME}/${VERSION}`,
    }
    // One conversation stays with the account that answered it while its cache is warm.
    if (typeof request.sessionId === 'string' && request.sessionId.trim()) headers['x-magpie-session'] = `agy-${request.sessionId.trim()}`
    const controller = new AbortController()
    let finished = false
    res.on('close', () => {
      if (!finished) controller.abort()
    })
    const started = Date.now()
    let response
    try {
      response = await send(url, { method: 'POST', headers, body: Buffer.from(JSON.stringify(body)), signal: controller.signal })
    } catch (error) {
      if (controller.signal.aborted) return
      log('warn', `${label}: magpie unreachable (${causeOf(error)})`)
      sendError(res, 400, `magpie is not reachable at ${state.gatewayUrl} (${causeOf(error)}). Is magpie running?`)
      return
    }
    if (response.status !== 200) {
      const text = await response.text().catch(() => '')
      const message = errorMessage(response.status, text)
      log('warn', `${label}: ${message}`)
      // A status the language server doesn't retry, so a billed request isn't repeated.
      sendError(res, 400, `${variant.ref}: ${message}`)
      return
    }
    stats.served++
    let usage, reportedTier
    if (!stream) {
      const rawJson = await response.json().catch(() => undefined)
      if (!rawJson || typeof rawJson !== 'object') {
        sendError(res, 502, `${variant.ref}: magpie's reply is not JSON`)
        return
      }
      if (useResponses) reportedTier = rawJson.service_tier
      const json = useResponses ? responsesToGemini(rawJson) : rawJson
      vault.hide(partsOf(json), scope)
      usage = json.usageMetadata
      finished = true
      res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' })
      res.end(JSON.stringify({ response: json }))
    } else {
      res.writeHead(200, { 'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-cache', 'x-accel-buffering': 'no' })
      res.flushHeaders?.()
      const parser = new SSEParser()
      const converter = useResponses ? new ResponsesStreamConverter() : undefined
      const decoder = new TextDecoder()
      let failed = ''
      let lastWrite = Date.now()
      const beat = heartbeatMs > 0
        ? setInterval(() => {
          if (finished || res.destroyed || controller.signal.aborted) return
          if (Date.now() - lastWrite < heartbeatMs) return
          lastWrite = Date.now()
          try {
            res.write(': keep-alive\n\n')
          } catch {}
        }, Math.min(heartbeatMs, 5000))
        : undefined
      beat?.unref?.()
      const writeChunk = async chunk => {
        if (chunk?.error) {
          failed = chunk.error.message || JSON.stringify(chunk.error).slice(0, 300)
          return
        }
        vault.hide(partsOf(chunk), scope)
        if (chunk.usageMetadata) usage = chunk.usageMetadata
        lastWrite = Date.now()
        if (!res.write(sseEvent(chunk))) await drained(res)
      }
      const emit = async data => {
        if (converter) {
          for (const chunk of converter.push(data)) {
            await writeChunk(chunk)
            if (failed) return
          }
          return
        }
        let chunk
        try {
          chunk = JSON.parse(data)
        } catch {
          return
        }
        await writeChunk(chunk)
      }
      try {
        for await (const bytes of response.body) {
          for (const data of parser.push(decoder.decode(bytes, { stream: true }))) await emit(data)
          if (failed) break
        }
        if (!failed) {
          for (const data of parser.push(decoder.decode())) await emit(data)
          for (const data of parser.end()) await emit(data)
        }
      } catch (error) {
        if (controller.signal.aborted) return
        failed = causeOf(error)
      } finally {
        clearInterval(beat)
      }
      if (failed) {
        // The stream has started, so the language server can only see it break off.
        log('warn', `${label}: stream broke off (${failed})`)
        controller.abort()
        res.destroy()
        return
      }
      reportedTier = converter?.serviceTier
      finished = true
      res.end()
    }
    const tokens = usage ? `, ${usage.promptTokenCount ?? '?'} in / ${usage.candidatesTokenCount ?? '?'} out` : ''
    const diagnostics = useResponses ? responseDiagnostics(variant.ref, response.headers, reportedTier, usage) : ''
    log('info', `${label}: ${Date.now() - started} ms${tokens}${diagnostics}`)
  }

  async function handle(req, res) {
    const url = req.url || '/'
    const refused = callerRefusal(req.headers, { port: server.address()?.port, pathname: pathOf(url) })
    if (refused) {
      // once for each kind of caller, not for every request it makes
      logChange('refused', 'warn', `refused a request with ${refused}: only Antigravity and agy on this computer may use ${NAME}`)
      sendError(res, 403, `${NAME} serves only Antigravity and agy on this computer`)
      return
    }
    if (!url.startsWith('/') || url.startsWith('//')) {
      sendError(res, 400, 'only Cloud Code paths are served here')
      return
    }
    const pathname = new URL(url, 'http://localhost').pathname
    if (pathname === HEALTH_PATH && req.method === 'GET') {
      // Startup may outlast the short local health timeout; report the phase.
      if (req.headers[SUPERVISOR_HEADER]) stats.lastSupervisor = Date.now()
      const { state, groups, stateKey, options: opts } = current()
      const active = isConnected(state, opts)
      const cataloguePending = Boolean(active && lastCatalogueRevision !== catalogueRevision(stateKey, opts))
      res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
      res.end(JSON.stringify({
        ok: true, name: NAME, version: VERSION, pid: process.pid, port: baseOptions.port, upstream: upstream.origin,
        connected: active, models: active ? groups.length : 0, googleTransport: google.kind || 'custom',
        optionsKey: JSON.stringify(opts), daemonOptionsKey: fixedDaemonKey, ...stats,
        cataloguePending,
        inFlight, handover: true, leaving: leaving > 0, googleDiagnostics, googleFailure,
      }))
      return
    }
    if (pathname === EXIT_PATH || pathname === HANDOVER_PATH) {
      if (req.method !== 'POST' || !sameToken(req.headers['x-agy-native-token'], token)) {
        sendError(res, 403, 'not allowed')
        return
      }
      if (pathname === EXIT_PATH) {
        res.writeHead(204)
        res.end()
        setTimeout(() => onExit?.(), 50)
        return
      }
      leaving ||= Date.now()
      res.writeHead(202, { 'content-type': 'application/json; charset=utf-8' })
      res.end(JSON.stringify({ inFlight }))
      setTimeout(() => onHandover?.(), 0)
      return
    }
    stats.lastRequest = Date.now()
    let body
    try {
      body = await readBody(req)
    } catch (error) {
      sendError(res, 413, error.message)
      return
    }
    const generate = GENERATE_PATH.exec(pathname)
    if (generate) {
      const envelope = parseJSON(body)
      const model = envelope?.model
      if (typeof model === 'string' && model.startsWith(ID_PREFIX)) {
        const { state, groups, options } = current()
        const variant = resolveVariant(model, groups)
        if (variant) {
          await serveMagpie(res, envelope, variant, generate[1] === 'streamGenerateContent', state, options)
          return
        }
        if (!isConnected(state)) {
          sendError(res, 400, `${model} is a magpie model, and ${NAME} is switched off in magpie. Pick another model.`)
          return
        }
        sendError(res, 400, `magpie no longer offers ${model}. Pick another model.`)
        return
      }
      // Which of Google's models each turn went to, so a run's roles can be traced
      // (the Orchestrator's planner and its executors); never what was said.
      log('info', `${envelope?.requestType || 'request'} ${typeof model === 'string' ? model : '?'} → Google`)
    }
    await forward(req, res, body, pathname)
  }

  const server = http.createServer((req, res) => {
    if (!CONTROL_PATHS.has(pathOf(req.url))) {
      inFlight++
      let done = false
      res.once('close', () => {
        if (done) return
        done = true
        if (--inFlight === 0) onIdle?.()
      })
    }
    handle(req, res).catch(error => {
      log('error', `${req.method} ${req.url}: ${error?.stack || error}`)
      sendError(res, 502, `${NAME}: ${error?.message || error}`)
    })
  })
  // Generations are long-lived streams; keep idle loopback connections warm
  // longer than Go's default reuse window to avoid keep-alive close races.
  server.requestTimeout = 0
  server.timeout = 0
  server.keepAliveTimeout = 65 * 1000
  server.headersTimeout = 66 * 1000

  return {
    server,
    stats,
    get options() {
      return currentOptions()
    },
    current,
    get inFlight() {
      return inFlight
    },
    get leaving() {
      return leaving > 0
    },
    // Can be tried again after it fails: a successor tries the port until it is free.
    listen(port = baseOptions.port, host = '127.0.0.1') {
      return new Promise((resolve, reject) => {
        const onError = error => {
          server.off('listening', onListening)
          reject(error)
        }
        const onListening = () => {
          server.off('error', onError)
          resolve(server.address())
          // Only the process that owns the port needs a transport. Let the
          // listener come up before starting the helper, and don't make it wait.
          if (google.start) setImmediate(() => {
            void Promise.resolve().then(() => google.start()).catch(error => {
              log('warn', `could not initialize Google transport: ${causeOf(error)}`)
            })
          })
        }
        server.once('error', onError)
        server.once('listening', onListening)
        server.listen(port, host)
      })
    },
    close() {
      const transport = google.close?.() || Promise.resolve()
      return Promise.all([
        new Promise(resolve => {
          server.close(() => resolve())
          server.closeAllConnections?.()
        }),
        transport,
      ]).then(() => {})
    },
  }
}

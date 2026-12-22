import fs from 'node:fs'
import { askLocal } from './local.mjs'
import { NAME, HEALTH_PATH, replaceFile } from './paths.mjs'

const transports = new Set(['go', 'bun-fallback', 'go-crashed', 'starting', 'restarting'])
const outcomes = new Set(['completed', 'before-headers', 'transport-error', 'upstream-interrupted', 'client-disconnected'])

function sampleOf(value) {
  if (!outcomes.has(value?.outcome)) return undefined
  const sample = { outcome: value.outcome }
  for (const key of ['at', 'status', 'connectionMs', 'firstByteMs', 'headersMs', 'elapsedMs']) {
    if (Number.isFinite(value[key]) && value[key] >= 0) sample[key] = value[key]
  }
  if (typeof value.reused === 'boolean') sample.reused = value.reused
  return sample
}

// The magpie page sandbox permits its own scripts, but no fetch. Publish an
// allowlisted snapshot as a same-folder asset, with no extra listener or token.
export async function writeRuntimeStatus({ file, options, on, platform, windowsAttached, fastButtonInstall, fastButtonVersions, stopped = () => false }) {
  const reply = await askLocal(options.port, HEALTH_PATH)
  if (stopped()) return
  const endpoint = reply?.status === 200 && reply.json?.name === NAME ? reply.json : undefined
  const lastCatalogueAt = Number.isFinite(endpoint?.lastCatalogueAt) && endpoint.lastCatalogueAt > 0 ? endpoint.lastCatalogueAt : undefined
  const status = {
    at: Date.now(),
    integration: !options.nativeEnabled ? 'off' : !on ? 'unauthorized' : endpoint?.connected ? 'active' : 'waiting',
    version: typeof endpoint?.version === 'string' && /^\d+\.\d+\.\d+(?:[-+][\w.-]+)?$/.test(endpoint.version) ? endpoint.version : undefined,
    transport: transports.has(endpoint?.googleTransport) ? endpoint.googleTransport : undefined,
    models: Number.isInteger(endpoint?.models) && endpoint.models >= 0 ? endpoint.models : undefined,
    lastCatalogueAt,
    lastCatalogueModels: lastCatalogueAt && Number.isInteger(endpoint?.lastCatalogueModels) && endpoint.lastCatalogueModels >= 0 ? endpoint.lastCatalogueModels : undefined,
    cataloguePending: typeof endpoint?.cataloguePending === 'boolean' ? endpoint.cataloguePending : undefined,
    fastButtonAvailable: platform === 'win32',
    fastButtonInstall: platform === 'win32' ? fastButtonInstall : undefined,
    fastButtonVersions: platform === 'win32' ? fastButtonVersions : undefined,
    windowsAttached: platform === 'win32' ? windowsAttached : undefined,
    latest: sampleOf(endpoint?.googleDiagnostics),
    failure: sampleOf(endpoint?.googleFailure),
  }
  const temp = `${file}.${process.pid}.tmp`
  fs.writeFileSync(temp, `globalThis.agyRuntimeStatus = ${JSON.stringify(status)};\n`, { mode: 0o600 })
  replaceFile(temp, file)
}

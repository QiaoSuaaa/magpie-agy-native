import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

export const NAME = 'magpie-agy-native'
export const VERSION = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version
export const DEFAULT_PORT = 47390
export const DEFAULT_UPSTREAM = 'https://daily-cloudcode-pa.googleapis.com'
// Optional provider prefixes to skip when injecting models (empty by default so
// the plugin follows magpie's own model list; pass ["agy-cli"] to skip local agy).
export const DEFAULT_EXCLUDE_PROVIDERS = []
export const HEALTH_PATH = '/__agy-native/health'
export const EXIT_PATH = '/__agy-native/exit'
export const HANDOVER_PATH = '/__agy-native/handover'
// Sent with the supervisor's health checks: an endpoint that hasn't had one for a
// while knows magpie is gone (daemon.mjs).
export const SUPERVISOR_HEADER = 'x-agy-native-supervisor'

// The file magpie writes when the agent row is switched on (agent.js `config`),
// and the folder the plugin keeps its own files in. Overridable for tests.
export function stateFile(env = process.env, home = os.homedir()) {
  return env.AGY_NATIVE_STATE || path.join(home, '.config', 'magpie', 'agy-native.json')
}

export function dataDir(env = process.env, home = os.homedir()) {
  return env.AGY_NATIVE_DATA || path.join(home, '.config', 'magpie', 'agy-native')
}

export function readJSON(file, fallback) {
  try {
    const value = JSON.parse(fs.readFileSync(file, 'utf8'))
    return value ?? fallback
  } catch {
    return fallback
  }
}

// Puts tmp in file's place. On Windows a file another program holds open for a moment
// (an antivirus scan, the search indexer) can't be replaced then, so it is tried again
// for up to a second; tmp is deleted if it still can't be.
export function replaceFile(tmp, file, platform = process.platform) {
  for (let attempt = 0; ; attempt++) {
    try {
      fs.renameSync(tmp, file)
      return
    } catch (error) {
      if (platform !== 'win32' || attempt >= 20 || !['EPERM', 'EACCES', 'EBUSY'].includes(error.code)) {
        fs.rmSync(tmp, { force: true })
        throw error
      }
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50)
    }
  }
}

export function writeJSON(file, value, mode = 0o600) {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  const tmp = `${file}.${process.pid}.tmp`
  fs.writeFileSync(tmp, JSON.stringify(value, null, 2) + '\n', { mode })
  replaceFile(tmp, file)
}

// The options the plugin's row in magpie sets, with their defaults.
export function optionsOf(raw = {}) {
  const port = Number(raw.port)
  const maxEntries = Number(raw.maxEntries)
  return {
    nativeEnabled: raw.nativeEnabled !== false,
    showGoogleModels: raw.showGoogleModels !== false,
    gptFastModels: raw.gptFastModels !== false,
    gptFastStandalone: raw.gptFastStandalone === true,
    gptUnifiedResponses: raw.gptUnifiedResponses === true,
    port: Number.isInteger(port) && port > 1024 && port < 65536 ? port : DEFAULT_PORT,
    upstream: typeof raw.upstream === 'string' && /^https?:\/\/[^/]+\/?$/.test(raw.upstream.trim())
      ? raw.upstream.trim().replace(/\/$/, '') : DEFAULT_UPSTREAM,
    proxy: typeof raw.proxy === 'string' ? raw.proxy.trim() : '',
    maxEntries: Number.isInteger(maxEntries) && maxEntries > 0 ? maxEntries : undefined,
    apiProvider: typeof raw.apiProvider === 'string' && /^API_PROVIDER_[A-Z_]+$/.test(raw.apiProvider) ? raw.apiProvider : undefined,
    // "all": every interactive shell gets CLOUD_CODE_URL, so agy in a terminal is
    // served too; "app": only the environment Antigravity's app reads; "off": none.
    // "off" is the default: the plugin changes no shell profile, and agy in a
    // terminal goes on to Google as before, until this is set to "all" or "app".
    shell: ['all', 'app', 'off'].includes(raw.shell) ? raw.shell : 'off',
    // Which Orchestrator roles magpie's models are offered for: both the orchestrator
    // (planner) and the executors, executors only, or neither.
    orchestrator: ['both', 'executors', 'off'].includes(raw.orchestrator) ? raw.orchestrator : 'both',
    // Whether Teamwork subagents can inherit the parent model ('inherit') or keep native behaviour ('native').
    teamwork: ['inherit', 'native'].includes(raw.teamwork) ? raw.teamwork : 'inherit',
    // Provider prefixes skipped when injecting models (loop guard: agy-cli is
    // served by local agy's own Google sign-in). Pass [] to disable.
    excludeProviders: Array.isArray(raw.excludeProviders)
      ? [...new Set(raw.excludeProviders.filter(p => typeof p === 'string' && p.trim()).map(p => p.trim().toLowerCase()))]
      : DEFAULT_EXCLUDE_PROVIDERS,
    // On Windows, sync CLOUD_CODE_URL in HKCU\Environment (with WM_SETTINGCHANGE)
    // so launching the desktop app from its normal icon picks up the endpoint.
    windowsEnv: typeof raw.windowsEnv === 'boolean' ? raw.windowsEnv : true,
  }
}

// Options that require starting a replacement daemon (listener port or Google transport).
// All other options are hot-reloaded in-process from options.json without a handover.
export function daemonOptionsKey(options) {
  return JSON.stringify({ port: options.port, upstream: options.upstream, proxy: options.proxy })
}

export function connected(state) {
  return Boolean(state && typeof state.gatewayKey === 'string' && state.gatewayKey && typeof state.gatewayUrl === 'string' && state.gatewayUrl) && state.enabled !== false
}

// Local time, as the user reads it beside Antigravity's own logs.
export function localStamp(date = new Date()) {
  const pad = (n, width = 2) => String(n).padStart(width, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ` +
    `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}.${pad(date.getMilliseconds(), 3)}`
}

export function makeLogger(dir, { echo = false } = {}) {
  const file = path.join(dir, 'daemon.log')
  let dirReady = false
  try {
    fs.mkdirSync(dir, { recursive: true })
    dirReady = true
  } catch {}
  return (level, message) => {
    const line = `${localStamp()} ${level} ${message}\n`
    if (echo) process.stderr.write(line)
    try {
      if (!dirReady) {
        fs.mkdirSync(dir, { recursive: true })
        dirReady = true
      }
      try {
        if (fs.statSync(file).size > 2 * 1024 * 1024) fs.renameSync(file, file + '.1')
      } catch {}
      fs.appendFileSync(file, line, { mode: 0o600 })
    } catch {}
  }
}

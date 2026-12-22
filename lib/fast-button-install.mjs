// Run the bundled opt-in installer once per console request, outside the page sandbox.
import path from 'node:path'
import { execFile } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { readJSON, writeJSON } from './paths.mjs'

const script = fileURLToPath(new URL('../experiments/fast-composer-button/install.mjs', import.meta.url))
const manifest = path.join(path.dirname(script), 'plugin.json')
const pluginId = 'win-native-fast-button'

export function fastButtonDirectory(home) {
  return path.join(home, '.gemini', 'config', 'plugins', pluginId)
}

export function fastButtonVersions(home) {
  function pluginVersion(file) {
    const value = readJSON(file, null)
    return value?.name === pluginId && typeof value.version === 'string' && /^\d{1,6}\.\d{1,6}\.\d{1,6}$/.test(value.version)
      ? value.version : undefined
  }
  const bundled = pluginVersion(manifest)
  const installed = pluginVersion(path.join(fastButtonDirectory(home), 'plugin.json'))
  const next = bundled?.split('.').map(Number)
  const current = installed?.split('.').map(Number)
  const difference = next && current && next.map((part, index) => part - current[index]).find(value => value !== 0)
  return { bundled, installed, ...(difference > 0 && { upgradeAvailable: true }) }
}

const validId = id => typeof id === 'string' && /^[a-z0-9-]{12,64}$/.test(id)
const states = new Set(['running', 'installed', 'exists', 'failed'])

export function installReceipt(dir) {
  const value = readJSON(path.join(dir, 'fast-button-install.json'), null)
  return validId(value?.id) && states.has(value.state) ? { id: value.id, state: value.state } : undefined
}

export async function runFastButtonInstall({ request, platform, dir, home, execPath, log, execute = execFile }) {
  if (platform !== 'win32' || !validId(request)) return
  if (installReceipt(dir)?.id === request) return
  const file = path.join(dir, 'fast-button-install.json')
  const save = state => writeJSON(file, { id: request, state })
  save('running')
  const args = [script]
  if (request.startsWith('upgrade-')) args.push('--upgrade')
  if (request.startsWith('reinstall-')) args.push('--reinstall')
  const result = await new Promise(resolve => {
    execute(execPath, args, {
      cwd: path.dirname(script), env: { ...process.env, HOME: home, USERPROFILE: home },
      windowsHide: true, timeout: 10000, maxBuffer: 16384,
    }, (error, stdout, stderr) => resolve({ error, stdout, stderr }))
  })
  const state = !result.error ? 'installed' : result.error.code === 2 ? 'exists' : 'failed'
  save(state)
  const detail = String(state === 'installed' ? result.stdout : result.stderr || result.error?.code || 'unknown error').trim().slice(0, 600)
  log(state === 'failed' ? 'error' : 'info', `Fast button installer (${state}): ${detail}`)
}

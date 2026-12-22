// Run the bundled opt-in installer once per console request, outside the page sandbox.
import path from 'node:path'
import { existsSync } from 'node:fs'
import { execFile } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { readJSON, writeJSON } from './paths.mjs'

const script = fileURLToPath(new URL('../experiments/fast-composer-button/install.mjs', import.meta.url))
const activator = path.join(path.dirname(script), 'activate.mjs')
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
const loadStates = new Set(['visible', 'loaded', 'manual'])

export function installReceipt(dir) {
  const value = readJSON(path.join(dir, 'fast-button-install.json'), null)
  if (!validId(value?.id) || !states.has(value.state)) return undefined
  const { id, state, activation } = value
  return { id, state, ...(state === 'installed' && loadStates.has(activation) && { activation }) }
}

export function restoreFastButton({ platform, home, appData, execPath, log, execute = execFile }) {
  if (platform !== 'win32' || !appData || !existsSync(path.join(appData, 'Antigravity', 'DevToolsActivePort'))
    || !fastButtonVersions(home).installed) return
  return new Promise(resolve => {
    execute(execPath, [activator, '--ensure'], {
      cwd: path.dirname(activator), env: { ...process.env, APPDATA: appData },
      windowsHide: true, timeout: 10000, maxBuffer: 16384,
    }, (error, stdout) => {
      if (!error && stdout.trim() !== 'already-loaded') log('info', 'Fast button restored in the current Antigravity window')
      resolve()
    })
  })
}

export async function runFastButtonInstall({ request, platform, dir, home, appData, execPath, log, execute = execFile }) {
  if (platform !== 'win32' || !validId(request)) return
  if (installReceipt(dir)?.id === request) return
  const file = path.join(dir, 'fast-button-install.json')
  const save = (state, activation) => writeJSON(file, { id: request, state, activation })
  const run = (args, timeout) => new Promise(resolve => {
    execute(execPath, args, {
      cwd: path.dirname(script), env: { ...process.env, HOME: home, USERPROFILE: home, APPDATA: appData || '' },
      windowsHide: true, timeout, maxBuffer: 16384,
    }, (error, stdout, stderr) => resolve({ error, stdout, stderr }))
  })
  save('running')
  const args = [script]
  if (request.startsWith('upgrade-')) args.push('--upgrade')
  if (request.startsWith('reinstall-')) args.push('--reinstall')
  const result = await run(args, 10000)
  const state = !result.error ? 'installed' : result.error.code === 2 ? 'exists' : 'failed'
  const detail = String(state === 'installed' ? result.stdout : result.stderr || result.error?.code || 'unknown error').trim().slice(0, 600)
  log(state === 'failed' ? 'error' : 'info', `Fast button installer (${state}): ${detail}`)
  if (state !== 'installed') {
    save(state)
    return
  }
  const load = appData ? await run([activator, '--load', '--report'], 10000).catch(error => ({ error })) : undefined
  const status = !load?.error && load?.stdout?.trim()
  const activation = status === 'visible' || status === 'loaded' ? status : 'manual'
  save(state, activation)
  const loadDetail = String(load?.stderr || load?.error?.message || (appData ? '' : 'No APPDATA directory')).trim().slice(0, 600)
  log('info', `Fast button activation (${activation})${loadDetail ? `: ${loadDetail}` : ''}`)
}

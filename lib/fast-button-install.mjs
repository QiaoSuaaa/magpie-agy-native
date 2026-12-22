// Run the bundled opt-in installer once per console request, outside the page sandbox.
import path from 'node:path'
import { execFile } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { readJSON, writeJSON } from './paths.mjs'

const script = fileURLToPath(new URL('../experiments/fast-composer-button/install.mjs', import.meta.url))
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
  const result = await new Promise(resolve => {
    execute(execPath, [script], {
      cwd: path.dirname(script), env: { ...process.env, HOME: home, USERPROFILE: home },
      windowsHide: true, timeout: 10000, maxBuffer: 16384,
    }, (error, stdout, stderr) => resolve({ error, stdout, stderr }))
  })
  const state = !result.error ? 'installed' : result.error.code === 2 ? 'exists' : 'failed'
  save(state)
  const detail = String(state === 'installed' ? result.stdout : result.stderr || result.error?.code || 'unknown error').trim().slice(0, 600)
  log(state === 'failed' ? 'error' : 'info', `Fast button installer (${state}): ${detail}`)
}

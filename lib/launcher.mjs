// Windows desktop launcher helpers for Antigravity and Antigravity IDE.
//
// On Windows the desktop app skips login-shell environment resolution and keeps
// only the environment it inherits from its parent process. Starting it through
// this launcher checks that magpie-agy-native's own local endpoint is up and
// passes CLOUD_CODE_URL only then; otherwise CLOUD_CODE_URL is stripped so the
// app goes straight to Google (even if a stale value sits in HKCU\Environment).
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { askLocal } from './local.mjs'
import { NAME, HEALTH_PATH, dataDir, readJSON, optionsOf } from './paths.mjs'

const CANDIDATES = [
  {
    id: 'antigravity',
    name: 'Antigravity',
    rel: ['Programs', 'Antigravity', 'Antigravity.exe'],
    programFilesRel: ['Antigravity', 'Antigravity.exe'],
  },
  {
    id: 'antigravity-ide',
    name: 'Antigravity IDE',
    rel: ['Programs', 'Antigravity IDE', 'Antigravity IDE.exe'],
    programFilesRel: ['Antigravity IDE', 'Antigravity IDE.exe'],
  },
]

export function findAntigravityApps({ env = process.env, exists = fs.existsSync } = {}) {
  const localAppData = env.LOCALAPPDATA || (env.USERPROFILE ? path.win32.join(env.USERPROFILE, 'AppData', 'Local') : '')
  const programFiles = env.ProgramFiles || env.PROGRAMFILES || ''
  const found = []
  for (const item of CANDIDATES) {
    const tries = []
    if (localAppData) tries.push(path.win32.join(localAppData, ...item.rel))
    if (programFiles) tries.push(path.win32.join(programFiles, ...item.programFilesRel))
    const exe = tries.find(p => {
      try { return Boolean(exists(p)) } catch { return false }
    })
    if (exe) found.push({ id: item.id, name: item.name, exe })
  }
  return found
}

export function resolveTargetApp(target, apps, { exists = fs.existsSync } = {}) {
  const list = Array.isArray(apps) ? apps : []
  if (!target) return list[0]
  const key = String(target).trim().toLowerCase()
  if (key === 'antigravity' || key === 'app') return list.find(a => a.id === 'antigravity')
  if (key === 'ide' || key === 'antigravity-ide' || key === 'antigravity ide') {
    return list.find(a => a.id === 'antigravity-ide')
  }
  const byPath = list.find(a => a.exe.toLowerCase() === key)
  if (byPath) return byPath
  try {
    if (exists(target)) {
      return { id: 'custom', name: path.win32.basename(target, '.exe'), exe: target }
    }
  } catch {}
  return undefined
}

export function launcherOptions(env = process.env, home = os.homedir()) {
  return optionsOf(readJSON(path.join(dataDir(env, home), 'options.json'), {}))
}

export function configuredPort(env, home) {
  return launcherOptions(env, home).port
}

export async function checkEndpoint(port, { ask = askLocal } = {}) {
  try {
    const res = await ask(port, HEALTH_PATH)
    if (res?.status === 200 && res.json?.ok === true && res.json?.name === NAME) {
      return {
        healthy: true,
        url: `http://127.0.0.1:${port}`,
        connected: Boolean(res.json.connected),
        models: Number(res.json.models || 0),
        version: typeof res.json.version === 'string' ? res.json.version : '',
      }
    }
  } catch {}
  return { healthy: false }
}

export function buildLaunchEnv(baseEnv, health) {
  const out = {}
  for (const [k, v] of Object.entries(baseEnv || {})) {
    if (k.toUpperCase() === 'CLOUD_CODE_URL') continue
    out[k] = v
  }
  if (health?.healthy && health.url) {
    out.CLOUD_CODE_URL = health.url
  }
  return out
}

// Syncs CLOUD_CODE_URL in the Windows user environment (HKCU\Environment) so the
// Antigravity desktop app — which skips login-shell resolution on Windows and
// inherits its environment from Explorer — picks up the local endpoint when
// launched from its normal icon.
//
// Uses .NET's Environment.SetEnvironmentVariable(..., User), which writes
// HKCU\Environment and broadcasts WM_SETTINGCHANGE ("Environment") so Explorer
// refreshes its environment block for subsequent launches.
//
// Before changing the value, the previous value (or its absence) is recorded in
// <dataDir>/windows-env.json so switching the row off puts the user's
// environment back as it was.
import fs from 'node:fs'
import net from 'node:net'
import path from 'node:path'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { readJSON, writeJSON } from './paths.mjs'

const execFileAsync = promisify(execFile)
const VAR_NAME = 'CLOUD_CODE_URL'
const UNSET_MARKER = '__AGY_NATIVE_UNSET__'

export function parseLoopbackTarget(value) {
  try {
    const url = new URL(String(value))
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null
    const host = url.hostname.replace(/^\[|\]$/g, '').toLowerCase()
    if (host !== '127.0.0.1' && host !== 'localhost' && host !== '::1') return null
    const port = Number(url.port || (url.protocol === 'https:' ? 443 : 80))
    if (!Number.isInteger(port) || port < 1 || port > 65535) return null
    return { host, port }
  } catch {
    return null
  }
}

export function isPortReachable(host, port, timeoutMs = 300) {
  return new Promise(resolve => {
    const socket = net.createConnection({ host, port })
    let settled = false
    const done = ok => {
      if (settled) return
      settled = true
      socket.destroy()
      resolve(ok)
    }
    socket.setTimeout(timeoutMs)
    socket.once('connect', () => done(true))
    socket.once('timeout', () => done(false))
    socket.once('error', () => done(false))
  })
}

function statePath(dir) {
  return path.join(dir, 'windows-env.json')
}

function removeFile(file) {
  try {
    fs.unlinkSync(file)
  } catch {}
}

export function parseRegQueryOutput(stdout, varName = VAR_NAME) {
  const re = new RegExp(`^\\s*${varName}\\s+REG_(?:EXPAND_)?SZ\\s+(.*)$`, 'i')
  for (const line of String(stdout ?? '').split(/\r?\n/)) {
    const m = re.exec(line)
    if (m) return m[1].trim()
  }
  return undefined
}

// Default Windows user-environment store: fast reg.exe for reads (~15ms),
// PowerShell / .NET SetEnvironmentVariable for writes & removals so Windows
// broadcasts WM_SETTINGCHANGE ("Environment") to Explorer.
export function createWindowsEnvStore({ run = execFileAsync } = {}) {
  const ps = (script, extraEnv = {}) => run(
    'powershell.exe',
    ['-NoProfile', '-NonInteractive', '-Command', script],
    { env: { ...process.env, ...extraEnv }, timeout: 15000, windowsHide: true },
  )

  return {
    async get() {
      try {
        const { stdout } = await run(
          'reg.exe',
          ['query', 'HKCU\\Environment', '/v', VAR_NAME],
          { timeout: 5000, windowsHide: true },
        )
        return parseRegQueryOutput(stdout, VAR_NAME)
      } catch (error) {
        if (error?.code === 1) return undefined
        const script = `$v = [System.Environment]::GetEnvironmentVariable('${VAR_NAME}', 'User'); if ($null -eq $v) { [Console]::Out.Write('${UNSET_MARKER}') } else { [Console]::Out.Write($v) }`
        const { stdout } = await ps(script)
        const out = String(stdout ?? '')
        return out === UNSET_MARKER ? undefined : out
      }
    },
    async set(value) {
      const script = `[System.Environment]::SetEnvironmentVariable('${VAR_NAME}', $env:AGY_WIN_ENV_VAL, 'User')`
      await ps(script, { AGY_WIN_ENV_VAL: String(value) })
    },
    async remove() {
      const script = `[System.Environment]::SetEnvironmentVariable('${VAR_NAME}', $null, 'User')`
      await ps(script)
    },
  }
}

export async function syncWindowsEnvironment({
  enabled,
  port,
  dir,
  platform = process.platform,
  env = process.env,
  store,
  isReachable = isPortReachable,
} = {}) {
  if (platform !== 'win32' || env?.AGY_NATIVE_WINDOWS_ENV === '0') return null
  const api = store || createWindowsEnvStore()
  const recordFile = statePath(dir)
  const target = `http://127.0.0.1:${port}`
  const saved = readJSON(recordFile, null)

  if (enabled) {
    const current = await api.get()
    if (current === target && saved?.written === target) return null
    const nextRecord = saved && typeof saved === 'object'
      ? { hadBefore: Boolean(saved.hadBefore), previous: saved.previous ?? null, written: target }
      : { hadBefore: current !== undefined, previous: current ?? null, written: target }
    writeJSON(recordFile, nextRecord)
    if (current !== target) {
      await api.set(target)
      return `CLOUD_CODE_URL set in Windows user environment (${target}); restart Antigravity to use it`
    }
    return null
  }

  // Disabled: restore only what this plugin wrote.
  if (!saved || typeof saved !== 'object' || !saved.written) return null
  const current = await api.get()
  const matchesOurWrite = current === saved.written || current === target
  removeFile(recordFile)
  if (!matchesOurWrite) {
    return null
  }
  if (saved.hadBefore && typeof saved.previous === 'string' && saved.previous !== '') {
    const loopback = parseLoopbackTarget(saved.previous)
    if (loopback && !(await isReachable(loopback.host, loopback.port))) {
      await api.remove()
      return `CLOUD_CODE_URL removed from Windows user environment (previous local endpoint ${saved.previous} is not reachable)`
    }
    await api.set(saved.previous)
    return `CLOUD_CODE_URL restored in Windows user environment (${saved.previous})`
  }
  await api.remove()
  return 'CLOUD_CODE_URL removed from Windows user environment'
}

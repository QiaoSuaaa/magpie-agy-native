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
const WM_SETTINGCHANGE = 0x001a
const HWND_BROADCAST = 0xffff
const SMTO_ABORTIFHUNG = 0x0002
const HKEY_CURRENT_USER = 0x80000001n
const KEY_SET_VALUE = 0x0002
const REG_SZ = 1
const RRF_RT_STRING_NOEXPAND = 0x10000006 // RRF_RT_REG_SZ | RRF_RT_REG_EXPAND_SZ | RRF_NOEXPAND
const ERROR_FILE_NOT_FOUND = 2
const ERROR_MORE_DATA = 234

let cachedBunFfi = null

async function loadBunFfi() {
  if (typeof globalThis.Bun === 'undefined') return null
  if (cachedBunFfi) return cachedBunFfi
  const { dlopen, FFIType, ptr } = await import('bun:ffi')
  const advapi32 = dlopen('advapi32.dll', {
    RegGetValueW: {
      args: [FFIType.u64, FFIType.ptr, FFIType.ptr, FFIType.u32, FFIType.ptr, FFIType.ptr, FFIType.ptr],
      returns: FFIType.i32,
    },
    RegOpenKeyExW: {
      args: [FFIType.u64, FFIType.ptr, FFIType.u32, FFIType.u32, FFIType.ptr],
      returns: FFIType.i32,
    },
    RegSetValueExW: {
      args: [FFIType.u64, FFIType.ptr, FFIType.u32, FFIType.u32, FFIType.ptr, FFIType.u32],
      returns: FFIType.i32,
    },
    RegDeleteValueW: {
      args: [FFIType.u64, FFIType.ptr],
      returns: FFIType.i32,
    },
    RegCloseKey: {
      args: [FFIType.u64],
      returns: FFIType.i32,
    },
  })
  const user32 = dlopen('user32.dll', {
    FindWindowW: { args: [FFIType.ptr, FFIType.ptr], returns: FFIType.ptr },
    SendMessageTimeoutW: {
      args: [FFIType.ptr, FFIType.u32, FFIType.u64, FFIType.ptr, FFIType.u32, FFIType.u32, FFIType.ptr],
      returns: FFIType.u64,
    },
    SendNotifyMessageW: {
      args: [FFIType.ptr, FFIType.u32, FFIType.u64, FFIType.ptr],
      returns: FFIType.i32,
    },
  })
  cachedBunFfi = { advapi32, user32, ptr }
  return cachedBunFfi
}

const utf16 = s => Buffer.from(`${s}\0`, 'utf16le')

export async function nativeGet(varName = VAR_NAME, subKeyName = 'Environment') {
  const ffi = await loadBunFfi()
  if (!ffi) return { ok: false }
  const { advapi32, ptr } = ffi
  const subKey = utf16(subKeyName)
  const nameBuf = utf16(varName)
  let buf = Buffer.alloc(4096)
  const sizeBuf = new Uint32Array([buf.byteLength])
  let rc = advapi32.symbols.RegGetValueW(
    HKEY_CURRENT_USER, ptr(subKey), ptr(nameBuf), RRF_RT_STRING_NOEXPAND, 0, ptr(buf), ptr(sizeBuf),
  )
  if (rc === ERROR_MORE_DATA && sizeBuf[0] > 0) {
    buf = Buffer.alloc(sizeBuf[0])
    rc = advapi32.symbols.RegGetValueW(
      HKEY_CURRENT_USER, ptr(subKey), ptr(nameBuf), RRF_RT_STRING_NOEXPAND, 0, ptr(buf), ptr(sizeBuf),
    )
  }
  if (rc === ERROR_FILE_NOT_FOUND) return { ok: true, value: undefined }
  if (rc !== 0) return { ok: false }
  const text = buf.subarray(0, sizeBuf[0]).toString('utf16le').replace(/\0+$/, '')
  return { ok: true, value: text }
}

export async function nativeSet(value, varName = VAR_NAME, subKeyName = 'Environment') {
  const ffi = await loadBunFfi()
  if (!ffi) return false
  const { advapi32, ptr } = ffi
  const subKey = utf16(subKeyName)
  const hKeyBuf = new BigUint64Array(1)
  if (advapi32.symbols.RegOpenKeyExW(HKEY_CURRENT_USER, ptr(subKey), 0, KEY_SET_VALUE, ptr(hKeyBuf)) !== 0) return false
  const hKey = hKeyBuf[0]
  try {
    const nameBuf = utf16(varName)
    const valBuf = utf16(String(value))
    return advapi32.symbols.RegSetValueExW(hKey, ptr(nameBuf), 0, REG_SZ, ptr(valBuf), valBuf.byteLength) === 0
  } finally {
    advapi32.symbols.RegCloseKey(hKey)
  }
}

export async function nativeRemove(varName = VAR_NAME, subKeyName = 'Environment') {
  const ffi = await loadBunFfi()
  if (!ffi) return false
  const { advapi32, ptr } = ffi
  const subKey = utf16(subKeyName)
  const hKeyBuf = new BigUint64Array(1)
  if (advapi32.symbols.RegOpenKeyExW(HKEY_CURRENT_USER, ptr(subKey), 0, KEY_SET_VALUE, ptr(hKeyBuf)) !== 0) return false
  const hKey = hKeyBuf[0]
  try {
    const nameBuf = utf16(varName)
    const rc = advapi32.symbols.RegDeleteValueW(hKey, ptr(nameBuf))
    return rc === 0 || rc === ERROR_FILE_NOT_FOUND
  } finally {
    advapi32.symbols.RegCloseKey(hKey)
  }
}

async function broadcastViaBunFfi() {
  const ffi = await loadBunFfi()
  if (!ffi) return false
  const { user32, ptr } = ffi
  const envBuf = utf16('Environment')
  const envPtr = ptr(envBuf)
  const resultOut = new BigUint64Array(1)
  const resultPtr = ptr(resultOut)
  // Notify Explorer windows directly first so Explorer regenerates its
  // environment block immediately (~10ms) instead of waiting behind hung
  // top-level windows in a synchronous HWND_BROADCAST.
  for (const cls of ['Progman', 'Shell_TrayWnd']) {
    const clsBuf = utf16(cls)
    const hwnd = user32.symbols.FindWindowW(ptr(clsBuf), 0)
    if (hwnd) {
      user32.symbols.SendMessageTimeoutW(hwnd, WM_SETTINGCHANGE, 0n, envPtr, SMTO_ABORTIFHUNG, 300, resultPtr)
    }
  }
  user32.symbols.SendNotifyMessageW(HWND_BROADCAST, WM_SETTINGCHANGE, 0n, envPtr)
  return true
}

const PS_BROADCAST_SCRIPT = [
  'Add-Type -Namespace AgyNative -Name Win32 -MemberDefinition @"',
  '[DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern IntPtr FindWindowW(string cls, string title);',
  '[DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern IntPtr SendMessageTimeoutW(IntPtr hwnd, uint msg, UIntPtr wParam, string lParam, uint flags, uint timeout, out UIntPtr result);',
  '[DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern bool SendNotifyMessageW(IntPtr hwnd, uint msg, UIntPtr wParam, string lParam);',
  '"@',
  '$res = [UIntPtr]::Zero',
  'foreach ($cls in @("Progman", "Shell_TrayWnd")) { $h = [AgyNative.Win32]::FindWindowW($cls, $null); if ($h -ne [IntPtr]::Zero) { [void][AgyNative.Win32]::SendMessageTimeoutW($h, 0x1A, [UIntPtr]::Zero, "Environment", 2, 300, [ref]$res) } }',
  '[void][AgyNative.Win32]::SendNotifyMessageW([IntPtr]0xFFFF, 0x1A, [UIntPtr]::Zero, "Environment")',
].join('\n')

export async function broadcastEnvironmentChange({ run = execFileAsync } = {}) {
  try {
    if (await broadcastViaBunFfi()) return
  } catch {}
  await run(
    'powershell.exe',
    ['-NoProfile', '-NonInteractive', '-Command', PS_BROADCAST_SCRIPT],
    { timeout: 10000, windowsHide: true },
  )
}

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

// Default Windows user-environment store:
// 1. In magpie's Bun runtime, uses in-process Win32 FFI (advapi32.dll +
//    user32.dll) for ~15ms total read/write/remove + Explorer-first
//    WM_SETTINGCHANGE broadcast with zero child processes.
// 2. Outside Bun (or if FFI is unavailable), uses native reg.exe + fast
//    broadcast, falling back to PowerShell if reg.exe fails.
export function createWindowsEnvStore({ run = execFileAsync, broadcast, useNative = run === execFileAsync } = {}) {
  const ps = (script, extraEnv = {}) => run(
    'powershell.exe',
    ['-NoProfile', '-NonInteractive', '-Command', script],
    { env: { ...process.env, ...extraEnv }, timeout: 15000, windowsHide: true },
  )
  const notify = broadcast || (() => broadcastEnvironmentChange({ run }))

  return {
    async get() {
      if (useNative) {
        try {
          const res = await nativeGet()
          if (res.ok) return res.value
        } catch {}
      }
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
      if (useNative) {
        try {
          if (await nativeSet(value)) {
            await notify()
            return
          }
        } catch {}
      }
      try {
        await run(
          'reg.exe',
          ['add', 'HKCU\\Environment', '/v', VAR_NAME, '/t', 'REG_SZ', '/d', String(value), '/f'],
          { timeout: 5000, windowsHide: true },
        )
        await notify()
      } catch {
        const script = `[System.Environment]::SetEnvironmentVariable('${VAR_NAME}', $env:AGY_WIN_ENV_VAL, 'User')`
        await ps(script, { AGY_WIN_ENV_VAL: String(value) })
      }
    },
    async remove() {
      if (useNative) {
        try {
          if (await nativeRemove()) {
            await notify()
            return
          }
        } catch {}
      }
      try {
        await run(
          'reg.exe',
          ['delete', 'HKCU\\Environment', '/v', VAR_NAME, '/f'],
          { timeout: 5000, windowsHide: true },
        )
        await notify()
      } catch (error) {
        if (error?.code === 1) return
        const script = `[System.Environment]::SetEnvironmentVariable('${VAR_NAME}', $null, 'User')`
        await ps(script)
      }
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

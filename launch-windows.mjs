#!/usr/bin/env node
// Windows desktop launcher for Antigravity and Antigravity IDE.
//
// Usage:
//   node launch-windows.mjs                     # launch the first detected app
//   node launch-windows.mjs --app antigravity   # launch Antigravity
//   node launch-windows.mjs --app ide           # launch Antigravity IDE
//   node launch-windows.mjs --exe <path>        # launch a specific executable
//   node launch-windows.mjs --port <port>       # override endpoint port (default: options.json or 47390)
//   node launch-windows.mjs --dry-run           # inspect detection and endpoint health without launching
//   node launch-windows.mjs --shortcut          # create Desktop shortcut(s) for installed app(s)
//   node launch-windows.mjs --list              # list detected Antigravity installations
import { spawn, execFileSync } from 'node:child_process'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { findAntigravityApps, resolveTargetApp, configuredPort, launcherOptions, checkEndpoint, buildLaunchEnv } from './lib/launcher.mjs'

const HERE = path.dirname(fileURLToPath(import.meta.url))

function parseArgs(argv) {
  const out = { app: '', exe: '', port: 0, dryRun: false, shortcut: false, list: false, help: false, passThrough: [] }
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (arg === '--') {
      out.passThrough.push(...argv.slice(i + 1))
      break
    }
    if (arg === '--app' && i + 1 < argv.length) { out.app = argv[++i]; continue }
    if (arg === '--exe' && i + 1 < argv.length) { out.exe = argv[++i]; continue }
    if (arg === '--port' && i + 1 < argv.length) { out.port = Number(argv[++i]); continue }
    if (arg === '--dry-run') { out.dryRun = true; continue }
    if (arg === '--shortcut') { out.shortcut = true; continue }
    if (arg === '--list') { out.list = true; continue }
    if (arg === '-h' || arg === '--help') { out.help = true; continue }
    out.passThrough.push(arg)
  }
  return out
}

function usage() {
  console.log([
    'magpie-agy-native Windows desktop launcher',
    '',
    'Usage:',
    '  node launch-windows.mjs [--app antigravity|ide] [--exe <path>] [--port <n>] [-- <app args>]',
    '  node launch-windows.mjs --shortcut [--app antigravity|ide]',
    '  node launch-windows.mjs --dry-run [--app antigravity|ide]',
    '  node launch-windows.mjs --list',
  ].join('\n'))
}

function createDesktopShortcut(app, port) {
  const desktop = path.win32.join(os.homedir(), 'Desktop')
  const lnkPath = path.win32.join(desktop, `${app.name} (magpie).lnk`)
  const cmdPath = path.join(HERE, 'launch-windows.cmd')
  const args = app.id === 'custom'
    ? `--exe "${app.exe}"`
    : `--app ${app.id === 'antigravity-ide' ? 'ide' : 'antigravity'}`
  const fullArgs = port ? `${args} --port ${port}` : args
  const psScript = [
    '$wsh = New-Object -ComObject WScript.Shell',
    '$sc = $wsh.CreateShortcut($env:AGY_SC_LNK)',
    '$sc.TargetPath = $env:AGY_SC_TARGET',
    '$sc.Arguments = $env:AGY_SC_ARGS',
    '$sc.WorkingDirectory = $env:AGY_SC_WORKDIR',
    '$sc.IconLocation = $env:AGY_SC_ICON',
    '$sc.WindowStyle = 7',
    '$sc.Description = $env:AGY_SC_DESC',
    '$sc.Save()',
  ].join('; ')
  execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', psScript], {
    env: {
      ...process.env,
      AGY_SC_LNK: lnkPath,
      AGY_SC_TARGET: cmdPath,
      AGY_SC_ARGS: fullArgs,
      AGY_SC_WORKDIR: HERE,
      AGY_SC_ICON: `${app.exe},0`,
      AGY_SC_DESC: `Launch ${app.name} with magpie-agy-native when the local endpoint is up`,
    },
    stdio: 'pipe',
  })
  return lnkPath
}

async function main() {
  const args = parseArgs(process.argv.slice(2))
  if (args.help) {
    usage()
    return
  }

  const apps = findAntigravityApps()
  if (args.list) {
    if (!apps.length) {
      console.log('No Antigravity installation found under %LOCALAPPDATA%\\Programs or %ProgramFiles%.')
      process.exitCode = 1
      return
    }
    for (const app of apps) console.log(`${app.id.padEnd(16)} ${app.name.padEnd(16)} ${app.exe}`)
    return
  }

  const port = Number.isInteger(args.port) && args.port > 1024 && args.port < 65536
    ? args.port
    : configuredPort()

  if (args.shortcut) {
    if (process.platform !== 'win32') {
      console.error('--shortcut is for Windows only.')
      process.exitCode = 1
      return
    }
    const targets = args.exe || args.app
      ? [resolveTargetApp(args.exe || args.app, apps)].filter(Boolean)
      : apps
    if (!targets.length) {
      console.error('No matching Antigravity installation found. Pass --exe <path> if installed elsewhere.')
      process.exitCode = 1
      return
    }
    for (const app of targets) {
      const lnk = createDesktopShortcut(app, args.port > 1024 && args.port < 65536 ? args.port : 0)
      console.log(`Created shortcut: ${lnk}`)
    }
    return
  }

  const target = resolveTargetApp(args.exe || args.app, apps)
  if (!target) {
    console.error('Could not find Antigravity. Pass --app antigravity, --app ide, or --exe <path>.')
    if (apps.length) {
      console.error('Detected installations:')
      for (const app of apps) console.error(`  ${app.id}: ${app.exe}`)
    }
    process.exitCode = 1
    return
  }

  const health = launcherOptions().nativeEnabled ? await checkEndpoint(port) : { healthy: false }
  const env = buildLaunchEnv(process.env, health)

  if (args.dryRun) {
    console.log(`target   : ${target.name} (${target.exe})`)
    console.log(`port     : ${port}`)
    console.log(`endpoint : ${health.healthy ? `healthy (${health.connected ? `${health.models} magpie models` : 'row off'})` : 'offline (will launch straight to Google)'}`)
    console.log(`env      : CLOUD_CODE_URL=${env.CLOUD_CODE_URL || '(unset)'}`)
    if (apps.length > 1 && !args.app && !args.exe) {
      console.log(`note     : ${apps.length} installations detected; use --app antigravity or --app ide to choose.`)
    }
    return
  }

  const child = spawn(target.exe, args.passThrough, {
    env,
    detached: true,
    stdio: 'ignore',
    windowsHide: false,
  })
  child.unref()
}

main().catch(error => {
  console.error(error?.message || error)
  process.exitCode = 1
})

// Install the prototype into Antigravity's documented global plugin directory.
import { copyFileSync, lstatSync, mkdirSync, mkdtempSync, renameSync, rmSync, rmdirSync } from 'node:fs'
import { homedir } from 'node:os'
import path from 'node:path'
import { fastButtonDirectory, fastButtonVersions } from '../../lib/fast-button-install.mjs'

const files = ['plugin.json', 'fast-button.js', 'README.md']
const home = homedir()
const destination = fastButtonDirectory(home)
const plugins = path.dirname(destination)
const config = path.dirname(plugins)
const lock = path.join(config, '.win-native-fast-button-install-lock')
const mode = process.argv[2]

try {
  if (process.argv.length > 3 || ![undefined, '--upgrade', '--reinstall'].includes(mode)) throw new Error('Invalid installer option')
  mkdirSync(plugins, { recursive: true })
  mkdirSync(lock)
  try {
    install()
  } finally {
    rmdirSync(lock)
  }
} catch (error) {
  console.error(`Installation failed (${error.code ?? 'UNKNOWN'}): ${error.message}`)
  process.exitCode = 1
}

function install() {
  const existing = lstatSync(destination, { throwIfNoEntry: false })
  const versions = fastButtonVersions(home)
  if (!versions.bundled) throw new Error('The bundled plugin manifest is invalid')
  if (existing && !mode) {
    console.error(`The plugin already exists: ${destination}`)
    process.exitCode = 2
    return
  }
  if (mode && (!existing?.isDirectory() || !versions.installed)) throw new Error('No recognized Fast button installation to replace')
  if (mode === '--upgrade' && !versions.upgradeAvailable) throw new Error('No newer bundled version is available')

  const staging = mkdtempSync(path.join(config, 'win-native-fast-button-'))
  const candidate = path.join(staging, 'next')
  const backup = path.join(staging, 'previous')
  let keepBackup = false
  try {
    mkdirSync(candidate)
    for (const file of files) copyFileSync(new URL(file, import.meta.url), path.join(candidate, file))
    if (existing) {
      renameSync(destination, backup)
      keepBackup = true
    }
    try {
      renameSync(candidate, destination)
    } catch (error) {
      if (keepBackup) {
        try {
          renameSync(backup, destination)
          keepBackup = false
        } catch (restoreError) {
          throw new Error(`${error.message}. Could not restore the previous installation (${restoreError.message}); backup: ${backup}`)
        }
      }
      throw error
    }
    console.log(`Installed Fast button ${versions.bundled}: ${destination}`)
    if (keepBackup) console.log(`Previous installation backed up: ${backup}`)
  } finally {
    if (!keepBackup) rmSync(staging, { recursive: true, force: true })
  }
}

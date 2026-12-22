// Install the prototype into Antigravity's documented global plugin directory.
import { constants, copyFileSync, mkdirSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import path from 'node:path'

const files = ['plugin.json', 'fast-button.js', 'README.md']
const source = name => new URL(name, import.meta.url)
const { name } = JSON.parse(readFileSync(source('plugin.json'), 'utf8'))
if (name !== 'win-native-fast-button') throw new Error('Unexpected plugin ID')
const parent = path.join(homedir(), '.gemini', 'config', 'plugins')
const destination = path.join(parent, name)

try {
  mkdirSync(parent, { recursive: true })
  // Claim the destination exclusively; never replace an existing plugin or symlink.
  mkdirSync(destination)
  for (const file of files) copyFileSync(source(file), path.join(destination, file), constants.COPYFILE_EXCL)
  console.log(`Installed ${name}: ${destination}`)
  console.log('Restart Antigravity when ready. Installation does not activate the Fast button; see the README for manual loading.')
} catch (error) {
  if (error.code === 'EEXIST') {
    console.error(`Installation stopped because a file or directory already exists: ${error.path ?? destination}. No existing files were overwritten.`)
    process.exitCode = 2
  } else {
    console.error(`Installation failed (${error.code ?? 'UNKNOWN'}): ${error.message}. Check the destination before retrying; a partial copy may remain.`)
    process.exitCode = 1
  }
}

// magpie loads this module in its plugin host (Bun). It serves no provider: it keeps
// the plugin's local Cloud Code endpoint running, and the shell block that points
// Antigravity at it, in step with the agent row agent.js adds. Only the plugin
// function is exported here, as magpie calls every function an entry exports.
//
// Windows runs this as well: through 0.1.11 the plugin started nothing there. What
// it does for there is agy in a terminal, which reads the environment of the
// login shell it is started from, so the block reaches it as on macOS (shell.mjs
// profilesFor). The desktop app is not reached on Windows: it resolves a login
// shell's environment on macOS and Linux only, and skips that step on Windows,
// keeping just the environment it started with (resolveShellEnv, Antigravity IDE
// 1.107.0). So the app there goes to Google as before, with no magpie models.
// Nothing is put in the user's registry environment: that is written once and
// for all, where the block checks at every start that the endpoint is up.
import { startSupervisor } from './lib/supervisor.mjs'

export const AgyNativePlugin = async (input, options) => {
  const log = (level, message) => {
    try {
      Promise.resolve(input?.client?.app?.log?.({ body: { service: 'agy-native', level, message } })).catch(() => {})
    } catch {}
  }
  try {
    startSupervisor({ options: options || {}, log })
  } catch (error) {
    log('error', `could not start: ${error?.message || error}`)
  }
  return {}
}

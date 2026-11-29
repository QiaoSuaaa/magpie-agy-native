// magpie loads this module in its plugin host (Bun). It serves no provider: it keeps
// the plugin's local Cloud Code endpoint running, and the shell block that points
// Antigravity at it, in step with the agent row agent.js adds. Only the plugin
// function is exported here, as magpie calls every function an entry exports.
import { startSupervisor } from './lib/supervisor.mjs'

export const AgyNativePlugin = async (input, options) => {
  const log = (level, message) => {
    try {
      Promise.resolve(input?.client?.app?.log?.({ body: { service: 'agy-native', level, message } })).catch(() => {})
    } catch {}
  }
  if (process.platform === 'win32') {
    log('warn', 'Windows is not supported yet: Antigravity there does not take its environment from a login shell')
    return {}
  }
  try {
    startSupervisor({ options: options || {}, log })
  } catch (error) {
    log('error', `could not start: ${error?.message || error}`)
  }
  return {}
}

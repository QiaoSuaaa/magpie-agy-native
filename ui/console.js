// Settings page hosted in magpie's plugin sandbox.
(() => {
  const $ = id => document.getElementById(id)
  const bridge = window.magpie
  const simplified = {
    title: 'Antigravity 控制台', intro: '设置在哪些入口使用 magpie 模型。',
    'native-label': '原生接入', 'native-help': '模型授权由 Agents 页面中的 Antigravity Win Native 开关管理。',
    'windows-label': 'Windows App / IDE 自动接入', 'windows-help': '同步 Windows 用户环境变量，之后启动的其他进程也可能继承。',
    'shell-label': '终端 agy 与 shell 接入', 'shell-help': '适用于 macOS 和 Linux。Windows 不修改 shell 配置。',
    'shell-off': '关闭', 'shell-app': '仅 App', 'shell-all': 'App 和终端 agy', save: '保存设置', runtime: '查看运行状态',
  }
  const messages = {
    en: ['Open this page from magpie’s Plugins sidebar.', 'Could not load settings. Reopen this page to retry.', 'Saving…', 'Saved. Reopen Antigravity or your terminal to apply the settings.', 'Could not save settings. Try again.'],
    zh: ['请从 magpie 左侧的插件栏打开此页。', '读取设置失败，请重新打开此页。', '正在保存…', '已保存。请重新打开 Antigravity 或终端以应用配置。', '保存失败，请重试。'],
  }
  let lang = 'en'
  let saved
  const native = $('native')
  const windows = $('windows')
  const shell = $('shell')
  const save = $('save')
  const status = message => { $('status').textContent = message }
  const render = options => {
    native.checked = options.nativeEnabled !== false
    windows.checked = options.windowsEnv !== false
    shell.value = ['off', 'app', 'all'].includes(options.shell) ? options.shell : 'off'
    const port = Number(options.statusPort)
    const statusPort = Number.isInteger(port) && port > 1024 && port < 65536 ? port : 47391
    const runtime = $('runtime')
    const target = new URL(bridge.service || `http://127.0.0.1:${statusPort}/`)
    if (lang === 'zh') target.searchParams.set('lang', 'zh')
    runtime.href = target.href
    runtime.hidden = false
  }

  async function load() {
    if (!bridge?.options) {
      status(messages.en[0])
      return
    }
    try {
      const theme = await bridge.ready
      if (theme?.lang?.startsWith('zh')) {
        lang = 'zh'
        for (const [id, text] of Object.entries(simplified)) $(id).textContent = text
      }
      saved = (await bridge.options.get()) || {}
      render(saved)
      $('controls').disabled = false
      save.disabled = false
    } catch {
      status(messages[lang][1])
    }
  }

  $('settings').addEventListener('submit', async event => {
    event.preventDefault()
    if (!saved || save.disabled) return
    save.disabled = $('controls').disabled = true
    status(messages[lang][2])
    try {
      const current = (await bridge.options.get()) || {}
      const next = { ...current, nativeEnabled: native.checked, windowsEnv: windows.checked, shell: shell.value }
      saved = (await bridge.options.set(next)) || next
      render(saved)
      status(messages[lang][3])
    } catch {
      status(messages[lang][4])
    } finally {
      save.disabled = $('controls').disabled = false
    }
  })
  void load()
})()

// Settings page hosted in magpie's plugin sandbox.
(() => {
  const $ = id => document.getElementById(id)
  const bridge = window.magpie
  const simplified = {
    title: 'Antigravity 控制台', intro: '设置在哪些入口使用 magpie 模型。',
    'native-label': '原生接入', 'native-help': '模型授权由 Agents 页面中的 Antigravity Win Native 开关管理。',
    'windows-label': 'Windows App / IDE 自动接入', 'windows-help': '同步 Windows 用户环境变量，之后启动的其他进程也可能继承。',
    'google-label': '显示 Google 原生模型', 'google-help': '关闭后，有可用的 magpie 模型时只显示 magpie 模型，不改变已有会话的请求路由。',
    'gpt-fast-label': 'GPT Fast 档位', 'gpt-fast-help': '在 GPT 系模型的右侧思考强度子菜单中加入 (Fast) 档位，通过 Responses 通道以 priority 加速档位调用。',
    'gpt-fast-standalone-label': 'Fast 独立显示', 'gpt-fast-standalone-help': '需要开启 GPT Fast 档位。如果主题菜单隐藏了 Fast，将各个 Fast 档位改为独立模型条目。',
    'gpt-unified-label': '统一 GPT 请求通道', 'gpt-unified-help': '对支持 Fast 的 GPT，普通档也走 Responses，仍请求普通计费。切换档位时保持请求格式一致，缓存命中取决于上游。',
    'fast-button-title': 'Fast 按钮原型', 'fast-button-install': '安装 Fast 按钮',
    'fast-button-upgrade': '升级', 'fast-button-reinstall': '一键重装',
    'fast-button-help': '升级和重装会备份现有插件。安装成功后会尝试加载到当前 Antigravity 窗口。',
    'fast-button-auto-label': '重开 Antigravity 后自动恢复',
    'fast-button-auto-help': '勾选后点保存设置。Win Native 会定期检查并复用现有本机调试桥。',
    'shell-label': '终端 agy 与 shell 接入', 'shell-help': '适用于 macOS 和 Linux。Windows 不修改 shell 配置。',
    'shell-off': '关闭', 'shell-app': '仅 App', 'shell-all': 'App 和终端 agy', save: '保存设置', 'runtime-title': '运行状态', 'runtime-refresh': '刷新',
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
  const google = $('google')
  const gptFast = $('gpt-fast')
  const gptFastStandalone = $('gpt-fast-standalone')
  const gptUnified = $('gpt-unified')
  const fastAutoRestore = $('fast-button-auto-restore')
  const retry = $('retry')
  const fastActions = {
    install: $('fast-button-install'),
    upgrade: $('fast-button-upgrade'),
    reinstall: $('fast-button-reinstall'),
  }
  const fastNote = $('fast-button-note')
  const fastVersions = $('fast-button-versions')
  const versionCopy = {
    zh: { bundled: '随包最新版', installed: '当前安装版本' },
    en: { bundled: 'Latest bundled version', installed: 'Installed version' },
  }
  let installing = false
  const installCopy = {
    zh: { running: '正在运行本地安装命令…', installed: '安装成功。按钮需按原型说明加载。', exists: '插件目录已存在，未覆盖。', failed: '安装失败，请查看 magpie 插件日志。', waiting: '尚未收到安装结果，请点运行状态中的刷新，或重新打开此页。' },
    en: { running: 'Running the local installer…', installed: 'Installed. Follow the prototype instructions to load the button.', exists: 'The plugin directory already exists; nothing was overwritten.', failed: 'Installation failed. See the magpie plugin log.', waiting: 'No result yet. Refresh runtime status or reopen this page.' },
  }
  const activationCopy = {
    zh: { visible: '安装成功，闪电按钮已显示。', loaded: '安装成功，脚本已加载。请选择有 Fast 配对的 GPT 档位。', manual: '安装成功。未能自动加载，请按说明手动加载。' },
    en: { visible: 'Installed. The Fast button is visible.', loaded: 'Installed and loaded. Select a GPT option with a matching Fast tier.', manual: 'Installed. Automatic loading was unavailable. Follow the instructions to load it manually.' },
  }
  const installMessage = result => (result.state === 'installed' && activationCopy[lang][result.activation])
    || installCopy[lang][result.state] || ''
  const runtimeRefresh = $('runtime-refresh')
  const runtimeNote = $('runtime-note')
  const runtimeDetails = $('runtime-details')
  const deadline = (work, ms = 12000) => {
    let timer
    return Promise.race([Promise.resolve(work), new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error('magpie bridge timed out')), ms)
    })]).finally(() => clearTimeout(timer))
  }
  const save = $('save')
  const status = message => { $('status').textContent = message }
  const render = options => {
    native.checked = options.nativeEnabled !== false
    windows.checked = options.windowsEnv !== false
    google.checked = options.showGoogleModels !== false
    gptFast.checked = options.gptFastModels !== false
    gptFastStandalone.checked = options.gptFastStandalone === true
    gptUnified.checked = options.gptUnifiedResponses === true
    fastAutoRestore.checked = options.fastButtonAutoRestore === true
    shell.value = ['off', 'app', 'all'].includes(options.shell) ? options.shell : 'off'
  }

  const runtimeCopy = {
    en: {
      loading: 'Loading runtime status…',
      missing: 'Runtime snapshot not available yet. Make sure the plugin is enabled in magpie, then click Refresh.',
      stale: seconds => `Snapshot is ${seconds}s old; the plugin may not be running in the background.`,
      updated: seconds => `Updated ${seconds}s ago.`,
      fields: {
        integration: 'Integration', version: 'Version', models: 'Models', catalogue: 'Model list sync',
        transport: 'Google transport', windows: 'Windows env', latest: 'Latest Google request', failure: 'Latest Google failure',
      },
      catalogue: {
        age: seconds => (seconds < 60 ? `${seconds}s` : `${Math.round(seconds / 60)}m`),
        synced: age => `Synced (${age} ago)`,
        pending: age => (age ? `Pending Antigravity refresh (last synced ${age} ago; ~5m auto-refresh or Reload Window)` : 'Waiting for Antigravity to fetch (open or Reload Window)'),
        never: 'Not fetched yet',
      },
      integration: { active: 'Active', waiting: 'Waiting for daemon', unauthorized: 'Waiting for magpie authorization', off: 'Disabled' },
      transport: { go: 'Go forwarder', 'bun-fallback': 'Bun fallback', 'go-crashed': 'Go forwarder crashed', starting: 'Starting', restarting: 'Restarting' },
      outcome: { completed: 'Completed', 'before-headers': 'Failed before response headers', 'transport-error': 'Transport error', 'upstream-interrupted': 'Upstream interrupted', 'client-disconnected': 'Client disconnected' },
      attached: ['Attached', 'Not attached'],
      sample: { conn: 'connect', firstByte: 'first byte', headers: 'headers', elapsed: 'elapsed', reused: 'reused' },
    },
    zh: {
      loading: '正在读取运行状态…',
      missing: '暂无运行状态快照。请确认插件已在 magpie 中启用，稍后点击刷新。',
      stale: seconds => `状态快照已停留在 ${seconds} 秒前，插件可能未在后台运行。`,
      updated: seconds => `最近更新：${seconds} 秒前。`,
      fields: {
        integration: '接入状态', version: '版本', models: '已注入模型数', catalogue: '模型目录同步',
        transport: 'Google 转发通道', windows: 'Windows 环境变量', latest: '最近 Google 请求', failure: '最近 Google 失败',
      },
      catalogue: {
        age: seconds => (seconds < 60 ? `${seconds} 秒` : `${Math.round(seconds / 60)} 分钟`),
        synced: age => `已同步（${age}前）`,
        pending: age => (age ? `待同步（上次拉取于 ${age}前，约 5 分钟内自动刷新，或重载窗口）` : '等待 Antigravity 拉取（打开或重载窗口后生效）'),
        never: '尚未拉取',
      },
      integration: { active: '运行中', waiting: '等待守护进程', unauthorized: '等待 magpie 授权', off: '已关闭' },
      transport: { go: 'Go 转发器', 'bun-fallback': 'Bun 回退模式', 'go-crashed': 'Go 转发器异常退出', starting: '正在启动', restarting: '正在重启' },
      outcome: { completed: '成功', 'before-headers': '响应头前失败', 'transport-error': '传输错误', 'upstream-interrupted': '上游流中断', 'client-disconnected': '客户端断开' },
      attached: ['已注入', '未注入'],
      sample: { conn: '连接', firstByte: '首字节', headers: '响应头', elapsed: '耗时', reused: '复用连接' },
    },
  }

  function formatSample(sample, copy) {
    const parts = [copy.outcome[sample.outcome] || sample.outcome]
    if (Number.isInteger(sample.status)) parts.push(`HTTP ${sample.status}`)
    if (Number.isFinite(sample.connectionMs)) parts.push(`${copy.sample.conn} ${sample.connectionMs}ms`)
    if (Number.isFinite(sample.firstByteMs)) parts.push(`${copy.sample.firstByte} ${sample.firstByteMs}ms`)
    else if (Number.isFinite(sample.headersMs)) parts.push(`${copy.sample.headers} ${sample.headersMs}ms`)
    if (Number.isFinite(sample.elapsedMs)) parts.push(`${copy.sample.elapsed} ${sample.elapsedMs}ms`)
    if (sample.reused === true) parts.push(copy.sample.reused)
    return parts.join(' · ')
  }

  function renderRuntime(snapshot) {
    const copy = runtimeCopy[lang]
    $('fast-button-section').hidden = snapshot?.fastButtonAvailable !== true
    const versions = snapshot?.fastButtonVersions
    fastActions.install.hidden = Boolean(versions?.installed)
    fastActions.upgrade.hidden = versions?.upgradeAvailable !== true
    fastActions.reinstall.hidden = !(versions?.installed && versions?.bundled)
    for (const button of Object.values(fastActions)) {
      button.disabled = button.hidden || installing || !saved || snapshot?.fastButtonAvailable !== true
    }
    const versionLabels = Object.entries(versionCopy[lang])
      .filter(([key]) => typeof versions?.[key] === 'string')
      .map(([key, label]) => `${label} ${versions[key]}`)
    fastVersions.textContent = versionLabels.join(' · ')
    fastVersions.hidden = versionLabels.length === 0
    if (!installing && snapshot?.fastButtonInstall) fastNote.textContent = installMessage(snapshot.fastButtonInstall)
    runtimeDetails.textContent = ''
    if (!snapshot || typeof snapshot !== 'object' || !Number.isFinite(snapshot.at)) {
      runtimeDetails.hidden = true
      runtimeNote.textContent = copy.missing
      return
    }
    const seconds = Math.max(0, Math.round((Date.now() - snapshot.at) / 1000))
    runtimeNote.textContent = seconds > 90 ? copy.stale(seconds) : copy.updated(seconds)
    const rows = []
    if (snapshot.integration) rows.push([copy.fields.integration, copy.integration[snapshot.integration] || snapshot.integration])
    if (snapshot.version) rows.push([copy.fields.version, snapshot.version])
    if (Number.isInteger(snapshot.models)) rows.push([copy.fields.models, String(snapshot.models)])
    if (snapshot.integration === 'active' && (typeof snapshot.cataloguePending === 'boolean' || Number.isFinite(snapshot.lastCatalogueAt))) {
      const age = Number.isFinite(snapshot.lastCatalogueAt)
        ? copy.catalogue.age(Math.max(0, Math.round((Date.now() - snapshot.lastCatalogueAt) / 1000)))
        : ''
      const syncText = snapshot.cataloguePending ? copy.catalogue.pending(age) : age ? copy.catalogue.synced(age) : copy.catalogue.never
      rows.push([copy.fields.catalogue, syncText])
    }
    if (snapshot.transport) rows.push([copy.fields.transport, copy.transport[snapshot.transport] || snapshot.transport])
    if (typeof snapshot.windowsAttached === 'boolean') rows.push([copy.fields.windows, copy.attached[snapshot.windowsAttached ? 0 : 1]])
    if (snapshot.latest) rows.push([copy.fields.latest, formatSample(snapshot.latest, copy)])
    if (snapshot.failure) rows.push([copy.fields.failure, formatSample(snapshot.failure, copy)])
    for (const [label, value] of rows) {
      const dt = document.createElement('dt')
      dt.textContent = label
      const dd = document.createElement('dd')
      dd.textContent = value
      runtimeDetails.appendChild(dt)
      runtimeDetails.appendChild(dd)
    }
    runtimeDetails.hidden = rows.length === 0
  }

  async function refreshRuntime() {
    if (!runtimeRefresh || !document.head || !document.createElement) return
    runtimeRefresh.disabled = true
    runtimeNote.textContent = runtimeCopy[lang].loading
    globalThis.agyRuntimeStatus = undefined
    const tag = document.createElement('script')
    try {
      await deadline(new Promise((resolve, reject) => {
        tag.onload = resolve
        tag.onerror = () => reject(new Error('runtime status unavailable'))
        tag.src = `runtime.local.js?t=${Date.now()}`
        document.head.appendChild(tag)
      }), 5000)
      const snapshot = globalThis.agyRuntimeStatus
      renderRuntime(snapshot)
      return snapshot
    } catch {
      renderRuntime(undefined)
    } finally {
      tag.remove?.()
      runtimeRefresh.disabled = false
    }
  }

  async function load() {
    if (!bridge?.options) {
      status(messages.en[0])
      return
    }
    try {
      retry.hidden = true
      status(lang === 'zh' ? '正在读取设置…' : 'Loading settings…')
      const theme = await deadline(bridge.ready)
      if (theme?.lang?.startsWith('zh')) {
        lang = 'zh'
        for (const [id, text] of Object.entries(simplified)) $(id).textContent = text
      }
      saved = (await deadline(bridge.options.get())) || {}
      render(saved)
      $('controls').disabled = false
      save.disabled = false
      status('')
    } catch {
      status(messages[lang][1])
      retry.textContent = lang === 'zh' ? '重试读取' : 'Retry loading'
      retry.hidden = false
    }
  }

  const saveTimeoutMs = 45000
  const matches = (actual, expected) => Boolean(actual) &&
    (actual.nativeEnabled !== false) === expected.nativeEnabled &&
    (actual.showGoogleModels !== false) === expected.showGoogleModels &&
    (actual.gptFastModels !== false) === expected.gptFastModels &&
    (actual.gptFastStandalone === true) === expected.gptFastStandalone &&
    (actual.gptUnifiedResponses === true) === expected.gptUnifiedResponses &&
    (actual.fastButtonAutoRestore === true) === expected.fastButtonAutoRestore &&
    (actual.windowsEnv !== false) === expected.windowsEnv &&
    (['off', 'app', 'all'].includes(actual.shell) ? actual.shell : 'off') === expected.shell

  retry.addEventListener('click', load)
  $('settings').addEventListener('submit', event => event.preventDefault())
  save.addEventListener('click', async () => {
    if (!saved || save.disabled) return
    save.disabled = $('controls').disabled = true
    status(messages[lang][2])
    let current
    let next
    try {
      current = (await deadline(bridge.options.get())) || {}
      next = {
        ...current, nativeEnabled: native.checked, showGoogleModels: google.checked,
        gptFastModels: gptFast.checked, gptFastStandalone: gptFastStandalone.checked, gptUnifiedResponses: gptUnified.checked,
        fastButtonAutoRestore: fastAutoRestore.checked, windowsEnv: windows.checked, shell: shell.value,
      }
      saved = (await deadline(bridge.options.set(next), saveTimeoutMs)) || next
      render(saved)
      status(messages[lang][3])
      void refreshRuntime()
    } catch (error) {
      // magpie reloads the plugin when options change, so options.set can outlast
      // a short timeout even after plugins.json is already written.
      try {
        if (next && !matches(current, next)) {
          const latest = await deadline(bridge.options.get(), 5000)
          if (matches(latest, next)) {
            saved = latest
            render(saved)
            status(messages[lang][3])
            void refreshRuntime()
            return
          }
        }
      } catch {}
      const detail = error?.message ? ` (${error.message})` : ''
      status(`${messages[lang][4]}${detail}`)
    } finally {
      save.disabled = $('controls').disabled = false
    }
  })
  async function runFastAction(action) {
    if (!saved || installing || fastActions[action].disabled || save.disabled) return
    installing = save.disabled = true
    for (const button of Object.values(fastActions)) button.disabled = true
    const copy = installCopy[lang]
    fastNote.textContent = copy.running
    const id = `${action}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2).padEnd(10, '0')}`
    try {
      const current = (await deadline(bridge.options.get())) || {}
      // A settings write may outlast the bridge deadline if the plugin host reloads.
      try { await deadline(bridge.options.set({ ...current, fastButtonInstallRequest: id }), 8000) } catch {}
      for (let i = 0; i < 24; i++) {
        const result = (await refreshRuntime())?.fastButtonInstall
        if (result?.id === id && ['installed', 'exists', 'failed'].includes(result.state)) {
          fastNote.textContent = installMessage(result)
          return
        }
        await new Promise(resolve => setTimeout(resolve, 1000))
      }
      fastNote.textContent = copy.waiting
    } catch {
      fastNote.textContent = copy.failed
    } finally {
      installing = save.disabled = false
      for (const button of Object.values(fastActions)) button.disabled = button.hidden || $('fast-button-section').hidden
    }
  }
  for (const [action, button] of Object.entries(fastActions)) {
    button.addEventListener('click', () => runFastAction(action))
  }
  runtimeRefresh.addEventListener('click', refreshRuntime)
  void load().then(refreshRuntime)
})()

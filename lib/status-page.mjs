import http from 'node:http'
import { askLocal } from './local.mjs'
import { NAME, HEALTH_PATH, connected, readJSON } from './paths.mjs'

export const STATUS_PORT = 47391
export function statusPort(raw) {
  const port = Number(raw)
  return Number.isInteger(port) && port > 1024 && port < 65536 ? port : STATUS_PORT
}

const escape = value => String(value).replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char])
const ms = value => Number.isFinite(value) ? `${value} ms` : '—'

export function startStatusPage({ port, options, stateFile, platform, winenv, log }) {
  const server = http.createServer(async (req, res) => {
    const localPort = server.address()?.port
    const host = req.headers.host
    if ((host !== `127.0.0.1:${localPort}` && host !== `localhost:${localPort}`) ||
        (req.headers.origin !== undefined && req.headers.origin !== 'null')) {
      res.writeHead(403).end()
      return
    }
    if (req.method !== 'GET' || !['/', '/?lang=zh'].includes(req.url)) {
      res.writeHead(404).end()
      return
    }
    const zh = req.url.endsWith('lang=zh')
    const t = (en, cn) => zh ? cn : en
    try {
      // Do not keep a daemon alive just because someone is viewing diagnostics.
      const reply = await askLocal(options.port, HEALTH_PATH)
      const endpoint = reply?.status === 200 && reply.json?.name === NAME ? reply.json : undefined
      const on = options.nativeEnabled && connected(readJSON(stateFile, {}))
      const integration = !options.nativeEnabled ? t('Off in console', '控制台已关闭')
        : !on ? t('Waiting for Agents authorization', '等待 Agents 授权')
        : endpoint?.connected ? t('Active at the endpoint', '本地端点已启用')
        : t('Waiting for endpoint', '等待本地端点就绪')
      const windows = platform === 'win32' ? await winenv.read().then(
        value => value === `http://127.0.0.1:${options.port}` ? t('Applied for new processes', '新进程的环境变量已设置') : t('Not set for this endpoint', '未设置此端点的环境变量'),
        () => t('Could not read the environment', '无法读取环境变量'),
      ) : t('Windows only', '仅适用于 Windows')
      const transport = { go: 'Go', 'bun-fallback': t('Bun fallback', 'Bun 回退'), 'go-crashed': t('Go stopped', 'Go 已退出'), starting: t('Starting', '启动中'), restarting: t('Recovering', '恢复中') }[endpoint?.googleTransport]
      const sample = endpoint?.googleDiagnostics
      const outcomes = { completed: t('Response complete', '响应已接收完整'), 'before-headers': t('Failed while waiting for headers', '收到响应头前失败'), 'transport-error': t('Transport or connection failed', '转发器或连接失败'), 'upstream-interrupted': t('Upstream response interrupted', '上游响应中断'), 'client-disconnected': t('Client disconnected', '客户端断开') }
      const lastFailure = endpoint?.googleFailure
      const rows = values => values.map(([label, value]) => `<dt>${escape(label)}</dt><dd>${escape(value ?? '—')}</dd>`).join('')
      const title = t('Antigravity status', 'Antigravity 运行状态')
      res.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store',
        'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; base-uri 'none'; form-action 'none'",
        'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer',
      }).end(`<!doctype html><html lang="${zh ? 'zh-CN' : 'en'}"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title><style>
:root{color-scheme:light dark;font:15px/1.5 'Segoe UI','Microsoft YaHei UI',system-ui;background:light-dark(#eff3fb,#181e2a);color:light-dark(#18243b,#ecf1fb)}main{max-width:640px;margin:auto;padding:clamp(18px,5vw,48px)}h1{font-size:clamp(22px,4vw,32px)}h2{font-size:17px;margin-top:26px}dl{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);margin:0;background:light-dark(#fbfcff,#202838);border:1px solid light-dark(#cbd7eb,#414f68);border-radius:12px;overflow:hidden}dt,dd{margin:0;padding:9px 12px;border-bottom:1px solid light-dark(#e4ebf8,#334057);overflow-wrap:anywhere}dd{font-weight:600}p{font-size:13px}nav{display:flex;gap:12px}button,a{font:inherit;color:inherit;padding:5px 10px}button{cursor:pointer}
</style><main><nav><button id="back" type="button">${t('Back to settings', '返回设置')}</button><a href="${zh ? '?lang=zh' : './'}">${t('Refresh status', '刷新状态')}</a></nav><h1>${title}</h1><dl>${rows([
        [t('Daemon version', '守护进程版本'), endpoint?.version ?? t('Unavailable', '未就绪')],
        [t('Native integration', '原生接入'), integration],
        [t('Windows automatic attachment', 'Windows 自动接入'), windows],
        [t('Google transport', 'Google 转发器'), transport],
        [t('Available magpie groups', '可用 magpie 模型组'), endpoint?.models],
      ])}</dl><p>${t('Restart Antigravity after changing where it connects. This page cannot inspect existing client processes.', '修改接入方式后请重新打开 Antigravity。此页无法读取已打开客户端的环境。')}</p>
<h2>${t('Latest Google request', '最近一次 Google 请求')}</h2>${sample ? `<dl>${rows([
        [t('Result', '结果'), outcomes[sample.outcome]], [t('HTTP status', 'HTTP 状态'), sample.status],
        [t('Connection acquisition', '获取连接'), ms(sample.connectionMs)],
        [t('Connection reused', '复用连接'), typeof sample.reused === 'boolean' ? sample.reused ? t('Yes', '是') : t('No', '否') : '—'],
        [t('First response byte', '首响应字节'), ms(sample.firstByteMs)],
        [t('Response headers at daemon', '守护进程收到响应头'), ms(sample.headersMs)],
        [t('Total time at daemon', '守护进程转发耗时'), ms(sample.elapsedMs)],
        [t('Recorded at', '记录时间'), new Date(sample.at).toLocaleString(zh ? 'zh-CN' : 'en')],
      ])}</dl>` : `<p>${t('No sample yet. Send a Google model request and refresh.', '暂无数据。发送一条 Google 模型请求后刷新。')}</p>`}${lastFailure ? `<h2>${t('Latest network failure', '最近一次网络故障')}</h2><p>${escape(outcomes[lastFailure.outcome] ?? '—')} · ${escape(new Date(lastFailure.at).toLocaleString(zh ? 'zh-CN' : 'en'))}</p>` : ''}</main><script>document.getElementById('back').onclick = () => history.back()</script></html>`)
    } catch {
      res.writeHead(503).end('Antigravity status unavailable')
    }
  })
  server.on('error', error => log('warn', `status page could not listen: ${error.code || error.name}`))
  server.listen(port, '127.0.0.1').unref()
  return server
}

# 更新日志 / Changelog

本仓库基于上游 [hina1016/magpie-agy-native](https://github.com/hina1016/magpie-agy-native)（MIT 协议，已同步至 v0.1.14）二次开发，以下记录本 fork 的新增与优化以及对应的上游版本历史。

---

## `0.1.30`

- 同步上游协作与签名优化：按实际注入的模型列表对齐 Orchestrator 角色，新增 `teamwork` 选项（默认 `inherit`，允许 Teamwork 子 Agent 继承父会话模型），并将思考签名改为按会话与模型隔离存储。

## `0.1.29`

- Windows 控制台新增「重开 Antigravity 后自动恢复」，默认关闭。启用后，Win Native 会定期通过已有的本机调试桥检查当前窗口，并在脚本缺失时补载 Fast 按钮。

## `0.1.28`

- Windows 控制台安装、升级或重装 Fast 按钮成功后，尝试通过已有的本机调试桥加载到当前桌面窗口，并分别显示安装和加载结果。自动加载不可用时仍可手动加载。

## `0.1.27`

- Windows 控制台显示 Fast 按钮随包版本，以及能从本地插件清单读取的已安装版本。
- 新增「升级」和「一键重装」。操作前会备份原插件，备份路径和失败详情可在 magpie 插件日志中查看。

## `0.1.26`

- 输入框闪电按钮原型更新到 `0.0.3`。支持模型列表中有普通 / Fast 配对的 GPT，切换时保留当前模型、提供商和思考强度，例如 High ↔ High Fast。没有可用配对时不切换。

## `0.1.25`

- Windows 控制台新增可选的「安装 Fast 按钮」入口，由插件宿主运行随包的本地安装命令，并显示结果。默认不安装，不覆盖已有插件，不激活按钮、不改快捷方式。
- 随包提供 `0.0.2` 输入框闪电按钮原型：支持 GPT-6.2 Sol Medium 的普通 / Fast 切换，等待客户端确认，不会自动重试。

## `0.1.24`

- 新增「Fast 独立显示」（`gptFastStandalone`，默认关闭），兼容会隐藏自定义思考档位的主题菜单。开启后将各个 Fast 档位独立显示，保留原模型 ID、编号及请求档位；关闭时仍使用原有子菜单。

## `0.1.23`

- 新增「统一 GPT 请求通道」开关（`gptUnifiedResponses`，默认关闭）。开启后，支持 Fast 的 GPT 在普通档和 Fast 档分别请求 `default` 和 `priority`，两档共用 Responses 消息格式与会话缓存键。上游仍可能因服务层级变化等原因未命中缓存。
- Responses 日志区分插件请求档位、网关发出档位、原始回报和可确认的服务档位。Codex 订阅返回 `default` 或 `auto` 不能证明降级，实际档位记为 `?`。网关未提供发出档位时不做推断。
- 日志单列缓存读取 token 数，区分零命中与未提供数据。插件不会为预热缓存或切换协议额外发送请求。

## `0.1.22`

- 模型目录优先保留普通档位，剩余名额再分配给 Fast。Fast 条目与 Google 条目冲突时只跳过冲突档位。
- 没有思考档位的 GPT 在开关 Fast 时保持普通档 ID 和编号稳定，兼容旧版普通档 ID。关闭 Fast 后，仍使用 Fast ID 的请求回到同一模型的对应普通档位。
- 新增本地代理测试，验证同一会话在普通与 Fast 档位间切换时能转发客户端提供的历史消息、图片和工具结果。

## `0.1.21`

- GPT Fast（`/v1/responses`）使用 `agy-<sessionId>` 作为 `prompt_cache_key`，供上游复用同一会话的缓存。实际命中取决于请求前缀和上游缓存策略。
- 图片以 `input_image` 传递，PDF、TXT、Word 等附件以 `input_file` 传递。工具结果（`functionResponse.parts`）也可携带图片和文件，具体支持的格式取决于上游。
- 流式和非流式回复触及输出上限时返回 `MAX_TOKENS`，触发内容过滤时返回 `SAFETY`。回复未完成或工具参数无效时，不向客户端下发相应的工具调用。
- 修复连续调用同名工具时，部分结果缺少 ID 可能导致附件关联到先前调用的问题。
- 将 Responses 输出中的推理 token 单独计入 `thoughtsTokenCount`，避免与回答 token 重复统计，保留上游报告的总用量。

## `0.1.20`

- 将 GPT `(Fast)` 档位从主模型列表的独立行移入各 GPT 模型右侧的「思考深度」子菜单（如 `Medium (Fast)`、`High (Fast)` 等），主列表不再翻倍；默认选中的思考档位仍保持普通档位，避免误点触发 Fast。
- 更新控制台开关文案与 README 说明。

## `0.1.19`

- 新增 `gptFastModels` 选项（默认开启，支持热生效）：为 GPT 系模型在模型列表中额外拆出独立的 `(Fast)` 条目，保留完整思考强度子菜单；普通条目与原有 Gemini 链路不受影响。
- 新增 [lib/responses.mjs](lib/responses.mjs)，将 `(Fast)` 条目的请求通过 magpie 的 `/v1/responses` 接口以 `service_tier: "priority"` 转发，并将流式/非流式响应（含文本、思考摘要、工具调用与用量统计）翻译回 Antigravity 格式。
- 控制台新增「拆出 GPT Fast 模型」开关，并补充对应单元测试与 README 说明。

## `0.1.18`

- 非传输类选项（如 `showGoogleModels`、`nativeEnabled`、`excludeProviders`、`maxEntries`、`orchestrator`、`windowsEnv` 等）改为在守护进程内热读取 `options.json` 生效，不再触发守护进程重启交接；仅 `port`、`upstream`、`proxy` 变更时交接。
- 控制台运行状态新增「模型目录同步」行，显示 Antigravity 最近拉取模型目录的时间与待同步提示。
- 修复插件因保存选项重载期间桥接调用超时导致控制台误报保存失败的问题：超时后自动回查确认写入结果。
- 默认 `excludeProviders` 改为空数组 `[]`，完整跟随 magpie 模型列表，并补充各主流厂商的 `modelProvider` 枚举映射。

## `0.1.17`

- 控制台新增「显示 Google 原生模型」开关，只影响模型列表，不更改已有会话的路由。
- 为控制台读取和保存增加超时反馈；运行状态移到设置页下方，移除独立端口和跳转。

## `0.1.16`

- 控制台新增运行状态页，显示守护进程版本、接入状态、Go / Bun 转发方式及 Google 请求耗时与最近一次网络故障。
- Go 转发器崩溃后，并发新请求共用一次恢复，已发送的请求不重放。
- 关闭原生接入后，守护进程等待在途请求完成再按空闲条件退出。

## `0.1.15`

- 在 magpie 侧栏新增 Antigravity 控制台，可开关原生接入、Windows App / IDE 自动接入，以及 macOS / Linux 的 `agy` shell 接入。

## `0.1.14` — 2026-12-07

- 守护进程检测到长时间睡眠唤醒时重置空闲与离线计时，避免误退出。
- 接入开启时，Windows 巡检重新读取易失环境变量，端点健康时补回交接期间被删除的 `CLOUD_CODE_URL`；保留 Win32 FFI，仅在必要时写入并广播。
- 守护进程成功监听后才启动 Go 转发器；交接已有候任进程时，重复启动的实例直接退出，不再因健康探测超时误报端口被其他程序占用。
- 加入睡眠唤醒、环境变量恢复、日志隐私、模型输出上限与 README 默认值回归检查；Node 和 Bun 分别运行测试。

## `0.1.13` 合并上游 `v0.1.12` – `v0.1.13` — 2026-12-03

### 合并上游核心改进
- **Google 流量改用 Go 原生转发器（`v0.1.13`）**：
  - 引入预编译的 Go 1.27.4 转发器（`native/agy-native-forwarder-*`，源码见 `native-src/`）及 [lib/go-transport.mjs](lib/go-transport.mjs)、[lib/google-transport.mjs](lib/google-transport.mjs)，发往 Google Cloud Code 的请求通过 Go `crypto/tls` + `net/http`（ALPN `http/1.1`）转发，修复旧版 Bun `fetch` 的 TLS 指纹与附加请求头差异；`supervisor` 新增 `go-crashed` 健康探测自动拉起。
- **Windows 脱离 magpie Job 独立启动 + 空闲自动退出（`v0.1.12`）**：
  - 新增 [lib/winstart.mjs](lib/winstart.mjs)，通过 WMI（`Win32_Process.Create`）在 magpie 的 Job Object 之外启动 `daemon.mjs`，magpie 重启不再连带杀掉端点；[daemon.mjs](daemon.mjs) 支持检测 magpie 离线（2 分钟）且无在途请求（`inFlight === 0`）空闲 30 分钟后自动清理并退出。
- **Windows 改用 `HKCU\Volatile Environment` + 保留进程内 Win32 FFI 极速广播**：
  - 合并上游 [lib/winenv.mjs](lib/winenv.mjs)，将 `CLOUD_CODE_URL` 改写至 `HKCU\Volatile Environment`（Windows 注销/重启自动清空，不碰 `HKCU\Environment`；旧版本曾写入 `HKCU\Environment` 的会在升级后自动清理一次），同时保留本 fork 的 `bun:ffi` 进程内 Win32 API 读写与 Explorer 优先 `WM_SETTINGCHANGE` 广播（实测写入+广播 **~12ms**）。
- **Windows 文件原子替换重试**：
  - [lib/paths.mjs](lib/paths.mjs) 新增 `replaceFile()`，应对杀毒软件/索引服务导致的 `EPERM` / `EACCES` / `EBUSY` 短暂锁文件（最多重试 20 次）。
- **Linux / macOS shell 与代理细节**：
  - 新增 `loginShellOf()` 用户数据库回退、Linux `~/.bashrc` 支持、`curl`/`wget` 双兜底与交互式 shell 判定，以及 `undici` 依赖用于 Node 环境下代理支持。
- **保留所有 Fork 定制**：
  - 保留 `Antigravity Win Native` 名称、`shell: "off"` 默认值、Windows 禁用 `agy` CLI shell 注入（`ALLOW_WINDOWS_SHELL_INJECTION = false` 保留 fork 入口）、`windowsEnv: true`、`excludeProviders: ["agy-cli"]`、65s `keepAliveTimeout` + 15s SSE 心跳保活、守护进程瞬态断连异常兜底、`launch-windows.mjs` 启动器。
- **测试验证**：Node 单元测试 127 项（125 通过、2 项非 Windows 跳过、0 失败）与 magpie 自带 Bun 1.4.5（16 项 `go-transport` + `winenv` 测试及 FFI 计时实测）全部通过。

---

## Fork 增强（基于上游 `0.1.11`）— 2026-12-02

### 新增功能
- **Windows 桌面 App 自动支持（`windowsEnv`，默认开启）**（`667ab72`）：
  - 新增 [lib/windows-env.mjs](lib/windows-env.mjs)，打开插件行后自动写入 `HKCU\Environment\CLOUD_CODE_URL` 并广播 `WM_SETTINGCHANGE`，直接点原图标重启 Antigravity 即可生效，无需替换快捷方式。
  - 修改前在 `~/.config/magpie/agy-native/windows-env.json` 记录原值；关闭开关、关闭 `windowsEnv` 或卸载插件（守护进程兜底）时自动恢复或清理，且不覆盖用户手动修改过的值。
- **Windows 桌面可选启动器**（`73ba2f7`）：
  - 新增 [lib/launcher.mjs](lib/launcher.mjs)、[launch-windows.mjs](launch-windows.mjs)、[launch-windows.cmd](launch-windows.cmd)，同时支持 `Antigravity` 与 `Antigravity IDE`；启动前检查端点健康，离线自动清除残留 `CLOUD_CODE_URL` 回退直连 Google，支持 `--shortcut` 一键生成桌面快捷方式。
- **自动防回环过滤（`excludeProviders`，默认 `["agy-cli"]`）**（`73ba2f7`）：
  - 默认跳过本机 `agy` 登录提供的 `agy-cli/*` 模型，防止出现 `Antigravity → 本地端点 → magpie → agy` 回环；可在插件选项中设为 `[]` 关闭。
- **Windows 平台启用与 `.exe` shell 适配**（`9ea09a3`）：
  - 移除 `index.mjs` 中的 `win32` 提前退出逻辑，适配带 `.exe` 后缀的登录 shell（如 Git Bash 的 `bash.exe`），修复 Windows 下的家目录与符号链接单元测试。

### 行为调整
- **更名为 `Antigravity Win Native`**（`9480a8a`）：
  - 将 [agent.js](agent.js)、[package.json](package.json) 与中英文 README 中的界面显示名称从 `Antigravity · native + magpie` 改为 `Antigravity Win Native`（包名 `magpie-agy-native` 与 Agent ID `agy-native` 保持不变，现有安装可直接更新）。
- **默认不修改 shell 配置（`shell` 默认改为 `off`），且 Windows 暂不对 `agy` CLI 注入**（`26bc545`、`9e4c2c5`）：
  - 默认不写入 `~/.zshrc` / `~/.bash_profile` 等文件，不碰终端 `agy`。
  - Windows 上仅面向 Antigravity 桌面 App 与 Antigravity IDE，在 [lib/supervisor.mjs](lib/supervisor.mjs) 中通过 `ALLOW_WINDOWS_SHELL_INJECTION = false` 禁用 Windows 的 shell 注入并保留扩展入口；如需在 Windows 上开放 `agy` CLI 注入，可自行 fork 后开启。
  - 同步 [package.json](package.json) 中的默认选项与 `optionsOf()` 保持一致。

### 问题修复
- **关闭插件时不再还原不可达的本地死端口**（`ff27272`）：
  - [lib/windows-env.mjs](lib/windows-env.mjs) 在关闭插件恢复历史 `CLOUD_CODE_URL` 之前，若原值为本机回环地址（`127.0.0.1` / `localhost` / `::1`），先探测端口是否可达；端口不可达时直接清除 `CLOUD_CODE_URL`，避免 Antigravity 断开后连到已退出的旧本地代理报 `connection refused`。

### 性能与防掉线优化（`2e2e780` 及后续更新）
- **400 倍提速环境变量写入与广播**：[lib/windows-env.mjs](lib/windows-env.mjs) 在 magpie 的 Bun 运行时中改为进程内直调 Win32 API（`advapi32.dll` 读写 `HKCU\Environment` + `user32.dll` 优先向 `explorer.exe` 顶层窗口 `Progman` / `Shell_TrayWnd` 直发 `WM_SETTINGCHANGE` 再异步广播），写入加广播总耗时从 **~5.2 秒** 降至 **~13 毫秒** 且零子进程开销（非 Bun 环境自动回退 `reg.exe` / PowerShell），解决点击「接入」后立即首次启动 Antigravity 抢在广播完成前继承旧环境的问题。
- **零稳态子进程开销**：`supervisor` 缓存 Windows 环境变量同步状态，每 30 秒巡检不再反复拉起子进程。
- **隐藏后台窗口**：Windows 启动独立守护进程 `daemon.mjs` 时加上 `windowsHide: true`，消除闪黑框现象。
- **长连接保活与防超时断流**：本地代理 `keepAliveTimeout` 调大至 65 秒（`headersTimeout` 66 秒），避免与 Go HTTP 客户端连接复用撞车；流式响应立即 `flushHeaders`，长思考无输出超过 15 秒自动发送 SSE 注释心跳 `: keep-alive`。
- **守护进程异常兜底**：[daemon.mjs](daemon.mjs) 捕获 `unhandledRejection` 与瞬态 socket 断连异常（`ECONNRESET` / `EPIPE` / `ECANCELED` / `ERR_STREAM_PREMATURE_CLOSE`），防止单个客户端断连导致守护进程退出。
- **减少日志 I/O**：`makeLogger` 仅在初始化时创建目录，避免每条日志重复 `mkdirSync`。
- **测试覆盖**：单元测试扩充至 100 项全部通过（Node + magpie 自带 Bun 1.4.5 实测通过）。

---

## 上游版本历史（[hina1016/magpie-agy-native](https://github.com/hina1016/magpie-agy-native)）

- **`0.1.13`（2026-12-03，`c4a929c`）**：Google 流量改由预编译 Go 1.27.4 原生转发器发出（匹配原版 TLS 指纹与请求头），Node 代理支持 `undici`。
- **`0.1.12`（2026-12-02）**：支持 Windows（`HKCU\Volatile Environment` + WMI 脱离 Job 独立启动 + 文件原子替换重试 + 空闲自动退出）与 Linux（`~/.bashrc`、`loginShellOf`、`curl`/`wget` 回退）。
- **`0.1.11`（2026-12-01，`2843156`）**：拒绝所有浏览器特征请求头（`Origin` / `Sec-Fetch-*`），仅信任本插件自身端点，精确恢复 shell 配置文件。
- **`0.1.10`（2026-11-30，`8c85e13`）**：补回 magpie 推理签名，从用户侧发送工具调用结果。
- **`0.1.9`（2026-11-29，`186bb7c`）**：限制仅服务本机 Antigravity 与 `agy` 请求。
- **`0.1.8`（2026-11-29，`a122fd3`）**：初始开源版本，实现基于 `CLOUD_CODE_URL` 的本地 Cloud Code 代理、模型目录追加、真实上下文窗口与 Orchestrator 角色接入。

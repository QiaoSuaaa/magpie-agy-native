# Antigravity Win Native

简体中文 | [English](README.en.md) | [更新日志](CHANGELOG.md)

> 本仓库基于上游项目 [hina1016/magpie-agy-native](https://github.com/hina1016/magpie-agy-native)（MIT 协议，已同步至 v0.1.14）二次开发，在其基础上提供 **Windows Win32 FFI 极速环境同步（~13ms Explorer 优先广播）**、**防回环过滤**、**默认不修改 shell 配置**以及**长连接保活与性能优化**。核心架构、Go 转发器与原理均源自上游。

`magpie-agy-native` 是一个 [magpie](https://github.com/yetone/magpie) 插件，把 magpie 里的模型追加进 Antigravity 自带的模型列表，桌面 App 和终端里的 `agy` 都适用。

- Antigravity 保持 Google 登录，Google 的模型一个不少。
- magpie 的模型排在 Google 模型后面，可以在模型选择器里直接选，也能担任 Orchestrator 的编排模型和执行模型。
- 不修改 App，也不重签名；关掉插件就恢复原样。

## 适合谁

- 你在用 Antigravity，同时在 magpie 里接了别的模型（API Key、订阅、路由组），想在 Antigravity 里直接用。
- 你用过 magpie 内置的 Antigravity 接入（网关模式），但不想丢掉 Google 登录。网关模式下 Antigravity 不再连 Google，Google 自己的模型，以及 `/boost`、`/teamwork` 等账号功能都会消失。
- 你希望长对话按模型真实的上下文窗口压缩，而不是被卡在 256K。

支持 **macOS**、**Linux** 与 **Windows**（**Windows 当前仅面向 Antigravity 桌面 App 与 Antigravity IDE，暂不对 `agy` CLI 注入 shell 配置**；代码中保留了扩展入口，如需开放请自行 fork 后开启）。整条链路在 macOS 和 Windows 上验收过；Linux 上插件侧已在 GitHub Actions 和服务器上验证过，详见[需要注意什么](#需要注意什么)。

0.1.13 起，Google 流量改用 Go 转发，修掉了旧版 Bun 的 TLS 和附加请求头差异；仍不能保证 Google 把它当作原版客户端，具体边界见[需要注意什么](#需要注意什么)。

## 如何快速开始

前提：已安装 Antigravity 和 magpie，且 magpie 正在运行。已验证的版本：macOS 上是 Antigravity 2.36.0、agy 1.5.20、magpie 0.1.5195；Windows 10/11 上是 Antigravity 桌面 App（含 2.37.0）、magpie 自带的 Bun 1.4.5。

1. 如果 magpie 的 **Agents** 页里，内置的 **Antigravity** 那一行是打开的，先关掉它。
2. 安装插件。`magpie` 不在 PATH 里时，macOS 上改用 `/Applications/magpie.app/Contents/MacOS/magpie`，Windows 上改用 `%LOCALAPPDATA%\Programs\magpie\magpie.com`：

   ```sh
   magpie plugin add github:QiaoSuaaa/magpie-agy-native
   ```

   > 若仅在 macOS 上使用且希望跟随原版，也可直接安装上游 `github:hina1016/magpie-agy-native`。连不上 GitHub 的话，可以先把仓库下载到本地，再用 `magpie plugin add <本地路径>` 安装。

3. 在 **Agents** 页打开 **Antigravity Win Native**。
4. 完全退出并重启 Antigravity / Antigravity IDE（Windows 上无需换图标，直接点原图标即可）；macOS 如需同时用于 `agy`，把插件选项 `shell` 设为 `all` 后新开终端（Windows 暂不对 `agy` CLI 注入）。
5. 打开 Antigravity 的模型选择器，Google 模型后面就是 magpie 的模型，带 `magpie` 标签。默认已自动排除本机 `agy-cli` 模型以防回环。

**换注入的模型**：在 Agents 页这一行的「模型列表 → 筛选」里勾选，然后重启 Antigravity。

**看每一轮用了哪个模型**：

```sh
tail -f ~/.config/magpie/agy-native/daemon.log
```

Windows 上（PowerShell）：

```powershell
Get-Content -Wait "$HOME\.config\magpie\agy-native\daemon.log"
```

在 magpie 左侧 **插件 → Antigravity 控制台** 可设置原生接入、Windows App / IDE 自动接入和 macOS / Linux 的 `agy` 终端接入。Agents 页面中的插件行仍用于授权模型。保存后请重新打开 Antigravity 或终端，让新进程读取最新配置。

控制台下方的「运行状态」显示守护进程版本、原生接入、Windows 用户环境、Go / Bun 转发方式及 Google 请求诊断。点「刷新」读取最近一次巡检结果（通常每 30 秒更新）。无需额外端口或跳转。

## 功能

- **追加，不替换**：Google 下发的模型条目原样保留，magpie 的模型带 `magpie` 标签排在后面。有推理档位的模型，和 Gemini 一样带档位子菜单。
- **用上 magpie 的全部能力**：magpie 模型的请求交给 magpie 网关处理，所以 magpie 支持的服务商、订阅和路由组都能用，它的故障转移、用量统计和隐私脱敏也照常生效。对话、工具调用和推理档位都已实测可用；图片输入还没有单独测试。
- **按真实窗口压缩上下文**：magpie 模型的压缩点跟着模型自己的上下文窗口走，不受 Antigravity 给 Google 系模型设的 256K 上限。例如窗口 92.2 万、输出 12.8 万的模型，约到 79 万 token 才压缩。
- **Orchestrator**：magpie 模型可以选作编排模型，也可以选作执行模型；也能和 Google 模型混搭，比如 Gemini 规划、magpie 模型执行。
- **终端里的 `agy`（仅 macOS 按需开启）**：Windows 仅支持桌面 App / IDE，暂不对 `agy` CLI 注入。
- **不改 App**：不修改、不重签 Antigravity，它照常自动更新。关掉插件这一行，Antigravity 就回到直连 Google。
- **省心**：本地端点是一个独立进程，magpie 的插件宿主重启不影响它；插件更新后，会自动换成新版本的端点，正在进行的请求不受影响。

### 选项

用 `magpie plugin options magpie-agy-native '{…}'` 设置，或者在插件页点「选项」。

Windows 用户也可在控制台点击「安装 Fast 按钮」，由 Win Native 执行随包的本地安装命令。默认不安装。安装成功后会尝试在当前桌面窗口加载按钮，手动加载步骤见[原型说明](experiments/fast-composer-button/README.md)。失败时可查看 magpie 插件日志。

| 选项 | 默认 | 说明 |
| --- | --- | --- |
| `port` | `47390` | 本地端点的端口，只监听 127.0.0.1。 |
| `showGoogleModels` | `true` | 是否显示 Google 原生模型。关闭后，接入成功且有 magpie 模型时只显示 magpie 模型；不会改变已有会话的请求路由。 |
| `gptFastModels` | `true` | 在 GPT 的「思考深度」菜单中加入 `(Fast)` 档位，通过 magpie 的 `/v1/responses` 以 `service_tier: "priority"` 调用。普通和 Fast 使用同一模型，切换时沿用客户端发送的历史。关闭此选项后，旧 Fast 请求按对应普通档位处理。 |
| `gptFastStandalone` | `false` | 需要开启 GPT Fast 档位。将每个 Fast 档位单独显示为一行，兼容不显示特殊思考档位的主题选择器。不改变模型 ID 或请求档位。 |
| `gptUnifiedResponses` | `false` | 统一 GPT 请求通道。开启后，可选 Fast 的 GPT 普通档也走 `/v1/responses`，明确请求 `default`，仅 Fast 请求 `priority`。同一会话沿用相同的缓存键和历史转换格式。切换服务层级仍可能未命中缓存。若网关不支持，关闭本选项即可让普通档恢复原通道。 |
| `nativeEnabled` | `true` | 原生接入总开关。关闭后移除自动接入配置，并暂停向原生模型列表追加 magpie 模型。 |
| `shell` | `off` | `off`（默认）：不改任何 shell 配置，终端里的 `agy` 照常直连 Google；`all`：所有交互式 shell 都导出 `CLOUD_CODE_URL`，终端里的 `agy` 也会追加模型；`app`：只对 Antigravity App 生效。**注意：Windows 上已关闭 shell 注入（仅支持桌面 App / IDE），该项仅在 macOS / Linux 生效。** |
| `windowsEnv` | `true` | Windows 专用：`true`（默认）时，打开插件行且本地端点就绪后，通过进程内 Win32 FFI 自动把 `CLOUD_CODE_URL` 写入用户易失环境变量（`HKCU\Volatile Environment`）并优先广播给 Explorer（~13ms），直接点原图标重启 Antigravity 桌面 App 即可生效；关闭行、端口被占用或注销/重启后自动清除。设为 `false` 可关闭，改用桌面启动器 `launch-windows.mjs`。 |
| `maxEntries` | `120` | 每个普通或 Fast 档位各占一个名额。先按 magpie 的顺序分配完整的普通档位组，再用剩余名额添加 Fast 档位。 |
| `orchestrator` | `both` | magpie 模型在 Orchestrator 里能担任的角色：`both`（编排和执行）、`executors`（只执行）、`off`（都不行，同时也不再保持开关刷新走 Cloud Code，见下文）。 |
| `teamwork` | `inherit` | Teamwork 子 Agent 的模型选择：`inherit`（默认，允许子 Agent 继承父会话模型）或 `native`（保持 Antigravity 原生默认行为）。 |
| `excludeProviders` | `[]` | 注入模型时跳过的服务商前缀；默认为空，按 magpie 的模型列表配置显示（保留 Google 原生模型的同时一并显示）。如需排除本机 `agy-cli` 模型，可设为 `["agy-cli"]`。 |
| `upstream` | `https://daily-cloudcode-pa.googleapis.com` | Google Cloud Code 的地址。 |
| `proxy` | 空 | 连接 Google 时用的 HTTP 代理；留空则使用 `HTTPS_PROXY`。 |
| `apiProvider` | `API_PROVIDER_OPENAI_RESPONSES_VERTEX` | 注入条目声明的 apiProvider。改成 Google 系的值，会重新受 256K 上限约束。 |

工作原理和实现细节见 [docs/DESIGN.md](docs/DESIGN.md)。

## 需要注意什么

- **平台**：整条链路在 macOS（Apple Silicon）和 Windows 10/11 上验收过（Antigravity 2.36.0 / 2.37.0）。Linux 上只在服务器上配合 magpie 跑过插件这一侧，还没配合 Antigravity 用过。WSL 没试过。
- **Windows**：
  - **仅支持 Antigravity 桌面 App 与 Antigravity IDE（已验证，默认通过 `HKCU\Volatile Environment` + Win32 FFI 自动生效）。** Windows 上的桌面 App 会跳过登录 shell 解析，只继承启动时父进程（Explorer）的环境。`windowsEnv` 默认为 `true`：打开这一行且本地端点确认在线后，插件会通过进程内 Win32 FFI（`advapi32.dll` + `user32.dll`）把 `CLOUD_CODE_URL` 写入当前用户的易失环境变量 `HKCU\Volatile Environment` 并优先通知 Explorer 刷新（约 13ms，无子进程卡顿），重启原图标的 Antigravity / Antigravity IDE 即可继承，不需要换图标。
  - **注销自动清空、不污染 `HKCU\Environment`**：`HKCU\Volatile Environment` 会在 Windows 注销或重启时由系统自动清空，`setx` 写入的 `HKCU\Environment` 不会被改动（旧版本曾写入过 `HKCU\Environment` 的会在升级后自动清理一次）。关闭插件行、端口被其他程序占用、或端点自身退出时也会自动删除该键。若端点意外退出且 magpie 未运行，可重新打开 magpie 或手动执行 `Remove-ItemProperty 'HKCU:\Volatile Environment' CLOUD_CODE_URL`。也可以把 `windowsEnv` 设为 `false`，改用仓库自带的启动器 `launch-windows.mjs` / `launch-windows.cmd`。
  - **脱离 magpie Job 独立保活**：Windows 上默认通过 WMI（`Win32_Process.Create`）在 magpie 的 Job Object 之外启动守护进程，避免 magpie 重启时连带杀掉端点。
  - **终端里的 `agy` CLI：Windows 暂不注入（保留代码入口）。** 本仓库在 Windows 上仅面向 Antigravity 桌面 App 和 Antigravity IDE，暂不对 `agy` CLI 写入 shell 配置（即使把 `shell` 设为 `all` 也不会在 Windows 上改写 shell 配置文件）。相关逻辑与开关入口（[lib/supervisor.mjs](lib/supervisor.mjs) 中的 `ALLOW_WINDOWS_SHELL_INJECTION`）已保留，**如果你希望在 Windows 上开放 `agy` CLI 注入，请自行 fork 本仓库后开启。**
- **依赖未公开的机制**：改道靠的是 Antigravity 语言服务认的环境变量 `CLOUD_CODE_URL`。Google 没有公开这个变量，新版本可能会去掉。去掉之后，插件只是不再生效，Antigravity 本身照常可用。
- **与网关模式互斥**：magpie 内置的 Antigravity 那一行（网关模式）开着时，Antigravity 不连 Google，插件也就无从追加。
- **会改 shell 配置**（macOS / Linux；默认不会，`shell` 的默认值是 `off`，设为 `all` 或 `app` 后才有下面这些）：
  - 设为 `all` 或 `app` 并打开这一行时，插件会在登录 shell 的配置文件（zsh 是 `~/.zshrc`，Linux bash 还会写入 `~/.bashrc`）里写入一段带标记的代码。这段代码只在交互式 shell 里、本地端点在线并且回复表明自己是本插件时，才导出 `CLOUD_CODE_URL`（优先用 `curl`，没有则用 `wget`）。端口上换成了别的程序，它什么也不做，Antigravity 照常直连 Google，你的 Google 令牌不会发给那个程序。
  - 第一次修改前，原文件会备份到 `~/.config/magpie/agy-native/backups/`。
  - 关掉这一行时，这段代码会被删掉，文件恢复成写入前的样子。配置文件如果是插件新建的，删完变空后整个文件也会删掉。
  - 在这一行开着时直接删除插件，本地端点会在两分钟内自己删掉这段代码。如果那时端点没在运行，请手动删掉 `# >>> magpie agy-native >>>` 到 `# <<< magpie agy-native <<<` 这两行及其之间的内容，它可能在 `~/.zshrc`、`~/.bash_profile`、`~/.bash_login`、`~/.profile`、`~/.bashrc` 或 `~/.config/fish/config.fish` 里。删掉之前，这段代码也不会生效，因为端口上已经没有本插件的端点。
  - 默认就是 `shell` 为 `off`：插件不碰 shell 配置，`agy` 不受影响。这时本地端点照常运行，想让 macOS/Linux 下的 Antigravity 用上它，需要设为 `app`/`all` 或自己设置 `CLOUD_CODE_URL`。
- **改动要重启才生效**：打开或关闭这一行、调整注入的模型之后，都要重启 Antigravity；`agy` 要新开终端。
- **本地端点承载 Antigravity 的全部 Google 流量**：所有请求都经过 `127.0.0.1:47390`。只要这一行开着、magpie 在运行，端点退出后插件会把它重新拉起。端点不在的那段时间，已经开着的 Antigravity 连不上 Google，重启 Antigravity 就能恢复直连。
- **退出 magpie 时端点不退出**：已经开着的 Antigravity 照常使用 Google 的模型，magpie 的模型要等 magpie 回来才能用。magpie 退出 2 分钟以上、并且 30 分钟里没有任何请求（说明 Antigravity 也关了）时，端点删掉配置块（Windows 上是环境变量）后退出，之后启动的 Antigravity 直连 Google。再打开 magpie 就会恢复。
- **更新插件时**（`magpie plugin update`）：新版本的端点先启动，等旧端点手上的请求都跑完才接手，正在进行的任务不会被打断。如果 30 分钟里始终有请求在进行，旧端点到时也会让位，那时还没完成的请求会中断。
- **Orchestrator 的取舍**：Google 下发的配置会让 Antigravity 把实验开关的刷新切到新的 AICode 服务。那条路不经过本地端点，几分钟后 magpie 模型就会从 Orchestrator 的候选名单里消失。为了保住名单，插件把 `use-aicode-mendel` 改为 false，让开关刷新继续走 Cloud Code。Google 能看到这个差异。用不到 Orchestrator 的话，把 `orchestrator` 设为 `off` 即可。
- **账号风险**：
  - 0.1.13 起，Google 请求由随包附带的 Go 1.27.4 客户端转发，而不是旧版 Bun 的 `fetch`。Go 不再自动加 `Accept: */*`、`Connection: keep-alive` 等头；TLS 使用 Go 的 `crypto/tls`，ALPN 限定为 HTTP/1.1。在本机 Antigravity 2.36.0 的隔离 HTTPS 采样中，密码套件、曲线、签名算法、TLS 扩展顺序与原版一致。原版用 Google 内部的 Go 1.28 构建，本插件用公开 Go 1.27.4，不能保证其他版本、平台或代理下也一致。
  - 缺少对应平台的 Go 二进制或启动失败时，会回退到旧 Bun 转发，日志和健康检查会明确显示 `bun-fallback`；这时旧版 TLS 和附加请求头差异仍在。Go 进程已经接手的请求失败时不会改由 Bun 重放。
  - 请求体和 Antigravity 带的请求头仍原样交给 Google，但 Go 会按 `net/http` 的规则重排普通请求头，不会保留 Bun 的任意顺序。
  - 在同一个会话里混用模型时，Google 还会看到不是它的模型生成的回合（见[隐私](#隐私)）。
  - 所以 Google 能分辨出这套组合和原版客户端，不能保证不被识别或限制。是否使用、是否符合服务条款，请自行判断。
- **注入数量有上限**：默认最多注入 120 个条目。另外，magpie 默认只给这一行开放一部分模型，可以在 Agents 页调整。

## 隐私

**magpie 模型的请求**：只发给 magpie，再由 magpie 发给你配置的服务商。这些请求不经过 Google，也不带你的 Google 令牌。如果你开启了 magpie 的隐私脱敏，同样会生效。

**Google 模型的请求**：经本地端点转发给 Google，请求体不做改动（连接上的差异见[需要注意什么](#需要注意什么)里的账号风险），端点不记录内容。

**仍会发给 Google 的内容**：下面两种情况来自 Antigravity 自身，和本插件无关。

- 同一个会话里切回 Google 模型时，整段历史（包括 magpie 模型的回合）都会发给 Google。
- Antigravity 的安全检查（Gemini Flash Lite）会发送最近几步操作的摘录；长会话的检查点摘要也由它生成。

**本地保存的文件**：

| 路径 | 内容 |
| --- | --- |
| `~/.config/magpie/agy-native.json` | magpie 写入的开关状态、网关地址、这一行的 key 和模型列表 |
| `~/.config/magpie/agy-native/daemon.log` | 记录模型、耗时、token 数和导致拒绝的请求头名称。Responses 另记插件请求 `requested`、网关发出 `sent`（仅在网关提供时）、原始回报 `reported`、可确认档位 `served` 和缓存读取 token 数 `cached`。`?` 表示未知，`sent=none` 表示网关未指定档位，`cached=0` 表示零命中。Codex 订阅回报 `default` 时记为 `served=?`，不能据此断定降级。不记录请求内容和令牌。 |
| `~/.config/magpie/agy-native/placeholders.json` | 每个 magpie 条目对应的占位编号，让保存过的模型设置在重启后仍指向同一个模型 |
| `~/.config/magpie/agy-native/signature-vault.json` | magpie 模型在工具调用上的推理签名，最多 5000 条，保留 30 天 |
| `~/.config/magpie/agy-native/backups/` | shell 配置文件首次修改前的备份，以及哪些配置文件是插件新建的 |

Windows 上 `~` 是 `%USERPROFILE%`。

**只在本机**：端点只监听 `127.0.0.1`，也只接受本机 Antigravity 和 agy 的请求：
- Host 必须是 `127.0.0.1:端口` 或 `localhost:端口`；
- 带 `Origin` 或任何 `Sec-Fetch-*` 请求头的请求（浏览器发出的）会被拒绝；
- 生成请求还必须是 `Content-Type: application/json`。

所以网页没法借它调用 magpie 的模型，也没法经它访问 Google。管理接口还需要本地令牌。

## 致谢与许可证

[MIT](LICENSE)。

- **上游项目**：本仓库 fork 自 [hina1016/magpie-agy-native](https://github.com/hina1016/magpie-agy-native)（MIT 协议，已同步至 v0.1.14），绝大部分核心代码、Cloud Code 代理架构、Go 转发器与文档均来自上游原作者，本仓库在其基础上补充 Windows Win32 FFI 极速环境同步与稳定性优化。
- 灵感来自 [AGY Lab](https://github.com/Fanch-hui/agy-lab)：在语言服务和 Google 之间放一个本地端点，在模型目录里追加条目，再接管这些条目的生成请求。本项目没有使用 AGY Lab 的代码。
- 两者做法不同。AGY Lab 重新打包并签名一份 App，修补语言服务和界面。本项目不改 App：用 `CLOUD_CODE_URL` 改道，用条目的 `apiProvider` 避开 256K 上限，用实验开关加入 Orchestrator 名单，模型由 magpie 提供。详见 [NOTICE.md](NOTICE.md)。
- 插件图标是 Antigravity 的标志，取自 magpie 自带的图标（MIT）；标志本身归 Google 所有。
- Antigravity、agy 和 Google Cloud Code 是 Google 的产品。本项目与 Google、magpie 的作者以及 AGY Lab 均无关联。

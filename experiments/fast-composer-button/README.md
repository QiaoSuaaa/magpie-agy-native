# 输入框 Fast 按钮：本地原型

这是 Antigravity **桌面 App** 的 Fast 按钮原型，按 [官方插件清单格式](https://antigravity.google/docs/build-plugins/) 打包，支持桌面 App 的官方本地插件目录安装。**安装只登记插件，不会自动显示按钮**：公开的插件格式没有输入框按钮或渲染脚本入口，所以仍需手动加载一次脚本。它不修改主题、Win Native 或应用安装文件，也不会开启调试端口。可通过下文的一键命令复用现有本地调试桥，或手动从 DevTools 加载。按钮脚本只在当前窗口生命周期内运行，不发送模型请求，也不读取账号或聊天内容。

## 安装

在仓库根目录运行以下命令，自动复制到桌面 App 的用户插件目录，不覆盖已有插件：

```text
node experiments/fast-composer-button/install.mjs
```

手动安装也可以：按[官方桌面 App 的本地安装方式](https://antigravity.google/docs/plugins/#manual-plugin-installation)，把本目录复制到 `%USERPROFILE%\.gemini\config\plugins\`，并将目标目录命名为 `win-native-fast-button`。`plugin.json` 应直接位于该目录内，不要再套一层。完全退出并重开 Antigravity 后，在客户端「插件」页面检查。只想给一个项目安装，可以改用项目根目录下的 `.agents/plugins/`。

不需要安装或运行 `agy` CLI；`agy plugin install <本目录>` 只是复制到全局插件目录的另一种方式。这不是 `magpie plugin`，也不会改变 CLI 的模型接入。只想试按钮可以跳过登记，直接执行下一节。

## 一键加载到当前窗口

使用 Node.js 22 或更新版本，在仓库根目录运行：

```text
node experiments/fast-composer-button/activate.mjs --load
```

这个命令只复用当前 Antigravity 桌面 App **已经开启**的本机调试桥；通过客户端的发现文件和启动日志匹配唯一 Hub 页面，不打开调试端口、不修改快捷方式、不重启应用。没有可用的桥时直接退出，仍可按下一节手动加载。`--check` 可只检测而不执行脚本，`--remove` 可移除当前窗口里的按钮。本命令不注册开机启动或常驻服务；关闭或重载窗口后需重新加载。

## 启动按钮测试

1. 确认 Win Native 是 0.1.24 或更新版本，控制台同时开启 **GPT Fast 档位**、**Fast 独立显示**。保存后重开 Antigravity；先确认原菜单能手动选到 GPT-6.2 Sol 的普通 Medium 和 Medium Fast。
2. 在桌面 App 选中 **GPT-6.2 Sol · ChatGPT Medium**，等当前任务停止生成。如果这个 App 的菜单有开发者工具入口，打开它（有些版本也接受 `Ctrl+Shift+I`）。如果不能打开，就先停在这里；此原型不提供强制开启、启动参数注入或自动安装。
3. 在 DevTools 打开 **Sources → Snippets → New snippet**，把同目录 `fast-button.js` 全文复制进去，点击运行（或按 `Ctrl+Enter`）。应在模型名旁看到 **Fast**。若看不到，先确认 DevTools 对应的是显示输入框的桌面窗口，不是 IDE 或别的页面。
4. 点击 **Fast**，等客户端确认切换到 **GPT-6.2 Sol Medium Fast** 后，按钮才亮起并允许切回普通档。约 2.5 秒未确认就停止等待，不自动重试；此时用原生菜单完成切换。不要先发消息；先确认选择器里的实际选择确实变化。选其他模型、档位或 Gemini 时，按钮应消失；无法找到对应条目时，应不执行切换。
5. 如需验证请求，再手动分别发送一条短消息，对比代理日志。Fast 应发出 `priority`；普通档不应发出 `priority`。脚本自身不会发送消息，也不改 Turbo。

## 移除

刷新或关闭桌面窗口即可停止。也可以在这个窗口的 DevTools Console 运行 `agyWinNativeFastPrototype.remove()` 立即移除按钮。DevTools 里保存的 snippet 不会自动运行，可自行删除。若之前手动复制了插件目录，可在退出 App 后把它移出插件目录，再重开客户端。若通过 CLI 安装，可运行 `agy plugin uninstall win-native-fast-button`。

原型依赖 Antigravity 私有的模型选择器结构；若 2.42.0 实机上不识别控件、选择器选项或当前会话，保留 Win Native 的独立 Fast 入口即可。不要把按钮是否点亮当作服务层证据，以实际选中项和代理日志为准。

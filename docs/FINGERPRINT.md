# 客户端指纹修复设计（2026-12-02）

## 结论与范围

0.1.12 的 Bun fetch 与 Antigravity 的 Go 客户端不同。目标是修复可实测的传输差异，不承诺 Google 无法识别插件。

本机 Antigravity 2.36.0 / language_server 1.11.0 在隔离 HOME、无账号、只连接本机临时 TLS 端点的情况下测得：

- Go crypto/tls；ALPN 只有 http/1.1，实际 HTTP/1.1。
- 没有 Accept、Connection、Accept-Language 或 Sec-Fetch-Mode。
- Bun 1.4.5 的密码套件、曲线、签名算法和扩展排列不同，并添加 Accept: */* 和 Connection: keep-alive。
- Go 1.27.4 显式配置 ALPN 为 http/1.1 后，密码套件、曲线、签名算法、TLS 版本、扩展排列和 ALPN 与这次原版采样相同。最终差分用同配置但仅供测试的进程完成完整握手（该进程跳过临时证书验证）；发布转发器保持系统证书校验，不读取测试 CA 或跳过验证。
- Go 标准库会排序 HTTP/1.1 普通头，不能靠有序 IPC 恢复原请求头的线上顺序。原版也由 Go net/http 发出，不应恢复成 Bun 的任意顺序。

原版二进制标识为 go1.28-20261102-RC01、boringcrypto；公开稳定 Go 是 1.27.4。随机数、会话和版本差异意味着不能承诺每次 ClientHello 字节完全一致。模型目录、实验开关以及混用模型的会话历史仍是可见的功能性差异。

## 方案取舍

1. **采用：一个随 daemon 存活的 Go 转发器，stdio JSON-RPC。** Google 请求共用一个 http.Transport；流式响应分块，支持背压、取消和进程退出。与原版网络栈同类，且不额外监听端口。代价是随包提供原生二进制和多一条进程边界。
2. **不采用：node:https。** 可消除 fetch 自动头，但 TLS 仍是 Node 的 BoringSSL，不是 Go，且 Bun 对自定义 agent 的支持不足。
3. **不采用：只清理 Bun 头或第三方 TLS 模拟。** 不能解决同一网络栈和密码学构建差异；伪造固定 ClientHello 也不能覆盖 HTTP 行为或未来版本。

## 设计

- native-src 是仅使用 Go 标准库的转发器；scripts/build-native.mjs 固定 Go 1.27.4，构建 macOS/Linux/Windows 的 x64/arm64 静态二进制到 native/，随 npm 包发布。
- daemon 启动时配置一次 origin/proxy，createProxy 只把 Google 请求交给它；magpie 网关仍走原来的 Bun fetch。
- Google 传输显式 ALPN http/1.1、HTTP/1.1；沿用插件 `proxy` / `HTTPS_PROXY` 的优先级、系统根证书和不跟随重定向，不把 `HTTP_PROXY` 额外用于 Google。
- 请求 ID 对应独立 context。响应头先到即返回，数据以 32 KiB 块发送，接收方逐块给 credit；客户端断开触发取消。只在未交给 helper 前允许回退，已派发 POST 绝不自动重放。
- 正常关闭取消剩余请求并等待退出，超时终止；stdin EOF 时 helper 自行退出。缺少二进制或握手失败时明确记录 Bun 回退警告，不声称指纹已修复。

## 验证

- 端点集成测试从真实 daemon 发起，检查 Go 已启用、无 fetch 附加头、正文原样、连接复用、gzip 流和关闭。
- Go/JS 集成测试检查请求转发、连接复用、取消和 EOF；本机 TLS 差分另行验证 ALPN 和完整 ClientHello 字段。
- 本机隔离差分比较原版、旧 Bun 和新 Go；运行完整 Node/Bun 测试、跨平台构建和发布包检查。

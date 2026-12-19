# Folia HiFi 后端（照搬）

本目录是 Folia 桌面版 HiFi 引擎的后端部分，按原文件照搬，尚未接上 DSH 插件：

- `mpvArgs.cjs`
- `mpvIpcClient.cjs`
- `mpvRuntime.cjs`
- `mpvRuntimeInstaller.cjs`
- `mpvSession.cjs`
- `sourceBridge.cjs`
- `hifiErrors.cjs`
- `approvedMpvPath.cjs`
- `pipewireProbe.cjs`
- `mpvRuntimeManifest.json`

源码来自 Folia 的 `electron/hifi/`，许可见仓库根的 `THIRD_PARTY_NOTICES.md`（AGPL-3.0-only）。

Folia 的运行边界是 Electron IPC + preload；DSH 插件没有这层 IPC，因此下一步需要在
`src/host/services/hifi/` 写适配层，用 Host HTTP/SSE 暴露状态、设备、安装、载入和传输。
本目录中的 mpv 算法、参数与状态机不改，改的只有宿主入口。

当前范围（与 Folia 一致）：

- 本地曲库：可走 HiFi
- Navidrome：可走 HiFi（开关默认开）
- 在线歌曲：继续 Web Audio，不走 HiFi 独占
- Windows / macOS：可请求独占
- Linux：Folia 本身固定 `--audio-exclusive=no`，只用直连 ALSA hw: 设备

尚未完成：

- DSH Host 适配与 HTTP/SSE
- 客户端 HiFi 路由、Web 引擎让位和时钟同步
- 设置页 `播放控制 → HiFi`
- mpv 运行时下载 / 手动路径
- 本地文件与 Navidrome 的来源桥

## 本插件适配

Windows 独占额外传 `--wasapi-exclusive-buffer=min`。mpv 0.42 的默认独占缓冲区在部分
WASAPI 端点上会报 `AUDCLNT_E_BUFFER_SIZE_NOT_ALIGNED`，导致时间轴不前进；最小设备周期在
本机 Realtek / 虚拟声卡上均可初始化。其余参数保持 Folia 原样。

安装器另有一处适配：Windows 的 fflate 解压补了 `unzipTimeoutMs`（Folia 只给 macOS 的
`ditto`/`tar` 配了 execFile 超时），worker 不回调时按 `INSTALL_FAILED` 结束。下载源的
停滞/低速看门狗与整次安装总时限在宿主适配层 `src/host/services/hifi/installer.js`，
vendor 只多了这一个解压超时。详见踩坑记录 #141。

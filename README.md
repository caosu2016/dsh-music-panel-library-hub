# 拾音库（Breeze Music Library）

自用的 Windows + Android 个人音乐库：PC 主库是 Navidrome，Android 是随身客户端，PC 在线播放和手机库助手由 **`dsh-music-panel-breeze`**（上游 `dsh-music-panel` v0.51.1 的源码分支）承担。

## 当前架构

```text
DSH
└─ dsh-music-panel-breeze 0.51.1-breeze.1
   ├─ 原版音乐面板：QQ 音乐 / 网易云 / Navidrome 播放、歌词、歌单等
   └─ Library Hub（src/host/hub/library-hub.js，随插件启动）
      ├─ 0.0.0.0:4534，手机认证 API
      ├─ POST /upload → D:\MusicLibrary\Inbox → Navidrome startScan
      ├─ GET /online/playlists、GET /online/playlist
      └─ POST /online/import → 匹配本地歌曲 → 创建 Navidrome 本地歌单

Navidrome 0.65.0（D:\MusicLibrary、D:\MusicLibraryData）：localhost:4533

Android「拾音库」0.10.0：本机库、PC 库、离线下载、上传、歌单、在线账号歌单、后台播放
```

**0.10.0 起，4534 由 DSH 插件进程监听，不再启动独立伴生 Node 服务。** 因此上传与在线歌单需要 DSH 正在运行；Navidrome 的同步、下载、收藏、歌单管理不依赖 DSH。旧伴生脚本移到 `pc/legacy/` 留作回退参考，`pc/start-music-hub.ps1` 现在只启动 Navidrome。

### 源码分支

- 路径：`C:\Users\BreezeShaw\Documents\deepseek-harness\default-workspace\dsh-music-panel`
- 上游：`https://github.com/Aliboder/dsh-music-panel`，v0.51.1（tag 指向 `179dbb62…`），许可证 AGPL-3.0-only
- 基线 commit `286567b`，修改 commit `8cb9ea8`：新增 in-plugin Library Hub、测试与说明
- 本地 DSH bundle：`dsh-music-panel-breeze@0.51.1-breeze.1`，通过本地链接安装；安装前原版插件和 profile 已备份到 `D:\AndroidDev\dsh-music-panel-backups\original-v0.51.1-20261219-214112`
- Hub 配置：`C:\Users\BreezeShaw\.dsh\music\library-hub.json`（`enabled`、`host`、`port`、`inbox`、`maxBytes`；不含平台 Cookie 和管理员密码）
- 本地 git 快照从已安装的 v0.51.1 npm 包初始化；上游完整历史/归档因网络中断没有一并拉取。已推送到新建 GitHub 仓库 `caosu2016/dsh-music-panel-library-hub`

## Android 0.10.0

APK：[dist/shiyinku-0.10.0-debug.apk](dist/shiyinku-0.10.0-debug.apk)  
SHA-256：`AF5C393A91213B80FDEB0D3EF6D5F9C3438E6D6B289E58849C59D1F6D2D8EA12`

功能：

- 本机 MediaStore 扫描、搜索、SQLite 缓存、ExoPlayer + MediaSessionService 后台/锁屏播放。
- PC 主库配对、曲库同步、原始音频远程播放、离线下载、仅非计费 Wi-Fi 的 12 小时 WorkManager 任务。
- 收藏、上传本机歌曲到 PC；本地歌单新建、加歌、改名、移出歌曲、删除，均写回 Navidrome。
- 「在线歌单」读取 QQ 音乐、网易云已登录账号的歌单；已收录到 PC 的歌曲可本地播放，其余可打开原平台页面。
- **0.10.0 新功能**：在线歌单详情点“导入为 PC 本地歌单”。插件将歌单与 Navidrome 曲库按规范化标题 + 兼容歌手保守匹配，创建新的本地歌单；未匹配歌曲只在结果中报告，不下载平台音频、不修改原在线歌单。
- 用户名密码仍明文本地保存于应用私有 SharedPreferences，局域网 HTTP 仅适合自用网络。

## 验证状态（2026-12-19）

已在 Android 16 x86_64 模拟器和本机真实 DSH/Navidrome 环境验证：

- 原版插件升级为源码分支后正常加载，music 工具恢复；Hub `/health` 在 **DSH 进程 PID 26380** 上监听 4534。
- 经 forked Hub 读取真实 QQ 音乐 5 个歌单、网易云 4 个歌单；歌单详情分页正常。
- 经 forked Hub 上传测试 MP3：Navidrome 3→4 首，`scanCompleted=true`；删除测试文件并重扫恢复 3 首。
- 真实 QQ「日曲」导入：220 首中匹配 1 首 `&Z`，创建 Navidrome 本地歌单“日曲 · QQ 音乐”，验证本地歌单含 `&Z`；测试歌单已删除，保留用户原有歌单 `1`。
- 在 Android 0.10.0 上通过界面点击“导入为 PC 本地歌单”复测创建成功并显示“匹配 1/220 首；未匹配 219 首…”，随后删除测试歌单。
- `node --test test/host/library-hub.test.mjs`：4 项通过（文件名校验、配置、保守匹配、认证/监听生命周期）。
- 0.9.0 的 MediaSession 后台播放、熄屏/Home、媒体键、歌单完整管理、备份恢复见 [模拟器验证记录](docs/emulator-validation.md)。
- 用户已反馈 0.7.0 在真实 Redmi 手机上经 Wi‑Fi 接入试用无问题；0.10.0 尚未在真机复核。
- 2026-12-19 23:00 DSH 实际重启后验证：新 DSH 进程 PID 8292 自动加载 fork，4534 `/health` 正常；重启后真实 QQ 5 个、网易云 4 个歌单仍可读取。Navidrome 不由 DSH 托管，重启 DSH 后已通过登录启动快捷方式重新拉起 4533（PID 10764）。

## 备份与恢复

- 备份脚本：[pc/backup-music-hub.ps1](pc/backup-music-hub.ps1)，默认输出 `D:\MusicLibraryBackups\music-hub-<时间>`，包含 Music、NavidromeData、Config、SHA-256 清单。
- 2026-12-19 的实际备份 `music-hub-20261219-174249` 未改动的副本已用独立端口恢复验证：3 首歌、歌单、收藏一致，FLAC range 返回 206。演练副本已清理。
- 插件接管后的备份 `music-hub-20261219-224330` 已验证包含 `Config/library-hub.json`（18 个文件、SHA-256 清单），Navidrome 和 DSH 插件 Hub 均已恢复响应。
- 备份的 Config 含主库密码和旧上传令牌哈希，须私密保管；`library-hub.json` 本身不含凭据。插件源码和备份目录不包含用户账号 Cookie。

## 文档

- [架构与技术选型](docs/architecture.md)
- [双端同步语义](docs/sync-model.md)
- [换手机恢复操作](docs/phone-recovery.md)
- [Android 16 模拟器验证记录](docs/emulator-validation.md)

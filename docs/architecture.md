# 架构与技术选型

## 目标环境

- PC：Windows 11 家庭中文版 26H2（10.0.26300.10251，x64），32 GiB 内存。
- 手机：Redmi Turbo 4 / POCO X7 Pro（rodin），Android 16 / HyperOS 3；0.7.0 已由用户真机通过 Wi‑Fi 试用。
- 自用，不上架。APK 本地安装；HyperOS 后台执行可能需要关闭电池限制、允许自启动。

## 逻辑分层（0.11.3 当前实现）

```text
DSH（拥有进程和生命周期）
└─ dsh-music-panel-breeze@0.51.1-breeze.1
   ├─ 上游 dsh-music-panel v0.51.1 的原播放器/曲库/在线功能
   └─ in-plugin Library Hub（src/host/hub/library-hub.js）
      ├─ 监听 0.0.0.0:4534，使用插件 providerStore 的 Navidrome 凭据派生认证
      ├─ POST /upload → D:\MusicLibrary\Inbox → Navidrome 扫描
      ├─ 读取插件已登录 QQ 音乐/网易云账号歌单
      ├─ 匹配本地曲目 → 创建 Navidrome 本地歌单（未匹配项不下载）
      └─ /app/latest.json、/app/apk → 认证的局域网 APK 更新

Navidrome 0.65.0
├─ localhost:4533，D:\MusicLibrary，D:\MusicLibraryData
└─ 曲库索引 / 收藏 / 歌单 / 原始音频流

Android「拾音库」0.11.3
├─ Kotlin + Jetpack Compose + Material 3
├─ Media3 ExoPlayer + MediaSessionService
├─ SQLiteOpenHelper（breeze_music.db）
└─ WorkManager（仅 UNMETERED，每 12 小时，另有手动同步）
```

### 为什么上传和在线歌单由 DSH 插件接管

用户明确选择“接受上传和在线歌单依赖 DSH 运行”，并要求以 `dsh-music-panel` 源码分支为主线。于是把原来的独立伴生 Node 服务能力迁入插件的 Host 代码，随 Cordis 的 `apply()` 启动，随插件卸载清理资源；不再单独启动或自启动 Node 服务。

- 4533 Navidrome 是本地库的稳定数据源，DSH 关闭时 Android 的同步、下载、收藏、本地歌单仍然可用。
- DSH 运行时，4534 Hub 才可用；因此上传、在线账号歌单读取与导入需要 DSH 在运行。
- 旧 `pc/legacy/upload-server.mjs` / `online-playlists*.mjs` 只作回退参考，不参与启动。

## PC 端选型

- **上游**：`Aliboder/dsh-music-panel` v0.51.1，AGPL‑3.0‑only；源码基线已复制到 `default-workspace/dsh-music-panel` 并初始化 git，含本次 Hub 修改。
- 原版继续负责 QQ 音乐/网易云/Navidrome 播放、歌词、均衡器和原 UI。QQ/网易云是非官方接口，个别曲目可能失败，不能当稳定 API。
- **Navidrome/Subsonic** 负责本地音频索引、标签、封面、收藏、歌单和原始流；Android 只对标准 Subsonic API 做同步/播放/管理。
- PC Hub 不把平台 Cookie 发给手机，也不把平台 Cookie 写入日志。Hub 的 `library-hub.json` 仅含端口、Host、Inbox 路径等非敏感配置。
- Hub 上传认证 token 由手机从 Navidrome 密码派生，PC 用同一已保存密码校验；连接仍明文 HTTP，只适用于受信局域网。

## Android 端选型

- Kotlin，原生 Compose；ExoPlayer + MediaSessionService 负责前台通知、锁屏/系统媒体键、音频焦点和熄屏播放。
- 本地数据 SQLite：`tracks`、`remote_tracks`、`offline_files`；远程目录和收藏可离线缓存。
- 离线文件保存在应用专属外部目录 `files/Music/offline`；`.part` 写完并核对原始字节数再替换。
- 同步用 WorkManager `NetworkType.UNMETERED`，间隔 12h、flex 1h；应用内可立即同步。
- 在线歌单：Android 调用 PC 插件的已认证 API 获取实时列表与详情；未匹配到本地曲目的歌曲仅显示“原页面”，不承诺安卓内取流。
- `POST /online/import`：服务端按 NFKC+去标点的标题精确匹配、歌手token兼容匹配；仅把本地匹配曲目写入新 Navidrome 歌单。未匹配项目返回数量与标题供手机提示。不会下载在线平台音频。
- 0.10.1 的“本机默认连接”由 `android/local.properties`（已 gitignore）的 `shiyinku.pc.server/username/password` 提供，Gradle 生成 `BuildConfig.DEFAULT_PC_*` 编入 APK；源码库不保存密码。APK 因此含有可提取的明文凭据，只供本人使用。
- Navidrome 的 `D:\AndroidDev\navidrome\navidrome.toml` 设置 `DefaultLanguage = "zh-Hans"`，主库 Web 界面使用简体中文。
- 更新分发（0.11.x）：`pc/publish-apk.ps1` 把 APK、版本清单、哈希写入 `D:\AndroidDev\music-hub\apk`（Hub 的 `updateDir`）。Android 启动自动检查，非计费网络自动下载；下载校验大小+SHA-256 后通过 `PackageInstaller` 弹出系统确认。侧载应用无法静默自替换；首次需允许“安装未知应用”。APK 含密码，只能私密分发。

## 风险记录

1. QQ/网易云非官方接口可能过期或取流失败；原插件升级或 provider 内部变化也可能影响 Hub。
2. WorkManager 在 HyperOS 上可能被延迟；需要用户给后台权限。
3. PC 不常开时仅保留离线副本；上传/在线歌单在 DSH 关闭时不可用。
4. 跨端路径不同：Android content URI vs PC 路径，以 Subsonic ID 关联；离线文件用 remote id 映射。
5. `.mflac` 等平台加密缓存不解析、不解密、不入库。
6. 本地 Git 基线来自 npm v0.51.1 包；上游完整历史因下载网络中断未取得；本轮已推送到新建 GitHub 仓库 `caosu2016/dsh-music-panel-library-hub`。

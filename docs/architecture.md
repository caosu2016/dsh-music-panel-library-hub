# 架构与技术选型

## 目标环境

- PC：Windows 11 家庭中文版 26H2（10.0.26300.10251，x64），32 GiB 内存。
- 手机：按用户提供的 `3.0.304.0.WOJCNXM.C10` 固件号，公开资料对应 Redmi Turbo 4 / POCO X7 Pro（rodin），Android 16 / HyperOS 3。
- 不上架应用商店；APK 本地安装。Android 端通过用户授予权限、关闭电池限制等设置获得后台可靠性。

## 逻辑分层

```text
pc/
  dsh-music-panel（已验证的 PC 播放/管理入口）
  library hub（待定：Navidrome/Subsonic 或 DSH 伴随同步服务）

android/
  Kotlin + Jetpack Compose + Material 3
  Media3 / ExoPlayer + MediaSessionService
  SQLite（MVP 用 SQLiteOpenHelper；需要时升级 Room）
  WorkManager（仅 UNMETERED 网络，周期同步）
  OkHttp（认证、JSON、文件传输）
```

## PC 端选型

### 已复用：dsh-music-panel

本机已装 `dsh-music-panel 0.51.1`：

- 本地曲库根目录、深度、扩展名由 `~/.dsh/music/settings.json` 持久化；
- 本地库扫描是即时扫描，不是独立数据库；收藏在 `favorites.json`，歌单在 `playlists.json`，播放状态等保存在 `~/.dsh/music/`；
- QQ / 网易云在线播放依赖 Host 代理，插件说明明确是非官方接口；
- 已支持 Navidrome / Subsonic 的连接、搜索、播放、收藏、歌单。

它的强项是 PC UI、在线源、歌词、均衡器等；弱项是没有面向手机的同步服务，而且曲库数据保存在 JSON、缺少稳定的多设备变更日志。

### 待落地：主库同步后端

推荐先用 Navidrome/Subsonic 承担本地音频索引与标准 API，再补手机上传/元数据同步。理由：

- 成熟的扫描、标签、封面、歌单、收藏、转码和 Subsonic 协议；
- dsh-music-panel 已有 Navidrome 连接器，PC 端能直接用它；
- Android 端可以只开发一份客户端和自定义混合搜索入口。

是否直接以 Navidrome 为唯一主库，需要下一步实测 dsh-music-panel 的 Navidrome 视图能否覆盖本地曲库管理；若不足，保留 DSH 本地扫描，同时由同步服务引用同一音乐根目录。

## Android 端选型

- Kotlin，原生 Compose；不使用 Flutter，避免再引入一套运行时。
- 播放：Media3 ExoPlayer；后台使用 `MediaSessionService`，通知栏/锁屏/耳机控制走系统媒体会话。
- 数据：本地 SQLite；MVP 手写 schema，后续如需迁移再上 Room。
- 扫描：先走 MediaStore 音频集合，再补 SAF 文件夹导入（用户指定的持久 URI 权限）。
- 同步调度：WorkManager，只允许 `NetworkType.UNMETERED`；另提供前台“立即同步”按钮。Android 16 不再适合用常驻 dataSync 服务做定期同步。
- 在线：首版是 QQ/网易云链接和外跳；Android 应用内取流作为单独技术验证，不阻塞本地库与同步。

## 风险记录

1. QQ/网易云非官方取流不稳定：已实际看到 QQ 的 `QQ song has no songmid` 失败；必须按单曲失败处理、可重试/换源/外跳。
2. Android 16 + HyperOS：WorkManager 可能被延迟；需要用户允许自启动、无电池限制，应用内显示上次/下次同步时间。
3. PC 不常开：同步只在两端同时在线且同一非计费网络时发生；手机端有本地离线副本，绝不依赖 PC 实时在线。
4. 跨端路径：Android Content URI 与 PC 路径不同，曲库以稳定内容哈希/元数据 ID 关联，不能照搬 PC 绝对路径。
5. 加密缓存：`Music\VipSongsDownload` 中的 `.mflac` 等平台加密文件不解析、不解密、不入库。


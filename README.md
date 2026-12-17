# 个人音乐库（DSH Music Library）

自用的 Windows + Android 个人音乐库项目。

目标不是做一个绕过平台版权的全平台流媒体客户端，而是：

- PC 作为长期主库，管理本地音频文件、资料、标签、收藏和歌单。
- Android 作为随身端，能离线播放，也能定期通过家庭 Wi‑Fi 与 PC 同步。
- QQ 音乐、网易云作为在线来源；有合法可用的官方能力时应用内播放，否则明确外跳。
- 换手机时，从 PC 恢复曲库数据，再按需下载音频。

## 当前状态

- 需求与第一轮技术验证已完成。
- 已验证 PC 的 `dsh-music-panel` 能在登录后播放 QQ 音乐和网易云；部分 QQ 曲目仍会取流失败，不能当作稳定 API。
- PC 主库后端已落地：`D:\AndroidDev\navidrome\navidrome.exe`（v0.65.0）监听 `0.0.0.0:4533`，音乐目录 `D:\MusicLibrary`，数据目录 `D:\MusicLibraryData`。`ping`、`search3`、`stream`（含范围请求）均已验证；库中现有 3 首，其中 2 首是最初复制，另 1 首是运行期间通过 Inbox 进来的用户音频。
- DSH 的 Navidrome 连接已配置，账号 `admin`，启用完整曲库与保存密码选项；安装 ffmpeg 后，DSH 已能经 Navidrome 播放 `wukong.flac`，播放位置正常推进。
- 手机访问 PC 使用 `http://192.168.1.4:4533`。需要 Windows 防火墙允许 TCP 4533 入站；当前 WLAN 被 Windows 标记为“公用”，本会话无管理员权限，未能修改防火墙规则。
- Windows 当前用户启动文件夹已创建 `BreezeMusicHub.lnk`，登录时用隐藏 PowerShell 以 `-ExecutionPolicy Bypass` 运行 `pc/start-music-hub.ps1`。已模拟验证：停止 Navidrome 和上传服务后启动该快捷方式，4533 返回 200、4534 `/health` 正常。
- 安卓端已到 **0.8.0 调试版**：
  - 本机曲库扫描、搜索、SQLite 缓存和基础播放。
  - 增加「PC 主库」页，可按 Subsonic/Navidrome 地址、用户名、密码连接。
  - 「立即同步」读取 PC 主库的全部歌曲资料并缓存为数据库；PC 歌曲可在手机端点击播放。
  - 设置连接后安排 WorkManager 唯一周期任务：仅 `UNMETERED` 网络、每 12 小时一次；应用内另有手动同步。
  - 远程播放 URL 使用 Navidrome `format=raw`，直接播放原始 FLAC/MP3，不依赖 PC 安装 FFmpeg。
  - 0.3.0 增加离线下载：PC 曲目可逐首下载或“下载全部”，文件保存到应用专属外部目录 `.../files/Music/offline`，使用 `.part` 临时文件、成功后重命名并核对字节数；已离线文件优先从本机播放。
  - 0.3.0 下载已确认 Navidrome `download.view` 返回完整 `wukong.flac`（11,126,336 字节）；后来已在 Android 16 模拟器里实际下载并核对 SHA‑256。
  - 0.4.0 增加 PC 主库收藏：每首 PC 曲目可点星标/取消，调用 Subsonic `star.view`/`unstar.view` 写入 Navidrome 服务端，再用 `search3` 返回的 `starred` 时间戳在重装/换机后恢复。
  - 0.5.0 增加手机音频上传 PC：本机曲目旁点“上传到 PC”，向伴生上传服务 `:4534/upload` 发送音频；服务验证手机从主库密码派生的 SHA‑256 凭据，将文件原子写入 `D:\MusicLibrary\Inbox`，等待 Navidrome 扫描结束后返回，手机随即刷新 PC 主库。
  - 0.6.0 同步 PC 主库歌单：使用 Subsonic `getPlaylists` + `getPlaylist` 拉取每个歌单的有序曲目 ID 与数量，在 PC 主库页显示。
  - 0.7.0 增加手机端写歌单：每首 PC 曲目点“歌单”，可加入已有歌单，或输入名称“新建并加入”；重复歌曲会在 UI 标记并禁止重复添加。写入 Subsonic `updatePlaylist`/`createPlaylist` 后重新拉取列表。改名、删除歌单和移出歌曲尚无 UI。
  - 0.8.0 修复从 PC 刷新曲库后内存列表丢失 `offlinePath` 标记的问题（数据库保留、返回时重新 JOIN）；启动 App 且已配置服务器时会自动拉取一次曲库与歌单。
  - **Android 16 x86_64 模拟器已实际跑通**：安装、授权、MediaStore 扫描、本地播放与暂停、PC 配对与同步、远程 FLAC 流播放、离线下载及停服后离线播放、星标服务端同步、上传到 Inbox、手机端新建歌单。详见 [模拟器验证记录](docs/emulator-validation.md)。真实 Redmi/HyperOS 与跨设备 Wi‑Fi 防火墙尚未验证。

## PC 伴生上传服务

- 脚本：[upload-server.mjs](pc/upload-server.mjs)，配置位于 `D:\AndroidDev\music-hub\upload-config.json`（不进 Git，仅含凭据哈希）。
- 端口 `4534`，健康检查 `GET /health`，上传 `POST /upload?name=文件名`，请求头 `x-breeze-upload` 为 `sha256(管理员密码 + "breeze-upload-v1")` 的十六进制值。
- 仅接受白名单音频扩展名并限制 500 MB；文件先写 `.part`，完成后重命名到 `D:\MusicLibrary\Inbox`，随后调用 Navidrome `startScan` 并等待扫描完成。
- 已做端到端验证：上传测试 MP3 后曲库 2→3，测试文件删除并重新扫描后恢复 2 首，Inbox 清零。
- 已直接用 Subsonic API 验证歌单 `createPlaylist → getPlaylist → updatePlaylist（改名+加歌）→ deletePlaylist` 全链路，临时测试歌单已删除。

## 已确定的边界

1. PC 是主库，安卓是可离线使用的副本。
2. 只在非计费 Wi‑Fi 下定期同步，不做实时同步，不要求 PC 常开，也不做公网穿透。
3. 不实现 DRM 解密、平台加密缓存破解、私有流抓取或会员内容录制。
4. QQ 音乐/网易云应用内播放是否可用按单曲判断，失败时提示并允许外跳或播放本地版本。
5. 用户确认把 dsh-music-panel 作为 PC 端起点；后续在其基础上补同步能力，不另写一套 PC 播放器。

## 文档

- [架构与技术选型](docs/architecture.md)
- [双端同步语义](docs/sync-model.md)
- [换手机恢复操作](docs/phone-recovery.md)
- [Android 16 模拟器验证记录](docs/emulator-validation.md)

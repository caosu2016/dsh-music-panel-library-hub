# 换手机恢复操作

PC 主库是长期数据源，手机是缓存与离线副本。以下步骤假设 PC 主库仍保留 `D:\MusicLibrary` 与 `D:\MusicLibraryData`。

1. 在 PC 确认 Navidrome 正在监听 `4533`、上传服务在监听 `4534`；若刚重启电脑，登录用户的启动快捷方式会自动运行 `pc/start-music-hub.ps1`。
2. 新手机与 PC 连接同一个非计费 Wi‑Fi，确认 PC 防火墙已允许 TCP 4533/4534 的局域网访问。
3. 安装新版 APK，允许“读取音频”，在「PC 主库」填入 `http://<PC 局域网 IP>:4533`、主库用户名与密码，点连接并同步。
4. 同步会恢复：PC 曲库目录、每首歌的收藏星标（Navidrome `starred`）、服务端歌单名称与内容。
5. 点击「下载全部」只通过当前 Wi‑Fi 下载尚未离线的 PC 曲目，或逐首点“下载”。离线文件位于应用专属 `files/Music/offline`，删除 App 会清除。
6. 歌曲在手机本机导入但尚未上传的，换机前必须在「本机曲库」逐首点“上传到 PC”；等待扫描完成并同步 PC 主库后，才会进入 PC 主库备份。

0.10.0 起：4534 上传和在线歌单由 DSH 内的 `dsh-music-panel-breeze` Library Hub 提供，需要 DSH 运行；`start-music-hub.ps1` 只负责启动 Navidrome，旧伴生脚本在 `pc/legacy/` 不再自动运行。

## 已验证和未验证

- 已验证：PC 端 Navidrome、收藏/歌单写接口、上传服务扫描、Windows 登录自启动。
- 已在 Android 16 x86_64 模拟器跑通（0.7.0 / 0.8.0 / 0.9.0）：MediaStore 扫描、ExoPlayer 本地/远程/停服离线播放、连接同步、离线下载、收藏、歌单完整管理、上传、在线账号歌单读取及 MediaSession 后台播放。详细记录见 [emulator-validation.md](emulator-validation.md)。
- 用户已反馈 0.7.0 在真实 Redmi 手机上经 Wi‑Fi 接入试用无问题；0.9.0 新功能尚未在真机复核。
- 0.9.0 已补：后台 MediaSessionService 播放、锁屏/耳机媒体控制、手机端歌单改名/删除/移出歌曲、在线账号歌单浏览、PC 主库备份脚本。标签修改同步仍未实现。
- 换手机恢复目前是已验证流程的代码与模拟器验证，尚未用第二台真实手机端到端走一遍。

## 主库备份

`D:\MusicLibrary` 是音频原文件，`D:\MusicLibraryData` 是 Navidrome 的数据库与缓存。换电脑或重装时同时保留这两个目录；Navidrome 配置与上传服务配置分别在 `D:\AndroidDev\navidrome\navidrome.toml`、`D:\AndroidDev\music-hub\upload-config.json`。

手动备份可运行：

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File C:\Users\BreezeShaw\Documents\dsh-music-library\pc\backup-music-hub.ps1
```

默认生成到 `D:\MusicLibraryBackups\music-hub-<时间>`。脚本会暂时停止两个服务，复制完成后自动重启。备份中的 `Config` 含主库密码与上传服务密钥，应作为私密资料保管。恢复时把备份的 `Music`、`NavidromeData` 放回配置指向的目录，或修改 `navidrome.toml` 指向恢复位置；已用独立目录和 4535 端口完成恢复演练。

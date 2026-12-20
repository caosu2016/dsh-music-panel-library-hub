# 换电脑：代码、签名密钥和独有数据

> 本文件同时是 DSH 技能 `du-le-ku-migration` 的参考文件。技能入口：
> `C:\Users\BreezeShaw\.dsh\skills\du-le-ku-migration\SKILL.md`。
> 两个项目仓库的 `.dsh/skills/du-le-ku-migration/` 和 OneDrive 的
> `迁移材料\du-le-ku-migration\` 也各有可随备份恢复的副本。

## 代码（Git）

PC 插件和 Android App 现在都在同一个 GitHub 仓库的两个分支：

`https://github.com/caosu2016/dsh-music-panel-library-hub`

| 内容 | 分支 | 新电脑建议克隆目录 |
|---|---|---|
| `dsh-music-panel-breeze` PC 插件 | `main` | `dsh-music-panel` |
| 独乐库 Android App | `android-main` | `dsh-music-library` |

```powershell
git clone -b main https://github.com/caosu2016/dsh-music-panel-library-hub.git dsh-music-panel
git clone -b android-main https://github.com/caosu2016/dsh-music-panel-library-hub.git dsh-music-library
```

公开读取可用 HTTPS。要推送回 GitHub 则需要有该 GitHub 账号权限，可用 SSH key 或 GitHub 登录。
当前机器到 GitHub 的 SSH 直连地址是 `ssh://git@ssh.github.com:443/caosu2016/dsh-music-panel-library-hub.git`；
旧的 `ssh://dsh-github/...` 依赖的本地代理不在时会失败。

克隆出的两个仓库都带 `.dsh\skills\du-le-ku-migration\`。新电脑若还没有该 DSH 用户技能，
把这个文件夹复制到 `<用户目录>\.dsh\skills\du-le-ku-migration\`（保留里面的
`references\migration.md`）。OneDrive 的 `迁移材料\du-le-ku-migration\` 也有完整副本。
以后在对话里提到「换电脑 / 迁移独乐库 / 继续独乐库」时，技能会提示先读这份文件。

本机两个仓库的 `origin` 都已指向这个仓库：PC 插件跟踪 `origin/main`，Android 跟踪 `origin/android-main`。
Android 是独立历史，不要合并到 `main`。

## 大歌单的在线保存（OneDrive）

- 每次在 PC 大歌单管理页修改大歌单后，Hub 会通过本机已登录的 OneDrive 自动备份。
- 云端私有目录：`<OneDrive>\独乐库备份`。
- 文件：`big-playlists.json`（大歌单列表、歌曲引用、备用源）、`last-backup.json`（最近备份时间/数量）。
- PC 管理页有「立即在线备份」「从云端恢复」。恢复前会先把当前本机文件留成 `big-playlists.before-cloud-restore-*.json`。
- 只同步大歌单；不包含平台 Cookie、登录令牌、音频文件，也不包含 Navidrome 的曲库数据库和原版本地歌单。
- 新电脑登录同一个 OneDrive 后，可以在 PC 管理页点「从云端恢复」，或把 `OneDrive\独乐库备份\big-playlists.json` 复制到 `<用户目录>\.dsh\music\big-playlists.json` 后再启动 DSH。
- 这些备份不依赖 GitHub。**不要把大歌单数据上传到公开代码仓库。**

## 仍需单独带走的签名材料

Android 的更新必须用同一个签名。以下文件不在 Git，也不会从 OneDrive 歌单快照恢复：

`C:\Users\BreezeShaw\.android\debug.keystore`

当前这份也复制到了 `OneDrive\独乐库备份\迁移材料\debug.keystore`。新电脑登录同一 OneDrive 后，把它复制到新电脑用户目录的 `.android\debug.keystore`（或配置到 `android/local.properties`）。否则新电脑生成的新 APK 签名不同，无法覆盖安装旧 App，只能卸载重装。

`android\local.properties` 同样不在 Git，包含本机默认 PC 地址/账号；新电脑按实际环境重建或安全迁移。

## 可重新生成、无需同步的内容

- 登录 Cookie/会话：换电脑后在平台重新登录即可，不需要迁移。
- 在线歌单缓存、日志、`dist` 构建产物、Gradle 缓存：可重新下载/生成。
- Navidrome 索引可以重新扫描，但本地曲库中的人工星标/原版歌单/metadata 不保证自动重建；若要完整保留，请另外备份 `D:\MusicLibraryData` 和 `D:\MusicLibrary`。

## 之前的公开仓库数据分支（已处理）

曾尝试把大歌单快照放在本仓库 `user-data` 分支，但核实发现该仓库是 public，因此已立即删除该远端分支，代码和文档已改为只使用 OneDrive。该快照仅包含歌名/歌手/平台歌曲 ID，不包含 Cookie、令牌、密码或音频；如果介意历史缓存，可将该 GitHub 仓库设为 private。

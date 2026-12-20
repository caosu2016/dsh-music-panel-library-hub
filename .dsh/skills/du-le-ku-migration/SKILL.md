---
name: du-le-ku-migration
description: 独乐库（原拾音库）项目的迁移与恢复技能。用于换电脑、恢复开发环境、同步 PC 音乐插件和 Android App、恢复大歌单/签名密钥，或继续独乐库工作时。
whenToUse: 用户提到“独乐库”“拾音库”“换电脑/迁移环境/恢复歌单/大歌单备份/继续这个项目”时，先读本技能。
---

# 独乐库迁移与恢复

开始任何迁移或恢复前，先读同目录的 `references/migration.md`。如果当前工作区里存在
`dsh-music-library/docs/migration.md`，并在 Git 中取到比技能内副本更新的版本，以仓库中的
版本为准。

## 核心位置

- GitHub 仓库：`caosu2016/dsh-music-panel-library-hub`（**当前是 public**）
  - PC 插件 `dsh-music-panel-breeze`：分支 `main`，目录 `dsh-music-panel/`
  - 独乐库 Android App：分支 `android-main`，目录 `dsh-music-library/`
- 当前 PC 的本地目录（只在当前这台电脑有效，不要在换机脚本里写死）：
  - 插件：`C:\Users\BreezeShaw\Documents\deepseek-harness\default-workspace\dsh-music-panel`
  - Android：`C:\Users\BreezeShaw\Documents\dsh-music-library`
- 私有在线备份（OneDrive 已登录时）：
  - `<OneDrive>\独乐库备份\big-playlists.json`：大歌单快照
  - `<OneDrive>\独乐库备份\last-backup.json`：最近备份时间与数量
  - `<OneDrive>\独乐库备份\迁移材料\debug.keystore`：Android 签名密钥
- 当前 DSH 配置根：`C:\Users\BreezeShaw\.dsh`；音乐数据：`.dsh\music`
- Navidrome 数据库：`D:\MusicLibraryData`；音频根：`D:\MusicLibrary`

## 换电脑步骤

1. 在新电脑安装 DSH，登录同一个 OneDrive。
2. 克隆代码（公开读取 HTTPS 即可；推送需要 GitHub 登录或有权限的 SSH key）：

   ```powershell
   git clone -b main https://github.com/caosu2016/dsh-music-panel-library-hub.git dsh-music-panel
   git clone -b android-main https://github.com/caosu2016/dsh-music-panel-library-hub.git dsh-music-library
   ```

3. 恢复本技能：两个仓库都含 `.dsh\skills\du-le-ku-migration\`。若新电脑的 DSH 技能目录
   还没有它，把该文件夹复制到 `<用户目录>\.dsh\skills\du-le-ku-migration\`，并保留
   `references\migration.md`。OneDrive 的 `迁移材料\du-le-ku-migration\` 也有完整副本。
   修改工作区在任一仓库内时，DSH 也可直接从它的 `.dsh\skills` 发现。
4. 在 DSH 中把 `dsh-music-panel` 作为本地插件 `dsh-music-panel-breeze` 加载。
   本机如需在直连 SSH 上推送，可用
   `ssh://git@ssh.github.com:443/caosu2016/dsh-music-panel-library-hub.git`；
   旧的 `dsh-github` 别名依赖的本地代理不在时不可用。
5. 大歌单恢复：启动 DSH 和 Hub 后，在 PC 音乐面板的「大歌单管理」管理页点
   「从云端恢复」；若 OneDrive 文件已存在而 DSH 尚未启动，可先把
   `OneDrive\独乐库备份\big-playlists.json` 复制到新电脑
   `<用户目录>\.dsh\music\big-playlists.json`。
6. 把 OneDrive 的 `迁移材料\debug.keystore` 复制到
   `C:\Users\<用户名>\.android\debug.keystore`。不要用新生成的签名密钥，
   否则新构建的 APK 无法覆盖安装旧版。
7. 平台登录态不迁移，重新扫码/登录 QQ 音乐和网易云即可。
8. 其余本地配置（`android\local.properties`、`library-hub.json` 的 inbox/updateDir、
   Navidrome 配置）需要按新电脑路径重建或安全迁移。

## 规则与安全

- 大歌单的在线备份只写 OneDrive 私有目录；**不要**再把歌单数据推到公开 GitHub 分支。
- 不把 Cookie、账号令牌、密码、`local.properties` 或签名密钥放进代码仓库或聊天。
- 大歌单文件只含歌名/歌手/平台歌曲 ID、备用源等元数据，不含音频文件。
- OneDrive 自动备份只覆盖大歌单，不覆盖 Navidrome 数据库或原版本地歌单。
- 重载 `include:music` 插件会让 QQ 在线源在部分环境超时；完整退出并重开 DSH 后复核。
- 仅 `debug.keystore` 和（可选）`android/local.properties` 不在 Git；签名密钥已放
  OneDrive 的迁移材料目录。其余构建产物/缓存可重新生成。

## 验证

- 大歌单：`GET /big-playlists` 应返回当前大歌单；`GET /big-playlists/cloud/status`
  应显示 `cloudDir` 指向 OneDrive 的「独乐库备份」。
- PC 管理页：音乐面板顶栏或设置页的「大歌单管理」；管理页「在线备份与恢复」。
- 代码：`main` 是插件，`android-main` 是 Android；Android 本地 `main` 跟踪
  `origin/android-main`。不要把两个历史合并。
- 当前已知快照：1 个大歌单「大歌单白日曲」279 首，其中 92 首带跨平台备用源；
  这只是检查点，实际数字以接口/文件为准。

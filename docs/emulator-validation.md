# Android 16 模拟器验证记录（2026-12-18）

## 环境

- Windows 11 26H2 x64，WHPX 可用。
- Android Emulator 37.3.10，AVD `BreezeTest`，Android 16 / API 36，`default;x86_64` 系统镜像。
- 安装包：`shiyinku-0.7.0-debug.apk` 起步，修复后装上 `shiyinku-0.8.0-debug.apk`。
- 通过 `adb reverse tcp:4533 tcp:4533`、`adb reverse tcp:4534 tcp:4534`，在模拟器内用 `http://127.0.0.1:4533` 访问本机 Navidrome。它验证的是应用网络/API 逻辑，不等同于真实 Wi‑Fi 防火墙场景。

## 实际通过的项目

1. **安装与启动**：APK 安装成功，`MainActivity` 正常启动；授予 `READ_MEDIA_AUDIO`。模拟器 `/sdcard/Music` 推入 `wukong.flac` 和 `daikuluotian-clip.mp3`，点“重新扫描”后显示 2 首、2 歌手、2 专辑。
2. **本地播放**：点 `wukong` 后底栏显示“正在播放 wukong Some Artist 暂停”，点暂停后变为“已选中/播放”。没有崩溃。
3. **连接与目录同步**：PC 主库页填地址、`admin`、密码，连接成功显示 `navidrome 0.65.0 (b2debbb3)，已同步 3 首`。3 首为测试库当时内容，另一个原有歌单 `1（1）` 也显示出来。
4. **远程播放**：点 PC 库中的 `wukong`，UI 进入“正在播放”；Navidrome 日志出现 `Streaming file ... format=raw originalFormat=flac ... transcoding=false user=admin`。
5. **离线下载**：点 wukong 的“下载”，UI 提示“已下载到本机，可离线播放”，离线计数 1；应用外部目录里文件 `6bzUChpaKznyYBjOMB2nH5.flac` 11,126,336 字节，SHA‑256 与主库源文件完全一致。
6. **服务器离线时仍可播**：停止 Navidrome，强制停止并重开 App，PC 主库缓存仍显示 3 首、已离线 1；点 wukong 仍进入“正在播放”。之后通过登录启动快捷方式恢复 Navidrome 和上传服务，健康检查通过。
7. **收藏双向**：点 wukong 星标，UI 提示已收藏；`getStarred2` 返回 wukong；再点取消后 UI 提示取消，`getStarred2` 的 `starred2` 为空。
8. **手机上传 PC**：点本机 `daikuluotian-clip` 的“上传到 PC”，UI 显示上传并完成扫描；Navidrome 曲库 3→4，`Inbox` 出现对应 MP3。仅删除本次测试产生的重复文件并重新扫描，库恢复 3 首。Inbox 中已有的 `&Z.flac` 不是本次测试文件，保留未动。
9. **手机端新建歌单**：在 wukong 的“歌单”对话框输入 `EmulatorPlaylist`，点“新建并加入”，UI 显示歌单 2 个；Navidrome 返回新歌单 1 首。随后只删除本次测试歌单；用户原有歌单 `1` 保留。
10. **0.8.0 回归修复**：发现刷新后内存列表丢失离线标记（UI 显示已离线 0，但文件与 DB 的 `offline_files` 都在）。改为刷新后重新从 DB 读取 JOIN 结果；重新安装 0.8.0 重开后，自动同步显示“共 3 首 · 已离线 1 首 · 歌单 1 个”。

## 还不能算已验证

- 0.7.0 此前已通过真实 Redmi 手机 Wi‑Fi 接入反馈；0.9.0 的真实 Redmi/HyperOS 3 与真实 Wi‑Fi 防火墙尚未复核。
- WorkManager 每 12 小时任务是否跨重启按时触发（只确认 APK 内含周期任务并成功创建 WorkManager 数据库）。
- 应用划掉任务后的持续播放：0.9.0 已实现 MediaSessionService/onTaskRemoved，但模拟器只实际验证了 Home、锁屏、屏幕关闭和媒体键。
- 新增唯一手机音频的完整清理后验证（本次上传的是已有曲目的副本，删除测试副本后恢复）。
- 0.9.0 已补歌单改名、删除、移出歌曲 UI，见下方验证记录。

## 0.9.0 补充验证（2026-12-19，同一 Android 16 模拟器）

- **MediaSession 后台播放**：点本机 `wukong` 后 `dumpsys media_session` 显示 `PLAYING`，存在前台 `FOREGROUND_SERVICE` 媒体通知与暂停/上一项 PendingIntent；`dumpsys audio` 显示本应用持有 `USAGE_MEDIA/CONTENT_TYPE_MUSIC` 音频焦点。
- **后台与屏幕关闭**：按 Home 后仍 `PLAYING`，3 秒后位置继续推进；`dumpsys power` 显示 `Asleep` 时播放器仍 `PLAYING`，通过 `cmd media_session dispatch pause` 可暂停。亮屏状态下通过系统媒体播放/暂停键切换 `PLAYING ↔ PAUSED`。通过系统媒体键发出的播放/暂停可用，屏幕关闭时直接用 input keyevent 未作为可靠验收依据。
- **歌单管理**：临时歌单 `StableTestPlaylist` → UI 改名 `StableTestPlaylist_Renamed` → 服务端确认 → UI“移出”后歌单 0 首 → UI 两次确认删除 → 服务端仅剩用户的歌单 `1`。移出接口发现并修复：Navidrome 0.65 忽略 `songIdToRemove`，改用有序 `songIndexToRemove`，修复后的最终 0.9.0 APK 重新安装并复测成功。
- **在线歌单读取**：真账号数据经 PC 服务返回 QQ 音乐 5 个歌单、网易云音乐 4 个歌单；Android「在线歌单」页显示账号歌单。打开 QQ“新建歌单”显示 7 首歌曲；点击“原页面”打开浏览器 QQ 音乐页面，返回 App 正常。未把 Cookie 写入手机返回数据。
- **备份恢复**：`backup-music-hub.ps1` 备份 17 个文件、52,244,606 字节，清单 SHA‑256 全部匹配；独立目录/端口 4535 恢复后 `ping`、3 首歌曲、歌单、收藏、FLAC `206` 范围流均与活动库一致。随后删除演练目录和进程。
- 备份清单不含 `manifest.tsv` 自身和 `backup-info.json`；恢复后的管理员登录可沿用原密码。在线歌单当前是账号实时读取，未做“把未收藏歌曲下载/导入成 Navidrome 歌单”的版权文件获取。

## 0.10.0 / 源码分支 Hub 补充验证（2026-12-19 晚）

- 原版 `dsh-music-panel` 已从 profile 临时卸载并备份；源码 fork 以新 bundle 名 `dsh-music-panel-breeze@0.51.1-breeze.1` 安装，plugin_manager 返回 `application: applied`。4534 的监听 PID 为 DSH 主进程（不是独立 node 进程），`/health` 返回 `dsh-music-panel-library-hub`。
- forked Hub 读取真实账号：QQ 音乐 5 个歌单、网易云 4 个；QQ「日曲」220 首分页读全，经 Hub 的 `POST /online/import` 保守匹配 1 首 `&Z`，Navidrome 创建本地歌单“日曲 · QQ 音乐”并验证含 1 首；测试歌单已删除，原有歌单 `1` 保留。`QQ 我喜欢` 中同名 `wukong` 因歌手“未知歌手”与本地“Some Artist”不匹配而未误收（返回 `NO_LOCAL_MATCH`、未创建歌单）。
- 通过真实 Hub HTTP 上传测试 MP3 成功：`scanCompleted=true`，Navidrome 3→4 首；删除测试文件并重扫恢复 3 首。旧伴生 Node 服务已停，未参与。
- Android 0.10.0 安装到同一模拟器，经 forked Hub 打开在线“日曲”并点击“导入为 PC 本地歌单”：界面显示“匹配 1/220 首；未匹配 219 首…”，服务端确认本地歌单仅含 `&Z`；测试歌单已删除。
- 新增 `test/host/library-hub.test.mjs` 4 项通过。
- 当时未验证：真实 Redmi/HyperOS 上 0.10.0 的新导入按钮、DSH 完全重启后 bundle 的自动重新加载（热加载已成功）。后续 23:00 用户实际重启 DSH 后已确认自动加载成功。

## 0.11.x 应用内更新验证（2026-12-20）

- 在 PC 插件的 4534 Hub 实现 `GET /app/latest.json` 和 `GET /app/apk`；未认证请求为 401，认证后清单 versionCode 15/versionName 0.11.3，APK 39,011,973 字节，SHA-256 `95e26460…9817a`。Node 实际下载整包并核对哈希一致。
- `pc/publish-apk.ps1` 从真实 APK 的 aapt2 badging 取 versionCode/versionName，复制到 `D:\AndroidDev\music-hub\apk`，生成 `latest.json`。
- 模拟器安装 0.11.2（versionCode 14），连接过 PC 的配置已保存；启动后自动请求清单并显示“发现新版本 0.11.3”。模拟器活动网络是 MOBILE，`isActiveNetworkMetered` 为 true，所以自动阶段按设计提示“请连接非计费 Wi‑Fi 后点检查更新”，未自动耗流量下载。
- 点“重新检查/下载”后，App 通过认证 Hub 下载 39,011,973 字节，缓存文件大小正确并显示“已下载并通过校验”；点“安装更新”首次跳到系统“允许来自此来源的应用”页面。模拟器用 appops 授予 `REQUEST_INSTALL_PACKAGES` 后返回再点，系统 PackageInstaller 显示“Do you want to update this app?”；点 UPDATE 后 `dumpsys package` 确认 versionCode=15/versionName=0.11.3。
- 更新后重新打开 App，`shared_prefs/pc_library.xml` 仍在，连接配置没有丢失，并自动同步 PC 曲库（18 首）。再次自动检查（versionCode 相同）没有更新提示。
- 未在真实 Redmi 上验证；HYPEROS 的安装未知应用和系统更新确认样式可能不同。正常有非计费 Wi-Fi 的手机路径应是“自动检查→自动下载→用户点安装更新→系统确认”。

## 0.12.0-poc 方案 A：网易云手机内置直连（2026-12-20）

- 在 Android 端 `NeteaseClient.resolveSong` 直接调用网易云公开的播放地址接口，返回标准 MP3 流；`MainViewModel.playNeteaseDirect` 把流 URL 交给原有 ExoPlayer/MediaSession，不经过 PC Hub，也不存到离线目录。
- 试验只接受完整免费流（`freeTrialInfo == null`）；匿名接口对会员曲返回仅 45 秒试听时明确拒绝并提示，不把试听当作完整播放。
- 模拟器实测：「在线歌单 → 网易云音乐 日曲（151 首）→ チームの地力 → 手机直连（试验）」。`dumpsys media_session` 显示包 `com.breezeshaw.musiclibrary` 状态 `PLAYING`、metadata「チームの地力 / 林ゆうき」，位置 5.975s→18.550s→21.558s 持续推进；logcat 无播放异常。
- 验证截图：`D:\AndroidDev\netease-poc.png`。
- 未验证/未实现：手机扫码或网页登录、会员曲、QQ 音乐、统一播放队列/大歌单、后台熄屏切歌。网易云第三方接口有不稳定/失效风险。

### 0.12.0-poc2：网易云二维码登录面板

- 实测已安装 0.12.0-poc2（versionCode 17），进入「在线歌单」点击「网易云登录」，界面显示 250dp 二维码和“请打开网易云音乐 App，扫描二维码登录”。二维码由 APK 本地 ZXing 按 `https://music.163.com/login?codekey=<unikey>` 生成；`unikey` 来自 `https://music.163.com/api/login/qrcode/unikey?type=3`。
- 截图：`D:\AndroidDev\netease-login.png`。点击“取消”后面板消失、恢复登录按钮，logcat 无异常。
- 新增 Android Keystore AES-GCM 的 `NeteaseSessionStore` 和登录轮询状态机；扫码 success、Cookie 收到后的播放权与会员曲未在本次自动验证（需要真实网易云账号扫描）。

### 0.12.0-poc3：QQ 音乐匿名直连

- Android `QqMusicClient` 从 `OnlineSong.externalUrl` 取 `songmid`，直接 POST `https://u.y.qq.com/cgi-bin/musicu.fcg` 的 `vkey.GetVkeyServer/CgiGetVkey`，把 `sip + purl` 传给原 ExoPlayer。
- 对 127 首 QQ 缺本的匿名探测中，只有 `It’s Going Down Now`（songmid `000XFMJL3VYXrh`）返回完整 `purl`；请求其 CDN 的 Range 0-1023 返回 206、audio/mp4、1024 bytes。其余无法取得完整地址的曲目只提示失败，不把它当作成功。
- 模拟器（versionCode 18）：从「在线歌单 → QQ 音乐 日曲 → It’s Going Down Now → 手机直连（试验）」点击后，`dumpsys media_session` 的包名为 `com.breezeshaw.musiclibrary`，状态 `PLAYING`，位置 5.908s → 23.931s 前进；logcat 无 ExoPlaybackException/FATAL。截图 `D:\AndroidDev\qq-poc.png`。
- 未验证：QQ 扫码登录与会员曲、统一队列、大歌单、后台/锁屏切歌。

### 0.12.0-poc4：QQ → 网易云同一 Media3 队列

- `MainViewModel.playMixedQueuePoc` 通过 `QqMusicClient` 和 `NeteaseClient` 各解析一条已确认免费流，构造两个 `PlaybackItem`，用 `setMediaItems(items.map(::mediaItem),0,0)` 放入 ExoPlayer 的原生队列。
- 模拟器（versionCode 19）在线歌单页点击「跨平台队列试验：QQ → 网易云」：`dumpsys media_session` 显示同一 `com.breezeshaw.musiclibrary` 会话 `queue size=2, active item id=0`，metadata 为《It’s Going Down Now / Atlus Sound Team》，状态 PLAYING。
- 发送 `adb shell input keyevent KEYCODE_MEDIA_NEXT` 后：`active item id=1`、metadata《チームの地力 / 林ゆうき》、同一包继续 PLAYING（position 约3.0s，buffered 65KB），UI“正在播放”同步更新；logcat 无 ExoPlaybackException/FATAL。
- 截图：`D:\AndroidDev\mixed-queue.png`。这是固定两首测试流的队列底层 POC，不是最终大歌单或完整订阅权限支持。

### 0.12.0-poc5：在线歌单动态手机队列

- `playOnlineQueueFrom` 从用户当前点的歌开始，顺序尝试当前在线歌单后续 12 首；网易云用 `NeteaseClient`，QQ 用 `QqMusicClient`，只把完整流（非试听、有完整地址）加入同一个 `ExoPlayer.setMediaItems`。
- 模拟器（versionCode 20）：网易云「日曲」从「チームの地力」点击实验结果提示“从‘チームの地力’开始，向后尝试 12 首，可完整播放 5 首，跳过 7 首”，`dumpsys media_session` 同包 `queue size=5, active item id=0`、PLAYING、metadata チームの地力。
- 发送系统下一首后 `active item id=1`，metadata 变为《ROBOTICS;NOTES / 林ゆうき》，queue size=5，PLAYING，position 重新开始，无 ExoPlaybackException/FATAL。截图 `D:\AndroidDev\dynamic-queue.png`。
- 未验证：实际账号登录后的 VIP/会员曲、超过 12 首或整个大歌单的完整解析、备用平台自动切换、离线/在线队列持久化。

### 0.12.0-poc6：本地/PC优先的混合队列 + App 内切歌

- `resolveMobileItem` 对当前在线歌单每首先调用 `matchPcTrack`：有下载文件用 `Uri.fromFile`，否则用 `PcSync.streamUrl` 的 Navidrome 流；两者均不可用才回退 `NeteaseClient`/`QqMusicClient`。构建的同一个 `setMediaItems` 队列中可同时含 PC 流和手机在线流。
- 模拟器（versionCode 21）：网易云「チームの地力」动态解析 12 首，提示“可完整播放 5 首（本地/PC 3、手机在线 2），跳过 7 首”，同包 MediaSession `queue size=5, active item id=0, PLAYING`。
- 点击 App 底部自己的「下一首」按钮（非 adb 媒体键，非官方 App）后：`active item id=1`，队列 size=5，metadata《ROBOTICS;NOTES / 林友树(林ゆうき)…》，同包 PLAYING，无 ExoPlaybackException/FATAL。截图 `D:\AndroidDev\unified-queue.png`。
- 仍需：真实手机登录权限验证、大歌单完整解析与持久化、手机本机 MediaStore 曲目优先匹配、跨源失败自动回退等。

### 0.12.0-poc7：手机本机曲目优先的混合队列

- `matchPhoneLocal` 用规范化标题+兼容歌手匹配手机 MediaStore；命中后直接使用 `Track.uri`（本机 content URI），优先于 PC 流和 QQ/网易云手机直连。`resolveMobileItem` 提示分别统计 phone/PC/online。
- 模拟器（versionCode 22）ADB 推入《ROBOTICS;NOTES》FLAC 到 `/sdcard/Music/ROBOTICS_NOTES_test.flac` 并触发媒体扫描、应用重新扫描后，本机曲库显示 3 首并出现该歌。
- 从网易云日曲《チームの地力》点手机直连：12 首候选中完整队列 5 首，提示“手机本机 1、PC 2、手机在线 2，跳过 7 首”。`media_session queue size=5, active item id=0, PLAYING`，无异常。截图 `D:\AndroidDev\phone-local-queue.png`。
- 未完成：真实账号扫码后权限曲、真正大歌单持久化、失败自动回退、队列界面可视化。

### 0.12.0-poc11：同屏 WebView 网易云登录

- 新增 `NeteaseWebLoginActivity`（不导出）：WebView 加载 `https://music.163.com/m/login`（官方登录页）；用户可在同一台手机上走手机号/验证码登录，不再需要第二台设备扫码。
- 模拟器（versionCode 26）从「在线歌单」点「网易云登录」，界面显示“网易云音乐官网登录”标题与取消按钮，网页显示网易云 Logo、“登录「网易云音乐」账号”、“手机号登录”以及服务条款复选框；未跳转官方 App，无崩溃。截图 `D:\AndroidDev\netease-weblogin.png`。
- 登录成功检测：CookieManager 中 `MUSIC_U=` 出现后保存到 `NeteaseSessionStore` 并返回；用户随后在真机实际登录并确认测试通过（2026-12-20）。原二维码方案保留为“用另一台设备扫码登录”备用。

### 0.12.0-poc12：QQ 音乐同屏 WebView 登录

- 新增 `QqWebLoginActivity`（不导出）与独立 `QqSessionStore`：WebView 用桌面 UA 打开 `https://y.qq.com/`，页面载入 1.5 秒后自动触发官网的 `.top_login__link` 登录窗口；用户在窗口内点「账密登录」输入 QQ 号和密码。
- 模拟器（versionCode 27）：在线歌单页显示「QQ 音乐登录」；点击后看到 App 内官网登录窗口及「账密登录」入口，未跳官方 App，无崩溃。截图 `D:\AndroidDev\qq-login-web.png`。
- Cookie 检测：`CookieManager.getCookie("https://y.qq.com")` 同时含 `qqmusic_key`/`qm_keyst` 和 `uin`/`qqmusic_uin` 时保存 `QqSessionStore` 并返回；`QqMusicClient` 登录态请求带 Cookie、uin、authst 与 `comm.ct=19`，失败回退匿名。
- **未验证**：真实 QQ 账号的账密登录成功、Cookie 捕获与登录后 `purl` 权限变化。QQ 网页没有短信验证码登录，只能官方账密或另一台设备扫码。

### 0.12.0-poc13：QQ 官网登录窗自动打开修正与账密表单

- 修复 QQ 登录页 auto-click 的时序：`onPageFinished` 后每 750ms 查找登录 iframe，未出现时反复触发官网 `.top_login__link` 点击，最多 30 秒；出现 iframe 即停止。避免 1.5 秒一次性 click 在页面慢加载时不生效。
- 模拟器（versionCode 28）在已准备好的页面点击进入官方登录窗，再点「账密登录」，页面出现“请输入QQ号”“请输入密码”“找回密码”“已阅读并同意 服务协议 和 隐私政策”及登录按钮。截图 `D:\AndroidDev\qq-password-form.png`；无崩溃，未跳官方 APP。
- **真机验证通过（2026-12-20）**：QQ 官方网页账密登录提示“风险环境”失败；改用官方扫码授权（手机截图后 QQ 扫一扫相册入口）完成登录。页面显示「QQ 音乐已登录」并刷新到 QQ 歌单，之后此前被跳过的 QQ 歌曲能正常完整播放；登录态加密保存和手机取流验证通过。首次刷新出现一次 QQ 上游 500，重试后恢复。

### 0.12.0-poc15：大歌单列表、手机增删和整单播放

- 用 PC Hub 新的 `/big-playlists` API 从网易云 19 首临时歌单创建大歌单；模拟器安装 POC15（versionCode 30），全新「大歌单」tab 显示「开发测试大歌单 ·19 首」；详情显示 19 条歌曲、播放与移除按钮。
- 点第一条移除：界面变 18 首，提示已移除《ハルジオン - Halzion》，PC Hub `/big-playlists` 同时返回 18。
- 在网易云「BreezeShaw喜欢的音乐」详情点第一首「加入大歌单」，弹窗显示「开发测试大歌单（18 首）」；选择后提示已加入，PC Hub 恢复 19 首。
- 在详情点「播放大歌单」：18 首候选中得到 9 首可播放（手机本机 0、PC 2、手机在线 7），跳过 9；Media3 `queue size=9`、`PLAYING`、当前《Da Capo / HOYO-MiX》。没有 12 首上限；按整张歌单从第一首解析。
- 截图：`D:\AndroidDev\bigplaylist-list.png`、`bigplaylist-detail.png`、`bigplaylist-dialog.png`、`bigplaylist-admin.png`。
- 测试创建的临时大歌单已通过 API 删除。PC 管理页已确认可加载、列表可见。
- 环境副作用：为加载 Hub 新模块重载音乐插件后曾出现 QQ 在线源超时（重载前与网易云正常）；用户完整退出并重开 DSH 后恢复。恢复后复核 QQ 在线歌单接口 200（5 个歌单），新大歌单接口与管理页均 200。该超时不是大歌单接口错误。

### 0.12.0-poc16：跨平台同曲合并 + 备用源回退

- 对用户 371 首「大歌单白日曲」应用 `POST /big-playlist/dedupe`：合并 92 对后为 279 首，92 首有 `alternates` 备用源。合并前备份：`C:\Users\BreezeShaw\.dsh\music\big-playlists.before-dedupe-20261221.json`。
- 规则单测验证：同名同歌手同专辑时长差1秒会合并；标题带 `(Live)`、时长差9秒、歌手/专辑都不同、同平台均不合并；已知别名 `林友树`↔`林ゆうき` 可合并；专辑一致且时长差1秒但歌手不同可合并。
- 模拟器（versionCode 31）安装 POC16：大歌单显示 279 首；临时“备用源回退测试”大歌单显示 1 首《チームの地力》及“已合并另一平台备用源”。
- 该临时记录主源是无效 QQ，备用源是网易云 `netease:29812407`。点播放大歌单后提示 1 首可播放（手机在线 1），MediaSession `queue size=1`、`PLAYING`，metadata 为「チームの地力 / 林ゆうき」（备用源），确认主源失败后自动用了备用源。截图 `D:\AndroidDev\bigplaylist-dedup.png`。
- 临时测试大歌单已删除。为应用新 Hub 代码重载了音乐插件，QQ 在线源再次超时（网易云正常）；需再次完整重启 DSH 恢复。

### 0.12.0-poc8：Media3 播放错误自动跳过（仅构建，待验证）

- `playOnlineQueueFrom`/`playMixedQueuePoc` 设置 `autoSkipBudget`；`Player.Listener.onPlayerError` 在还有下一项时 `seekToNextMediaItem()`，并用 `onlineImportMessage` 提示。
- versionCode 23，Gradle assembleDebug 通过；未做故障注入实测，暂不把该行为计为验证通过。

### 0.12.0-poc18：WorkManager 后台下载、来源绑定、正在播放页

环境：Android 16 模拟器 `BreezeTest`，versionCode 33 / `0.12.0-poc18`（40,475,089 字节，SHA-256 `e776b2eb9af90fd8c871d9671513d8a6c8591f5294bbadb5d44a2475f74efc85`），Hub 4534 与 Navidrome 4533 正常。测试大歌单为 5 首临时歌单，未改用户原 279 首「大歌单白日曲」。

- **播放模式与匹配单测**：`PlaybackModeTest` 4 项（循环顺序、默认值、Media3 映射、睡眠定时时长）与 `TrackMatchingTest` 3 项（标题/歌手规范化、别名兼容、歌手不一致不误配）全部通过。
- **前台下载**：首次点「下载整张歌单」时活动网络是计费移动网络，弹出「本次用流量 / 仅 Wi‑Fi 下载」；选仅 Wi‑Fi 时先请求 Android 13+ 通知权限，允许后任务进入队列，UI 显示等待 Wi‑Fi（WorkManager 日志为 constraint 未满足），切到本机曲库页顶部仍有排队进度条；取消排队后 UI 恢复「尚未离线保存」。选择「本次用流量」后任务以前台 Worker 启动：日志多次 `Moving WorkSpec ... to the foreground`，`dumpsys activity services` 显示 `SystemForegroundService isForeground=true foregroundId=7001 foregroundServiceType dataSync`，通知频道 `offline_download`。2 秒时 UI 显示「正在处理 4/5：チームの地力」「已离线 2/5 首 · 3.8 MB」。
- **切后台完成**：Worker 开始后约 0.5 秒按 Home，约 5 秒后 logcat `WM-WorkerWrapper: Worker result SUCCESS`；再回 App 任务已从 `bigPlaylistDownloadProgress` 清除，显示 4/5 首离线（手机已有 2、在线下载 2）、1 首失败，全局进度条消失。说明下载不依赖页面协程存活。
- **管理 job 文件修复**：第一次试验发现下载任务文件放在 `files/big-playlist-offline/download-job.json` 会被离线目录扫描当作空离线包（取消后误显示「已保存 0/5」）；已移到 `files/download-job.json` 并让离线索引扫描忽略旧名。复测取消后正确显示「没有保存任何音频」。
- **失败解释 + 绑定**：未完成曲行展示平台原因「QQ 音乐没有返回完整播放地址（可能需要会员或版权授权）」与「手动绑定」。打开 wukong 的绑定弹窗，预填搜索 wukong，列出手机本机 1 条和 PC 主库 1 条；选手机本机后离线计数 3/5→4/5，绑定行出现「已手动绑定：手机本机《wukong》」「换绑/解除」，`files/big-playlist-bindings.json` 写入 `{"source":"phone","id":"18"}`。重新扫描结果 4 首可播（离线保存 3、手机本机 1），播放该行媒体元数据为 wukong/Some Artist。
- **正在播放页**：点底栏展开后显示进度（0:17/1:40）、队列 3 首及高亮；点击进度条约 3/4 处后 `PlaybackState.position=74615`；点队列第 1 行切到 daikuluotian-clip（active item 0，PLAYING）；睡眠定时选择「播完当前曲」后等待 66 秒片段结束，播放器 `PAUSED` 在下一首 active item 1、position≈42ms，UI 睡眠定时恢复关闭，再点播放继续。底栏仍保留模式切换/上一首/下一首/播放。
- **脱网重启与搜索**：飞行模式 + 关闭数据 + 删除 `adb reverse` + 强杀重开 App，列表显示离线音频约 4.8 MB 与「5 首 · 离线可用 4/5 首」，详情在无法连接 PC 时显示离线快照，首次扫描并播放到 daikuluotian-clip 保持 PLAYING；在大歌单搜索框输入 wukong 后显示「显示 1/5 首」，仅 wukong 行和其手动绑定标签可见。
- **数据清理**：临时大歌单已从 Hub 删除，App 私有离线索引/音频、绑定、下载任务文件已清理，重新冷启动后大歌单列表只有用户原「大歌单白日曲」279 首。
- **未验证**：真实锁屏长时间、系统低内存杀进程后 WorkManager 重调度、Wi‑Fi 与移动网络切换、200 MB 空间不足、绑定未下载 PC 曲目、并发多个下载任务；真机未复测。

### 0.12.0-poc17：大歌单离线保存、扫描缓存、播放模式与离线清理

环境：Android 16 模拟器 `BreezeTest`，APK versionCode 32 / versionName `0.12.0-poc17`（40,901,033 字节，SHA-256 `48d413692ea726b2ed821713d72704c87bc09297c00caba51819fded0db38c66`），PC Hub 与 Navidrome 正常运行。

- **下载**：通过 Hub API 创建 5 首临时大歌单：`qq:291701277`（QQ 无完整地址）、`qq:204327949`（手机本机 `daikuluotian-clip`）、`qq:361845267`（wukong）、`qq:468153720`（QQ 可播）、`qq:101786330`（QQ 主源不可用、网易云备用源可播）。点「下载整张歌单」后显示 3/5 首离线（手机已有 1、在线下载 2），2 首失败；`files/big-playlist-offline/*.json` 中 `audio` 为 3 条（手机本机 content URI 1 条、QQ `.m4a` 2,235,276 字节、网易云备用源 `.mp3` 2,848,941 字节），`failures` 保留 QQ 平台原因。实际文件位于 `/storage/emulated/0/Android/data/com.breezeshaw.musiclibrary/files/Music/big-playlist-offline/<hash>/`。
- **脱网重启**：关闭移动数据/Wi-Fi（`cmd connectivity airplane-mode enable`、`adb reverse --remove-all`；`Active default network: none`），`am force-stop` 后重开。大歌单列表仍显示该临时歌单「5 首 · 离线可用 3/5 首」及离线快照横幅；详情显示「离线可用 3/5 首」「继续离线下载」「最近未完成：シグナル (English Ver.)、wukong」，每首有「已离线/未离线」标记。打开详情时 PC 请求失败但保留离线快照。
- **无 PC/网络播放**：点播放大歌单，首次扫描提示「3 首可播（离线保存 3），跳过 2 首」；`dumpsys media_session` 为 `PLAYING`、active item id 0、metadata `daikuluotian （clip）`。点「下一首」后 active item id 1、metadata `It’s Going Down Now`（QQ 离线 `.m4a`）持续 PLAYING；再点下一首 item 2、metadata `チームの地力`（网易云备用源离线 `.mp3`）持续 PLAYING，无 ExoPlaybackException/FATAL。
- **扫描缓存**：同进程再次点「播放大歌单」提示「已复用本次启动的扫描结果」，未重新扫描；5 首中可播 3、跳过 2。通过 Hub API 远端移除 4 首后，在 App 刷新，详情自动更新为 1 首并清掉旧播报；再点播放提示「首次扫描完成并缓存到本次启动结束。1 首可播（离线保存 1），跳过 0 首」，确认歌单更新会使缓存失效。重装/重开 App 后首次播放也重新扫描（本次启动内缓存只在内存）。
- **播放模式**（在离线副本上验证）：
  - 顺序播放：切换到「顺序播放」，单曲队列播到 66 秒片段末尾后 `PlaybackState` 变为 `STOPPED(1)`、App 显示「已选中」；再点播放从 0 重新 `PLAYING`。
  - 单曲循环：切到「单曲循环」后播放 66 秒片段，等待一轮结束，仍为 `PLAYING`、active item id 0、位置约 7 秒，说明已从头循环；界面显示「单曲循环 · 点按切换」。
  - 随机播放：切到「随机播放」后两次生成 shuffle 顺序，记录的 active item id 分别为 `0→1→2→0`（本轮）与 `0→2→1→0→2`（重新切换模式并重播后），覆盖全部 3 首并回到开头继续；界面显示「按随机顺序循环播放」。播放模式保存在 `playback_mode` SharedPreferences，重装后仍保留。
- **删除离线文件**：点「删除离线文件」弹出二次确认框；确认后提示释放约 4.8 MB，内部索引目录与外部音频目录均清空；详情恢复「2 首 · 未离线保存」和「下载整张歌单」按钮，PC 歌单仍在；随后通过 API 删除临时大歌单，App 刷新后仅剩用户原「大歌单白日曲」279 首。测试期间未改动原大歌单。
- **已知限制**：测试中 `wukong` 条目在 QQ 平台为「未知歌手」且时长 0，手机本机虽有同名 `wukong` 音频，但现有「标题+歌手」保守匹配不会复用（避免因同名误播翻唱/现场版）；离线下载显示该首失败。平台无完整权限的歌曲同样会失败并保留原因。Android 下载由 ViewModel 协程驱动，若进程被杀死会停止（已完成歌曲/索引保留，可继续）；没有前台下载通知、无 Wi-Fi-only 限制、无跨歌单去重。产品改进建议见 `docs/android-ux-review.md`。

### 0.12.0-poc19：只存歌单（不下载歌曲）与逐曲下载

环境：Android 16 模拟器 `BreezeTest`，versionCode 34 / `0.12.0-poc19`（41,520,177 字节，SHA-256 `0ead4241a191c011ff383bccc7ea86205e9be018feefc0d16070d595801f6448`）。测试用 5 首临时大歌单，用户原「大歌单白日曲」279 首未改。

- **只存歌单**：点「只存歌单（不下载歌曲）」后不到 1 秒（含 adb 轮询）落盘；`files/big-playlist-offline/*.json` 为 5 首、`audio=0`、`failures=0`；`files/download-job.json` 不存在，logcat 无 Worker 启动，无需通知权限。界面显示「5 首 · 歌单已存 · 离线音频待下载」「歌单目录已保存到手机，尚未下载歌曲」；未离线歌曲行出现「下载」「手动绑定」。飞行模式+关闭数据+移除 reverse+强杀重开 App 后，列表显示「歌单已保存 · 音频稍后下载」，详情仍可打开。
- **逐曲成功**：恢复网络后在 `daikuluotian （clip）` 行点「下载」，流量确认文案显示该曲标题；确认「本次用流量」后 Worker 返回 `SUCCESS`，提示「《daikuluotian （clip）》已保存到手机，可离线播放。」，离线数 0→1/5（此前仅存目录）。
- **逐曲失败**：在《シグナル (English Ver.)》行点「下载」并确认流量，Worker 返回 `SUCCESS` 但该曲未完成，提示「《シグナル (English Ver.)》未能离线：QQ 音乐：QQ 音乐没有返回完整播放地址（可能需要会员或版权授权）。可稍后重试，或手动绑定本地/PC 音频。」；离线数仍 1/5，该行按钮变「重试」。说明目标单曲任务不会把其它缺歌误标为失败或成功。
- **批量回补**：点「继续离线下载」整单目标后补齐到 3/5；此前单曲任务保存音频与失败原因仍保留，Worker 日志 `SUCCESS`。
- **保留已有音频**：3/5 时再次点「只存歌单（不下载歌曲）」，离线音频仍 3/5，提示「歌单已保存到手机（不含音频）：共 5 首，已有离线音频 3 首」。目录保存不会删除已下载音频。
- **279 首快速保存**：打开用户原「大歌单白日曲」，点「只存歌单」后从点击到新索引文件出现（含 adb 轮询）714 ms；索引 129,285 字节、`audio=0`，界面显示「279 首 · 歌单已存 · 离线音频待下载」。
- **清理与未验证**：临时大歌单已删、测试离线索引/音频/任务/绑定已清空，Hub 仅保留原 279 首歌单。未在真机复测；逐曲任务并发/排队仍为同一时间一个；未测试真实 Wi‑Fi 仅排队、异常中断的单曲任务恢复和 279 首全部下载（按需求只存目录，不下载）。

### 0.12.0-poc20：只存歌单自动匹配本机曲库

环境：Android 16 模拟器 `BreezeTest`，versionCode 35 / `0.12.0-poc20`（40,322,829 字节，SHA-256 `6b5391f077e5f1417cbb86dbb603cd891c0b49a23a27f79769ae432416233f0e`）。手机本机曲库保持 3 首，临时大歌单 5 首，用户原「大歌单白日曲」279 首未改。

- **纯本地自动匹配（飞行模式）**：先在线打开临时大歌单，随后开启飞行模式、关闭移动数据并移除 `adb reverse`（`Active default network: none`）。点「只存歌单（不下载歌曲）」，等待 500ms 后界面已刷新为「5 首 · 歌单已存 · 本机匹配 1 首 · 离线音频 1/5 首」，下方「离线音频 1/5 首（本机匹配 1 首）；还有 4 首未离线…」，提示「歌单已保存到手机（不下载歌曲）：共 5 首；本机曲库匹配 1 首，离线音频共 1 首。其余 4 首可逐首点「下载」慢慢补齐。」。索引 `audio=1`，为 `qq:204327949` → `content://media/external/audio/media/19`、origin=`phone`、1,762,091 字节；`failures=0`；无 `download-job.json`、无 Worker 启动，证明匹配与保存不需要网络、没有下载或复制音频。`wukong` 仍显示「未离线」，没有被错误自动匹配。
- **离线重启**：飞行模式下强杀重开 App，列表显示「歌单已保存 · 本机匹配 1 首 · 离线音频 1/5 首」，本机匹配结果持久化。
- **279 首实测**：恢复网络、关闭测试歌单后打开原「大歌单白日曲」，点「只存歌单」：320ms（含 adb 轮询）后索引落盘，文件 119,407 字节，`songs=279 / audio=2`，origin 全部 `phone`（`qq:204327949` → media 19；`qq:4813985` → media 28），界面「279 首 · 歌单已存 · 本机匹配 2 首 · 离线音频 2/279 首」。手动绑定/已下载音频的处理逻辑未改，之前 POC18/19 的对应回归仍有效。
- **清理**：测试临时歌单通过 API 删除；测试离线索引/音频、下载任务与绑定文件清空；Hub 仍只返回原「大歌单白日曲」279 首。未真机复测；匹配仅覆盖已扫描进本机曲库的歌曲，未验证本地库数量很大时的性能。

### 0.12.0-poc21：PC 主库连不上时自动改用手机在线源

环境：Android 16 模拟器 `BreezeTest`，versionCode 36 / `0.12.0-poc21`（41,552,393 字节，SHA-256 `f7891450351932e6b655095399d4fe113d5965d445621308019d13cbdb3f0d95`）。蜂窝网络（无 Wi‑Fi）；模拟器 PC 地址临时设为 `http://127.0.0.1:4533` 且不建立 `adb reverse`，所以 PC 不可达但手机原生在线源可用。

- **复现基线（POC20）**：先在 PC 可达时对原「大歌单白日曲」279 首点「只存歌单」（得到 2/279 离线快照），再移除 reverse 并强杀重开 App，以该目录直接打开大歌单。点「播放大歌单」后扫描出 129 首可播（手机本机 2、PC 主库 87、手机在线 40）；首项 PC 流失败后界面显示「“Heart of Lahai-Roi (feat. The Recovery System)”播放失败，已自动跳到下一首；下次播放大歌单会重新扫描可播状态。」，复现反馈问题。注：若只移除 reverse 而不重启 App，原有 HTTP keep-alive 连接可能还能播，测试时必须新进程复现。
- **大歌单回退**：POC21 点「播放大歌单」→「正在确认 PC 主库是否可连接…」→「PC 主库当前连不上，正在改用手机在线源扫描“大歌单白日曲”：x/279…」。约 50 秒后「128 首可播（离线保存 2、手机在线 126），跳过 151 首」，没有 PC 主库计数；《Heart of Lahai-Roi (feat. The Recovery System)》自动开始，正在播放页显示「播放来源：QQ 音乐在线」，进度推进，未出现“播放失败，已自动跳到下一首”。本次扫描队列与 POC20 的 129 首接近，说明原本的 87 首 PC 匹配曲绝大多数能改走在线源。
- **在线歌单回退**：PC 可达时打开 QQ「我喜欢」歌单，移除 reverse 后点《銅鑼Gong4N <HNMT>》行的「手机播放」。提示「PC 主库当前连不上，已改用手机在线源。手机播放队列：“銅鑼Gong4N <HNMT>”没有完整流已跳过，从“It’s Going Down Now”开始，向后尝试 12 首，可完整播放 4 首（手机本机 0、PC 0、手机在线 4），跳过 8 首。」；随后《It’s Going Down Now》播放，MediaSession 为 `PLAYING`。
- **中途断 PC**：恢复 reverse 后重新点「播放大歌单」，扫描为「离线保存 2、PC 主库 87、手机在线 40」，正在播放页显示「播放来源：PC 主库」。移除 reverse，点「下一首」；约 8 秒内页面仍显示《白鸽之诗 Columbina's Poem》，来源变为「QQ 音乐在线」，返回大歌单页可见「《白鸽之诗 Columbina's Poem》连不上 PC 主库，已自动改用手机在线源播放。」，没有跳过该曲。期间 logcat 无 FATAL/AndroidRuntime 崩溃。
- **清理与未验证**：强停 App，删除本轮为测试创建的离线快照，移除 reverse，并把模拟器 PC 地址改回 `192.168.1.4:4533`；Hub 大歌单未改动，仍只有原「大歌单白日曲」279 首。真机、真实 Wi‑Fi→蜂窝切换未验证；蜂窝下首次 279 首解析约 50 秒（有进度）属于已知体验代价；PC 主库标签页直接点歌仍只显示连接错误，不转在线。

### 0.12.0-poc22：局域网外随时登录 / 重新登录手机音乐账号

环境：Android 16 模拟器 `BreezeTest`，versionCode 37 / `0.12.0-poc22`（40,371,981 字节，SHA-256 `d1309cefab27a1bf5dcd1d5bb90e5f2b13c5e97ed882a4e76d32ab1fbbcc4872`）。5G 蜂窝为唯一默认网络、Wi‑Fi 关闭、App 数据已清空、未连接 PC。旧版 POC21 已安装（versionCode 36）；`adb install -r` 覆盖成功，证书 SHA-256 与旧 APK 同为 `79950023e4f087a9284740442ad382ce3e2a638118f6db1245b8540dd49a6dc7`。

- **入口不依赖 PC**：清空数据启动后，顶栏「账号登录」在「本机曲库」「大歌单」都可见（`D:\AndroidDev\poc22-home.png`、`poc22-big.png`）。点开对话框显示两平台「未登录 / 登录」，并写明“在这台手机上直接登录，用移动数据也可以，不需要连接 PC 主库或处在同一局域网”（`poc22-dialog.png`）。切到「在线歌单」显示同一账号卡片，原先的“请先到 PC 主库连接”文案已改为说明在线歌单目录需要 PC，但手机账号仍可登录、已存大歌单可走手机在线源（`poc22-online-no-pc.png`）。
- **蜂窝下官网登录页可用**：从对话框点网易云「登录」，`NeteaseWebLoginActivity` 加载官方 `music.163.com/m/login`，页面出现「登录『网易云音乐』账号」「手机号登录」「QQ登录」「微博登录」，未出现网络错误（`poc22-netease-login.png`）；点取消返回 App。点 QQ「登录」后，`QqWebLoginActivity` 加载 `y.qq.com` 并自动弹出官方 QQ/微信登录窗，可见「扫码登录」「账密登录」（`poc22-qq-login.png`）。在线歌单页点「用另一台设备扫码登录」，网易云二维码面板正常显示“请打开网易云音乐 App，扫描二维码登录”（`poc22-qr.png`）；点取消关闭。
- **已保存态与重登（假 Cookie，仅模拟器测试）**：经 WebView DevTools 在测试用登录页注入 `qqmusic_key=FAKE_RELOGIN_TEST_KEY`、`qqmusic_uin=123456789`，以及在网易云页注入 `MUSIC_U=FAKE_RELOGIN_TEST_SESSION`；既有 Cookie 检测随即把假值加密保存并返回，证明“已保存登录”分支和两个平台的加密保存路径会被触发。对话框随后显示网易云/QQ 均「已保存登录」且各自保留「重新登录」（`poc22-both-saved.png`）；在线歌单页复用同一行组件。分别点两家的「重新登录」后，登录 Activity 在 9 秒和 8 秒后仍停留在官方页（不会瞬间关闭）；经 DevTools 读取，`qqmusic_key` / `qqmusic_uin` / `MUSIC_U` 均已消失，只剩新生成的匿名浏览 Cookie。说明重登前清旧 WebView Cookie 生效，旧代码遇到的“保存过 Cookie 就看不到重登按钮 / 重登页秒退”路径已消除。
- **清理与未验证**：强制停止 App、清除 App 数据（假 Cookie 会话一并删除）、关闭模拟器并移除测试用的 `adb forward` 端口转发。本轮**没有使用真实账号**登录；真账号认证、会员曲授权、平台主动失效后的真实播放恢复和真实手机蜂窝/Wi‑Fi 切换未复测。仅验证了入口可达、官方页可用、已保存态的按钮与重登清理逻辑；App 仍不主动校验 Cookie 是否仍被平台接受。

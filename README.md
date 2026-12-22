# 独乐库（Breeze Music Library）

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
      └─ GET /app/latest.json、GET /app/apk → 已认证的局域网 APK 更新

Navidrome 0.65.0（D:\MusicLibrary、D:\MusicLibraryData）：localhost:4533

Android「独乐库」0.12.0-poc21：本机库、PC 库、在线账号歌单、只存歌单并自动匹配本机、PC 连不上时自动转手机在线源、逐曲后台下载、来源手动绑定、正在播放页、应用内更新
```

**0.10.0 起，4534 由 DSH 插件进程监听，不再启动独立伴生 Node 服务。** 因此上传与在线歌单需要 DSH 正在运行；Navidrome 的同步、下载、收藏、歌单管理不依赖 DSH。旧伴生脚本移到 `pc/legacy/` 留作回退参考，`pc/start-music-hub.ps1` 现在只启动 Navidrome。

### 源码分支

- 路径：`C:\Users\BreezeShaw\Documents\deepseek-harness\default-workspace\dsh-music-panel`
- 上游：`https://github.com/Aliboder/dsh-music-panel`，v0.51.1（tag 指向 `179dbb62…`），许可证 AGPL-3.0-only
- 基线 commit `286567b`，修改 commit `8cb9ea8`：新增 in-plugin Library Hub、测试与说明
- 本地 DSH bundle：`dsh-music-panel-breeze@0.51.1-breeze.1`，通过本地链接安装；安装前原版插件和 profile 已备份到 `D:\AndroidDev\dsh-music-panel-backups\original-v0.51.1-20261219-214112`
- Hub 配置：`C:\Users\BreezeShaw\.dsh\music\library-hub.json`（`enabled`、`host`、`port`、`inbox`、`maxBytes`；不含平台 Cookie 和管理员密码）
- 本地 git 快照从已安装的 v0.51.1 npm 包初始化；上游完整历史/归档因网络中断没有一并拉取。已推送到新建 GitHub 仓库 `caosu2016/dsh-music-panel-library-hub`

## Android 0.11.3（稳定回退版）

APK：[dist/shiyinku-0.11.3-debug.apk](dist/shiyinku-0.11.3-debug.apk)  
SHA-256：`95E264603BAFB9CF06E8B0343D455A4C9864AD58A1C8224D60D5326A9E89817A`

这是原本需要手动安装的稳定升级基础。2026-12-20 晚已将试验构建 `0.12.0-poc8`（versionCode 23）发布到同一局域网更新清单，供当前测试设备继续升级；`0.11.3` 的说明保留如下。安装后：

- App 启动时自动向 PC Hub 请求 `/app/latest.json`，比较 versionCode。
- 非计费网络自动下载新 APK 到缓存并核对大小、SHA-256；手动点“检查 App 更新 / 重新检查/下载”时允许在计费网络下载。
- 下载完成后显示更新卡片，点“安装更新”调用 Android PackageInstaller。首次会打开“允许来自此来源的应用”设置，打开后返回再点一次；之后只需在系统页面点“更新”。Android 不允许普通侧载应用静默替换自己。
- 更新安装包与当前 App 使用同一个调试签名，数据、账号、离线文件保留。
- 发布方式：`pc/publish-apk.ps1 -Apk <apk> -Notes "<说明>"` → 写入 `D:\AndroidDev\music-hub\apk\latest.json` 与版本化 APK；插件的 `library-hub.json.updateDir` 指向该目录。

功能：

- 本机 MediaStore 扫描、搜索、SQLite 缓存、ExoPlayer + MediaSessionService 后台/锁屏播放。
- PC 主库配对、曲库同步、原始音频远程播放、离线下载、仅非计费 Wi-Fi 的 12 小时 WorkManager 任务。
- 收藏、上传本机歌曲到 PC；本地歌单新建、加歌、改名、移出歌曲、删除，均写回 Navidrome。
- 「在线歌单」读取 QQ 音乐、网易云已登录账号的歌单；已收录到 PC 的歌曲可本地播放，其余可打开原平台页面。
- **0.10.0 新功能**：在线歌单详情点“导入为 PC 本地歌单”。插件将歌单与 Navidrome 曲库按规范化标题 + 兼容歌手保守匹配，创建新的本地歌单；未匹配歌曲只在结果中报告，不下载平台音频、不修改原在线歌单。
- 用户名密码仍明文本地保存于应用私有 SharedPreferences，局域网 HTTP 仅适合自用网络。
- **0.10.1**：首次连接表单默认填入本机地址 `http://192.168.1.4:4533`、`admin` 和密码；这些值来自被 git 忽略的 `android/local.properties`，通过 `BuildConfig.DEFAULT_PC_*` 在构建时封装进 APK，仓库源码不保存密码。打开“PC 主库”页后直接点“连接并同步”即可。
- **0.11.x**：新增局域网应用内更新，含更新清单/APK Hub 接口、哈希校验、系统 PackageInstaller 和更新卡片。

**密码封装风险**：0.10.1 APK 内含可提取的明文连接密码，只适合本人私有分发，不要上传到公开仓库或分享给他人。

## 方案 A 可行性试验：网易云手机直连（0.12.0-poc）

这是**试验构建**，不是正式更新：

APK：[dist/shiyinku-0.12.0-poc.apk](dist/shiyinku-0.12.0-poc.apk)  
SHA-256：`617DA50AF657A9D7D10690C7F1C9F11DFA34748D50FFB12A9B71141EB45381CC`

- 在「在线歌单 → 网易云歌单」中，未匹配到的网易云曲目出现「手机直连（试验）」按钮。
- APK 直接在手机请求网易云公开播放地址，交给独乐库现有 ExoPlayer 播放；不经过 PC Hub，不把音频另存为本地文件。
- 仅验证了网易云**无需登录即可完整播放的免费曲目**。接口返回仅试听片段时会提示并拒绝播放，不会当作完整歌曲。
- 模拟器实测：网易云「日曲」的「チームの地力」通过手机直连成功播放；`dumpsys media_session` 状态 `PLAYING`，位置从 18.5 秒推进到 21.6 秒；播放器服务仍是 `com.breezeshaw.musiclibrary`。
- **尚未实现**：手机端登录（当前只验证匿名免费曲）、QQ 音乐取流、正式统一队列/大歌单集成。只是单曲可行性验证，不是完整交付。
- 风险：网易云接口不是官方授权 SDK，随时可能调整/限流；会员曲不能绕过权限。不要将此试验给他人使用。

### 0.12.0-poc2：网易云二维码登录

APK：[dist/shiyinku-0.12.0-poc2.apk](dist/shiyinku-0.12.0-poc2.apk)  
SHA-256：`717F3AA8C1D310528FDE715E0E80D9F58057DB5563B37DB4FA8057C605F2675C`

- 在线歌单页新增「网易云登录」：App 直接向网易云请求 `unikey` 并本地生成二维码，无需外部二维码服务或额外扫码权限。
- 模拟器验证二维码成功渲染并显示“请打开网易云音乐 App，扫描二维码登录”；取消后登录面板消失、轮询取消，无崩溃。
- 收到登录成功回调后会把网易云返回的 Cookie 用 Android Keystore AES-GCM 加密保存在应用私有存储；之后 `NeteaseClient` 请求取流会携带该 Cookie。
- **尚未完成真实扫码及登录后会员曲权限验证**；当前匿名免费曲直连仍可用。QQ 音乐仍未接入。

### 0.12.0-poc3：QQ 音乐手机直连

APK：[dist/shiyinku-0.12.0-poc3.apk](dist/shiyinku-0.12.0-poc3.apk)  
SHA-256：`4F50A580E05663E1D22B2035D546362DE1E9328E0B7F203087959C2D0FC13587`

- 在线歌单页中，缺失本地曲的 QQ 音乐歌曲也出现「手机直连（试验）」。
- Android 直接向 QQ 公开 `vkey.GetVkeyServer` 接口请求 `purl`，把 `sip + purl` 交给同一 ExoPlayer；未登录匿名请求没有返回完整地址时会提示失败，仍可点 QQ 原页。
- 对「日曲」127 首缺歌做了匿名 vkey 探测，只有 `It’s Going Down Now` 一首返回完整播放地址（m4a）；其余没有把空 `purl` 当作成功。
- 模拟器实测点击后 `dumpsys media_session` 为 `PLAYING`，位置约 5.9s → 23.9s 推进，包名仍为 `com.breezeshaw.musiclibrary`，无播放异常。截图 `D:\AndroidDev\qq-poc.png`。
- **仍未完成**：QQ 手机扫码登录、登录后权限/会员曲、统一播放队列、大歌单、后台切歌。此构建是技术验证，不是完整可用版本；当时没有单独发布，当前更新清单已直接指向后续的 `0.12.0-poc8`。

### 0.12.0-poc4：跨平台队列验证

APK：[dist/shiyinku-0.12.0-poc4.apk](dist/shiyinku-0.12.0-poc4.apk)  
SHA-256：`3E313889DFA2F1A5270806A0D8A669CB5ED72681FD390501822930BEEE9291CF`

- 在线歌单页新增「跨平台队列试验：QQ → 网易云」按钮；后台预解析两款已确认可播的免费流，以 `ExoPlayer.setMediaItems` 放入同一个 Media3 队列。
- 模拟器实测：点击后 `queue size=2, active item id=0`，播放 QQ《It’s Going Down Now》；发送系统 `KEYCODE_MEDIA_NEXT` 后 `active item id=1`，同一包继续 `PLAYING` 网易云《チームの地力》，metadata 与队列状态一致，无 ExoPlaybackException/FATAL。截图 `D:\AndroidDev\mixed-queue.png`。
- 这只是队列底层可行性 POC：使用两首固定测试流，尚未把大歌单/全部本地曲目动态接入队列；登录后权限曲、自动尝试备用源、后台切歌仍待实现。

### 0.12.0-poc5：从在线歌单动态组装手机播放队列

APK：[dist/shiyinku-0.12.0-poc5.apk](dist/shiyinku-0.12.0-poc5.apk)  
SHA-256：`C4B41D2142D2DE68BC22949D14B2CF03E78F630F42A89F2525C4B6673EFA9DBB`

- 「手机直连（试验）」不再只播一首：从当前歌单所点歌曲开始，顺序尝试后续最多 12 首，只把取得完整流的歌曲加入同一个 Media3 队列；试听/无权限/无地址跳过，并显示成功与跳过数量。
- 模拟器实测：网易云「チームの地力」起尝试 12 首，得到 **5 首**可完整播放队列，跳过 7 首；`dumpsys media_session` 显示同一播放器 `queue size=5, active item id=0`。
- 按系统下一首后 `active item id=1`，正确跳过不可播项，开始播放《ROBOTICS;NOTES / 林ゆうき》；播放器始终是 `com.breezeshaw.musiclibrary`，无异常。截图 `D:\AndroidDev\dynamic-queue.png`。
- 仍然是匿名免费流 POC：未验证手机登录成功后的权限曲；最多向后探测 12 首；尚未与真正的大歌单/本地曲和PC主库来源合并为统一队列。

### 0.12.0-poc6：本地/PC优先的混合队列与 App 内切歌按钮

APK：[dist/shiyinku-0.12.0-poc6.apk](dist/shiyinku-0.12.0-poc6.apk)  
SHA-256：`14059ABDAF2412401814E768832E6B5485A8ADA98DD9154274D61CC37B745BEE`

- 在线歌单内的动态手机队列现在逐曲优先取 PC 主库匹配曲：已有离线文件用本地路径，否则用 Navidrome 流；没有再回退手机端 QQ/网易云解析。解析结果提示本地/PC 与手机在线数量。
- 底部正在播放栏新增「上一首」「下一首」，直接控制独乐库自己的 ExoPlayer 队列，不需要切换官方 App。
- 模拟器实测：网易云「チームの地力」起 12 首候选中，可完整播放 5 首（本地/PC 3、手机在线 2），跳过 7 首；点击 App 内「下一首」后队列 `active item id=1`，元数据为《ROBOTICS;NOTES / 林友树(林ゆうき)》，同一播放器 PLAYING，无异常。截图 `D:\AndroidDev\unified-queue.png`。
- 仍未整合真正的大歌单编辑器（尚未实现）或完整登录后的权限曲；手机本机 MediaStore 曲目也尚未纳入该在线歌单入口的优先匹配。

### 0.12.0-poc7：手机本机曲目优先加入同一队列

APK：[dist/shiyinku-0.12.0-poc7.apk](dist/shiyinku-0.12.0-poc7.apk)  
SHA-256：`EEC1078E87068363D83ECEE9DFE88B79958C2887943E056A9DF4BC3AB2E3AEBD`

- 在线歌单动态队列逐曲选择顺序更新为：**手机本机 MediaStore 命中 → PC 离/在线匹配 → 手机在线源 → 跳过**。提示会分别统计“手机本机 / PC / 手机在线”。
- 模拟器里推入并扫描一首《ROBOTICS;NOTES》FLAC 后，手机本机曲库 3 首；从网易云《チームの地力》开始同一队列可完整播放 5 首，分布为 **手机本机 1、PC 2、手机在线 2**，跳过 7 首。截图 `D:\AndroidDev\phone-local-queue.png`。
- 这仍是试验功能；大歌单持久化/编辑和真实登录后的权限曲未完成。

### 0.12.0-poc8：播放失败自动跳过

APK：[dist/shiyinku-0.12.0-poc8.apk](dist/shiyinku-0.12.0-poc8.apk)  
SHA-256：`047FCB8774E51D0ED3B003D066A814640E3FC052762D2C15412826E8A3CFFC43`

- 动态手机队列设置 `autoSkipBudget=items.size-1`；当 Media3 抛 `onPlayerError` 且队列还有下一首时，自动 `seekToNextMediaItem` 并显示“已自动跳到下一首”，避免一首在线流失效卡住队列。
- 已编译构建通过；**未做故障注入实测**（未故意破坏音频流验证自动跳转），仍需下一轮模拟器验证。
- 更新清单 `D:\AndroidDev\music-hub\apk\latest.json` 已发布 `0.12.0-poc8`（versionCode 23、文件大小 39,667,337、SHA-256 同上）。旧版 `0.11.3`/POC7 可检测到它；已安装 POC8 的会显示已是最新版本。在线歌单读取仍依赖 PC Hub，手机端直连只取代了音频播放那一步。

### 0.12.0-poc9：修正队列起始提示误报

APK：[dist/shiyinku-0.12.0-poc9.apk](dist/shiyinku-0.12.0-poc9.apk)  
SHA-256：`1B979E644A1DD69C9F4B4D300EB59BB16D2AB501F257042622262983CDEAAA64`

- 修复：点中的歌命中了手机本机或 PC 源时，首项 key 不是 `provider:id`，旧文案会误显示“没有完整流已跳过，从《同名本地版》开始”。现在按解析的首个候选身份判断；命中本地/PC 会显示“从《…》开始（使用本地/PC 源）”。
- 队列行为没有改变：`daikuluotian (clip)` 实际已通过手机本机音乐开始播放，包含在“手机本机 2、PC 2、手机在线 1”的计数里。
- 本构建为文字修正，已编译并发布到局域网更新清单（versionCode 24）。

### 0.12.0-poc10：主库/本机播放改用完整队列

APK：[dist/shiyinku-0.12.0-poc10.apk](dist/shiyinku-0.12.0-poc10.apk)  
SHA-256：`0B06022C72A7B05F2E500DB2D53D0F3AC39592D72B89A1821E2C67DCD0DE4D01`

- 修复「主库播放」只设置单曲、导致上一首/下一首无反应：现在把当前 PC 主库列表（已下载文件优先，否则 Navidrome 流）整体放入 Media3 队列，从点击曲开始。
- 手机本机曲库的播放也改成整个本机歌曲列表队列，从点击曲开始；切歌仍使用原有 ExoPlayer/MediaSession。
- 这类普通本地/PC 队列不启用在线失败的自动跳过预算。
- 本构建已编译并发布到局域网更新清单（versionCode 25），未重新做模拟器交互回归。

### 在线直连为什么有的能播、有的不能

- 当前手机直连是**匿名**请求，只接受平台返回的完整流：网易云 `freeTrialInfo` 为空才入队；QQ 必须返回非空 `purl`。
- 不满足时平台会返回 45 秒试听片段、空地址或要求登录/VIP；这些都会跳过。
- 对网易云日曲从《チームの地力》向后 12 首的实测是 5 首完整（本地/PC 3 + 在线 2）；对 QQ 日曲 127 首缺歌匿名探测只有 1 首有完整 `purl`。
- 登录后可按账号权限多播一些，但不能保证全部；目前真实扫码登录后的权限尚未验证。地域/版权限制和接口变动也会导致失败。

### 0.12.0-poc11：同屏 WebView 登录网易云

APK：[dist/shiyinku-0.12.0-poc11.apk](dist/shiyinku-0.12.0-poc11.apk)  
SHA-256：`5387DAD7F66A63B1815ED2D6D8C071712ABCD30A4004F04A7C501EA392A7057E`

- 修复“自己操作的手机不能扫自己屏幕上的二维码”：在线歌单页「网易云登录」现在打开 App 内 WebView 的网易云官方登录页，可在同一手机上用手机号/验证码或账号登录。
- 登录成功后，从 WebView 的官方站 Cookie 中检测 `MUSIC_U`，经 Android Keystore 加密保存；返回 App 自动显示已登录。保留「用另一台设备扫码登录」备用入口。
- 模拟器实测：点击后成功打开 `https://music.163.com/m/login` 对应的官网登录页，屏幕显示网易 Logo、“登录「网易云音乐」账号”、“手机号登录”和条款勾选框；WebView 未跳官方 App。**用户随后在真机实际登录并确认测试通过。**

### 0.12.0-poc12：QQ 音乐同屏登录

APK：[dist/shiyinku-0.12.0-poc12.apk](dist/shiyinku-0.12.0-poc12.apk)  
SHA-256：`A11F9AC8627BDFB85CFDD9B88C9C17D4EBD27B13A927D2F767F9C4F6982DCA0E`

- 在线歌单页新增「QQ 音乐登录」按钮：App 内 WebView 打开 QQ 音乐官网并自动唤起官方登录窗口。
- QQ 官方网页当前只提供 QQ/微信扫码与「账密登录」，没有手机号短信验证码登录。同屏操作需在登录窗口点蓝色「账密登录」，输入 QQ 号和密码、勾选协议。
- 登录成功后，从 WebView 的 QQ 官方站 Cookie 中检查 `qqmusic_key`/`qm_keyst` 和 `uin`/`qqmusic_uin`，用独立的 Android Keystore AES-GCM 存储 `QqSessionStore` 加密保存。
- 手机 QQ 取流请求会在会话存在时带 Cookie、账号 `uin`、`authst`，并切换 `comm.ct=19`；若登录票据不可用则回退匿名请求，保留原有免费曲能力。
- 模拟器实测（versionCode 27）：在线歌单页出现「QQ 音乐登录」，点击后官网登录窗口可见「账密登录」入口，无崩溃。**真实 QQ 账号登录成功、会话保存与登录后取流尚未验证。**

### 0.12.0-poc13：QQ 官网登录窗自动重试与账密表单验证

APK：[dist/shiyinku-0.12.0-poc13.apk](dist/shiyinku-0.12.0-poc13.apk)  
SHA-256：`16E2D20CB4719A71CA6EBABCE3D2A5F548C73356E7E1473BC001FD38AC8F2EE5`

- 修复 `QqWebLoginActivity` 加载页完成后的一次性 1.5 秒延时点击偶尔不命中：现在改为每 750ms 检查，直到 QQ 官方登录窗口的 iframe 出现或 30 秒后停止，避免因加载慢看不到官方登录窗。
- 模拟器（versionCode 28）实测：从在线歌单点「QQ 音乐登录」后自动打开登录窗，点击其中的「账密登录」后，官方页面显示“请输入QQ号”“请输入密码”“找回密码”、协议勾选框与登录按钮。截图 `D:\AndroidDev\qq-password-form.png`。
- **用户真机实测通过（2026-12-20）**：网页账密登录被 QQ 官方“风险环境”拦截；最终通过 QQ 官方扫码授权完成同屏登录，页面显示「QQ 音乐已登录」。随后刷新 QQ 歌单，之前跳过的 QQ 歌曲已能完整播放。登录态 Cookie 加密保存及带 `uin`/`authst` 的手机取流得到真机验证。

### 0.12.0-poc14：应用更名「独乐库」

APK：[dist/shiyinku-0.12.0-poc14.apk](dist/shiyinku-0.12.0-poc14.apk)  
SHA-256：`46150652E8AFADC71EC5044BC5746811EBC216519042CB7F772CC4F8FA6044FF`

- 用户要求的显示品牌从“拾音库”改为“独乐库”，取自“众乐乐，独乐乐，孰乐”。
- 更改了桌面/应用标签、顶部标题、权限说明、更新安装提示，以及 QQ/网易云登录页的返回文案。
- `applicationId` 与包名保持 `com.breezeshaw.musiclibrary`，签名不变，可覆盖安装并保留现有登录状态；不用重新登录 QQ/网易云。
- `aapt dump badging` 已确认 `application-label:'独乐库'`、versionCode 29、versionName `0.12.0-poc14`。APK 文件仍名为 `shiyinku-...` 只是为兼容既有产物路径，桌面显示名已是独乐库。

### 0.12.0-poc15：可保存、可增删的「大歌单」

APK：[dist/shiyinku-0.12.0-poc15.apk](dist/shiyinku-0.12.0-poc15.apk)  
SHA-256：`CCEDB805CC91898C721829BA7DB0BC5E736AF3A3BBC07D6E3B1165756E7651B3`

- PC Hub 新增独立大歌单存储和 API：多 QQ/网易云来源合并、按 `provider:id` 去重、重命名、删除、逐首增删、跨重启持久化。
- PC 管理页面：[打开方式与操作说明](docs/big-playlists.md)。旧 CMD 入口仍可在浏览器新建/合并/整理大歌单。
- PC 端 DSH 音乐面板顶栏与设置页已加入「大歌单管理」按钮；通过本机专用入口自动带令牌打开管理页，不再需要 CMD。
- Android 新增「大歌单」标签：查看列表、详情、整单播放或从某首开始播放、移除单曲；在线歌单的歌曲行新增「加入大歌单」选择弹窗。
- 手机端不提供复杂合并/排序；手机添加/删除通过 PC Hub 立即保存。
- 验证：PC API 单测通过；模拟器实际用网易云 19 首临时大歌单验证列表、移除到 18、从在线歌单加回 19、整单解析队列 9 首可播（PC 2、在线 7）并进入原 ExoPlayer。测试后临时大歌单已删除。
- 加载新 Hub 模块后曾出现 QQ 在线源超时；用户完整退出并重开 DSH 后 QQ 恢复。恢复后复核：QQ 在线歌单接口 200（5 个歌单），新大歌单接口与管理页均为 200。

### 0.12.0-poc16：跨平台同名歌曲合并为一条

APK：[dist/shiyinku-0.12.0-poc16.apk](dist/shiyinku-0.12.0-poc16.apk)  
SHA-256：`649F6ECB6A5B7D96AE8325AD71783ECD2CE1560A916B2D303E3BE96E577BDED1`

- PC Hub 新增保守的跨平台同曲合并：标题规范化后必须完全相同（不会去掉 Live/Remix/伴奏 等版本词），两首时长差 ≤5 秒；歌手兼容且时长差 ≤3 秒，或歌手兼容且专辑相同，或专辑相同且时长差 ≤2 秒。歌手名支持 `林友树` ↔ `林ゆうき` 的已知别名。同一平台不会因此规则合并。
- 合并后保留一条主记录，把另一平台来源存为 `alternates`；播放时主源失败会自动尝试备用源。管理员页面在大歌单详情新增「跨平台同名去重（保守）」按钮；以后合并/添加新歌时也自动尝试同曲合并。
- 已对用户的 371 首「大歌单白日曲」应用：**合并 92 对 → 279 首**，其中 92 首带一个另一平台备用源。合并前文件备份为 `C:\Users\BreezeShaw\.dsh\music\big-playlists.before-dedupe-20261221.json`。
- 模拟器验证：使用“失效 QQ 主源 + 可播网易云备用源”的《チームの地力》测试，队列 1 首、`PLAYING`，媒体信息显示备用源的「林ゆうき」，确认主源失败后用备用源播放。临时测试歌单已删除。
- 安全边界：只做保守的元数据判断，不保证所有重复都能合并；保留了 9 组同名但时长/歌手/专辑不符或信息不足的记录，避免把现场版、翻唱或同名不同歌误并。

### 0.12.0-poc17：大歌单离线保存、播放扫描缓存与三种播放模式

APK：[dist/shiyinku-0.12.0-poc17.apk](dist/shiyinku-0.12.0-poc17.apk)  
SHA-256：`48D413692EA726B2ED821713D72704C87BC09297C00CABA51819FDED0DB38C66`

- **整张离线保存**：大歌单详情新增「下载整张歌单 / 继续离线下载 / 暂停下载 / 更新离线歌单 / 删除离线文件」。逐首复用手机本机已有音频或 PC 主库已下载文件；PC 匹配曲尚未下载时从 Navidrome 取原始文件；在线曲取得完整音频后写入应用私有目录。歌单目录、每首来源、失败原因、可用数量都会保存，重新打开 App 仍可看到「离线可用」状态。
- **不依赖 PC/Wi-Fi**：离线副本保存在 App 私有目录（目录索引 `files/big-playlist-offline/`；音频位于 `Android/data/com.breezeshaw.musiclibrary/files/Music/big-playlist-offline/`），不写公共 Music 文件夹。已保存歌曲在播放时优先使用本地副本；无需 PC Hub/Navidrome 或网络。平台无完整播放权限的歌曲不会被下载或伪装成可用，页面会显示缺少几首及失败歌名，可稍后继续重试。
- **扫描结果只在本次启动复用**：打开歌单后首次播放才解析整张歌单并缓存；之后同一歌单的点播、整单播放、上一首/下一首直接复用，不再逐次扫描。大歌单远端/手机端内容更新会清除对应缓存；播放地址失效、用户点「重新扫描」或 App 进程关闭后也会重扫。扫描缓存只放内存，不写磁盘，重启 App 后恢复为首次扫描。
- **播放模式**：底部播放栏新增「顺序播放 / 单曲循环 / 随机播放」。顺序播放播完列表后停止；单曲循环当前曲；随机播放用 Media3 的 shuffle + repeat-all，保证随机顺序循环覆盖全部歌曲。选择会保存在本机，下次打开 App 沿用。
- **下载打断保护**：每下载成功一首就原子更新离线索引；临时文件用 `.part`，下载中的条目不会进入可播列表。暂停、异常或进程被结束时已完成的歌曲保留，可继续下载。此版本下载仍由前端 ViewModel 驱动，尚未接入前台服务/WorkManager；完全后台下载和仅 Wi-Fi 限制列入后续体验改进。
- **界面整理**：在线歌单移除开发用「跨平台队列试验」入口，去掉「手机直连（试验）」「网易云扫码登录（试验）」等试验文案；大歌单页的空状态、引导和离线说明改为面向用户的文案。
- **验证**：`PlaybackModeTest` 3 项 JUnit 通过；Android 16 模拟器安装 versionCode 32 后，使用 5 首临时大歌单完成在线下载（本机 1、在线 2，失败 2 首均记录原因）→ 飞行模式+移除 `adb reverse` → 强杀重开 App 仍显示离线包 → 从离线文件依次播放 QQ 文件的《It’s Going Down Now》和网易云备用源文件的《チームの地力》；顺序播放到列表结束会停止，单曲循环在 66 秒处重新开始，随机播放实测顺序 `0→2→1→0` 并在结束时循环。远端更新后下一次播放重新扫描；删除离线文件后目录和音频清空。临时大歌单及测试离线文件已删除，用户原「大歌单白日曲」279 首未改动。详见 [模拟器验证记录](docs/emulator-validation.md)。
- **产品复盘**：本版同时留下 [Android 体验复盘与人性化改良清单](docs/android-ux-review.md)，其中记录了下载生命周期、来源匹配和播放页三个优先项。

### 0.12.0-poc18：后台离线下载、来源绑定与正在播放页

APK：[dist/shiyinku-0.12.0-poc18.apk](dist/shiyinku-0.12.0-poc18.apk)  
大小：40,475,089 字节  
SHA-256：`e776b2eb9af90fd8c871d9671513d8a6c8591f5294bbadb5d44a2475f74efc85`

- **下载改由 WorkManager 前台任务执行**：点击下载后显示常驻通知（歌单名、x/y、当前曲目），切到桌面/其他 App 后继续下载，回到独乐库时进度和结果自动接上；完成一首就保存一次索引。新增 `FOREGROUND_SERVICE_DATA_SYNC` 与 `POST_NOTIFICATIONS`，首次下载时按需请求通知权限；通知权限被拒也不阻止下载。
- **默认只走 Wi‑Fi，流量先确认**：当前网络计费时弹出「仅 Wi‑Fi 下载（稍后自动开始）/ 本次用流量」选择；选仅 Wi‑Fi 后即使锁屏/退出页面，连接可用非计费网络后 WorkManager 会自动启动。开始前检查至少 200 MB 剩余空间、下载中保留约 100 MB 缓冲；空间不足会显示原因并保留已下歌曲。明确允许移动网络的任务不受 Android「已验证互联网」状态阻塞，由 Worker 在开始和每首歌前检查真实网络，断网时停下并提示继续。
- **全局进度**：在非「大歌单」标签页顶部出现下载进度条（等待 Wi‑Fi 时显示排队状态），点按回到大歌单；列表行也显示排队/下载状态。
- **失败原因与手动绑定**：每首未离线歌曲直接展示平台返回的原因（无完整地址、仅试听、网络失败等）。未离线歌曲（以及已绑定歌曲）出现「手动绑定 / 更换绑定」：弹窗按歌名预填搜索，列出手机本机与 PC 主库候选，可任选其一；绑定保存在 `big-playlist-bindings.json`，本地/PC 已有音频会立即计入离线，下次「继续离线下载」只处理缺失歌曲并使用绑定来源，解除绑定恢复自动匹配。播放时也优先使用手动绑定。
- **真正的「正在播放」页**：点底栏歌名区域展开；显示大占位封面、歌名/歌手、播放来源（离线文件/手机本机/PC 主库/在线）、进度条与已播/总时长、可拖动 seek、上一首/播放暂停/下一首、播放模式切换、队列高亮当前曲并可点任意曲目跳转。新增睡眠定时：15/30/60 分钟或「播完当前曲后暂停」。底部播放栏保留快捷控制，模式与睡眠定时会直接影响 Media3 队列。
- **大歌单浏览**：详情改为单一滚动列表，顶部操作区会随列表滚走，给 279 首留出更多浏览空间；新增歌名/歌手/专辑搜索与「全部 / 未离线 / 已离线」筛选，实时显示「显示 x/y 首」。大歌单列表显示离线音频总占用，详情可按歌单删除。
- **测试**：JUnit 7 项通过（播放模式 4、歌名歌手匹配 3）。Android 16 模拟器（versionCode 33）实测：通过移动网络显式同意后 WorkManager 以前台通知下载 5 首测试歌单（4 成功：手机本机 2、在线下载 2）；切到桌面后任务完成，返回 App 状态更新；将 `wukong` 手动绑定到手机本机音频后离线数 3/5→4/5，下一次扫描/播放使用绑定来源；`wukong` 失败原因直接显示并可打开绑定弹窗；搜索 `wukong` 显示 1/5 首。正在播放页实测拖动到约 74.6 秒、点队列跳到第 1 首、设置「播完当前曲」后在下一首开始处自动暂停并清掉定时。详见 [模拟器验证记录](docs/emulator-validation.md)。
- **仍未做/限制**：单任务队列（不能同时下载两个歌单）；跨歌单音频去重、按占用排序/批量清理、排序与批量选择、歌词/倍速/收藏、查看真实专辑封面、自动定位 279 首中的当前曲、换设备迁移离线音频。系统低内存杀进程后的自动重调度、真实 Wi‑Fi 切换和 200MB 空间不足分支未做专项故障注入；仅验证了切后台继续、进程重启后的状态恢复、下载完成后的离线重开播放。用户真机尚未复验。

### 0.12.0-poc19：只存歌单（不下载歌曲）与逐曲下载

APK：[dist/shiyinku-0.12.0-poc19.apk](dist/shiyinku-0.12.0-poc19.apk)  
大小：41,520,177 字节  
SHA-256：`0ead4241a191c011ff383bccc7ea86205e9be018feefc0d16070d595801f6448`

- **「只存歌单（不下载歌曲）」按钮**：在大歌单详情的主操作区下新增的快速入口。点一下只把当前大歌单的目录（歌名、歌手、平台 ID、备用源、顺序、updatedAt）写到手机本机，**不访问网络、不解析取流、不下载音频**；因此 279 首也只需保存一份索引。已有离线音频会保留，不会因为只存歌单而被删掉。保存后标题显示「歌单已存 · 离线音频待下载 / x 首」，歌单列表显示「歌单已保存 · 音频稍后下载 / 离线音频 x/y 首」。断网、飞行模式或重启 App 后仍可打开这份目录。
- **逐曲下载**：只存歌单后，每首未离线歌曲出现「下载」按钮（失败曲显示「重试」）；点击后弹出与整单相同的移动网络确认（默认仅 Wi‑Fi 排队），确认后复用现有 WorkManager 前台任务，通知栏和详情页进度显示这一首（0/1→1/1），且任务只下载该曲。成功标记「已离线」，失败保留具体原因，不会影响其他歌。原有「下载缺失歌曲 / 继续离线下载」仍可一次补齐所有缺失。
- **数据模型**：`PendingDownloadJob` 增加可选 `targetSongKeys` 并持久化到任务文件；Worker 只遍历这些目标歌曲，保留其余失败原因和已下音频。批量任务保持原行为。只存歌单走本地同步（协程 IO）快照，不创建下载任务、不需要通知权限。
- **验证**：POC19（versionCode 34）在 Android 16 模拟器上安装后：临时 5 首大歌单点「只存歌单」后索引 `audio=0 / songs=5`、无 `download-job.json`、无 Worker 启动；飞行模式强杀重开仍显示「5 首 · 歌单已存 · 离线音频待下载」。恢复网络后点曲目行「下载」，在移动网络确认后 0/1→1/1，仅该曲变为离线（1/5）；对不可播的《シグナル (English Ver.)》单曲重试，离线数不变且给出具体失败原因；随后点「继续离线下载」把剩余可播的两首补齐到 3/5。再次点「只存歌单」保留 3 首音频并提示「已有离线音频 3 首」。对用户原 279 首「大歌单白日曲」实测只存歌单：从点击到索引落盘（含 adb 轮询开销）不到 0.8 秒，索引 129,285 字节、`audio=0`，显示「279 首 · 歌单已存 · 离线音频待下载」。测试临时歌单、索引、音频已清理，原歌单仍为 279 首。
- **限制**：逐曲下载仍然一次只运行一个 WorkManager 任务；音频总量大时不会自动排队全部单曲，用户可按需一首一首点。只存歌单只存在本机，不进入 OneDrive；换设备仍需重新打开歌单并保存。CDN/平台无完整音频的失败原因与 POC18 相同。

### 0.12.0-poc20：只存歌单自动匹配本机曲库

APK：[dist/shiyinku-0.12.0-poc20.apk](dist/shiyinku-0.12.0-poc20.apk)  
大小：40,322,829 字节  
SHA-256：`6b5391f077e5f1417cbb86dbb603cd891c0b49a23a27f79769ae432416233f0e`

- **「只存歌单」现在会自动匹配本机曲库**：保存目录后，立即用 App 已扫描的「本机曲库」歌曲做纯本地匹配；命中主源或另一平台备用源时，直接把该曲标记为已离线（引用本机音频 content URI，**不复制、不下载、不联网、不消耗流量**）。若某曲已有手动绑定，手动绑定优先于自动匹配；已下离线音频继续保留。
- **页面显示本机匹配数量**：详情标题变成「N 首 · 歌单已存 · 本机匹配 X 首 · 离线音频 Y/N 首」，列表行显示「歌单已保存 · 本机匹配 X 首 · 离线音频 Y/N 首」，保存完成提示也会写明「本机曲库匹配 X 首」。仍不匹配的曲可逐首点「下载」或批量补齐。
- **实测**：POC20（versionCode 35）在 Android 16 模拟器上，先进入 5 首临时大歌单，然后开启飞行模式+关闭数据+移除 `adb reverse`，点「只存歌单」：不到 1 秒显示「5 首 · 歌单已存 · 本机匹配 1 首 · 离线音频 1/5 首」，索引 `audio=1`（`qq:204327949` → `content://media/external/audio/media/19`、origin `phone`、1,762,091 字节），没有下载任务、没有网络请求。强杀重开仍显示「本机匹配 1 首 · 离线音频 1/5 首」。
- 对用户原「大歌单白日曲」279 首实测只存歌单：本机曲库自动匹配 **2 首**（《daikuluotian （clip）》和《ROBOTICS;NOTES》），索引 119,407 字节、`audio=2` 均为 `phone`；从点击到索引落盘 320 ms（含 adb 轮询）。`wukong` 仍因大歌单条目为「未知歌手」、本机为 `Some Artist` 不自动匹配，保留手动绑定入口。测试临时歌单和离线索引已清理，Hub 仍只有用户原 279 首歌单。
- **限制**：本机匹配只看 App「本机曲库」已经扫描到的歌曲；如果之后才把新歌放进手机 Music，需要先在「本机曲库」重新扫描，再点一次「只存歌单」或「下载」触发匹配。匹配规则仍为规范化标题+兼容歌手，避免同名错配。

### 0.12.0-poc21：PC 主库连不上时自动改用手机在线源

APK：[dist/shiyinku-0.12.0-poc21.apk](dist/shiyinku-0.12.0-poc21.apk)  
大小：41,552,393 字节  
SHA-256：`f7891450351932e6b655095399d4fe113d5965d445621308019d13cbdb3f0d95`

- **修复“非 Wi‑Fi 时 PC 连不上就连续跳过”**：构建大歌单 / 在线歌单的播放队列前，先用一次 2.5 秒超时的 `ping` 判断 PC 主库是否可达。可达才把 PC 匹配曲以 Navidrome 流入队；不可达时不再把注定失败的局域网 URL 交给 Media3，而是让同一首歌直接走手机在线源（主源 + 备用源，仍只接受完整流）。已下载到手机的 PC 离线文件、手机本机匹配和已存离线音频仍优先；手动 PC 绑定在 PC 不可达时也会落到原有音频/在线源。扫描缓存记录当次是否允许 PC 流，连接状态变化后不会复用旧扫描。
- **已入队的 PC 流中途失效也先尝试同一首的在线源**：先按原顺序解析 QQ/网易云候选项，成功后用 `replaceMediaItem` 原位替换并继续播，页面提示“《…》连不上 PC 主库，已自动改用手机在线源播放。”；在线源也不可用时才沿用原来的自动跳下一首/报错逻辑。在线歌单的“手机播放”队列同样先探测 PC，再决定使用 PC 还是手机在线。
- **模拟器实测（Android 16 / versionCode 36）**：蜂窝网络、无 Wi‑Fi；把 PC 地址临时设为不可达的 `127.0.0.1`，并依靠先前“只存歌单”留下的 279 首目录打开大歌单。点“播放大歌单”后提示“PC 主库当前连不上，正在改用手机在线源扫描…”，完成后为“128 首可播（离线保存 2、手机在线 126），跳过 151 首”，没有 PC 主库计数；正在播放页显示“播放来源：QQ 音乐在线”，没有“播放失败，已自动跳到下一首”。同一条件下在线歌单的“手机播放”得到“PC 0、手机在线 4”的队列并开始播放。恢复 PC 可达后重新扫描为“离线保存 2、PC 主库 87、手机在线 40”，PC 流也正常播放。
- **中途断 PC**：先用 PC 可达状态生成 129 首队列并播放（来源显示“PC 主库”），移除 `adb reverse` 后点“下一首”：约 8 秒内仍为《白鸽之诗 Columbina's Poem》，来源变成“QQ 音乐在线”，并显示“《白鸽之诗 Columbina's Poem》连不上 PC 主库，已自动改用手机在线源播放。”。
- **测试与限制**：JUnit 8 项通过（新增 `PlaybackFallbackTest` 验证主源先于备用源、重复平台源去重）。PC 不可达时首次 279 首扫描要逐首解析手机在线流，模拟器约 50 秒（有 x/279 进度），结果只缓存在本次进程；PC 主库标签页直接点播 PC 曲目失败仍只显示错误，不转在线；真机未复测。测试后已清掉临时离线索引并恢复模拟器原 PC 地址。

### 大歌单在线备份（PC 端）

- 大歌单每次修改后，PC Hub 自动把 `big-playlists.json` 备份到本机 OneDrive 登录的 `<OneDrive>\独乐库备份`；OneDrive 客户端负责上传。
- PC 管理页「在线备份与恢复」可立即备份、查看最近备份、从云端恢复（恢复前留本地安全副本）。
- 已实测：真实 OneDrive 目录写入 279 首快照、恢复后 1 个大歌单 279 首；新增/删除测试歌单约 1.5 秒后自动更新云端快照，测试数据随后删除。
- 代码已推送：插件 `main`、Android `android-main` 均在 `caosu2016/dsh-music-panel-library-hub`。换电脑说明见 [docs/migration.md](docs/migration.md)。
- Android 签名密钥也已复制到 `<OneDrive>\独乐库备份\迁移材料\debug.keystore`；新电脑取回后放到用户目录 `.android\debug.keystore`。登录态可重新登录，音频可重新下载。

## 验证状态（2026-12-19）

已在 Android 16 x86_64 模拟器和本机真实 DSH/Navidrome 环境验证：

- 原版插件升级为源码分支后正常加载，music 工具恢复；Hub `/health` 在 **DSH 进程 PID 26380** 上监听 4534。
- 经 forked Hub 读取真实 QQ 音乐 5 个歌单、网易云 4 个歌单；歌单详情分页正常。
- 经 forked Hub 上传测试 MP3：Navidrome 3→4 首，`scanCompleted=true`；删除测试文件并重扫恢复 3 首。
- 真实 QQ「日曲」导入：220 首中匹配 1 首 `&Z`，创建 Navidrome 本地歌单“日曲 · QQ 音乐”，验证本地歌单含 `&Z`；测试歌单已删除，保留用户原有歌单 `1`。
- 在 Android 0.10.0 上通过界面点击“导入为 PC 本地歌单”复测创建成功并显示“匹配 1/220 首；未匹配 219 首…”，随后删除测试歌单。
- `node --test test/host/library-hub.test.mjs`：5 项通过（文件名校验、配置、保守匹配、认证/监听生命周期、更新清单与 APK 下载）。
- 0.9.0 的 MediaSession 后台播放、熄屏/Home、媒体键、歌单完整管理、备份恢复见 [模拟器验证记录](docs/emulator-validation.md)。
- 用户已反馈 0.7.0 在真实 Redmi 手机上经 Wi‑Fi 接入试用无问题；0.10.0 尚未在真机复核。
- 2026-12-19 23:00 DSH 实际重启后验证：新 DSH 进程 PID 8292 自动加载 fork，4534 `/health` 正常；重启后真实 QQ 5 个、网易云 4 个歌单仍可读取。Navidrome 不由 DSH 托管，重启 DSH 后已通过登录启动快捷方式重新拉起 4533（PID 10764）。
- 2026-12-20：Navidrome 主库 Web 管理界面默认语言设为 `zh-Hans`；在真实浏览器登录后检查到“专辑 / 最近加入 / 歌曲 / 歌单 / 个人 / 语言：简体中文”等中文界面，刷新后保持中文。`Theme`、`Date Format` 等上游未翻译的少数标签仍显示英文。
- 2026-12-20：构建 `0.10.1` 时校验生成的 `BuildConfig` 已包含预填的地址、用户名和密码；APK 元数据为 versionCode 11 / versionName 0.10.1。尚未在真机安装这个新构建。
- 2026-12-20：自动更新端到端模拟器实测：安装 0.11.2（versionCode 14）→ 自动发现 Hub 上的 0.11.3（versionCode 15）→ 手动按钮下载 39,011,973 字节并通过 SHA-256 → 系统 PackageInstaller 显示“Do you want to update this app?”→ 确认后已安装 versionCode 15。重启后共享登录配置仍在并同步到 PC 库（18 首）；同一构建再次检查没有更新提示。
- 自动下载受 `isActiveNetworkMetered` 约束；测试模拟器把活动网络标为计费，所以自动阶段提示连接非计费 Wi-Fi，手动按钮下载通过。

## 备份与恢复

- 备份脚本：[pc/backup-music-hub.ps1](pc/backup-music-hub.ps1)，默认输出 `D:\MusicLibraryBackups\music-hub-<时间>`，包含 Music、NavidromeData、Config、SHA-256 清单。
- 2026-12-19 的实际备份 `music-hub-20261219-174249` 未改动的副本已用独立端口恢复验证：3 首歌、歌单、收藏一致，FLAC range 返回 206。演练副本已清理。
- 插件接管后的备份 `music-hub-20261219-224330` 已验证包含 `Config/library-hub.json`（18 个文件、SHA-256 清单），Navidrome 和 DSH 插件 Hub 均已恢复响应。
- 备份的 Config 含主库密码和旧上传令牌哈希，须私密保管；`library-hub.json` 本身不含凭据。插件源码和备份目录不包含用户账号 Cookie。
- 更新包目录 `D:\AndroidDev\music-hub\apk` 保存版本化 APK 和 `latest.json`；更新接口在 4534 上要求同一认证令牌，未认证请求返回 401。

## 文档

- [架构与技术选型](docs/architecture.md)
- [双端同步语义](docs/sync-model.md)
- [换手机恢复操作](docs/phone-recovery.md)
- [Android 16 模拟器验证记录](docs/emulator-validation.md)
- [换电脑迁移（Git、OneDrive 备份、签名密钥）](docs/migration.md)
- [Android 产品体验复盘与人性化改良清单](docs/android-ux-review.md)

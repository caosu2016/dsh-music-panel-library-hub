/**
 * The "help me install mpv" prompt shown in Settings → Native HiFi.
 *
 * The plugin's own download path cannot cover every network, so the settings page offers a
 * copyable prompt: the listener pastes it into their DSH session and the agent there sorts
 * the install out (package manager, mirror, manual extraction, FOLIA_MPV_PATH).
 *
 * The prompt is deliberately generated from the manifest instead of written by hand: the
 * version, URL, size and SHA256 stay correct when the manifest is updated. Text is fixed
 * Chinese on purpose (the maintainer's call); the surrounding UI labels are localized.
 */
import { createRequire } from 'node:module'
import { posix, win32 } from 'node:path'

const require = createRequire(import.meta.url)
const {
  ENV_OVERRIDE_KEY,
  MIN_MPV_VERSION,
  RUNTIME_DIR_SEGMENTS,
  resolveInstallTarget,
} = require('../../vendor/folia-hifi/mpvRuntime.cjs')
const manifest = require('../../vendor/folia-hifi/mpvRuntimeManifest.json')

const SOURCE_LABELS = {
  downloaded: '插件下载的运行时',
  system: '系统里安装的',
  manual: '手动指定路径的',
}

const formatBytes = (bytes) => {
  const number = Number(bytes)
  if (!Number.isFinite(number) || number <= 0) return '未知'
  return number.toLocaleString('en-US') + ' 字节（' + (number / 1048576).toFixed(1) + ' MB）'
}

const describeStatus = (status) => {
  if (!status || typeof status !== 'object') return '未知（插件还没完成检测）'
  if (status.available === true) {
    return '已检测到 mpv ' + String(status.version || '') + '（' + (SOURCE_LABELS[status.source] || String(status.source || '未知来源')) + '），路径 ' + String(status.path || '')
  }
  if (status.download && status.download.installing === true) {
    return '插件正在自动下载。如果它一直不动，先回设置页点「取消安装」，再按下面的步骤手动装。'
  }
  if (status.errorCode) return '未找到可用的 mpv（错误码 ' + String(status.errorCode) + '）'
  return '未找到可用的 mpv'
}

const commonLocationHint = (platform) => {
  if (platform === 'win32') {
    return 'scoop（%USERPROFILE%\\scoop\\shims\\mpv.exe）、chocolatey（C:\\ProgramData\\chocolatey\\bin\\mpv.exe）、C:\\Program Files\\mpv\\mpv.exe'
  }
  if (platform === 'darwin') {
    return '/opt/homebrew/bin/mpv、/usr/local/bin/mpv、/Applications/mpv.app/Contents/MacOS/mpv'
  }
  return '/usr/bin/mpv、/usr/local/bin/mpv、/snap/bin/mpv'
}

/**
 * Build the prompt. Pure: the route passes the live status and the host data directory.
 */
export function createMpvInstallHelp({
  dataDir,
  platform = process.platform,
  arch = process.arch,
  status = null,
  systemVersion = platform === 'darwin' ? process.getSystemVersion?.() : null,
  manifest: manifestOverride = manifest,
} = {}) {
  if (typeof dataDir !== 'string' || dataDir === '') throw new Error('mpv install help needs a data directory')

  // The prompt describes the machine it will be pasted into, so separators follow the
  // requested platform rather than the host this generator happens to run on.
  const pathModule = platform === 'win32' ? win32 : posix
  const target = resolveInstallTarget({ manifest: manifestOverride, platform, arch, systemVersion })
  const build = target ? target.build : null
  const version = target ? target.version : manifestOverride.recommended
  const runtimeRoot = pathModule.join(dataDir, ...RUNTIME_DIR_SEGMENTS)
  const runtimeDir = pathModule.join(runtimeRoot, String(version))
  const executable = build && typeof build.executable === 'string'
    ? build.executable
    : (platform === 'win32' ? 'mpv.exe' : 'mpv')
  const executablePath = pathModule.join(runtimeDir, ...executable.split('/'))
  const mirrors = Array.isArray(manifestOverride.mirrors) ? manifestOverride.mirrors.filter((item) => typeof item === 'string') : []

  const lines = [
    '我在用 DSH 音乐插件（dsh-music-panel）的「原生 HiFi」。插件需要本机能运行的 mpv，但它自带的下载在我这台机器上没有装成功。请帮我在这台机器上装好 mpv，并让插件能检测到。',
    '',
    '## 验收标准',
    '- 插件只认能执行 `mpv --version`、并且版本号 ≥ ' + MIN_MPV_VERSION + ' 的 mpv（当前清单推荐 ' + String(manifestOverride.recommended || version) + '）。',
    '- 装好后我回到「设置 → 播放控制 → 原生 HiFi → mpv 运行时」，应该看到「mpv <版本> · 已安装」。',
    '',
    '## 这台机器',
    '- 平台 / 架构：' + platform + '-' + arch,
    '- 插件数据目录：' + dataDir,
    '- 插件优先使用的运行时目录：' + runtimeDir,
    '  （可执行文件应放在：' + executablePath + '）',
  ]

  if (build) {
    lines.push(
      '- 官方下载：' + String(build.url),
      '  - 大小：' + formatBytes(build.bytes),
      '  - SHA256：' + String(build.sha256),
      '  - 归档格式：' + String(build.archive) + (build.tarball ? '（zip 里还有一个 ' + String(build.tarball) + '）' : ''),
    )
  } else {
    lines.push('- 官方清单里没有 ' + platform + '-' + arch + ' 的预编译包。请用系统包管理器安装，或从 https://mpv.io/installation/ 找对应平台的构建。')
  }

  if (mirrors.length > 0 && build) {
    lines.push('- 可用镜像（把 {url} 换成官方下载地址）：')
    for (const template of mirrors) lines.push('  - ' + String(template).replace('{url}', String(build.url)))
  }

  lines.push(
    '- 当前检测状态：' + describeStatus(status),
    '',
    '## 插件会按这个顺序找 mpv',
    '1. 环境变量 ' + ENV_OVERRIDE_KEY + ' 指向的可执行文件',
    '2. 上面的运行时目录（按版本从新到旧，只认清单里列出的版本）',
    '3. 系统 PATH',
    '4. 常见安装位置：' + commonLocationHint(platform),
    '',
    '## 建议做法',
    '1. 先看有没有现成的：`mpv --version`（Windows 用 `where mpv`，macOS / Linux 用 `which mpv`）。如果有且版本 ≥ ' + MIN_MPV_VERSION + '，直接把路径告诉我，不用再装。',
    '2. 有包管理器就先用它：Windows 可以试 `winget install mpv`、`scoop install mpv`、`choco install mpv`；macOS 用 `brew install mpv`；Linux 用发行版的包管理器。',
    '3. 包管理器不可用、或网络受限时再手动下载：优先官方地址，下不动就换上面的镜像。下载后先核对大小与 SHA256，再解压。',
    '4. 交给插件管理：把可执行文件放到 ' + executablePath + '（目录名必须是版本号 ' + String(version) + '）。',
    '   macOS 的构建解压出来是 mpv.app，可执行文件在 mpv.app/Contents/MacOS/mpv，记得 `chmod +x`。',
    '5. 不想动插件的目录：把 mpv 放在任意固定路径，设置用户环境变量 ' + ENV_OVERRIDE_KEY + '=<这个可执行文件的绝对路径>，然后重启 DSH 即可。',
    '6. 最后用 `<路径> --version` 验证能跑，把路径和版本号告诉我。',
    '',
    '## 注意',
    '- 不要改插件代码，也不要动我的音乐库、缓存和设置里的其他项。',
    '- 需要管理员权限、或要做安装 mpv 之外的系统改动时先问我。',
    '- 下载失败或命令报错时把错误原样贴出来，我们一起换方案；不要静默重试很久。',
  )

  return {
    prompt: lines.join('\n'),
    platform,
    arch,
    version: version === null ? null : String(version),
    minVersion: MIN_MPV_VERSION,
    runtimeDir,
    executablePath,
    envKey: ENV_OVERRIDE_KEY,
    downloadUrl: build ? String(build.url) : null,
    bytes: build ? Number(build.bytes) : null,
    sha256: build ? String(build.sha256) : null,
    mirrors,
  }
}

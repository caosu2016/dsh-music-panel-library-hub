/**
 * The `/music/*` HTTP surface.
 *
 *   GET  /music/config             effective settings + resolved DSH home
 *   POST /music/config             validate and persist roots/depth/extensions
 *   GET  /music/library?refresh=1  scan the configured roots
 *   GET  /music/stream?path=...    range-capable audio stream
 *   GET  /music/cover?path=...     embedded front cover (404 when absent)
 *   GET  /music/lyrics?path=...    sidecar .lrc as timed lines
 *   GET  /music/playlists          user playlists
 *   POST /music/play               record one playback for a track
 *   GET  /music/state              last playback state (resume)
 *   POST /music/state              persist last playback state
 *   POST /music/playback           add actually-listened seconds
 *   POST /music/position           remember one track's resume point
 *   GET  /music/stats?range=...    aggregated play time / plays (all|week|month)
 *   GET  /music/eq/presets?q=...   AutoEQ device presets (search + source filter)
 *
 * Every path parameter is re-resolved against the configured roots, so a
 * crafted `?path=` can never read outside the folders the user granted.
 *
 * @module dsh-music-panel/routes
 */

import { spawn } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { copyFile, mkdir, readdir, readFile, realpath, rename, rm, stat, unlink, writeFile } from 'node:fs/promises'
import { basename, dirname, extname, isAbsolute, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { SUPPORTED_EXTENSIONS, extensionOf, mimeOf } from '../stores/config.js'
import { LYRIC_EXPORT_EXT, lyricExportName, lyricFormatOrderOf, lyricPreferredOf, lyricPriorityOf } from '../app/lyrics-view.js'
import { handleAudioFocusRoutes } from './routes/audio-focus.js'
import { handleControlRoutes } from './routes/control.js'
import { handleEqPresetRoutes } from './routes/eq-presets.js'
import { handleOnlineSearchRoutes } from './routes/online-search.js'
import { fail, isLoopback, isSameOrigin, queryOf, readJson, sendJson } from './http.js'
import { isAllowedCoverUrl } from './url-safety.js'
import { readLyricsFor, lyricFormatHintForName } from '../services/lyrics/lyrics.js'
import { describeLocalSources, needsAutoMatch, resolveLocalLyrics } from '../services/lyrics/local-lyrics.js'
import { createLocalLyricMatcher } from '../services/lyrics/local-match.js'
import { backupLyrics, serializeLrc, shiftLrc, writeEmbeddedLyrics } from '../services/lyrics/lyrics-write.js'
import { readCover } from '../services/media/meta.js'
import { readTags, writeTags } from '../services/media/tags.js'
import { readReplayGain } from '../services/media/replaygain.js'
import { searchOnline } from '../services/online-metadata.js'
import { fetchLyricById, searchLyricCandidates } from '../services/lyrics/lyrics-search.js'
import { takeControls } from '../services/playback/control.js'
import { createTrash } from '../services/media/trash.js'
import { clearData, clearDataCategory, inspectData, CLEARABLE_CATEGORIES } from '../services/media/plugin-data.js'
import { eqPresetRow, loadEqPresets, searchEqPresets } from '../stores/eq-presets.js'
import * as providers from '../providers/index.js'
import { createOnlineRoutes, onlineSongId } from './routes/online.js'
import { omni } from '../providers/sources/index.js'
import { createLyricMatchService } from '../services/lyrics/lyrics-match-service.js'
import { createMpvInstallHelp } from '../services/hifi/install-help.js'
import { handleAssetRoutes } from './routes/assets.js'
import { handleHifiRoutes } from './routes/hifi.js'
import { handleConfigRoutes } from './routes/config.js'
import { handleMediaRoutes } from './routes/media.js'
import { handleLyricsRoutes } from './routes/lyrics.js'
import { handleDebugRoutes } from './routes/debug.js'
import { handleDataRoutes } from './routes/data.js'
import { handlePlaylistsRoutes } from './routes/playlists.js'

export { onlineSongId }

/** Route prefix owned by this plugin. */
export const PREFIX = '/music'
const PLUGIN_ROOT = dirname(dirname(fileURLToPath(import.meta.url)))

/** `relative()` handles case-insensitive drives poorly on Windows; normalize. */
function isInside(root, target) {
  const rel = relative(root.toLowerCase(), target.toLowerCase())
  if (rel === '') return true
  return !rel.startsWith('..') && !isAbsolute(rel)
}

/**
 * Turn an untrusted `?path=` into a real file inside one of the roots.
 *
 * @param {string | null} raw
 * @param {readonly string[]} roots
 * @returns {Promise<string | null>}
 */
export async function resolveTrack(raw, roots) {
  if (typeof raw !== 'string' || raw === '') return null
  let real
  try {
    real = await realpath(resolve(raw))
  } catch {
    return null
  }
  if (!SUPPORTED_EXTENSIONS.includes(extensionOf(real))) return null
  const lowered = real.toLowerCase()
  for (const root of roots) {
    let realRoot
    try {
      realRoot = await realpath(resolve(root))
    } catch {
      continue
    }
    if (isInside(realRoot, lowered)) return real
  }
  return null
}

/**
 * Parse one `Range: bytes=...` header against the known size.
 *
 * @returns {null | { invalid: true } | { start: number, end: number }}
 */
export function parseRange(header, size) {
  if (typeof header !== 'string' || header === '') return null
  const match = /^bytes=(\d*)-(\d*)$/.exec(header.trim())
  if (match === null) return null
  let start = match[1] === '' ? null : Number(match[1])
  let end = match[2] === '' ? null : Number(match[2])
  if (start === null && end === null) return null
  if (start === null) {
    start = Math.max(size - end, 0)
    end = size - 1
  } else if (end === null) {
    end = size - 1
  }
  if (!Number.isFinite(start) || !Number.isFinite(end) || start > end || start >= size) {
    return { invalid: true }
  }
  return { start, end: Math.min(end, size - 1) }
}

function pipeFile(stream, req, res) {
  stream.on('error', () => {
    if (!res.writableEnded) {
      try {
        res.destroy()
      } catch {
        // Already gone.
      }
    }
  })
  req.on('close', () => {
    if (!stream.destroyed) stream.destroy()
  })
  stream.pipe(res)
}

async function sendStream(req, res, file) {
  const info = await stat(file)
  const size = info.size
  const common = {
    'content-type': mimeOf(file),
    'accept-ranges': 'bytes',
    'cache-control': 'private, max-age=0, must-revalidate',
  }
  if (size === 0) {
    res.writeHead(200, { ...common, 'content-length': 0 })
    res.end()
    return
  }

  if (req.method === 'HEAD') {
    res.writeHead(200, { ...common, 'content-length': size })
    res.end()
    return
  }

  const range = parseRange(req.headers.range, size)
  if (range !== null && range.invalid === true) {
    res.writeHead(416, { ...common, 'content-range': `bytes */${size}` })
    res.end()
    return
  }
  if (range === null) {
    res.writeHead(200, { ...common, 'content-length': size })
    pipeFile(createReadStream(file), req, res)
    return
  }
  // Chromium treats a first 206 that carries the entire body as an unseekable
  // stream; a range covering the whole file is answered with 200 instead.
  if (range.start === 0 && range.end === size - 1) {
    res.writeHead(200, { ...common, 'content-length': size })
    pipeFile(createReadStream(file), req, res)
    return
  }
  res.writeHead(206, {
    ...common,
    'content-length': range.end - range.start + 1,
    'content-range': `bytes ${range.start}-${range.end}/${size}`,
  })
  pipeFile(createReadStream(file, { start: range.start, end: range.end }), req, res)
}

async function sendCover(res, file) {
  const info = await stat(file)
  const cover = await readCover(file, info.mtimeMs)
  if (cover === null) {
    res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' })
    res.end('no cover')
    return
  }
  res.writeHead(200, {
    'content-type': cover.mime,
    'content-length': cover.data.length,
    'cache-control': 'private, max-age=86400, immutable',
    etag: `"${info.size.toString(16)}-${Math.round(info.mtimeMs).toString(16)}"`,
  })
  res.end(cover.data)
}

/**
 * Validate user-provided roots before persisting them: every entry must exist
 * and be a directory. Missing entries are reported, not silently dropped.
 *
 * @param {unknown[]} list
 */
async function validateRoots(list) {
  const good = []
  const bad = []
  for (const raw of list) {
    if (typeof raw !== 'string' || raw.trim() === '') continue
    const abs = resolve(raw.trim())
    try {
      const info = await stat(abs)
      if (info.isDirectory()) good.push(abs)
      else bad.push(abs)
    } catch {
      bad.push(abs)
    }
  }
  return { good, bad }
}

/**
 * @param {{
 *   settings: { read: () => Promise<any>, write: (patch: any) => Promise<any>, home: string, file: string },
 *   library: { scan: (options?: { refresh?: boolean }) => Promise<any> },
 *   playlists: {
 *     list: () => Promise<any[]>,
 *     create: (name?: string) => Promise<any | null>,
 *     update: (id: string, patch: { name?: string, add?: string[], remove?: string[] }) => Promise<any | null>,
 *     remove: (id: string) => Promise<boolean>,
 *   },
 *   stats: { recordPlay: (path: string) => Promise<{ plays: number }> },
 *   favorites: { list: () => Promise<Array<{path:string,addedAt:number}>>, toggle: (path: string) => Promise<{ favorite: boolean, favorites: Array<object> }> },
 *   playback: { read: () => Promise<object | null>, write: (state: unknown) => Promise<object | null> },
 * }} deps
 */
const debugReports = []

export function createRoutes({
  settings,
  library,
  playlists,
  stats,
  playback,
  favorites,
  providerStore,
  accountStore,
  accountReads,
  mediaCache,
  kugouSessions,
  resetData,
  lyricState,
  lyricOmni,
  audioFocus,
  cacheDirFor,
  watcher,
  getLibraryRevision,
  updateChecker,
  hifi,
  hifiInstaller,
  hifiSession,
  diag,
  diagnostics,
}) {
  /** '' in settings means the plugin's own data directory. */
  const settingsDir = typeof settings.dir === 'string' && settings.dir !== '' ? settings.dir : ''
  const defaultCacheDir = settingsDir === '' ? '' : join(settingsDir, 'cache')
  const cacheDirOf = typeof cacheDirFor === 'function'
    ? cacheDirFor
    : (config) => (config !== null && typeof config === 'object' && typeof config.cacheDir === 'string' && config.cacheDir !== ''
      ? config.cacheDir
      : defaultCacheDir)
  const libraryRevisionOf = typeof getLibraryRevision === 'function' ? getLibraryRevision : () => 0
  // 导出文件名与查询参数的解释在 app/lyrics-view.js（纯函数，可单测）。
  // The per-song lyric record (choice, matched lyric, instrumental mark). Routes stay
  // usable without one — a test or an older wiring simply never remembers anything.
  const lyricRecords = lyricState === undefined || lyricState === null
    ? {
        get: async () => null,
        readPayload: async () => null,
        writePayload: async () => null,
        patch: async () => null,
      }
    : lyricState
  const localLyricMatcher = createLocalLyricMatcher({
    lyricState: lyricRecords,
    omni: lyricOmni ?? omni,
    providerStore,
  })

  /** The resolved lyric plus the flags the player's source switcher needs. */
  async function localLyricPayload(file, options = {}) {
    const priority = options.priority === 'online' ? 'online' : 'local'
    const state = await lyricRecords.get(file)
    const resolved = await resolveLocalLyrics(file, {
      lyricState: lyricRecords,
      priority,
      formatOrder: options.formatOrder,
    })
    const autoMatch = needsAutoMatch({
      state,
      hasSidecar: resolved.available.sidecar,
      hasEmbedded: resolved.available.embedded,
      priority,
    })
    const offsetMs = stats !== undefined ? (await stats.get(file))?.lyricOffsetMs ?? 0 : 0
    return {
      ok: true,
      lines: resolved.lines,
      timed: resolved.timed,
      source: resolved.source,
      file: resolved.file,
      offsetMs,
      // Folia's raw shape for the client's own parser: the very text the source holds
      // (LRC / enhanced LRC / TTML / VTT / QRC / YRC / KRC / .fia), plus a format hint
      // for the formats that cannot be detected from the text alone.
      raw: resolved.raw ?? '',
      translation: resolved.translation ?? '',
      formatHint: resolved.formatHint ?? '',
      pureMusic: resolved.pureMusic === true,
      matched: resolved.matched ?? null,
      explicitSource: state?.source ?? null,
      markedPureMusic: state?.markedPureMusic === true,
      noAutoMatch: state?.noAutoMatch === true,
      needsAutoMatch: autoMatch,
    }
  }

  const trash = createTrash({
    dir: join(settings.dir || settings.home || '.', 'trash'),
    getRoots: async () => (await settings.read()).roots,
  })
  const vipCache = new Map()
  const profileCache = new Map()
  function invalidateProviderCaches(provider) {
    profileCache.delete(provider)
    vipCache.delete(provider)
  }
  /**
   * The account ids the ported sources do not carry: KuGou still answers through its
   * facade delegation (its session lives in the ported source's own store) and Navidrome
   * is a credentials row rather than a Folia source.
   *
   * NetEase / QQ / Bodian / Qishui read their own account through the registry, which is
   * the same path every other online call takes.
   */
  const FACADE_ACCOUNT_IDS = new Set(['kugou', 'kugouLite', 'navidrome'])

  async function accountProfile(provider) {
    if (!FACADE_ACCOUNT_IDS.has(provider)) return await omni.profile(provider)
    const cookie = providerStore === undefined ? '' : await providerStore.cookie(provider)
    const session = providerStore === undefined ? {} : await providerStore.session(provider)
    return await providers.providerProfile(provider, cookie, session)
  }

  async function accountVipInfo(provider) {
    if (!FACADE_ACCOUNT_IDS.has(provider)) return await omni.vipInfo(provider)
    const cookie = providerStore === undefined ? '' : await providerStore.cookie(provider)
    const session = providerStore === undefined ? {} : await providerStore.session(provider)
    return await providers.providerVipInfo(provider, cookie, session)
  }

  async function profileState(provider) {
    const cached = profileCache.get(provider)
    if (cached && Date.now() - cached.at < 5 * 60 * 1000) return cached.profile
    let profile = null
    try {
      profile = await accountProfile(provider)
    } catch (error) {
      if (kugouSessions !== undefined) await kugouSessions.markExpiredFromError(provider, error)
      profile = null
    }
    profileCache.set(provider, { at: Date.now(), profile })
    return profile
  }
  async function vipInfoState(provider) {
    const cached = vipCache.get(provider)
    if (cached && Date.now() - cached.at < 5 * 60 * 1000) return cached
    let info = { vip: null, expiresAt: '' }
    try {
      info = await accountVipInfo(provider)
    } catch (error) {
      if (kugouSessions !== undefined) await kugouSessions.markExpiredFromError(provider, error)
      info = { vip: null, expiresAt: '' }
    }
    const row = { at: Date.now(), vip: info.vip, expiresAt: info.expiresAt || '' }
    vipCache.set(provider, row)
    return row
  }
  async function vipState(provider) {
    return (await vipInfoState(provider)).vip
  }
  const online = createOnlineRoutes({
    settings,
    diag,
    providerStore,
    accountStore,
    accountReads,
    mediaCache,
    kugouSessions,
    lyricState: lyricRecords,
    profileState,
    vipInfoState,
    vipState,
    invalidateProviderCaches,
  })
  // The "匹配歌词" window: candidates scored exactly like the automatic pick.
  const lyricMatch = createLyricMatchService({ omni, providerStore })
  return async function handle(req, res) {
    try {
      if (!isLoopback(req)) return fail(res, 403, 'NOT_LOOPBACK', '仅允许本机访问（远程访问已禁用音乐面板）')
      if (!isSameOrigin(req)) return fail(res, 403, 'BAD_ORIGIN', '跨站请求被拒绝')

      const url = new URL(req.url ?? '/', 'http://localhost')
      const pathname = url.pathname.startsWith(PREFIX) ? url.pathname.slice(PREFIX.length) || '/' : url.pathname
      const method = (req.method ?? 'GET').toUpperCase()
      const params = queryOf(req)

      // 模型工具的控制队列（面板取走后执行）。
      if (await handleControlRoutes({ takeControls }, req, res, { pathname, method })) return

      // 音频焦点：Windows 麦克风暂停 + 给别的插件用的 ducking。
      if (await handleAudioFocusRoutes({ audioFocus }, req, res, { pathname, method })) return

      // AutoEQ 设备预设（只读库）。
      if (await handleEqPresetRoutes({ loadEqPresets, searchEqPresets, eqPresetRow }, req, res, { pathname, method, params })) return

      if (await handleAssetRoutes(req, res, { pathname, method })) return

      // ── online providers (NetEase / QQ / KuGou) ─────────────────────────

      // The whole /online/* surface lives in ./routes/online.js.
      if (pathname.startsWith('/online/')) {
        await online(req, res, { url, pathname, method, params })
        return
      }

      if (await handleHifiRoutes({ hifi, hifiInstaller, hifiSession, settings, resolveTrack }, req, res, { pathname, method, params })) return

      if (await handleConfigRoutes({ settings, updateChecker, cacheDirOf, defaultCacheDir, mediaCache, watcher, validateRoots }, req, res, { pathname, method, params })) return

      if (await handleMediaRoutes({ settings, library, libraryRevisionOf, resolveTrack, sendStream, sendCover }, req, res, { pathname, method, params })) return

      // Online lyric lookup (NetEase), then save the chosen LRC next to the track.
      if (await handleLyricsRoutes({ settings, resolveTrack, stats, lyricRecords, localLyricMatcher, lyricPriorityOf, lyricFormatOrderOf, lyricPreferredOf, localLyricPayload, online }, req, res, { pathname, method, params })) return

      if (await handleDebugRoutes({ debugReports, diag, diagnostics }, req, res, { pathname, method, params })) return
      if (await handleDataRoutes({ settings, resolveTrack, playlists, stats, playback, favorites, mediaCache, resetData, lyricState, cacheDirOf, LYRIC_EXPORT_EXT, lyricExportName, lyricRecords, lyricPriorityOf, lyricFormatOrderOf, trash, online, lyricMatch }, req, res, { pathname, method, params })) return
      if (await handleOnlineSearchRoutes({ searchOnline }, req, res, { pathname, method })) return

      if (await handlePlaylistsRoutes({ settings, resolveTrack, playlists, stats, playback, online }, req, res, { pathname, method, params })) return

      return fail(res, 404, 'NO_ROUTE', `未知接口：${method} ${pathname}`)
    } catch (error) {
      // 被静默吞掉的 500 正是「点了没反应」的来源：失败现场在这里落一行，别只回给前端。
      diag?.child?.('Music:Http')?.error('unhandled', error, { method: req.method ?? '', url: String(req.url ?? '') })
      // A request that raced the app quitting may already have a destroyed socket; a
      // failed 500 write must not turn into an unhandled rejection that stops the Host.
      try {
        return fail(res, 500, 'INTERNAL', String(error?.message ?? error))
      } catch {
        try {
          res.destroy()
        } catch {
          // The socket is gone already.
        }
        return
      }
    }
  }
}



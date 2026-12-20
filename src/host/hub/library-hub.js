/**
 * Library Hub inside dsh-music-panel.
 *
 * The phone already speaks Navidrome/Subsonic for its local library. This
 * module adds the two PC-side operations Subsonic cannot provide by itself:
 *   - authenticated audio upload into Navidrome's Inbox + rescan;
 *   - read the music panel's own signed-in QQ/NetEase playlists and match
 *     them against local Navidrome tracks to create a local playlist.
 *
 * It is started and stopped with the Cordis plugin and shares the provider
 * store already maintained by the music panel. It is not a separate service.
 *
 * @module dsh-music-panel/library-hub
 */

import http from 'node:http'
import crypto from 'node:crypto'
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'
import { Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { requestJson } from '../providers/navidrome/auth.js'
import { createBigPlaylists } from './big-playlists.js'
import { createBigPlaylistCloudSync } from './big-playlist-cloud.js'

export const HUB_CONFIG_FILE = 'library-hub.json'
const TOKEN_SUFFIX = 'breeze-upload-v1'
const AUDIO_EXTENSIONS = new Set(['.mp3', '.flac', '.m4a', '.aac', '.wav', '.ogg', '.opus', '.ape', '.wma', '.dsf'])
const PROVIDERS = new Set(['qq', 'netease'])
const PROVIDER_LABEL = { qq: 'QQ 音乐', netease: '网易云音乐' }
const DEFAULT_MAX_BYTES = 500 * 1024 * 1024

function sha256Hex(value) {
  return crypto.createHash('sha256').update(String(value), 'utf8').digest('hex')
}

function sendJson(response, status, body) {
  if (response.headersSent) return
  const data = Buffer.from(JSON.stringify(body), 'utf8')
  response.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': data.length,
    'cache-control': 'no-store',
  })
  response.end(data)
}

function cleanText(value, max = 500) {
  return String(value ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max)
}

/** Keep provider failures useful without echoing cookie/token-like values to the phone. */
function safeError(value) {
  return cleanText(value || 'Library Hub 请求失败', 500)
    .replace(/MUSIC_[A-Z_]+=[^;,\s]+/gi, 'MUSIC_TOKEN=[redacted]')
    .replace(/(cookie|token|uin|skey|p_skey|qm_keyst|qqmusic_key)=([^&\s;,]+)/gi, '$1=[redacted]')
    .replace(/[0-9a-f]{64,}/gi, '[redacted]')
}

function withTimeout(promise, label, timeoutMs = 20_000) {
  let timer
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(`等待${label}响应超时；如登录状态过期，请在 DSH 音乐面板的在线设置中重新登录`)), timeoutMs)
  })
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer))
}

async function readHubJson(request, limit = 1024 * 1024) {
  const chunks = []
  let total = 0
  for await (const chunk of request) {
    total += chunk.length
    if (total > limit) {
      const error = new Error('请求体过大')
      error.statusCode = 413
      throw error
    }
    chunks.push(chunk)
  }
  if (total === 0) return {}
  try {
    const value = JSON.parse(Buffer.concat(chunks).toString('utf8'))
    if (value === null || typeof value !== 'object' || Array.isArray(value)) throw new Error('not object')
    return value
  } catch {
    const error = new Error('请求体不是合法 JSON')
    error.statusCode = 400
    throw error
  }
}

function sourceList(value) {
  if (!Array.isArray(value)) return []
  const seen = new Set()
  const out = []
  for (const raw of value.slice(0, 30)) {
    const provider = String(raw?.provider || '').toLowerCase()
    const id = cleanText(raw?.id, 200)
    if (!PROVIDERS.has(provider) || !id) continue
    const key = provider + ':' + id
    if (seen.has(key)) continue
    seen.add(key)
    out.push({ provider, id })
  }
  return out
}

/**
 * @param {unknown} raw
 */
export function normalizeHubConfig(raw) {
  const value = raw !== null && typeof raw === 'object' && !Array.isArray(raw) ? raw : {}
  const port = Number(value.port)
  const maxBytes = Number(value.maxBytes)
  return {
    enabled: value.enabled === true,
    host: typeof value.host === 'string' && value.host.trim() !== '' ? value.host.trim() : '0.0.0.0',
    port: Number.isInteger(port) && port >= 0 && port <= 65535 ? port : 4534,
    inbox: typeof value.inbox === 'string' ? value.inbox.trim() : '',
    updateDir: typeof value.updateDir === 'string' ? value.updateDir.trim() : '',
    maxBytes: Number.isFinite(maxBytes) && maxBytes > 0 ? Math.trunc(maxBytes) : DEFAULT_MAX_BYTES,
  }
}

export function safeAudioName(input) {
  let name = String(input || '').replace(/\\/g, '/')
  name = name.slice(name.lastIndexOf('/') + 1)
  name = name.replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').replace(/[. ]+$/g, '').trim()
  if (!name || name === '.' || name === '..') name = 'upload.bin'
  const extension = path.extname(name).toLowerCase()
  if (!AUDIO_EXTENSIONS.has(extension)) return null
  const stem = path.basename(name, path.extname(name)).slice(0, 160) || 'audio'
  return stem + extension
}

function normalizedMatch(value) {
  return String(value ?? '').normalize('NFKC').toLocaleLowerCase().replace(/[\s\p{P}\p{S}]+/gu, '')
}

function artistMatches(localArtist, onlineArtist) {
  const local = normalizedMatch(localArtist)
  if (!local) return false
  const whole = normalizedMatch(onlineArtist)
  if (whole && (local === whole || local.includes(whole) || whole.includes(local))) return true
  return String(onlineArtist ?? '')
    .split(/[&/,;、]+/)
    .map(normalizedMatch)
    .filter((token) => token.length >= 2)
    .some((token) => local.includes(token) || token.includes(local))
}

/**
 * Conservative local matching: exact normalised title + compatible artist.
 * Never guesses a remix/live version from a similar title, and never downloads
 * audio from an online platform.
 */
export function matchLocalSongs(onlineSongs, localSongs) {
  const matched = []
  const unmatched = []
  const used = new Set()
  for (const song of onlineSongs) {
    const title = normalizedMatch(song.title)
    const local = title === ''
      ? null
      : localSongs.find((candidate) => normalizedMatch(candidate.title) === title && artistMatches(candidate.artist, song.artist))
    if (local) {
      matched.push({ online: song, local })
      used.add(local.id)
    } else {
      unmatched.push(song)
    }
  }
  return { matched, unmatched, uniqueLocalIds: [...used] }
}

function normalizeOnlineSong(provider, song) {
  const rawId = cleanText(song?.id, 120)
  if (!rawId) return null
  let externalUrl = ''
  if (provider === 'qq') {
    const mid = cleanText(song?.data?.songMid, 100) || rawId
    externalUrl = 'https://y.qq.com/n/ryqq/songDetail/' + encodeURIComponent(mid)
  } else if (provider === 'netease') {
    externalUrl = 'https://music.163.com/#/song?id=' + encodeURIComponent(rawId)
  }
  return {
    provider,
    id: rawId,
    title: cleanText(song?.title, 250) || '未命名歌曲',
    artist: cleanText(song?.artist, 250) || '未知歌手',
    album: cleanText(song?.album, 250),
    durationMs: Math.max(0, Number(song?.durationMs) || (Number(song?.durationSec) || 0) * 1000),
    coverUrl: cleanText(song?.coverUrl, 500),
    externalUrl,
  }
}

async function readLocalSongs(config) {
  const result = []
  const pageSize = 500
  for (let offset = 0; offset < 20_000; offset += pageSize) {
    const body = await requestJson(config, 'search3.view', {
      query: '',
      songCount: String(pageSize),
      songOffset: String(offset),
      albumCount: '0',
      artistCount: '0',
    })
    const rows = body?.searchResult3?.song
    const page = Array.isArray(rows) ? rows : []
    for (const row of page) {
      const id = String(row?.id ?? '')
      if (!id) continue
      result.push({
        id,
        title: String(row?.title ?? ''),
        artist: String(row?.artist ?? row?.displayArtist ?? ''),
        album: String(row?.album ?? ''),
      })
    }
    if (page.length < pageSize) break
  }
  return result
}

async function createLocalPlaylist(config, name, songIds) {
  const created = await requestJson(config, 'createPlaylist.view', { name })
  const playlistId = String(created?.playlist?.id ?? '')
  if (!playlistId) throw new Error('Navidrome 创建歌单后没有返回 id')
  try {
    for (const songId of songIds) {
      await requestJson(config, 'updatePlaylist.view', { playlistId, songIdToAdd: songId })
    }
  } catch (error) {
    try { await requestJson(config, 'deletePlaylist.view', { id: playlistId }) } catch {}
    throw error
  }
  return playlistId
}

/**
 * Create the in-plugin server. `start()` reads `<dataDir>/library-hub.json`; an
 * explicitly disabled/missing config means no socket is opened.
 *
 * @param {{
 *   dir: string,
 *   providerStore: { session(provider: string): Promise<object>, cookie(provider: string): Promise<string> },
 *   omni: object,
 *   log?: { info: Function, warn: Function, error: Function },
 *   configPath?: string,
 *   config?: object,
 * }} options
 */
export function createLibraryHub(options) {
  const { dir, providerStore, omni, log } = options
  const configPath = options.configPath || path.join(dir, HUB_CONFIG_FILE)
  let config = normalizeHubConfig(options.config || {})
  let server = null
  let closed = false
  const bigPlaylists = createBigPlaylists({ dir })
  const bigPlaylistCloud = createBigPlaylistCloudSync({ dir })
  let cloudBackupTimer = null
  let cloudBackupChain = Promise.resolve()

  function runBigPlaylistCloudBackup() {
    const job = cloudBackupChain.then(() => bigPlaylistCloud.backup())
    cloudBackupChain = job.catch(() => {})
    return job
  }

  function scheduleBigPlaylistCloudBackup() {
    if (cloudBackupTimer) clearTimeout(cloudBackupTimer)
    cloudBackupTimer = setTimeout(() => {
      cloudBackupTimer = null
      void runBigPlaylistCloudBackup()
        .then((result) => log?.info?.('大歌单已备份到 OneDrive', { bytes: result.fileBytes, backupAt: result.backupAt }))
        .catch((error) => log?.warn?.('大歌单在线备份失败', { error: String(error?.message || error) }))
    }, 1500)
    cloudBackupTimer.unref?.()
  }

  function getNavidromeSession() {
    return providerStore.session('navidrome')
  }

  async function authorized(request) {
    const supplied = String(request.headers['x-breeze-upload'] || '').toLowerCase()
    if (!/^[0-9a-f]{64}$/.test(supplied)) return false
    let expected = ''
    if (typeof options.tokenHash === 'string') {
      expected = options.tokenHash.toLowerCase()
    } else {
      const session = await getNavidromeSession()
      if (session?.password) expected = sha256Hex(sha256Hex(String(session.password) + TOKEN_SUFFIX))
      else if (typeof config.tokenHash === 'string') expected = String(config.tokenHash).toLowerCase()
    }
    if (!/^[0-9a-f]{64}$/.test(expected)) return false
    return crypto.timingSafeEqual(Buffer.from(sha256Hex(supplied), 'hex'), Buffer.from(expected, 'hex'))
  }

  async function adminToken() {
    if (typeof options.token === 'string' && /^[0-9a-f]{64}$/i.test(options.token)) return options.token
    const session = await getNavidromeSession()
    if (session?.password) return sha256Hex(String(session.password) + TOKEN_SUFFIX)
    return ''
  }

  function ipv(provider) {
    if (!PROVIDERS.has(provider)) throw new Error('目前只支持 QQ 音乐和网易云音乐')
  }

  async function onlineContext(provider) {
    ipv(provider)
    return { cookie: await providerStore.cookie(provider), session: await providerStore.session(provider) }
  }

  async function onlinePlaylists(provider) {
    ipv(provider)
    const context = await onlineContext(provider)
    const rows = await withTimeout(omni.myPlaylists(provider, context), PROVIDER_LABEL[provider] || provider)
    return (Array.isArray(rows) ? rows : [])
      .filter((row) => row && !String(row.id || '').startsWith('listening-rank-') && row.type !== 'listening')
      .map((row) => ({
        provider,
        id: cleanText(row.id, 120),
        name: cleanText(row.name, 250) || '未命名歌单',
        trackCount: Math.max(0, Number(row.trackCount) || 0),
        creator: cleanText(row.creator, 160),
        isOwned: row.isOwned === true,
        isLike: row.isLike === true,
      }))
      .filter((row) => row.id)
  }

  async function onlinePlaylist(provider, playlistId, optionsForRead = {}) {
    ipv(provider)
    const id = cleanText(playlistId, 200)
    if (!id) throw new Error('缺少歌单 ID')
    const context = await onlineContext(provider)
    const summaries = await onlinePlaylists(provider)
    const summary = summaries.find((row) => row.id === id)
    if (!summary) throw new Error('账号中找不到这个歌单，请刷新歌单列表后重试')
    const maxSongs = optionsForRead.maxSongs ?? 5000
    const songs = []
    let offset = 0
    let title = summary.name
    let trackCount = summary.trackCount
    let hasMore = true
    while (hasMore && songs.length < maxSongs) {
      const page = await withTimeout(
        omni.playlistSongsPage(provider, id, context, { limit: Math.min(200, maxSongs - songs.length), offset }),
        PROVIDER_LABEL[provider] || provider,
      )
      title = cleanText(page?.name, 250) || title
      trackCount = Math.max(trackCount, Number(page?.trackCount) || 0)
      const rows = Array.isArray(page?.songs) ? page.songs : []
      for (const song of rows) {
        const normalized = normalizeOnlineSong(provider, song)
        if (normalized) songs.push(normalized)
      }
      const nextOffset = Number(page?.nextOffset) || offset + rows.length
      hasMore = page?.hasMore === true && rows.length > 0 && nextOffset > offset
      offset = nextOffset
    }
    return {
      provider,
      id,
      name: title,
      trackCount: Math.max(trackCount, songs.length),
      songs,
      truncated: songs.length < trackCount,
      fetchedAt: Date.now(),
    }
  }

  async function importOnlinePlaylist(provider, playlistId, requestedName = '') {
    ipv(provider)
    const detail = await onlinePlaylist(provider, playlistId)
    const navidrome = await getNavidromeSession()
    if (!navidrome?.server || !navidrome?.username) throw new Error('请先在音乐面板的在线设置中配置 Navidrome')
    const localSongs = await readLocalSongs(navidrome)
    const match = matchLocalSongs(detail.songs, localSongs)
    if (match.uniqueLocalIds.length === 0) {
      return {
        imported: false,
        reason: 'NO_LOCAL_MATCH',
        sourceName: detail.name,
        provider,
        total: detail.songs.length,
        matchedCount: 0,
        unmatchedCount: match.unmatched.length,
        unmatched: match.unmatched.map((song) => ({ title: song.title, artist: song.artist })),
      }
    }
    const existing = await requestJson(navidrome, 'getPlaylists.view', {})
    const names = new Set((existing?.playlists?.playlist || []).map((item) => String(item?.name || '')))
    const prefix = PROVIDER_LABEL[provider] || provider
    const requested = cleanText(requestedName, 100)
    const base = (requested || `${detail.name} · ${prefix}`).slice(0, 100)
    let name = base
    for (let suffix = 2; names.has(name) && suffix < 1000; suffix += 1) {
      name = `${base} (${suffix})`.slice(0, 120)
    }
    const createdPlaylistId = await createLocalPlaylist(navidrome, name, match.uniqueLocalIds)
    return {
      imported: true,
      reason: 'CREATED',
      provider,
      sourceName: detail.name,
      playlistId: createdPlaylistId,
      playlistName: name,
      total: detail.songs.length,
      matchedCount: match.matched.length,
      unmatchedCount: match.unmatched.length,
      unmatched: match.unmatched.map((song) => ({ title: song.title, artist: song.artist })),
    }
  }

  async function mergeBigPlaylist(id, rawSources) {
    const existing = await bigPlaylists.get(id)
    if (!existing) {
      const error = new Error('没有这个大歌单')
      error.statusCode = 404
      throw error
    }
    const sources = sourceList(rawSources)
    const collected = []
    const sourceStats = []
    for (const source of sources) {
      const detail = await onlinePlaylist(source.provider, source.id)
      collected.push(...detail.songs)
      sourceStats.push({
        provider: source.provider,
        id: source.id,
        name: detail.name,
        total: detail.songs.length,
        truncated: detail.truncated,
      })
    }
    const result = await bigPlaylists.addSongs(id, collected)
    return { ...result, sources: sourceStats }
  }

  async function triggerScanAndWait(navidrome) {
    await requestJson(navidrome, 'startScan.view', {})
    for (let attempt = 0; attempt < 60; attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 500))
      const response = await requestJson(navidrome, 'ping.view', {})
      if (response.scanStatus?.scanning !== true) return true
    }
    return false
  }

  async function readUpdateManifest() {
    if (!config.updateDir) throw new Error('library-hub.json 尚未配置 updateDir')
    const updateRoot = path.resolve(config.updateDir)
    const raw = JSON.parse(await fsp.readFile(path.join(updateRoot, 'latest.json'), 'utf8'))
    const versionCode = Number(raw?.versionCode)
    const versionName = cleanText(raw?.versionName, 80)
    const sha256 = cleanText(raw?.sha256, 64).toLowerCase()
    const size = Number(raw?.size)
    const fileName = path.basename(cleanText(raw?.fileName, 200))
    if (!Number.isInteger(versionCode) || versionCode <= 0) throw new Error('更新清单缺少有效 versionCode')
    if (!versionName) throw new Error('更新清单缺少 versionName')
    if (!/^[0-9a-f]{64}$/.test(sha256)) throw new Error('更新清单缺少有效 sha256')
    if (!Number.isInteger(size) || size <= 0) throw new Error('更新清单缺少有效 size')
    if (!fileName.toLowerCase().endsWith('.apk') || fileName !== path.basename(fileName)) throw new Error('更新清单文件名无效')
    return {
      versionCode,
      versionName,
      sha256,
      size,
      fileName,
      notes: cleanText(raw?.notes, 1000),
      publishedAt: cleanText(raw?.publishedAt, 80),
      filePath: path.join(updateRoot, fileName),
    }
  }

  async function handleUpload(request, response, url) {
    const name = safeAudioName(url.searchParams.get('name'))
    if (!name) return sendJson(response, 415, { ok: false, error: 'Unsupported audio filename' })
    const declared = Number(request.headers['content-length'] || 0)
    if (declared > config.maxBytes) return sendJson(response, 413, { ok: false, error: 'File too large' })
    if (!config.inbox) throw new Error('library-hub.json 尚未配置 inbox 路径')
    await fsp.mkdir(config.inbox, { recursive: true })
    const temporary = path.join(config.inbox, `.upload-${crypto.randomUUID()}.part`)
    let bytes = 0
    let tooLarge = false
    try {
      const limiter = new Transform({
        transform(chunk, encoding, callback) {
          bytes += chunk.length
          if (bytes > config.maxBytes) {
            tooLarge = true
            callback(new Error('File too large'))
          } else {
            callback(null, chunk)
          }
        },
      })
      await pipeline(request, limiter, fs.createWriteStream(temporary, { flags: 'wx' }))
      if (tooLarge || bytes === 0) throw new Error(tooLarge ? 'File too large' : 'Empty upload')
      const finalName = `${Date.now()}-${name}`
      const finalPath = path.join(config.inbox, finalName)
      await fsp.rename(temporary, finalPath)
      const navidrome = await getNavidromeSession()
      let scanCompleted = false
      try { scanCompleted = await triggerScanAndWait(navidrome) } catch (error) { log?.warn?.('上传后触发扫描失败', { error: String(error?.message || error), finalName }) }
      return sendJson(response, 200, { ok: true, file: finalName, bytes, scanCompleted })
    } catch (error) {
      await fsp.rm(temporary, { force: true }).catch(() => {})
      if (tooLarge) return sendJson(response, 413, { ok: false, error: 'File too large' })
      return sendJson(response, 400, { ok: false, error: error instanceof Error ? error.message : 'Upload failed' })
    }
  }

  async function handle(request, response) {
    try {
      const url = new URL(request.url || '/', 'http://localhost')
      if (request.method === 'GET' && url.pathname === '/health') {
        return sendJson(response, 200, { ok: true, service: 'dsh-music-panel-library-hub' })
      }
      if (request.method === 'GET' && url.pathname === '/big-playlists/manage') {
        const page = await fsp.readFile(new URL('./big-playlist-admin.html', import.meta.url))
        response.writeHead(200, {
          'content-type': 'text/html; charset=utf-8',
          'content-length': page.length,
          'cache-control': 'no-store',
        })
        response.end(page)
        return
      }
      if (request.method === 'GET' && url.pathname === '/big-playlists/admin') {
        const remote = request.socket.remoteAddress || ''
        if (remote !== '127.0.0.1' && remote !== '::1' && remote !== '::ffff:127.0.0.1') {
          return sendJson(response, 403, { ok: false, error: '大歌单管理只能从 PC 本机打开' })
        }
        const token = await adminToken()
        if (!token) return sendJson(response, 503, { ok: false, error: '暂时无法生成管理入口，请确认 Navidrome 已连接' })
        response.writeHead(302, {
          'location': '/big-playlists/manage?token=' + token,
          'cache-control': 'no-store',
        })
        response.end()
        return
      }
      if (!(await authorized(request))) return sendJson(response, 401, { ok: false, error: 'Unauthorized' })
      if (
        request.method !== 'GET' &&
        url.pathname.startsWith('/big-playlist') &&
        !url.pathname.startsWith('/big-playlists/cloud/')
      ) {
        response.once('finish', () => {
          if (response.statusCode === 200) scheduleBigPlaylistCloudBackup()
        })
      }
      if (request.method === 'GET' && url.pathname === '/big-playlists/cloud/status') {
        return sendJson(response, 200, { ok: true, ...(await bigPlaylistCloud.status()) })
      }
      if (request.method === 'POST' && url.pathname === '/big-playlists/cloud/backup') {
        const result = await runBigPlaylistCloudBackup()
        return sendJson(response, 200, { ok: true, ...result })
      }
      if (request.method === 'POST' && url.pathname === '/big-playlists/cloud/restore') {
        const result = await bigPlaylistCloud.restore()
        bigPlaylists.invalidate()
        return sendJson(response, 200, { ok: true, ...result, playlists: await bigPlaylists.list() })
      }
      if (request.method === 'GET' && url.pathname === '/online/playlists') {
        const provider = String(url.searchParams.get('provider') || '').toLowerCase()
        return sendJson(response, 200, { ok: true, provider, playlists: await onlinePlaylists(provider) })
      }
      if (request.method === 'GET' && url.pathname === '/online/playlist') {
        const provider = String(url.searchParams.get('provider') || '').toLowerCase()
        return sendJson(response, 200, { ok: true, playlist: await onlinePlaylist(provider, String(url.searchParams.get('id') || '')) })
      }
      if (request.method === 'GET' && url.pathname === '/big-playlists') {
        return sendJson(response, 200, { ok: true, playlists: await bigPlaylists.list() })
      }
      if (request.method === 'GET' && url.pathname === '/big-playlist') {
        const playlist = await bigPlaylists.get(String(url.searchParams.get('id') || ''))
        if (!playlist) return sendJson(response, 404, { ok: false, error: '没有这个大歌单' })
        return sendJson(response, 200, { ok: true, playlist })
      }
      if (request.method === 'POST' && url.pathname === '/big-playlists') {
        const body = await readHubJson(request)
        const create = body.create !== false && !body.id
        let created
        if (create) {
          created = await bigPlaylists.create(body.name)
        } else {
          created = await bigPlaylists.get(String(body.id || ''))
          if (!created) return sendJson(response, 404, { ok: false, error: '没有这个大歌单' })
        }
        if (Array.isArray(body.sources) && body.sources.length > 0) {
          try {
            const result = await mergeBigPlaylist(created.id, body.sources)
            return sendJson(response, 200, { ok: true, ...result })
          } catch (error) {
            if (create) await bigPlaylists.remove(created.id).catch(() => {})
            throw error
          }
        }
        return sendJson(response, 200, { ok: true, playlist: created, added: 0, duplicates: 0, truncated: 0, sources: [] })
      }
      if (request.method === 'POST' && url.pathname === '/big-playlist/merge') {
        const body = await readHubJson(request)
        const result = await mergeBigPlaylist(String(body.id || ''), body.sources)
        return sendJson(response, 200, { ok: true, ...result })
      }
      if (request.method === 'POST' && url.pathname === '/big-playlist/songs/add') {
        const body = await readHubJson(request)
        const result = await bigPlaylists.addSongs(String(body.id || ''), body.songs)
        if (!result) return sendJson(response, 404, { ok: false, error: '没有这个大歌单' })
        return sendJson(response, 200, { ok: true, ...result })
      }
      if (request.method === 'POST' && url.pathname === '/big-playlist/songs/remove') {
        const body = await readHubJson(request)
        const result = await bigPlaylists.removeSongs(String(body.id || ''), body.keys)
        if (!result) return sendJson(response, 404, { ok: false, error: '没有这个大歌单' })
        return sendJson(response, 200, { ok: true, ...result })
      }
      if (request.method === 'POST' && url.pathname === '/big-playlist/dedupe') {
        const body = await readHubJson(request)
        const result = await bigPlaylists.dedupeCrossProvider(String(body.id || ''))
        if (!result) return sendJson(response, 404, { ok: false, error: '没有这个大歌单' })
        return sendJson(response, 200, { ok: true, ...result })
      }
      if (request.method === 'PATCH' && url.pathname === '/big-playlist') {
        const body = await readHubJson(request)
        const playlist = await bigPlaylists.rename(String(body.id || ''), body.name)
        if (!playlist) return sendJson(response, 404, { ok: false, error: '没有这个大歌单' })
        return sendJson(response, 200, { ok: true, playlist })
      }
      if (request.method === 'DELETE' && url.pathname === '/big-playlist') {
        const removed = await bigPlaylists.remove(String(url.searchParams.get('id') || ''))
        if (!removed) return sendJson(response, 404, { ok: false, error: '没有这个大歌单' })
        return sendJson(response, 200, { ok: true })
      }
      if (request.method === 'GET' && url.pathname === '/app/latest.json') {
        const update = await readUpdateManifest()
        delete update.filePath
        return sendJson(response, 200, { ok: true, ...update })
      }
      if (request.method === 'GET' && url.pathname === '/app/apk') {
        const update = await readUpdateManifest()
        const stat = await fsp.stat(update.filePath)
        if (stat.size !== update.size) throw new Error('更新包大小与清单不一致')
        response.writeHead(200, {
          'content-type': 'application/vnd.android.package-archive',
          'content-length': stat.size,
          'content-disposition': `attachment; filename="${update.fileName}"`,
          'cache-control': 'no-store',
        })
        await pipeline(fs.createReadStream(update.filePath), response)
        return
      }
      if (request.method === 'POST' && url.pathname === '/online/import') {
        const provider = String(url.searchParams.get('provider') || '').toLowerCase()
        return sendJson(response, 200, {
          ok: true,
          ...(await importOnlinePlaylist(provider, String(url.searchParams.get('id') || ''), url.searchParams.get('name') || '')),
        })
      }
      if (request.method === 'POST' && url.pathname === '/upload') return await handleUpload(request, response, url)
      return sendJson(response, 404, { ok: false, error: 'Not found' })
    } catch (error) {
      log?.warn?.('Hub 请求失败', { error: String(error?.message || error), path: request.url?.split('?')[0] || '' })
      return sendJson(response, Number(error?.statusCode) || 502, { ok: false, error: safeError(error?.message) })
    }
  }

  async function start() {
    if (!options.config) {
      try { config = normalizeHubConfig(JSON.parse(await fsp.readFile(configPath, 'utf8'))) }
      catch (error) {
        if (error?.code !== 'ENOENT') log?.warn?.('library-hub.json 读取失败，Hub 未启动', { error: String(error?.message || error) })
        return
      }
    }
    if (!config.enabled || closed) return
    if (!config.inbox) { log?.warn?.('library-hub.json 缺少 inbox，Hub 未启动'); return }
    await fsp.mkdir(config.inbox, { recursive: true })
    const next = http.createServer((request, response) => { void handle(request, response) })
    await new Promise((resolve, reject) => {
      next.once('error', reject)
      next.listen(config.port, config.host, resolve)
    }).catch((error) => {
      log?.warn?.('Library Hub 端口监听失败', { error: String(error?.message || error), host: config.host, port: config.port })
      return null
    }).then((value) => {
      if (value === null) { try { next.close() } catch {} return }
      server = next
      const address = server.address()
      const port = address && typeof address === 'object' ? address.port : config.port
      log?.info?.('Library Hub 已启动', { host: config.host, port, inbox: config.inbox })
    })
  }

  async function dispose() {
    closed = true
    const active = server
    server = null
    if (!active) return
    await new Promise((resolve) => {
      active.close(() => resolve())
      active.closeAllConnections?.()
    })
    log?.info?.('Library Hub 已停止')
  }

  return {
    start,
    dispose,
    handle,
    onlinePlaylists,
    onlinePlaylist,
    importOnlinePlaylist,
    mergeBigPlaylist,
    getConfig: () => ({ ...config }),
    getPort: () => server?.address() && typeof server.address() === 'object' ? server.address().port : null,
  }
}

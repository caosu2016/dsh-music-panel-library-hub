/**
 * 播放状态路由：歌单、播放状态、进度、统计与单曲播放记录。
 */
import { fail, readJson, sendJson } from '../http.js'

function ok(res, ...args) { sendJson(res, ...args); return true }
function err(res, ...args) { fail(res, ...args); return true }

export async function handlePlaylistsRoutes(ctx, req, res, route) {
  const { settings, resolveTrack, playlists, stats, playback, online } = ctx
  const { pathname, method, params } = route
    if (pathname === '/playlists' && method === 'GET') {
      return ok(res, 200, { ok: true, playlists: await playlists.list() })
    }
    if (pathname === '/playlists' && method === 'POST') {
      let body
      try {
        body = await readJson(req)
      } catch {
        return err(res, 400, 'BAD_JSON', '请求体不是合法 JSON')
      }
      const created = await playlists.create(body?.name)
      if (created === null) return err(res, 400, 'LIMIT', '播放列表数量已达上限')
      return ok(res, 200, { ok: true, playlist: created })
    }

    const playlistMatch = /^\/playlists\/([^/]+)$/.exec(pathname)
    if (playlistMatch !== null) {
      const id = decodeURIComponent(playlistMatch[1])
      if (method === 'PATCH') {
        let body
        try {
          body = await readJson(req)
        } catch {
          return err(res, 400, 'BAD_JSON', '请求体不是合法 JSON')
        }
        const updated = await playlists.update(id, body !== null && typeof body === 'object' ? body : {})
        if (updated === null) return err(res, 404, 'NOT_FOUND', '没有这个播放列表')
        return ok(res, 200, { ok: true, playlist: updated })
      }
      if (method === 'DELETE') {
        const removed = await playlists.remove(id)
        if (!removed) return err(res, 404, 'NOT_FOUND', '没有这个播放列表')
        return ok(res, 200, { ok: true })
      }
    }

    if (pathname === '/state' && method === 'GET') {
      const state = playback === undefined ? null : await playback.read()
      return ok(res, 200, { ok: true, state })
    }

    if (pathname === '/state' && method === 'POST') {
      if (playback === undefined) return err(res, 503, 'UNAVAILABLE', '播放状态持久化未启用')
      let body
      try {
        // A full 500-track queue with online metadata is larger than the
        // tiny config-body cap used by the other routes.
        body = await readJson(req, 1024 * 1024)
      } catch {
        return err(res, 400, 'BAD_JSON', '请求体不是合法 JSON')
      }
      const state = await playback.write(body)
      if (state === null) return err(res, 400, 'BAD_STATE', '播放状态格式不正确')
      return ok(res, 200, { ok: true, state })
    }

    if (pathname === '/playback' && method === 'POST') {
      if (stats === undefined) return err(res, 503, 'UNAVAILABLE', '统计未启用')
      let body
      try {
        body = await readJson(req)
      } catch {
        return err(res, 400, 'BAD_JSON', '请求体不是合法 JSON')
      }
      const config = await settings.read()
      const file = await resolveTrack(body?.path, config.roots)
      if (file === null) return err(res, 404, 'NOT_FOUND', '文件不在已配置的音乐目录内')
      const seconds = Number(body?.seconds)
      if (!Number.isFinite(seconds) || seconds <= 0) {
        return err(res, 400, 'BAD_SECONDS', 'seconds 必须是正数')
      }
      const entry = await stats.addPlayTime(file, seconds)
      if (entry === null) return err(res, 400, 'BAD_SECONDS', 'seconds 必须是正数')
      if (body?.positionSec !== undefined) {
        await stats.setPosition(file, body.positionSec)
      }
      return ok(res, 200, {
        ok: true,
        path: file,
        playSeconds: entry.playSeconds,
        plays: entry.plays,
      })
    }

    if (pathname === '/position' && method === 'GET') {
      if (stats === undefined) return ok(res, 200, { ok: true, lastPositionSec: null })
      const config = await settings.read()
      const file = await resolveTrack(params.get('path'), config.roots)
      if (file === null) return err(res, 404, 'NOT_FOUND', '文件不在已配置的音乐目录内')
      const entry = await stats.get(file)
      return ok(res, 200, { ok: true, path: file, lastPositionSec: entry === null ? null : entry.lastPositionSec })
    }

    if (pathname === '/position' && method === 'POST') {
      if (stats === undefined) return err(res, 503, 'UNAVAILABLE', '统计未启用')
      let body
      try {
        body = await readJson(req)
      } catch {
        return err(res, 400, 'BAD_JSON', '请求体不是合法 JSON')
      }
      const config = await settings.read()
      const file = await resolveTrack(body?.path, config.roots)
      if (file === null) return err(res, 404, 'NOT_FOUND', '文件不在已配置的音乐目录内')
      const entry = await stats.setPosition(file, body?.seconds)
      if (entry === null) return err(res, 400, 'BAD_POSITION', 'seconds 必须是非负数')
      return ok(res, 200, { ok: true, path: file, lastPositionSec: entry.lastPositionSec })
    }

    if (pathname === '/stats' && method === 'GET') {
      if (stats === undefined || typeof stats.summarize !== 'function') {
        return ok(res, 200, { ok: true, range: 'all', tracks: {} })
      }
      const requested = String(params.get('range') || 'all')
      const range = requested === 'week' || requested === 'month' ? requested : 'all'
      return ok(res, 200, { ok: true, range, tracks: await stats.summarize(range) })
    }

    if (pathname === '/play' && method === 'POST') {
      let body
      try {
        body = await readJson(req)
      } catch {
        return err(res, 400, 'BAD_JSON', '请求体不是合法 JSON')
      }
      const config = await settings.read()
      const file = await resolveTrack(body?.path, config.roots)
      if (file === null) return err(res, 404, 'NOT_FOUND', '文件不在已配置的音乐目录内')
      const entry = await stats.recordPlay(file)
      return ok(res, 200, { ok: true, plays: entry.plays })
    }
  return false
}

/**
 * 文件与标签：在系统文件管理器里定位、读标签、读 ReplayGain、写标签。
 *
 * 一个域一个叶，沿用既有约定——
 * handleXxxRoutes(ctx, req, res, route)，命中返回 true，用 ok/err 包装响应。
 */
import { spawn } from 'node:child_process'
import { mkdir } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fail, readJson, sendJson } from '../../http.js'
import { readTags, writeTags } from '../../../services/media/tags.js'
import { readReplayGain } from '../../../services/media/replaygain.js'

function ok(res, ...args) { sendJson(res, ...args); return true }
function err(res, ...args) { fail(res, ...args); return true }

export async function handleDataFilesRoutes(ctx, req, res, route) {
  const { settings, resolveTrack, cacheDirOf, mediaCache } = ctx
  const { pathname, method, params } = route

  if (pathname === '/reveal' && method === 'POST') {
    let body
    try {
      body = await readJson(req)
    } catch {
      return err(res, 400, 'BAD_JSON', '请求体不是合法 JSON')
    }
    const config = await settings.read()
    const file = await resolveTrack(body?.path, config.roots)
    if (file === null) return err(res, 404, 'NOT_FOUND', '文件不在已配置的音乐目录内')
    try {
      // Explorer parses its command line itself: the reliable form is
      // `/select,"C:\path\file.mp3"` with quotes hugging the comma. Node
      // would re-quote/escape that argument, so pass it verbatim.
      const opener =
        process.platform === 'win32'
          ? { name: 'explorer.exe', args: ['/select,"' + file + '"'], verbatim: true }
          : process.platform === 'darwin'
            ? { name: 'open', args: ['-R', file], verbatim: false }
            : { name: 'xdg-open', args: [dirname(file)], verbatim: false }
      const child = spawn(opener.name, opener.args, {
        detached: true,
        stdio: 'ignore',
        windowsVerbatimArguments: opener.verbatim,
      })
      // Without this listener an ENOENT would surface as an unhandled error.
      child.on('error', () => {})
      child.unref()
      return ok(res, 200, { ok: true })
    } catch (error) {
      return err(res, 500, 'REVEAL_FAILED', String(error?.message ?? error))
    }
  }

  // Open the plugin's own directory (cache or data) in the OS file manager. Only these
  // two locations are addressable: the path never comes from the request.
  if (pathname === '/reveal-dir' && method === 'POST') {
    let body
    try {
      body = await readJson(req)
    } catch {
      return err(res, 400, 'BAD_JSON', '请求体不是合法 JSON')
    }
    const kind = body?.kind === 'cache'
      ? 'cache'
      : body?.kind === 'data'
        ? 'data'
        : body?.kind === 'exports'
          ? 'exports'
          : ''
    if (kind === '') return err(res, 400, 'BAD_REQUEST', '未知的目录')
    const config = await settings.read()
    const target = kind === 'cache'
      ? cacheDirOf(config)
      : kind === 'exports'
        ? join(settings.dir, 'exports')
        : settings.dir
    if (kind === 'cache') {
      if (mediaCache !== undefined && typeof mediaCache.ensure === 'function') await mediaCache.ensure()
      else await mkdir(target, { recursive: true })
    } else if (kind === 'exports') {
      await mkdir(target, { recursive: true })
    }
    try {
      const opener =
        process.platform === 'win32'
          ? { name: 'explorer.exe', args: [target] }
          : process.platform === 'darwin'
            ? { name: 'open', args: [target] }
            : { name: 'xdg-open', args: [target] }
      const child = spawn(opener.name, opener.args, { detached: true, stdio: 'ignore' })
      child.on('error', () => {})
      child.unref()
      return ok(res, 200, { ok: true, path: target })
    } catch (error) {
      return err(res, 500, 'REVEAL_FAILED', String(error?.message ?? error))
    }
  }

  // Editable tags: read the full field set, or rewrite it in place.
  if (pathname === '/tags' && method === 'GET') {
    const config = await settings.read()
    const file = await resolveTrack(params.get('path'), config.roots)
    if (file === null) return err(res, 404, 'NOT_FOUND', '文件不在已配置的音乐目录内')
    try {
      const result = await readTags(file)
      return ok(res, 200, { ok: true, format: result.format, tags: result.tags })
    } catch (error) {
      if (error?.code === 'UNSUPPORTED_FORMAT') {
        return err(res, 400, 'UNSUPPORTED_FORMAT', String(error.message))
      }
      return err(res, 500, 'TAGS_READ_FAILED', String(error?.message ?? error))
    }
  }

  if (pathname === '/replaygain' && method === 'GET') {
    const config = await settings.read()
    const file = await resolveTrack(params.get('path'), config.roots)
    if (file === null) return err(res, 404, 'NOT_FOUND', '文件不在已配置的音乐目录内')
    const gain = await readReplayGain(file)
    return ok(res, 200, {
      ok: true,
      trackGain: gain.trackGain,
      albumGain: gain.albumGain,
      trackPeak: gain.trackPeak,
      albumPeak: gain.albumPeak,
    })
  }

  if (pathname === '/tags' && method === 'PUT') {
    let body
    try {
      body = await readJson(req)
    } catch {
      return err(res, 400, 'BAD_JSON', '请求体不是合法 JSON')
    }
    const config = await settings.read()
    const file = await resolveTrack(body?.path, config.roots)
    if (file === null) return err(res, 404, 'NOT_FOUND', '文件不在已配置的音乐目录内')
    try {
      const result = await writeTags(
        file,
        body?.tags,
        typeof body?.coverUrl === 'string' ? body.coverUrl : '',
      )
      return ok(res, 200, { ok: true, format: result.format, tags: result.tags })
    } catch (error) {
      const code = error?.code
      if (
        code === 'UNSUPPORTED_FORMAT' ||
        code === 'INVALID_TAGS' ||
        code === 'INVALID_COVER'
      ) {
        return err(res, 400, code, String(error.message))
      }
      return err(res, 500, 'TAGS_WRITE_FAILED', String(error?.message ?? error))
    }
  }

  return false
}

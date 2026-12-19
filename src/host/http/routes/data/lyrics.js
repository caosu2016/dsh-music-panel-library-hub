/**
 * 歌词来源与多源匹配窗口（候选、检索、预览）。
 *
 * 一个域一个叶，沿用既有约定——
 * handleXxxRoutes(ctx, req, res, route)，命中返回 true，用 ok/err 包装响应。
 */
import { fail, sendJson } from '../../http.js'
import { describeLocalSources, resolveLocalLyrics } from '../../../services/lyrics/local-lyrics.js'

function ok(res, ...args) { sendJson(res, ...args); return true }
function err(res, ...args) { fail(res, ...args); return true }

export async function handleDataLyricsRoutes(ctx, req, res, route) {
  const { settings, resolveTrack, stats, lyricRecords, lyricPriorityOf, lyricFormatOrderOf, lyricMatch } = ctx
  const { pathname, method, params } = route

  // Which lyric sources a file actually has, for the source switcher.
  if (pathname === '/lyrics/sources' && method === 'GET') {
    const config = await settings.read()
    const file = await resolveTrack(params.get('path'), config.roots)
    if (file === null) return err(res, 404, 'NOT_FOUND', '文件不在已配置的音乐目录内')
    const state = await lyricRecords.get(file)
    const sources = await describeLocalSources(file, state, lyricFormatOrderOf(params))
    const resolved = await resolveLocalLyrics(file, {
      lyricState: lyricRecords,
      priority: lyricPriorityOf(params),
    })
    return ok(res, 200, {
      ok: true,
      embedded: sources.embedded,
      local: sources.local,
      online: sources.online,
      active: resolved.source,
      source: state?.source ?? null,
      matchedSource: state?.matched?.source ?? null,
      pureMusic: resolved.pureMusic === true,
      markedPureMusic: state?.markedPureMusic === true,
      noAutoMatch: state?.noAutoMatch === true,
      offsetMs: stats !== undefined ? (await stats.get(file))?.lyricOffsetMs ?? 0 : 0,
    })
  }

  // Multi-source online metadata lookup (NetEase / QQ / iTunes / MusicBrainz).
  if (pathname === '/lyric-match/sources' && method === 'GET') {
    return ok(res, 200, { ok: true, sources: lyricMatch.sources() })
  }

  if (pathname === '/lyric-match/search' && method === 'GET') {
    const source = (params.get('source') || '').trim()
    const query = (params.get('q') || '').trim()
    const target = {
      title: (params.get('title') || '').trim(),
      artist: (params.get('artist') || '').trim(),
      album: (params.get('album') || '').trim(),
      durationMs: Number(params.get('duration')) > 0 ? Number(params.get('duration')) * 1000 : 0,
    }
    const result = await lyricMatch.search({ source, query, target })
    return ok(res, 200, { ok: true, ...result })
  }

  if (pathname === '/lyric-match/preview' && method === 'GET') {
    const source = (params.get('source') || '').trim()
    const id = (params.get('id') || '').trim()
    if (source === '' || id === '') return err(res, 400, 'BAD_REQUEST', '缺少 source / id')
    try {
      const preview = await lyricMatch.preview({ source, id, platform: (params.get('platform') || 'ncm') })
      return ok(res, 200, { ok: true, ...preview })
    } catch (error) {
      return err(res, 502, 'PREVIEW_FAILED', error instanceof Error ? error.message : '歌词预览失败')
    }
  }

  return false
}

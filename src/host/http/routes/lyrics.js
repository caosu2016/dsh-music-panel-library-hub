/**
 * 歌词路由：在线搜索/抓取、写回文件、匹配与校准。
 */
import { fail, readJson, sendJson } from '../http.js'
import { readLyricsFor, lyricFormatHintForName } from '../../services/lyrics/lyrics.js'
import { readTags, writeTags } from '../../services/media/tags.js'
import { backupLyrics, serializeLrc, shiftLrc, writeEmbeddedLyrics } from '../../services/lyrics/lyrics-write.js'
import { fetchLyricById, searchLyricCandidates } from '../../services/lyrics/lyrics-search.js'
import { readCover } from '../../services/media/meta.js'

function ok(res, ...args) { sendJson(res, ...args); return true }
function err(res, ...args) { fail(res, ...args); return true }

export async function handleLyricsRoutes(ctx, req, res, route) {
  const { settings, resolveTrack, stats, lyricRecords, localLyricMatcher, lyricPriorityOf, lyricFormatOrderOf, lyricPreferredOf, localLyricPayload, online } = ctx
  const { pathname, method, params } = route
    if (pathname === '/lyrics/search' && method === 'GET') {
      const query = (params.get('q') || '').trim()
      if (query === '') return err(res, 400, 'NO_QUERY', '缺少搜索词')
      try {
        const candidates = await searchLyricCandidates(query)
        return ok(res, 200, { ok: true, candidates })
      } catch (error) {
        return err(
          res,
          502,
          'SEARCH_FAILED',
          error instanceof Error ? error.message : '歌词搜索失败',
        )
      }
    }

    if (pathname === '/lyrics/fetch' && method === 'GET') {
      const id = (params.get('id') || '').trim()
      if (id === '') return err(res, 400, 'NO_ID', '缺少歌曲 id')
      try {
        const lyric = await fetchLyricById(id)
        return ok(res, 200, { ok: true, lrc: lyric.lrc, translation: lyric.translation })
      } catch (error) {
        return err(
          res,
          502,
          'LYRIC_FAILED',
          error instanceof Error ? error.message : '歌词获取失败',
        )
      }
    }

    if (pathname === '/lyrics/save' && method === 'POST') {
      let body
      try {
        body = await readJson(req)
      } catch {
        return err(res, 400, 'BAD_JSON', '请求体不是合法 JSON')
      }
      const config = await settings.read()
      const file = await resolveTrack(body?.path, config.roots)
      if (file === null) return err(res, 404, 'NOT_FOUND', '文件不在已配置的音乐目录内')
      const lrc = typeof body?.lrc === 'string' ? body.lrc : ''
      if (lrc.trim() === '') return err(res, 400, 'EMPTY', '歌词为空')
      let backup = ''
      try {
        const existing = await readLyricsFor(file)
        const raw = typeof existing?.raw === 'string' && existing.raw.trim() !== '' ? existing.raw : ''
        if (raw !== '') backup = await backupLyrics(file, raw)
      } catch {
        backup = ''
      }
      try {
        const target = await writeEmbeddedLyrics(file, lrc)
        return ok(res, 200, { ok: true, target, backup })
      } catch (error) {
        const code =
          error !== null && typeof error === 'object' && typeof error.code === 'string'
            ? error.code
            : 'WRITE_FAILED'
        return err(res, 500, code, String(error?.message ?? error))
      }
    }

    // Diagnostic reports from the client's lyric pipeline (in memory, last 40).
    // Used to see what the running browser actually received.

    if (pathname === '/lyrics' && method === 'GET') {
      const config = await settings.read()
      const file = await resolveTrack(params.get('path'), config.roots)
      if (file === null) return err(res, 404, 'NOT_FOUND', '文件不在已配置的音乐目录内')
      return ok(res, 200, await localLyricPayload(file, { priority: lyricPriorityOf(params), formatOrder: lyricFormatOrderOf(params) }))
    }

    // Folia's `matchLyrics` for one local file: ask the lyric sources, keep the record.
    // The player calls this when the resolved lyric says `needsAutoMatch`.
    if (pathname === '/lyrics/auto' && method === 'GET') {
      const config = await settings.read()
      const file = await resolveTrack(params.get('path'), config.roots)
      if (file === null) return err(res, 404, 'NOT_FOUND', '文件不在已配置的音乐目录内')
      const state = await lyricRecords.get(file)
      if (params.get('force') !== '1' && state?.noAutoMatch === true) {
        return ok(res, 200, { ok: true, matched: state?.matched ?? null, pureMusic: state?.pureMusic === true, skipped: true })
      }
      const result = await localLyricMatcher.match(file, { state, preferred: lyricPreferredOf(params) })
      return ok(res, 200, { ok: true, ...result })
    }

    // The source switcher: Folia's `lyricsSource` on the song's record.
    if (pathname === '/lyrics/choice' && method === 'POST') {
      let body
      try {
        body = await readJson(req)
      } catch {
        return err(res, 400, 'BAD_JSON', '请求体不是合法 JSON')
      }
      const config = await settings.read()
      const file = await resolveTrack(body?.path, config.roots)
      if (file === null) return err(res, 404, 'NOT_FOUND', '文件不在已配置的音乐目录内')
      const requested = body?.source === null || body?.source === undefined || body?.source === 'auto'
        ? null
        : String(body.source)
      if (requested !== null && !['local', 'embedded', 'online', 'imported'].includes(requested)) {
        return err(res, 400, 'BAD_SOURCE', '未知的歌词来源')
      }
      const state = await lyricRecords.get(file)
      // Choosing the online lyric with none on the record asks for one, the way Folia's
      // online choice resumes matching instead of showing nothing.
      if (requested === 'online' && (state === null || (state.matched === null && state.pureMusic !== true))) {
        await localLyricMatcher.match(file, { state, preferred: lyricPreferredOf(new URLSearchParams()) })
      }
      await lyricRecords.patch(file, { source: requested })
      return ok(res, 200, await localLyricPayload(file, {
        priority: lyricPriorityOf(params),
        formatOrder: lyricFormatOrderOf(params),
      }))
    }

    if (pathname === '/lyrics/pure-music' && method === 'POST') {
      let body
      try {
        body = await readJson(req)
      } catch {
        return err(res, 400, 'BAD_JSON', '请求体不是合法 JSON')
      }
      const config = await settings.read()
      const file = await resolveTrack(body?.path, config.roots)
      if (file === null) return err(res, 404, 'NOT_FOUND', '文件不在已配置的音乐目录内')
      // Folia's `setLocalSongPureMusicMark`: the mark is stored as a matched pure-music
      // verdict pinned to the online source, so neither the priority nor a stale match
      // can put lyrics back on screen. Removing it returns the song to automatic.
      if (body?.marked === true) {
        await lyricRecords.clearPayload?.(file)
        await lyricRecords.patch(file, {
          markedPureMusic: true,
          pureMusic: true,
          source: 'online',
          matched: null,
        })
      } else {
        await lyricRecords.patch(file, {
          markedPureMusic: false,
          pureMusic: false,
          source: null,
          matched: null,
        })
      }
      return ok(res, 200, await localLyricPayload(file, { priority: lyricPriorityOf(params), formatOrder: lyricFormatOrderOf(params) }))
    }

    // Folia's `applyLocalSongMatchSelection`: the manually picked result can bring the
    // lyrics, the metadata and the cover, and the listener chooses which of the three.
    // Lyrics go onto the song's record; metadata and the cover are written into the
    // file's tags (the plugin's own way of owning them).
    if (pathname === '/lyrics/match-apply' && method === 'POST') {
      let body
      try {
        body = await readJson(req)
      } catch {
        return err(res, 400, 'BAD_JSON', '请求体不是合法 JSON')
      }
      const config = await settings.read()
      // Online songs have no file to retag: the pick lands on the song's lyric record
      // (the same `online:<provider>:<id>` key the lyric route reads).
      const onlineKey =
        typeof body?.path === 'string' && body.path.startsWith('online:') ? body.path : ''
      const file = onlineKey === '' ? await resolveTrack(body?.path, config.roots) : null
      if (onlineKey === '' && file === null) {
        return err(res, 404, 'NOT_FOUND', '文件不在已配置的音乐目录内')
      }
      const applyLyrics = body?.applyLyrics !== false
      const applyMetadata = body?.applyMetadata === true
      const applyCover = body?.applyCover === true
      const noAutoMatch = body?.noAutoMatch === true
      const lrc = typeof body?.lrc === 'string' ? body.lrc : ''
      const provider = String(body?.provider ?? '')
      const songId = String(body?.id ?? '')
      const recordKey = onlineKey !== '' ? onlineKey : file
      let lyricsApplied = false
      let lyricsEmbedded = false
      let embedWarning = ''
      if (noAutoMatch) {
        await lyricRecords.patch(recordKey, { noAutoMatch: true })
      } else if (applyLyrics && lrc.trim() !== '') {
        await lyricRecords.writePayload(recordKey, { text: lrc, formatHint: '' })
        await lyricRecords.patch(recordKey, {
          matched: {
            source: provider || 'local',
            id: songId,
            title: String(body?.title ?? ''),
            artist: String(body?.artist ?? ''),
            album: String(body?.album ?? ''),
            coverUrl: String(body?.coverUrl ?? ''),
            score: Number(body?.score) || 0,
            wordLevel: body?.wordLevel === true,
            at: Date.now(),
          },
          source: 'online',
          pureMusic: false,
          markedPureMusic: false,
          imported: null,
          noAutoMatch: false,
        })
        lyricsApplied = true
      }
      if (onlineKey !== '') {
        // Nothing to write into tags for an online song.
        return ok(res, 200, {
          ok: true,
          lyricsApplied,
          lyricsEmbedded: false,
          metadataApplied: false,
          coverApplied: false,
          noAutoMatch,
        })
      }
      if (body?.embedTags === true && applyLyrics && lrc.trim() !== '') {
        const embeddedLrc = typeof body?.embeddedLrc === 'string' && body.embeddedLrc.trim() !== ''
          ? body.embeddedLrc
          : lrc
        try {
          const existing = await readLyricsFor(file)
          const raw = typeof existing?.raw === 'string' && existing.raw.trim() !== '' ? existing.raw : ''
          if (raw !== '') await backupLyrics(file, raw)
          await writeEmbeddedLyrics(file, embeddedLrc)
          // The file is now the authoritative local lyric; stop resolving to the
          // online record on the next play.
          await lyricRecords.patch(recordKey, { source: 'embedded' }).catch(() => {})
          lyricsEmbedded = true
        } catch (error) {
          embedWarning = error instanceof Error ? error.message : String(error)
        }
      }
      let metadataApplied = false
      let coverApplied = false
      let warning = embedWarning
      if (applyMetadata || applyCover) {
        try {
          // The tag writer rewrites the whole editable set, so the file's own values are
          // read first and only the chosen fields are replaced.
          const existing = await readTags(file)
          const tags = { ...existing.tags }
          if (applyMetadata) {
            if (String(body?.title ?? '') !== '') tags.title = String(body.title)
            if (String(body?.artist ?? '') !== '') tags.artist = String(body.artist)
            if (String(body?.album ?? '') !== '') tags.album = String(body.album)
          }
          const coverUrl = applyCover && typeof body?.coverUrl === 'string' ? body.coverUrl : ''
          await writeTags(file, tags, coverUrl)
          metadataApplied = applyMetadata
          coverApplied = coverUrl !== ''
        } catch (error) {
          // An unsupported container keeps the lyrics: say what was skipped.
          warning = warning === ''
            ? (error instanceof Error ? error.message : String(error))
            : warning + '；' + (error instanceof Error ? error.message : String(error))
        }
      }
      return ok(res, 200, {
        ok: true,
        lyricsApplied,
        lyricsEmbedded,
        metadataApplied,
        coverApplied,
        noAutoMatch,
        ...(warning === '' ? {} : { warning }),
      })
    }

    if (pathname === '/lyrics/no-auto-match' && method === 'POST') {
      let body
      try {
        body = await readJson(req)
      } catch {
        return err(res, 400, 'BAD_JSON', '请求体不是合法 JSON')
      }
      const config = await settings.read()
      const file = await resolveTrack(body?.path, config.roots)
      if (file === null) return err(res, 404, 'NOT_FOUND', '文件不在已配置的音乐目录内')
      await lyricRecords.patch(file, { noAutoMatch: body?.on === true })
      return ok(res, 200, await localLyricPayload(file, { priority: lyricPriorityOf(params), formatOrder: lyricFormatOrderOf(params) }))
    }

    // Imported lyrics live on the record (Folia's `localLyricsContent`), not in the file:
    // every audio format can take one, and a rescan does not lose it.
    if (pathname === '/lyrics/import' && method === 'POST') {
      let body
      try {
        body = await readJson(req)
      } catch {
        return err(res, 400, 'BAD_JSON', '请求体不是合法 JSON')
      }
      const config = await settings.read()
      const file = await resolveTrack(body?.path, config.roots)
      if (file === null) return err(res, 404, 'NOT_FOUND', '文件不在已配置的音乐目录内')
      const text = typeof body?.text === 'string' ? body.text : ''
      if (text.trim() === '') return err(res, 400, 'EMPTY', '歌词为空')
      const name = typeof body?.name === 'string' ? body.name : ''
      const payload = await lyricRecords.writePayload(file, {
        text,
        formatHint: lyricFormatHintForName(name),
      })
      if (payload === null) return err(res, 400, 'EMPTY', '歌词为空')
      await lyricRecords.patch(file, { imported: { name, at: Date.now() }, source: 'local', markedPureMusic: false })
      return ok(res, 200, await localLyricPayload(file, { priority: lyricPriorityOf(params), formatOrder: lyricFormatOrderOf(params) }))
    }

    if (pathname === '/lyrics/calibrate' && method === 'POST') {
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
      const offsetMs = Math.max(-60_000, Math.min(60_000, Math.round(Number(body?.offsetMs) || 0)))

      if (body?.write === true) {
        const lyrics = await readLyricsFor(file)
        if (lyrics.lines.length === 0) {
          // A TTML / VTT / KRC sidecar has lyrics but no LRC timeline to shift: say that
          // instead of claiming the track has none.
          return (lyrics.raw ?? '') === ''
            ? fail(res, 404, 'NO_LYRICS', '没有可写回的歌词')
            : fail(res, 400, 'UNSUPPORTED_FORMAT', '该歌词格式不能写回偏移')
        }
        const raw = typeof lyrics.raw === 'string' && lyrics.raw.trim() !== '' ? lyrics.raw : serializeLrc(lyrics.lines)
        const shifted = shiftLrc(raw, offsetMs)
        const backup = await backupLyrics(file, raw)
        try {
          const target = await writeEmbeddedLyrics(file, shifted)
          const entry = await stats.setLyricOffset(file, 0)
          return ok(res, 200, { ok: true, target, backup, offsetMs: entry.lyricOffsetMs })
        } catch (error) {
          const code = error !== null && typeof error === 'object' && typeof error.code === 'string'
            ? error.code
            : 'WRITE_FAILED'
          return err(res, 500, code, String(error?.message ?? error))
        }
      }

      const entry = await stats.setLyricOffset(file, offsetMs)
      return ok(res, 200, { ok: true, offsetMs: entry.lyricOffsetMs })
    }

  return false
}

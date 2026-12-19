/**
 * 在线歌词的解析顺序（Folia 的 `resolveOnlineLyrics`）。
 *
 * 「记录 > 导入 > 匹配 > 落盘缓存 > 平台」这五级判断连同缓存自修复是一段纯决策，
 * 所以是一个独立函数：只决定「交回哪份歌词」，响应仍由路由负责。
 *
 * 顺序不能随意调整：歌曲自己的记录永远压过平台此刻的答案——导入的歌词、手选匹配、
 * 「纯音乐」判定、上一次播放缓存的平台歌词，都是比联网更可信的来源。
 */

/**
 * @param {{
 *   lyricRecords: object,
 *   providerStore?: object,
 *   omni: object,
 *   fetchLyricSource: (source: string, id: string) => Promise<object|null>,
 *   payloadHasWords: (payload: object) => boolean,
 *   onlineLyricKey: (provider: string, id: string) => string,
 * }} deps
 * @param {{provider: string, id: string}} target
 * @returns {Promise<object>} 交给 /online/lyric 的响应体
 */
export async function resolveOnlineLyric(deps, target) {
  const { lyricRecords, providerStore, omni, fetchLyricSource, payloadHasWords, onlineLyricKey } = deps
  const { provider, id } = target
  /** 路由负责写响应；这里只回答「该交回哪份歌词」。 */
  const answer = (payload) => payload

    const lyricKey = onlineLyricKey(provider, id)
    const record = await lyricRecords.get(lyricKey)
    let payload = record === null ? null : await lyricRecords.readPayload(lyricKey)
    // A record written before the payload kept word timing can carry matched.wordLevel
    // but only line text. Re-read that same source once, the way Folia repairs an
    // override that has lost its word timeline, instead of degrading to estimated words.
    if (record !== null
      && record.matched !== null
      && record.matched.wordLevel === true
      && payload !== null
      && !payloadHasWords(payload)
      && String(record.matched.id ?? '') !== '') {
      try {
        const restored = await fetchLyricSource(record.matched.source, String(record.matched.id))
        if (restored !== null
          && Array.isArray(restored.lines)
          && restored.lines.some((line) => Array.isArray(line.words) && line.words.length > 0)) {
          await lyricRecords.writePayload(lyricKey, {
            text: restored.lrc || payload.text,
            formatHint: restored.raw?.formatHint || '',
            translation: restored.translation || '',
            romaji: restored.romaji || '',
            lines: restored.lines,
            wordLevel: true,
            raw: restored.raw ?? null,
          })
          payload = await lyricRecords.readPayload(lyricKey)
        }
      } catch {
        // The current payload is still a usable line-level fallback.
      }
    }
    function lyricAnswer(source, extra) {
      return answer(Object.assign({
        ok: true,
        lrc: payload === null ? '' : payload.text,
        translation: payload === null ? '' : payload.translation || '',
        romaji: payload === null ? '' : payload.romaji || '',
        lines: payload === null ? null : payload.lines ?? null,
        wordLevel: payload === null ? false : payload.wordLevel === true,
        raw: payload === null ? null : payload.raw ?? null,
        source,
      }, extra))
    }
    if (record !== null && record.pureMusic === true) {
      return answer({
        ok: true,
        lrc: '',
        translation: '',
        romaji: '',
        lines: null,
        wordLevel: false,
        raw: null,
        source: 'online',
        pureMusic: true,
        override: true,
      })
    }
    if (record !== null && record.source === 'imported' && payload !== null) {
      return lyricAnswer('imported', {
        // An imported file is parsed from the synthesized local document.
        raw: payload.raw ?? {
          type: 'local',
          lrcContent: payload.text,
          formatHint: payload.formatHint || '',
        },
        state: { source: record.source, importedName: record.imported?.name ?? '' },
      })
    }
    if (record !== null && record.matched !== null && payload !== null) {
      return lyricAnswer(record.matched.source, {
        override: true,
        state: { source: 'online', matched: record.matched, pureMusic: record.pureMusic === true },
      })
    }
    // Existing records written before lyric was kept can still have the payload on
    // disk. Payload presence is the cache truth: the old record.lyric flag was
    // dropped by the initial patch and would force a network refetch every play.
    if (payload !== null) {
      return lyricAnswer('online', { cached: true })
    }
    const cookie = providerStore === undefined ? '' : await providerStore.cookie(provider)
    // Same trap as search: Navidrome keeps its server + token in the
    // session, so the lyric lookup needs it or it resolves nowhere.
    const session = providerStore === undefined ? {} : await providerStore.session(provider)
    const lyric = await omni.lyric(provider, id, { cookie, session })
    // Cache the platform lyric with the song record (Folia's `lyric_<key>`). The
    // optional cross-source upgrade is a separate request, after this is on screen.
    if (lyric.lrc !== '') {
      await lyricRecords.writePayload(lyricKey, {
        text: lyric.lrc,
        formatHint: lyric.formatHint || '',
        translation: lyric.translation || '',
        romaji: lyric.romaji || '',
        lines: lyric.lines ?? null,
        wordLevel: lyric.wordLevel === true,
        raw: lyric.raw ?? null,
      })
      await lyricRecords.patch(lyricKey, { source: 'online', lyric: { v: 1, at: Date.now() } })
    }
    return answer({
      ok: true,
      lrc: lyric.lrc,
      translation: lyric.translation,
      romaji: lyric.romaji || '',
      lines: lyric.lines ?? null,
      wordLevel: lyric.wordLevel === true,
      raw: lyric.raw ?? null,
      source: provider,
    })
}

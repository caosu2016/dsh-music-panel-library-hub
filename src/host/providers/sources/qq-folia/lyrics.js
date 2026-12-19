/**
 * QQ 歌词适配层。
 *
 * Folia 的 QQ 音源把 qrcDecrypt 交回的 XML 文档直接当作歌词文本返回：
 *
 *   <?xml version="1.0" encoding="utf-8"?>
 *   <qrcinfo><lyricinfo LyricContent="[0,6740]..." /></qrcinfo>
 *
 * 解析器只认行首的 QRC/LRC 时间标签，于是整段 XML 被当作文本，解析出 0 行。
 * 这里在定义交给 bridge 之前剥掉 XML 外壳，并在 QRC 不可用时用同一首
 * GetPlayLyricInfo 的 crypt=2&qrc=0 明文 LRC 作为回退。
 *
 * 这是插件对 Folia 上游缺陷的适配，不改 folia/ 镜像。
 */

const QQ_MUSICU_URL = 'https://u.y.qq.com/cgi-bin/musicu.fcg'
const QQ_FALLBACK_TIMEOUT_MS = 30000

function decodeXmlEntities(value) {
  return String(value)
    .replace(/&#x([0-9a-f]+);/gi, (match, hex) => {
      try { return String.fromCodePoint(parseInt(hex, 16)) } catch { return match }
    })
    .replace(/&#(\d+);/g, (match, code) => {
      try { return String.fromCodePoint(Number(code)) } catch { return match }
    })
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
}

/**
 * 从 QQ 的 XML 包装里取出 LyricContent 属性；没有 XML 外壳时原样返回。
 * 翻译/罗马音也走同一个包装，所以调用方不需要区分字段。
 */
export function extractQqLyricDocument(value) {
  const text = typeof value === 'string' ? value : ''
  if (text === '') return ''
  if (text.indexOf('LyricContent') < 0 && text.indexOf('<lyricinfo') < 0) return text

  const attr = text.match(/\bLyricContent\s*=\s*(["'])([\s\S]*?)\1/i)
  if (attr !== null) {
    return decodeXmlEntities(attr[2]).replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
  }

  const body = text.match(/<lyricinfo\b[^>]*>([\s\S]*?)<\/lyricinfo>/i)
  if (body !== null) {
    return decodeXmlEntities(body[1].replace(/<[^>]+>/g, '')).replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
  }
  return text
}

function isQrcText(text) {
  return /^\s*\[\d+,\d+\]/m.test(text) && /\(\d+,\d+(?:,\d+)?\)/.test(text)
}

function isLrcText(text) {
  return /^\s*\[\d{1,3}:\d{1,2}(?:[.:]\d{1,3})?\]/m.test(text)
}

function normalizeTrack(track) {
  if (track === null || typeof track !== 'object' || typeof track.text !== 'string') return track
  const text = extractQqLyricDocument(track.text)
  if (text === '') return track
  return {
    ...track,
    text,
    format: isQrcText(text) ? 'qrc' : isLrcText(text) ? 'lrc' : track.format,
    ...(typeof track.translationText === 'string'
      ? { translationText: extractQqLyricDocument(track.translationText) }
      : {}),
    ...(typeof track.romanizationText === 'string'
      ? { romanizationText: extractQqLyricDocument(track.romanizationText) }
      : {}),
  }
}

/** 把 QQ 答复里的 main / wordByWord / 翻译 / 罗马音都从 XML 里解出来。 */
export function normalizeQqLyricsAnswer(answer) {
  if (answer === null || typeof answer !== 'object' || Array.isArray(answer)) return answer
  const next = { ...answer }
  if (next.main && typeof next.main === 'object') next.main = normalizeTrack(next.main)
  if (next.wordByWord && typeof next.wordByWord === 'object') next.wordByWord = normalizeTrack(next.wordByWord)
  if (typeof next.translationText === 'string') next.translationText = extractQqLyricDocument(next.translationText)
  if (typeof next.romanizationText === 'string') next.romanizationText = extractQqLyricDocument(next.romanizationText)
  return next
}

function hasUsableLyrics(answer) {
  if (answer === null || typeof answer !== 'object') return false
  for (const key of ['main', 'wordByWord']) {
    const text = answer[key] && typeof answer[key].text === 'string' ? answer[key].text : ''
    if (isQrcText(text) || isLrcText(text)) return true
  }
  return false
}

function base64(value) {
  return Buffer.from(String(value ?? ''), 'utf8').toString('base64')
}

/** crypt=2&qrc=0 的匿名明文 LRC 请求体；没有数字 songid / songmid 时返回 null。 */
export function qqPlainLyricRequest(song) {
  const data = song && song.data && typeof song.data === 'object' ? song.data : {}
  const id = Number(data.songId ?? (/^\d+$/.test(String(song?.id ?? '')) ? song.id : 0))
  const idText = String(song?.id ?? '')
  const mid = String(
    data.songMid
    || (song?.lyricIds && song.lyricIds.qq)
    || (/^\d+$/.test(idText) ? '' : idText),
  )
  if (!Number.isSafeInteger(id) || id <= 0 || mid === '') return null
  const album = song && song.album && typeof song.album === 'object' ? song.album : {}
  const artists = Array.isArray(song?.artists)
    ? song.artists.map((artist) => artist && typeof artist.name === 'string' ? artist.name : '').filter(Boolean).join(', ')
    : ''
  return {
    comm: {
      ct: 11,
      cv: '1003006',
      v: '1003006',
      os_ver: '15',
      phonetype: '24122RKC7C',
      rom: 'Redmi/miro/miro:15/AE3A.240806.005/OS2.0.102.0.VOMCNXM:user/release-keys',
      tmeAppID: 'qqmusiclight',
      nettype: 'NETWORK_WIFI',
      udid: '0',
      uid: '0',
    },
    request: {
      method: 'GetPlayLyricInfo',
      module: 'music.musichallSong.PlayLyricInfo',
      param: {
        albumName: base64(album.name || ''),
        crypt: 2,
        ct: 19,
        cv: 2111,
        interval: Math.max(0, Math.floor((Number(song?.durationMs) || 0) / 1000)),
        lrc_t: 0,
        qrc: 0,
        qrc_t: 0,
        roma: 1,
        roma_t: 0,
        singerName: base64(artists),
        songID: id,
        songName: base64(song?.title || ''),
        trans: 1,
        trans_t: 0,
        type: 0,
      },
    },
  }
}

/** 用注入的 fetch 发一次明文歌词请求；失败返回 null，不把网络错误抛给调用方。 */
export async function fetchQqPlainLyrics(song, fetchImpl) {
  const payload = qqPlainLyricRequest(song)
  if (payload === null) return null
  const request = typeof fetchImpl === 'function' ? fetchImpl : globalThis.fetch
  if (typeof request !== 'function') return null
  const controller = typeof AbortController === 'function' ? new AbortController() : null
  const timer = controller === null ? null : setTimeout(() => controller.abort(), QQ_FALLBACK_TIMEOUT_MS)
  try {
    const response = await request(QQ_MUSICU_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      ...(controller === null ? {} : { signal: controller.signal }),
    })
    if (!response || response.ok !== true) return null
    const body = await response.json()
    const data = body && body.request && body.request.data && typeof body.request.data === 'object'
      ? body.request.data
      : null
    if (data === null) return null
    const lyric = extractQqLyricDocument(String(data.lyric ?? ''))
    if (!isLrcText(lyric) && !isQrcText(lyric)) return null
    return {
      lrc: lyric,
      translation: extractQqLyricDocument(String(data.trans ?? '')),
      romaji: extractQqLyricDocument(String(data.roma ?? '')),
    }
  } catch {
    return null
  } finally {
    if (timer !== null) clearTimeout(timer)
  }
}

/**
 * 包一层 QQ 的 lyrics@1：先剥 XML，主请求没有可用歌词时再要明文 LRC。
 * 其余能力原样交给 bridge。
 */
export function wrapQqLyricsDefinition(definition) {
  const caps = definition && definition.capabilities
  const lyrics = caps && caps['lyrics@1']
  if (!lyrics || typeof lyrics.getLyrics !== 'function') return definition
  const original = lyrics.getLyrics
  return {
    ...definition,
    capabilities: {
      ...caps,
      'lyrics@1': {
        ...lyrics,
        async getLyrics(song) {
          let answer = null
          let primaryError = null
          try {
            answer = await original.call(lyrics, song)
          } catch (error) {
            primaryError = error
          }
          if (answer !== null && answer !== undefined) answer = normalizeQqLyricsAnswer(answer)
          if (hasUsableLyrics(answer)) return answer
          const plain = await fetchQqPlainLyrics(song)
          if (plain !== null) {
            const track = { format: 'lrc', text: plain.lrc }
            if (plain.translation !== '') track.translationText = plain.translation
            if (plain.romaji !== '') track.romanizationText = plain.romaji
            return { main: track }
          }
          if (primaryError !== null) throw primaryError
          return answer
        },
      },
    },
  }
}

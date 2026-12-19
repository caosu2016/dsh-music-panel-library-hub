/**
 * NetEase podcast/radio read model.
 *
 * NetEase exposes public podcast channels and programs through its DJ-radio endpoints. The
 * upstream Folia source has no podcast capability, so this is a plugin-side read-only adapter.
 *
 * The source host already runs the embedded NetEase API in its worker; using that local HTTP
 * service avoids loading a second copy of the API package in the main process (and keeps the
 * same device/cookie state as song playback). The package call remains a fallback for tests
 * and for a not-yet-started source.
 *
 * Episode audio is addressed through the program's mainTrackId: /online/stream with provider
 * 'netease' and id mainTrackId resolves it through the normal player path.
 */
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
let api = null

function neteaseApi() {
  if (api === null) {
    api = require('@neteasecloudmusicapienhanced/api')
  }
  return api
}

function bodyOf(result) {
  if (result && typeof result === 'object' && result.body && typeof result.body === 'object') return result.body
  return result || {}
}

function codeOk(body) {
  return body && (body.code === 200 || body.code === '200')
}

function https(url) {
  return typeof url === 'string' ? url.replace(/^http:/, 'https:') : ''
}

function channelOf(raw) {
  const channel = raw && typeof raw === 'object' ? raw : {}
  const feeType = Number(channel.radioFeeType) || 0
  return {
    id: String(channel.id || ''),
    name: String(channel.name || ''),
    cover: https(channel.picUrl || channel.intervenePicUrl || ''),
    description: String(channel.desc || channel.description || ''),
    host: String(channel.dj?.nickname || channel.dj?.brand || ''),
    category: String(channel.category || ''),
    programCount: Number(channel.programCount) || 0,
    subscriberCount: Number(channel.subCount) || 0,
    feeType,
    paid: feeType > 0,
  }
}

const PAID_ICON = 'FEE'

/**
 * 一个节目要不要先买。
 *
 * 网易云的「付费」有三种写法：整个电台付费（radio.radioFeeType）、单集付费
 * （programFeeType）、节目详情里的 FEE 角标（icon.type）。节目列表项的 icon 常是
 * null，所以列表里以费类型为准；买过的单集（buyed）不能再算门槛，否则已购节目会被
 * 界面拦住。
 */
function paymentOf(raw) {
  const program = raw && typeof raw === 'object' ? raw : {}
  const radio = program.radio && typeof program.radio === 'object' ? program.radio : {}
  const icon = program.icon && typeof program.icon === 'object' ? program.icon : {}
  // 单集购买与整台购买是两套标记，任一为真都算已购。
  const bought = program.buyed === true || program.buyedNew === true || radio.buyed === true
  const feeScoped = Number(radio.radioFeeType) > 0
    || Number(program.programFeeType) > 0
    || icon.type === PAID_ICON
  return { bought, paid: bought !== true && feeScoped }
}

function programOf(raw, channel) {
  const program = raw && typeof raw === 'object' ? raw : {}
  const song = program.mainSong && typeof program.mainSong === 'object' ? program.mainSong : {}
  const { bought, paid } = paymentOf(program)
  const durationMs = Number(program.duration) || Number(song.duration) || 0
  const radio = program.radio && typeof program.radio === 'object' ? program.radio : {}
  return {
    id: String(program.id || program.programId || ''),
    mainTrackId: String(program.mainTrackId || song.id || ''),
    title: String(song.name || program.name || ''),
    cover: https(program.coverUrl || radio.picUrl || song.album?.picUrl || program.blurCoverUrl || channel?.cover || ''),
    channelId: String(radio.id || program.radioId || channel?.id || ''),
    channelName: String(radio.name || channel?.name || ''),
    durationSec: Math.max(0, Math.round(durationMs / 1000)),
    description: (Array.isArray(program.programDesc) ? program.programDesc : [])
      .map(part => String(part?.content || ''))
      .filter(Boolean)
      .join('\n'),
    publishedAt: Number(program.publishTime || program.createTime) || 0,
    serialNum: Number(program.serialNum) || 0,
    playCount: Number(program.playCount) || 0,
    paid,
    bought,
    price: Number(radio.price) || 0,
  }
}

/**
 * The source host's local API, when it is running. This is the same server the song source
 * talks to, so it has the same device identity, proxy and cookie handling.
 */
async function localApi(path, query, cookie) {
  let mod
  try {
    mod = await import('../../providers/sources/netease-folia/index.js')
    const current = mod.neteaseFolia()
    let status = await current.call('status')
    // A cold source may still be starting; give it a short window, then fall back.
    for (let attempt = 0; attempt < 6 && status?.status === 'starting'; attempt += 1) {
      await new Promise(resolve => setTimeout(resolve, 300))
      status = await current.call('status')
    }
    if (!status || status.status !== 'running' || !status.port) return null
    const url = new URL('http://127.0.0.1:' + String(status.port) + path)
    for (const [key, value] of Object.entries(query || {})) {
      if (value !== undefined && value !== null && value !== '') url.searchParams.set(key, String(value))
    }
    if (cookie) url.searchParams.set('cookie', cookie)
    const response = await fetch(url, {
      headers: { accept: 'application/json' },
      signal: AbortSignal.timeout(15000),
    })
    const body = await response.json().catch(() => null)
    if (!response.ok || body === null) throw new Error('网易云本地播客接口 HTTP ' + response.status)
    return body
  } catch (error) {
    return null
  }
}

export async function recommendPodcasts(cookie, limit = 30) {
  const local = await localApi('/dj/recommend', {}, cookie)
  if (local && Array.isArray(local.djRadios)) {
    return local.djRadios.slice(0, Math.max(1, Math.min(60, Number(limit) || 30))).map(channelOf)
  }
  const body = bodyOf(await neteaseApi().dj_recommend({ cookie: cookie || '' }))
  if (!codeOk(body)) throw new Error('网易云播客推荐失败 (code ' + String(body.code || 'unknown') + ')')
  const list = Array.isArray(body.djRadios) ? body.djRadios : []
  return list.slice(0, Math.max(1, Math.min(60, Number(limit) || 30))).map(channelOf)
}

export async function searchPodcasts(cookie, keyword, limit = 20, offset = 0) {
  const query = String(keyword || '').trim()
  if (query === '') return { channels: [], hasMore: false, nextOffset: 0, total: 0 }
  const local = await localApi('/cloudsearch', {
    keywords: query,
    type: 1009,
    limit: Math.max(1, Math.min(30, Number(limit) || 20)),
    offset: Math.max(0, Number(offset) || 0),
  }, cookie)
  const result = local?.result && typeof local.result === 'object' ? local.result : null
  if (result) {
    const list = Array.isArray(result.djRadios) ? result.djRadios : []
    const total = Number(result.djRadiosCount) || list.length
    const nextOffset = Math.max(0, Number(offset) || 0) + list.length
    return { channels: list.map(channelOf), total, hasMore: nextOffset < total, nextOffset }
  }
  const body = bodyOf(await neteaseApi().cloudsearch({
    cookie: cookie || '',
    keywords: query,
    type: 1009,
    limit: Math.max(1, Math.min(30, Number(limit) || 20)),
    offset: Math.max(0, Number(offset) || 0),
  }))
  if (!codeOk(body)) throw new Error('网易云播客搜索失败 (code ' + String(body.code || 'unknown') + ')')
  const fallbackResult = body.result && typeof body.result === 'object' ? body.result : {}
  const list = Array.isArray(fallbackResult.djRadios) ? fallbackResult.djRadios : []
  const total = Number(fallbackResult.djRadiosCount) || list.length
  const nextOffset = Math.max(0, Number(offset) || 0) + list.length
  return { channels: list.map(channelOf), total, hasMore: nextOffset < total, nextOffset }
}

export async function channelPrograms(cookie, channelId, limit = 30, offset = 0) {
  const id = String(channelId || '').trim()
  if (id === '') return { programs: [], hasMore: false, nextOffset: 0, total: 0 }
  const local = await localApi('/dj/program', {
    rid: id,
    limit: Math.max(1, Math.min(100, Number(limit) || 30)),
    offset: Math.max(0, Number(offset) || 0),
  }, cookie)
  if (local && Array.isArray(local.programs)) {
    const list = local.programs
    const total = Number(local.count) || list.length
    const nextOffset = Math.max(0, Number(offset) || 0) + list.length
    return { programs: list.map(program => programOf(program)), total, hasMore: nextOffset < total, nextOffset }
  }
  const body = bodyOf(await neteaseApi().dj_program({
    cookie: cookie || '',
    rid: id,
    limit: Math.max(1, Math.min(100, Number(limit) || 30)),
    offset: Math.max(0, Number(offset) || 0),
  }))
  if (!codeOk(body)) throw new Error('网易云播客节目读取失败 (code ' + String(body.code || 'unknown') + ')')
  const list = Array.isArray(body.programs) ? body.programs : []
  const total = Number(body.count) || list.length
  const nextOffset = Math.max(0, Number(offset) || 0) + list.length
  return { programs: list.map(program => programOf(program)), total, hasMore: nextOffset < total, nextOffset }
}

export async function podcastProgram(cookie, programId) {
  const id = String(programId || '').trim()
  if (id === '') return null
  const local = await localApi('/dj/program/detail', { id }, cookie)
  if (local && local.program) return programOf(local.program)
  const body = bodyOf(await neteaseApi().dj_program_detail({ cookie: cookie || '', id }))
  if (!codeOk(body)) throw new Error('网易云播客节目详情失败 (code ' + String(body.code || 'unknown') + ')')
  const program = body.program && typeof body.program === 'object' ? body.program : null
  return program ? programOf(program) : null
}

// 纯映射，导出给单元测试：付费判定是这个页签最容易再次写错的一条规则。
export { channelOf, programOf }

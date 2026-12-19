/**
 * 桥的运行时状态：集合对象、账号 id、侧车回查与翻页兜底。
 *
 * 这三份可变状态收在一个工厂里：`accountId` 只能经 get/forget 读写，
 * 能力族拿到的是显式接口而不是共享闭包。
 *
 * 侧车回查（fullSongOf）依赖宿主侧的 song-registry：HTTP 路由只带得动 id，而取流/歌词/
 * 写歌单要整首歌的 data（QQ 的 songmid、波点的 freeSign、酷狗的 variant）。
 */
import { playbackSongOf } from '../song-registry.js'

export const PAGE_SIZE = 100
export const MAX_PAGES = 200

/**
 * @param {{sourceId: string}} options
 */
export function createBridgeState(options) {
  const sourceId = options.sourceId

  // 集合的完整对象（上游有些方法要它带着 data 侧车），读到就记下来。
  const collections = new Map()
  function rememberCollection(collection) {
    if (collection && typeof collection === 'object' && collection.id !== undefined) {
      collections.set(String(collection.id), collection)
    }
    return collection
  }
  function collectionOf(id) {
    return collections.get(String(id)) ?? { id: String(id), type: 'playlist', name: '', data: {} }
  }

  // 只有拿到过歌对象时才有 data 侧车（取流要它）；没有就按 id 造一个最小的。
  function foliaSongOf(song) {
    const item = song && typeof song === 'object' ? song : { id: String(song ?? '') }
    return {
      id: String(item.id ?? item.publicId ?? ''),
      title: String(item.title ?? ''),
      artists: [],
      durationMs: Number(item.durationMs) || (Number(item.durationSec) || 0) * 1000,
      ...(item.coverUrl ? { coverUrl: String(item.coverUrl) } : {}),
      ...(item.variant ? { variant: String(item.variant) } : {}),
      ...(item.lyricIds && typeof item.lyricIds === 'object' ? { lyricIds: item.lyricIds } : {}),
      data: item.data && typeof item.data === 'object' ? item.data : {},
    }
  }

  // 取流 / 歌词 / 写歌单要整首歌的侧车，而 HTTP 路由只带得动 id：按 id 找回宿主见过的
  // 侧车，找不到就维持最小形状（上游自己会拒绝）。
  function fullSongOf(song) {
    const base = foliaSongOf(song)
    if (base.id === '') return base
    const known = playbackSongOf(sourceId, base.id)
    if (known === null) return base
    const hasData = base.data !== null && typeof base.data === 'object' && Object.keys(base.data).length > 0
    return {
      ...base,
      ...(known.variant ? { variant: known.variant } : {}),
      ...(known.lyricIds ? { lyricIds: base.lyricIds ?? known.lyricIds } : {}),
      data: hasData ? base.data : (known.data ?? {}),
    }
  }

  // 账号 id：登录/读账号后记住，避免每次请求都问一次。
  let accountId = ''
  function rememberAccount(user) {
    if (user && user.id !== undefined) accountId = String(user.id)
    return user
  }
  function getAccountId() {
    return accountId
  }
  function forgetAccount() {
    accountId = ''
  }

  /** 逐页读到没有下一页为止；上游不给 nextOffset 时按本页条数推进。 */
  async function allPages(read, key = 'items') {
    const out = []
    let offset = 0
    for (let page = 0; page < MAX_PAGES; page += 1) {
      const answered = await read(PAGE_SIZE, offset)
      const items = Array.isArray(answered?.[key]) ? answered[key] : []
      out.push(...items)
      if (answered?.hasMore !== true) return { items: out, hasMore: false, total: Number(answered?.total) || out.length }
      const next = Number(answered?.nextOffset)
      offset = Number.isFinite(next) && next > offset ? next : offset + items.length
      if (items.length === 0) return { items: out, hasMore: false, total: Number(answered?.total) || out.length }
    }
    return { items: out, hasMore: true, total: out.length }
  }

  return { rememberCollection, collectionOf, foliaSongOf, fullSongOf, rememberAccount, getAccountId, forgetAccount, allPages }
}

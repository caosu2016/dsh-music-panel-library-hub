/**
 * 插件静态资源：歌词样式缩略图与 icu-folia 词典（gzip）。
 *
 * 命中时返回 true，未命中返回 false，交给后续路由。
 */
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { fail } from '../http.js'

function failAndReport(res, ...args) { fail(res, ...args); return true }

export async function handleAssetRoutes(req, res, route) {
  const pathname = route.pathname
  const method = route.method
    // Lyric style thumbnails shipped with the plugin. The ids are the
    // renderer ids, so the client asks for exactly the style it draws.
    if (pathname.startsWith('/assets/lyric-style-thumbs/') && method === 'GET') {
      const name = pathname.slice('/assets/lyric-style-thumbs/'.length)
      if (!/^[a-z]+\.webp$/.test(name)) {
        return failAndReport(res, 404, 'NOT_FOUND', '资源不存在')
      }
      try {
        const file = await readFile(fileURLToPath(new URL('../../assets/lyric-style-thumbs/' + name, import.meta.url)))
        res.writeHead(200, {
          'content-type': 'image/webp',
          'content-length': file.length,
          'cache-control': 'public, max-age=31536000, immutable',
        })
        res.end(file)
          return true
      } catch {
        return failAndReport(res, 404, 'ASSET_MISSING', '歌词样式缩略图缺失，请重新安装插件')
      }
    }

    // icu-folia data (Folia's jieba/HMM tables), gzipped and shipped with the plugin.
    // Served with Content-Encoding so the browser decodes it transparently.
    if (pathname.startsWith('/assets/icu-folia/') && method === 'GET') {
      const name = pathname.slice('/assets/icu-folia/'.length)
      if (name !== 'dict.json.gz' && name !== 'hmm.json.gz') {
        return failAndReport(res, 404, 'NOT_FOUND', '资源不存在')
      }
      try {
        const file = await readFile(fileURLToPath(new URL('../../assets/icu-folia/' + name, import.meta.url)))
        res.writeHead(200, {
          'content-type': 'application/json; charset=utf-8',
          'content-encoding': 'gzip',
          'content-length': file.length,
          'cache-control': 'public, max-age=31536000, immutable',
        })
        res.end(file)
          return true
      } catch {
        return failAndReport(res, 404, 'ASSET_MISSING', 'icu-folia 数据缺失，请重新安装插件')
      }
    }
  return false
}
import test from 'node:test'
import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { createLibraryHub } from '../../src/host/hub/library-hub.js'

function makeOmni() {
  const pages = {
    'qq:q1': { name: 'QQ 一', songs: [
      { id: '101', title: 'A', artist: 'Artist A', durationMs: 1000, data: { songMid: 'mid101' } },
      { id: '102', title: 'B', artist: 'Artist B', durationMs: 2000, data: { songMid: 'mid102' } },
    ] },
    'netease:n1': { name: '网易一', songs: [
      { id: '101', title: 'A net', artist: 'Artist A', durationMs: 1000 },
      { id: '201', title: 'C', artist: 'Artist C', durationMs: 3000 },
    ] },
  }
  return {
    async myPlaylists(provider) {
      return Object.keys(pages).filter((key) => key.startsWith(provider + ':')).map((key) => ({
        id: key.split(':')[1], name: pages[key].name, trackCount: pages[key].songs.length,
      }))
    },
    async playlistSongsPage(provider, id) {
      const page = pages[`${provider}:${id}`]
      if (!page) throw new Error('missing fake playlist')
      return { ...page, trackCount: page.songs.length, nextOffset: page.songs.length, hasMore: false }
    },
  }
}

test('Hub stores, merges, renames, adds/removes and persists big playlists', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'breeze-big-playlist-'))
  const providerStore = { async session() { return { password: 'test-password' } }, async cookie() { return '' } }
  const options = { dir, providerStore, omni: makeOmni(), config: { enabled: true, host: '127.0.0.1', port: 0, inbox: path.join(dir, 'inbox') } }
  let hub = createLibraryHub(options)
  await hub.start()
  const token = crypto.createHash('sha256').update('test-passwordbreeze-upload-v1').digest('hex')
  const headers = { 'x-breeze-upload': token, 'content-type': 'application/json' }
  const call = async (pathname, method = 'GET', body) => {
    const response = await fetch(`http://127.0.0.1:${hub.getPort()}${pathname}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) })
    return { status: response.status, json: await response.json() }
  }
  try {
    const adminPage = await fetch(`http://127.0.0.1:${hub.getPort()}/big-playlists/manage`)
    assert.equal(adminPage.status, 200)
    assert.match(await adminPage.text(), /独乐库 · 大歌单管理/)
    const adminEntry = await fetch(`http://127.0.0.1:${hub.getPort()}/big-playlists/admin`, { redirect: 'manual' })
    assert.equal(adminEntry.status, 302)
    assert.match(adminEntry.headers.get('location'), /^\/big-playlists\/manage\?token=[0-9a-f]{64}$/)
    const redirectedPage = await fetch(`http://127.0.0.1:${hub.getPort()}${adminEntry.headers.get('location')}`)
    assert.equal(redirectedPage.status, 200)

    let result = await call('/big-playlists')
    assert.equal(result.status, 200)
    assert.deepEqual(result.json.playlists, [])

    result = await call('/big-playlists', 'POST', { name: '混合大歌单', sources: [{ provider: 'qq', id: 'q1' }, { provider: 'netease', id: 'n1' }] })
    assert.equal(result.status, 200)
    assert.equal(result.json.playlist.name, '混合大歌单')
    assert.equal(result.json.added, 4)
    assert.equal(result.json.playlist.songs.length, 4)
    assert.deepEqual(result.json.playlist.songs.map((song) => song.key), ['qq:101', 'qq:102', 'netease:101', 'netease:201'])
    assert.equal(result.json.playlist.songs[0].externalUrl, 'https://y.qq.com/n/ryqq/songDetail/mid101')
    const id = result.json.playlist.id

    result = await call('/big-playlist/songs/add', 'POST', { id, songs: [
      { provider: 'qq', id: '102', title: 'B again', artist: 'Artist B' },
      { provider: 'netease', id: '999', title: 'New', artist: 'Artist N' },
    ] })
    assert.equal(result.status, 200)
    assert.equal(result.json.added, 1)
    assert.equal(result.json.duplicates, 1)
    assert.equal(result.json.playlist.songs.length, 5)

    result = await call('/big-playlist/songs/remove', 'POST', { id, keys: ['qq:101', 'not-there'] })
    assert.equal(result.status, 200)
    assert.equal(result.json.removed, 1)
    assert.equal(result.json.playlist.songs.length, 4)

    result = await call('/big-playlist/merge', 'POST', { id, sources: [{ provider: 'netease', id: 'n1' }] })
    assert.equal(result.status, 200)
    assert.equal(result.json.added, 0)
    assert.equal(result.json.duplicates, 2)
    assert.equal(result.json.playlist.songs.length, 4)

    result = await call('/big-playlist', 'PATCH', { id, name: '改好的大歌单' })
    assert.equal(result.status, 200)
    assert.equal(result.json.playlist.name, '改好的大歌单')

    await hub.dispose()
    hub = createLibraryHub(options)
    await hub.start()
    result = await call('/big-playlist?id=' + encodeURIComponent(id))
    assert.equal(result.status, 200)
    assert.equal(result.json.playlist.name, '改好的大歌单')
    assert.equal(result.json.playlist.songs.length, 4)
    result = await call('/big-playlists')
    assert.equal(result.json.playlists.length, 1)
    assert.equal(result.json.playlists[0].songCount, 4)

    result = await call('/big-playlist?id=' + encodeURIComponent(id), 'DELETE')
    assert.equal(result.status, 200)
    result = await call('/big-playlists')
    assert.equal(result.json.playlists.length, 0)
  } finally {
    await hub.dispose()
    await fs.rm(dir, { recursive: true, force: true })
  }
})

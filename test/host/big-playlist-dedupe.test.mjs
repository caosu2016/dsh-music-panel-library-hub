import test from 'node:test'
import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { createLibraryHub } from '../../src/host/hub/library-hub.js'
import { sameRecordingAcrossProviders } from '../../src/host/hub/big-playlists.js'

function song(provider, id, title, artist, album, durationMs = 100_000) {
  return { provider, id, title, artist, album, durationMs, externalUrl: '' }
}

test('cross-provider matching is conservative about versions and unknown identities', () => {
  const qq = song('qq', '1', 'Example Song', 'Artist A', 'Album X', 100_000)
  assert.equal(sameRecordingAcrossProviders(qq, song('netease', '11', 'Example Song', 'Artist A', 'Album X', 101_000)), true)
  assert.equal(sameRecordingAcrossProviders(qq, song('netease', '12', 'Example Song (Live)', 'Artist A', 'Album X', 100_000)), false)
  assert.equal(sameRecordingAcrossProviders(qq, song('netease', '13', 'Example Song', 'Artist A', 'Album X', 109_000)), false)
  assert.equal(sameRecordingAcrossProviders(qq, song('netease', '14', 'Example Song', 'Cover Singer', 'Cover Album', 100_000)), false)
  assert.equal(sameRecordingAcrossProviders(qq, song('qq', '15', 'Example Song', 'Artist A', 'Album X', 100_000)), false)
  assert.equal(sameRecordingAcrossProviders(
    song('qq', '2', 'チームの地力', '林友树 / 橘麻美', 'Different album', 100_000),
    song('netease', '16', 'チームの地力', '林ゆうき', 'Other album', 100_000),
  ), true)
  assert.equal(sameRecordingAcrossProviders(qq, song('netease', '17', 'Example Song', 'Different Artist', 'Album X', 101_000)), true)
})

test('Hub dedupe merges only confident cross-provider pairs and keeps alternates', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'breeze-big-dedupe-'))
  const id = 'old-big-playlist'
  await fs.writeFile(path.join(dir, 'big-playlists.json'), JSON.stringify({
    version: 1,
    playlists: [{
      id, name: '去重测试', createdAt: 1, updatedAt: 1,
      songs: [
        song('qq', '1', 'Shared Song', 'Artist A', 'Album X', 100_000),
        song('qq', '2', 'Live Song (Live)', 'Artist A', 'Live Album', 200_000),
        song('netease', '11', 'Shared Song', 'Artist A', 'Album X', 101_000),
        song('netease', '12', 'Live Song (Live)', 'Artist A', 'Live Album', 201_000),
        song('netease', '13', 'Shared Song', 'Different Artist', 'Other Album', 100_000),
      ],
    }],
  }))
  const providerStore = { async session() { return { password: 'test-password' } }, async cookie() { return '' } }
  const hub = createLibraryHub({ dir, providerStore, omni: {}, config: { enabled: true, host: '127.0.0.1', port: 0, inbox: path.join(dir, 'inbox') } })
  await hub.start()
  const token = crypto.createHash('sha256').update('test-passwordbreeze-upload-v1').digest('hex')
  const headers = { 'x-breeze-upload': token, 'content-type': 'application/json' }
  const call = async (pathname, method = 'GET', body) => {
    const r = await fetch(`http://127.0.0.1:${hub.getPort()}${pathname}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) })
    return { status: r.status, json: await r.json() }
  }
  try {
    let result = await call('/big-playlist?id=' + id)
    assert.equal(result.json.playlist.songs.length, 5)
    result = await call('/big-playlist/dedupe', 'POST', { id })
    assert.equal(result.status, 200)
    assert.equal(result.json.merged, 2)
    assert.equal(result.json.playlist.songs.length, 3)
    assert.equal(result.json.playlist.songs[0].alternates.length, 1)
    assert.equal(result.json.playlist.songs[0].alternates[0].key, 'netease:11')
    assert.equal(result.json.playlist.songs[1].alternates[0].key, 'netease:12')
    assert.equal(result.json.playlist.songs[2].key, 'netease:13')
    result = await call('/big-playlist/dedupe', 'POST', { id })
    assert.equal(result.json.merged, 0)
    assert.equal(result.json.playlist.songs.length, 3)
  } finally {
    await hub.dispose()
    await fs.rm(dir, { recursive: true, force: true })
  }
})

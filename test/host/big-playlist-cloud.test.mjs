import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { createBigPlaylistCloudSync } from '../../src/host/hub/big-playlist-cloud.js'

test('OneDrive snapshot backup and restore round-trips with a local safety copy', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'breeze-big-cloud-'))
  const dataDir = path.join(root, 'data')
  const cloudDir = path.join(root, 'OneDrive', '独乐库备份')
  await fs.mkdir(dataDir)
  try {
    const oldData = JSON.stringify({ version: 1, playlists: [{ id: 'old', name: '云端旧歌单', songs: [] }] })
    await fs.mkdir(cloudDir, { recursive: true })
    await fs.writeFile(path.join(cloudDir, 'big-playlists.json'), oldData)
    const newData = JSON.stringify({ version: 1, playlists: [{ id: 'new', name: '本机新歌单', songs: [] }] })
    await fs.writeFile(path.join(dataDir, 'big-playlists.json'), newData)
    const cloud = createBigPlaylistCloudSync({ dir: dataDir, cloudDir })

    let result = await cloud.restore()
    assert.equal(result.restored, true)
    assert.equal(result.playlistCount, 1)
    assert.equal(JSON.parse(await fs.readFile(path.join(dataDir, 'big-playlists.json'), 'utf8')).playlists[0].name, '云端旧歌单')
    const files = await fs.readdir(dataDir)
    assert.equal(files.some((name) => name.startsWith('big-playlists.before-cloud-restore-')), true)

    await fs.writeFile(path.join(dataDir, 'big-playlists.json'), newData)
    result = await cloud.backup()
    assert.equal(result.backedUp, true)
    assert.equal(JSON.parse(await fs.readFile(path.join(cloudDir, 'big-playlists.json'), 'utf8')).playlists[0].name, '本机新歌单')
    assert.equal((await cloud.status()).playlistCount, 1)
    await fs.writeFile(path.join(dataDir, 'big-playlists.json'), JSON.stringify({ version: 1, playlists: [] }))
    await cloud.restore()
    assert.equal(JSON.parse(await fs.readFile(path.join(dataDir, 'big-playlists.json'), 'utf8')).playlists[0].id, 'new')
  } finally {
    await fs.rm(root, { recursive: true, force: true })
  }
})

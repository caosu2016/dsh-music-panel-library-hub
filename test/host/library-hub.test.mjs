import test from 'node:test'
import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { createLibraryHub, matchLocalSongs, normalizeHubConfig, safeAudioName } from '../../src/host/hub/library-hub.js'

test('library hub audio filename validation', () => {
  assert.equal(safeAudioName('../a/b.flac'), 'b.flac')
  assert.equal(safeAudioName('x.exe'), null)
  assert.equal(safeAudioName('???'), null)
})

test('library hub config requires explicit enabled and bounds', () => {
  const config = normalizeHubConfig({ enabled: true, host: '  127.0.0.1 ', port: '4536', inbox: ' C:/inbox ', maxBytes: 12 })
  assert.equal(config.enabled, true)
  assert.equal(config.host, '127.0.0.1')
  assert.equal(config.port, 4536)
  assert.equal(config.inbox, 'C:/inbox')
  assert.equal(config.maxBytes, 12)
  assert.equal(normalizeHubConfig({}).enabled, false)
  assert.equal(normalizeHubConfig({ port: -1 }).port, 4534)
})

test('local match is conservative about titles and artists', () => {
  const local = [
    { id: 'one', title: 'Da Capo', artist: 'HOYO-MiX' },
    { id: 'two', title: 'Wukong', artist: 'Some Artist' },
  ]
  const result = matchLocalSongs([
    { id: 'online-one', title: 'Da Capo', artist: 'HOYO-MiX / AURORA' },
    { id: 'online-two', title: 'Da Capo', artist: 'Different Artist' },
    { id: 'online-three', title: 'Wukong (Remix)', artist: 'Some Artist' },
  ], local)
  assert.deepEqual(result.matched.map((row) => [row.online.id, row.local.id]), [['online-one', 'one']])
  assert.deepEqual(result.unmatched.map((row) => row.id), ['online-two', 'online-three'])
  assert.deepEqual(result.uniqueLocalIds, ['one'])
})

test('library hub only opens a socket when enabled and authenticates routes', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'breeze-hub-test-'))
  const inbox = path.join(dir, 'inbox')
  const providerStore = {
    async session() { return { password: 'test-password' } },
    async cookie() { return '' },
  }
  const omni = { async myPlaylists() { return [{ id: 'p1', name: 'test', trackCount: 1 }] } }
  const hub = createLibraryHub({ dir, providerStore, omni, config: { enabled: true, host: '127.0.0.1', port: 0, inbox } })
  try {
    await hub.start()
    const port = hub.getPort()
    const address = `http://127.0.0.1:${port}`
    assert.equal((await fetch(`${address}/health`)).status, 200)
    assert.equal((await fetch(`${address}/online/playlists?provider=qq`)).status, 401)
    const token = crypto.createHash('sha256').update('test-passwordbreeze-upload-v1').digest('hex')
    const allowed = await fetch(`${address}/online/playlists?provider=qq`, { headers: { 'x-breeze-upload': token } })
    assert.equal(allowed.status, 200)
    assert.equal((await allowed.json()).playlists[0].name, 'test')
  } finally {
    await hub.dispose()
    await fs.rm(dir, { recursive: true, force: true })
  }
})

test('library hub serves the app update manifest and APK to authenticated clients', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'breeze-hub-update-test-'))
  const updates = path.join(dir, 'updates')
  await fs.mkdir(updates)
  const payload = Buffer.from('fake signed apk bytes for updater test')
  const sha256 = crypto.createHash('sha256').update(payload).digest('hex')
  await fs.writeFile(path.join(updates, 'shiyinku-test.apk'), payload)
  await fs.writeFile(path.join(updates, 'latest.json'), JSON.stringify({ versionCode: 99, versionName: '99.0', fileName: 'shiyinku-test.apk', sha256, size: payload.length, notes: 'test' }))
  const providerStore = {
    async session() { return { password: 'test-password' } },
    async cookie() { return '' },
  }
  const hub = createLibraryHub({
    dir, providerStore, omni: {},
    config: { enabled: true, host: '127.0.0.1', port: 0, inbox: path.join(dir, 'inbox'), updateDir: updates },
  })
  try {
    await hub.start()
    const address = `http://127.0.0.1:${hub.getPort()}`
    assert.equal((await fetch(`${address}/app/latest.json`)).status, 401)
    const token = crypto.createHash('sha256').update('test-passwordbreeze-upload-v1').digest('hex')
    const headers = { 'x-breeze-upload': token }
    const manifest = await (await fetch(`${address}/app/latest.json`, { headers })).json()
    assert.equal(manifest.ok, true)
    assert.equal(manifest.versionCode, 99)
    const response = await fetch(`${address}/app/apk`, { headers })
    assert.equal(response.status, 200)
    assert.deepEqual(Buffer.from(await response.arrayBuffer()), payload)
  } finally {
    await hub.dispose()
    await fs.rm(dir, { recursive: true, force: true })
  }
})

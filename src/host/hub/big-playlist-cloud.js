/**
 * Online snapshot sync for big-playlists.json.
 *
 * The snapshot is written to a private folder inside the user's OneDrive
 * synced directory. The desktop OneDrive client uploads it, so this module
 * does not hold credentials or call a cloud API directly. No login cookies,
 * tokens or audio are included in big-playlists.json.
 */

import fsp from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

export const BIG_PLAYLIST_BACKUP_DIR_NAME = '独乐库备份'

function cloudRoot() {
  const candidate = process.env.OneDrive || process.env.OneDriveConsumer || path.join(os.homedir(), 'OneDrive')
  return path.resolve(candidate)
}

function summaryOf(raw) {
  const parsed = JSON.parse(raw)
  if (!parsed || !Array.isArray(parsed.playlists)) throw new Error('大歌单文件格式不正确')
  return {
    playlistCount: parsed.playlists.length,
    songCount: parsed.playlists.reduce((sum, item) => sum + (Array.isArray(item?.songs) ? item.songs.length : 0), 0),
  }
}

export function createBigPlaylistCloudSync(options) {
  const { dir } = options
  const cloudDir = path.resolve(options.cloudDir || path.join(cloudRoot(), BIG_PLAYLIST_BACKUP_DIR_NAME))
  const localFile = path.join(dir, 'big-playlists.json')
  const backupFile = path.join(cloudDir, 'big-playlists.json')
  const metaFile = path.join(cloudDir, 'last-backup.json')

  async function backup() {
    await fsp.mkdir(cloudDir, { recursive: true })
    const raw = await fsp.readFile(localFile, 'utf8')
    const counts = summaryOf(raw)
    const temp = backupFile + '.tmp'
    await fsp.writeFile(temp, raw, 'utf8')
    await fsp.rename(temp, backupFile)
    const backupAt = new Date().toISOString()
    await fsp.writeFile(metaFile, JSON.stringify({ ...counts, fileBytes: Buffer.byteLength(raw, 'utf8'), backupAt }), 'utf8')
    return { backedUp: true, ...counts, fileBytes: Buffer.byteLength(raw, 'utf8'), backupAt, path: backupFile }
  }

  async function restore() {
    const raw = await fsp.readFile(backupFile, 'utf8')
    const counts = summaryOf(raw)
    let localBackup = ''
    try {
      localBackup = path.join(dir, `big-playlists.before-cloud-restore-${Date.now()}.json`)
      await fsp.copyFile(localFile, localBackup)
    } catch {}
    await fsp.writeFile(localFile, raw, 'utf8')
    return { restored: true, ...counts, localBackup: localBackup ? path.basename(localBackup) : '' }
  }

  async function status() {
    try {
      const meta = JSON.parse(await fsp.readFile(metaFile, 'utf8'))
      return { configured: true, cloudDir, ...meta }
    } catch {
      return { configured: true, cloudDir }
    }
  }

  return { backup, restore, status, cloudDir }
}

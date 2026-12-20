/**
 * Saved multi-source playlists managed from the PC Hub.
 *
 * A row keeps only the provider identity and display metadata for each song.
 * Audio is never copied here: the phone resolves a playable source when it
 * actually builds the playback queue.
 */

import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { readJsonWithBackup, writeJsonAtomic } from '../stores/json-store.js'

const FILE = 'big-playlists.json'
const MAX_PLAYLISTS = 100
const MAX_SONGS = 5000
const MAX_NAME = 80
const PROVIDERS = new Set(['qq', 'netease'])

function text(value, max) {
  return String(value ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max)
}

function cleanName(value) {
  return text(value, MAX_NAME) || '新建大歌单'
}

export function bigSongKey(provider, id) {
  return `${provider}:${id}`
}

function normalizedText(value) {
  return String(value ?? '').normalize('NFKC').toLocaleLowerCase().replace(/[\s\p{P}\p{S}]+/gu, '')
}

const ARTIST_ALIASES = new Map([
  ['林友树', '林ゆうき'],
])

function artistTokens(value) {
  return String(value ?? '')
    .split(/[/,&;、]+/)
    .map(normalizedText)
    .filter((token) => token.length >= 2)
    .map((token) => ARTIST_ALIASES.get(token) || token)
}

function artistsCompatible(a, b) {
  const left = artistTokens(a)
  const right = artistTokens(b)
  return left.some((x) => right.some((y) => x === y || x.includes(y) || y.includes(x)))
}

function albumsCompatible(a, b) {
  const left = normalizedText(a)
  const right = normalizedText(b)
  return left !== '' && right !== '' && left === right
}

/**
 * Conservative cross-provider duplicate check. It does NOT strip "Live",
 * "Remix", "伴奏" etc. from titles, so those versions do not match a plain
 * studio title. It never merges within the same provider.
 */
export function sameRecordingAcrossProviders(a, b) {
  if (!a || !b || a.provider === b.provider) return false
  const leftTitle = normalizedText(a.title)
  if (!leftTitle || leftTitle !== normalizedText(b.title)) return false
  const da = Number(a.durationMs) || 0
  const db = Number(b.durationMs) || 0
  if (da <= 0 || db <= 0) return false
  const delta = Math.abs(da - db)
  if (delta > 5000) return false
  const artist = artistsCompatible(a.artist, b.artist)
  const album = albumsCompatible(a.album, b.album)
  if (artist && (delta <= 3000 || album)) return true
  return album && delta <= 2000
}

function songCore(raw) {
  if (raw === null || typeof raw !== 'object') return null
  const provider = String(raw.provider || '').toLowerCase()
  const id = text(raw.id, 160)
  if (!PROVIDERS.has(provider) || !id) return null
  const durationMs = Number(raw.durationMs)
  return {
    key: bigSongKey(provider, id),
    provider,
    id,
    title: text(raw.title, 250) || '未命名歌曲',
    artist: text(raw.artist, 250) || '未知歌手',
    album: text(raw.album, 250),
    durationMs: Number.isFinite(durationMs) && durationMs > 0 ? Math.trunc(durationMs) : 0,
    coverUrl: text(raw.coverUrl, 500),
    externalUrl: text(raw.externalUrl, 500),
    addedAt: Number.isFinite(raw.addedAt) && raw.addedAt > 0 ? Math.trunc(raw.addedAt) : 0,
  }
}

export function normalizeBigSong(raw) {
  const song = songCore(raw)
  if (!song) return null
  const seen = new Set([song.key])
  song.alternates = []
  for (const cell of Array.isArray(raw.alternates) ? raw.alternates : []) {
    const alternate = songCore(cell)
    if (!alternate || seen.has(alternate.key)) continue
    seen.add(alternate.key)
    song.alternates.push(alternate)
  }
  return song
}

function addAlternates(target, source) {
  const seen = new Set([target.key, ...target.alternates.map((song) => song.key)])
  for (const candidate of [source, ...(source.alternates || [])]) {
    if (seen.has(candidate.key)) continue
    const { alternates: _nested, ...bare } = candidate
    target.alternates.push(bare)
    seen.add(candidate.key)
  }
}

/**
 * @param {{ dir: string, now?: () => number }} options
 */
export function createBigPlaylists({ dir, now = Date.now }) {
  const file = join(dir, FILE)
  let cache = null

  async function load() {
    if (cache !== null) return cache
    const parsed = await readJsonWithBackup(file)
    const rows = parsed !== null && Array.isArray(parsed.playlists) ? parsed.playlists : []
    cache = rows
      .filter((row) => row !== null && typeof row === 'object')
      .map((row) => {
        const songs = []
        const keys = new Set()
        for (const raw of Array.isArray(row.songs) ? row.songs : []) {
          const song = normalizeBigSong(raw)
          if (!song || keys.has(song.key)) continue
          keys.add(song.key)
          songs.push(song)
          if (songs.length >= MAX_SONGS) break
        }
        return {
          id: typeof row.id === 'string' && row.id ? row.id : randomUUID(),
          name: cleanName(row.name),
          createdAt: Number.isFinite(row.createdAt) ? row.createdAt : now(),
          updatedAt: Number.isFinite(row.updatedAt) ? row.updatedAt : now(),
          songs,
        }
      })
      .slice(0, MAX_PLAYLISTS)
    return cache
  }

  async function save() {
    await writeJsonAtomic(file, { version: 1, playlists: cache })
  }

  function summary(row) {
    return {
      id: row.id,
      name: row.name,
      songCount: row.songs.length,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
    }
  }

  function copy(row) {
    return {
      ...row,
      songs: row.songs.map((song) => ({
        ...song,
        alternates: (song.alternates || []).map((alternate) => ({ ...alternate })),
      })),
    }
  }

  function find(rows, id) {
    return rows.find((row) => row.id === String(id || ''))
  }

  async function list() {
    const rows = await load()
    return rows.map(summary)
  }

  async function get(id) {
    const row = find(await load(), id)
    return row ? copy(row) : null
  }

  async function create(name) {
    const rows = await load()
    if (rows.length >= MAX_PLAYLISTS) throw new Error('大歌单数量已达上限')
    const stamp = now()
    const row = { id: randomUUID(), name: cleanName(name), createdAt: stamp, updatedAt: stamp, songs: [] }
    rows.unshift(row)
    await save()
    return copy(row)
  }

  async function rename(id, name) {
    const rows = await load()
    const row = find(rows, id)
    if (!row) return null
    row.name = cleanName(name)
    row.updatedAt = now()
    await save()
    return copy(row)
  }

  async function remove(id) {
    const rows = await load()
    const index = rows.findIndex((row) => row.id === String(id || ''))
    if (index < 0) return false
    rows.splice(index, 1)
    await save()
    return true
  }

  /**
   * Adds references in order. Existing identities stay at their old position
   * (keeping the list stable); duplicate incoming rows are counted, not
   * appended. Returns added songs and how many were already present.
   */
  async function addSongs(id, incoming) {
    const rows = await load()
    const row = find(rows, id)
    if (!row) return null
    const existing = new Set()
    for (const song of row.songs) {
      existing.add(song.key)
      for (const alternate of song.alternates || []) existing.add(alternate.key)
    }
    let duplicates = 0
    let added = 0
    let truncated = 0
    let merged = 0
    for (const raw of Array.isArray(incoming) ? incoming : []) {
      const song = normalizeBigSong(raw)
      if (!song) continue
      if (existing.has(song.key)) { duplicates += 1; continue }
      const target = row.songs.find((candidate) => sameRecordingAcrossProviders(candidate, song))
      if (target) {
        const before = target.alternates.length
        addAlternates(target, song)
        if (target.alternates.length > before) merged += 1
        existing.add(song.key)
        for (const alternate of song.alternates) existing.add(alternate.key)
        duplicates += 1
        continue
      }
      if (row.songs.length >= MAX_SONGS) { truncated += 1; continue }
      existing.add(song.key)
      for (const alternate of song.alternates) existing.add(alternate.key)
      row.songs.push({ ...song, addedAt: song.addedAt || now() })
      added += 1
    }
    row.updatedAt = now()
    await save()
    return { playlist: copy(row), added, duplicates, merged, truncated }
  }

  /**
   * Collapse a previously merged playlist using the same conservative rule.
   * The first row stays canonical and the other provider becomes an alternate.
   */
  async function dedupeCrossProvider(id) {
    const rows = await load()
    const row = find(rows, id)
    if (!row) return null
    const kept = []
    let merged = 0
    for (const song of row.songs) {
      const target = kept.find((candidate) => sameRecordingAcrossProviders(candidate, song))
      if (target) {
        addAlternates(target, song)
        merged += 1
      } else {
        kept.push({ ...song, alternates: (song.alternates || []).slice() })
      }
    }
    row.songs = kept
    row.updatedAt = now()
    await save()
    return { playlist: copy(row), merged }
  }

  async function removeSongs(id, keys) {
    const rows = await load()
    const row = find(rows, id)
    if (!row) return null
    const drop = new Set((Array.isArray(keys) ? keys : []).map(String))
    const before = row.songs.length
    row.songs = row.songs.filter((song) => !drop.has(song.key))
    const removed = before - row.songs.length
    row.updatedAt = now()
    await save()
    return { playlist: copy(row), removed }
  }

  function invalidate() {
    cache = null
  }

  return { list, get, create, rename, remove, addSongs, removeSongs, dedupeCrossProvider, invalidate }
}

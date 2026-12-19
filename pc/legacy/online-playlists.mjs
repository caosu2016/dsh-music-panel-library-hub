// Read-only bridge to the already signed-in DSH music providers.
// Credentials stay in DSH's own music store; this module only receives the
// public playlist metadata and a minimal song shape for the phone UI.
import path from 'node:path';
import os from 'node:os';
import { pathToFileURL } from 'node:url';

const supported = new Set(['qq', 'netease']);

function cleanText(value, max = 400) {
  return String(value ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max);
}

function normalizeSong(provider, song) {
  const rawId = cleanText(song?.id, 120);
  if (!rawId) return null;
  const title = cleanText(song?.title, 250) || '未命名歌曲';
  const artist = cleanText(song?.artist, 250) || '未知歌手';
  const album = cleanText(song?.album, 250);
  const durationMs = Math.max(0, Number(song?.durationMs) || (Number(song?.durationSec) || 0) * 1000);
  let externalUrl = '';
  if (provider === 'qq') {
    const mid = cleanText(song?.data?.songMid, 100) || rawId;
    externalUrl = 'https://y.qq.com/n/ryqq/songDetail/' + encodeURIComponent(mid);
  } else if (provider === 'netease') {
    externalUrl = 'https://music.163.com/#/song?id=' + encodeURIComponent(rawId);
  }
  return {
    provider,
    id: rawId,
    title,
    artist,
    album,
    durationMs,
    coverUrl: cleanText(song?.coverUrl, 500),
    externalUrl,
  };
}

export function createOnlinePlaylistReader(options = {}) {
  const pluginRoot = path.resolve(options.pluginRoot || path.join(os.homedir(), '.dsh', 'profiles', 'desktop', 'node_modules', 'dsh-music-panel'));
  const dataDir = path.resolve(options.dataDir || path.join(os.homedir(), '.dsh', 'music'));
  const limit = Math.max(1, Math.min(10000, Number(options.maxSongs) || 5000));
  let ready = null;

  async function open() {
    if (ready) return ready;
    ready = (async () => {
      const sources = await import(pathToFileURL(path.join(pluginRoot, 'src', 'host', 'providers', 'sources', 'index.js')).href);
      const { createProviderStore } = await import(pathToFileURL(path.join(pluginRoot, 'src', 'host', 'providers', 'provider-store.js')).href);
      sources.registerNeteaseFoliaSource({ dir: dataDir });
      sources.registerQqFoliaSource({ dir: dataDir });
      return { sources, store: createProviderStore({ dir: dataDir }) };
    })();
    return ready;
  }

  function assertProvider(provider) {
    if (!supported.has(provider)) throw new Error('目前只支持从 QQ 音乐和网易云音乐读取歌单');
  }

  async function contextFor(provider) {
    assertProvider(provider);
    const { store } = await open();
    // The Folia providers keep their own refreshed login state inside their
    // bundle. `cookie` may therefore be empty even when myPlaylists succeeds;
    // pass both pieces of context and let the provider report a missing login.
    const cookie = await store.cookie(provider);
    return { cookie, session: await store.session(provider) };
  }

  async function playlists(provider) {
    assertProvider(provider);
    const context = await contextFor(provider);
    const { sources } = await open();
    const rows = await sources.omni.myPlaylists(provider, context);
    return (Array.isArray(rows) ? rows : [])
      .filter((row) => row && !String(row.id || '').startsWith('listening-rank-') && row.type !== 'listening')
      .map((row) => ({
        provider,
        id: cleanText(row.id, 120),
        name: cleanText(row.name, 250) || '未命名歌单',
        trackCount: Math.max(0, Number(row.trackCount) || 0),
        creator: cleanText(row.creator, 160),
        isOwned: row.isOwned === true,
        isLike: row.isLike === true,
      }))
      .filter((row) => row.id);
  }

  async function playlist(provider, playlistId) {
    assertProvider(provider);
    const id = cleanText(playlistId, 200);
    if (!id) throw new Error('缺少歌单 ID');
    const context = await contextFor(provider);
    const { sources } = await open();
    const all = (await playlists(provider)).find((row) => row.id === id);
    if (!all) throw new Error('账号中找不到这个歌单，请刷新歌单列表后重试');
    const songs = [];
    let offset = 0;
    let title = all.name;
    let trackCount = all.trackCount;
    let hasMore = true;
    while (hasMore && songs.length < limit) {
      const page = await sources.omni.playlistSongsPage(provider, id, context, { limit: Math.min(200, limit - songs.length), offset });
      title = cleanText(page?.name, 250) || title;
      trackCount = Math.max(trackCount, Number(page?.trackCount) || 0);
      const rows = Array.isArray(page?.songs) ? page.songs : [];
      for (const song of rows) {
        const normalized = normalizeSong(provider, song);
        if (normalized) songs.push(normalized);
      }
      const nextOffset = Number(page?.nextOffset) || offset + rows.length;
      hasMore = page?.hasMore === true && rows.length > 0 && nextOffset > offset;
      offset = nextOffset;
    }
    return {
      provider,
      id,
      name: title,
      trackCount: Math.max(trackCount, songs.length),
      songs,
      truncated: songs.length < trackCount,
      fetchedAt: Date.now(),
    };
  }

  return { playlists, playlist };
}

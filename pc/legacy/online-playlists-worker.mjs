// One request per process: keeps the upstream providers' very chatty logs
// (which may include request cookies) in memory and out of the hub's log files.
import fs from 'node:fs';
import { createOnlinePlaylistReader } from './online-playlists.mjs';

const [, , pluginRoot, dataDir, provider, playlistId, outputFile] = process.argv;

async function main() {
  const reader = createOnlinePlaylistReader({ pluginRoot, dataDir });
  let result;
  try {
    result = playlistId
      ? { ok: true, playlist: await reader.playlist(provider, playlistId) }
      : { ok: true, provider, playlists: await reader.playlists(provider) };
  } catch (error) {
    result = { ok: false, error: error instanceof Error ? error.message : '读取在线歌单失败' };
  }
  fs.writeFileSync(outputFile, JSON.stringify(result), 'utf8');
}

main().catch((error) => {
  try {
    fs.writeFileSync(outputFile, JSON.stringify({ ok: false, error: error instanceof Error ? error.message : '读取在线歌单失败' }), 'utf8');
  } catch {}
  process.exitCode = 1;
}).finally(() => {
  // QQ and NetEase start worker threads / embedded services; this worker is
  // intentionally short-lived and owns no state that must be flushed.
  setTimeout(() => process.exit(process.exitCode || 0), 40);
});

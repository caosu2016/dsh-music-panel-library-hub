#!/usr/bin/env node
// Small authenticated inbox for phone-created audio files.
// Navidrome intentionally has no upload API, so this companion only writes
// validated audio bytes into its music folder and asks Navidrome to rescan.
import http from 'node:http';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { pipeline } from 'node:stream/promises';
import { Transform } from 'node:stream';
import { fileURLToPath } from 'node:url';
import os from 'node:os';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const here = path.dirname(fileURLToPath(import.meta.url));
const configPath = process.argv[2] || path.join(here, 'upload-config.json');
const config = JSON.parse(fs.readFileSync(configPath, 'utf8'));
const inbox = path.resolve(config.inbox);
const maxBytes = Number(config.maxBytes) || 500 * 1024 * 1024;
const allowedExtensions = new Set(['.mp3', '.flac', '.m4a', '.aac', '.wav', '.ogg', '.opus', '.ape', '.wma', '.dsf']);
const execFileAsync = promisify(execFile);
const workerPath = path.join(here, 'online-playlists-worker.mjs');
const pluginRoot = config.dshPluginRoot || path.join(os.homedir(), '.dsh', 'profiles', 'desktop', 'node_modules', 'dsh-music-panel');
const dshMusicDir = config.dshMusicDir || path.join(os.homedir(), '.dsh', 'music');
fs.mkdirSync(inbox, { recursive: true });

function sha256(value) {
  return crypto.createHash('sha256').update(String(value), 'utf8').digest('hex');
}

function md5(value) {
  return crypto.createHash('md5').update(String(value), 'utf8').digest('hex');
}

function sendJson(response, status, body) {
  const data = Buffer.from(JSON.stringify(body), 'utf8');
  response.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': data.length,
    'cache-control': 'no-store',
  });
  response.end(data);
}

function authorized(request) {
  const supplied = String(request.headers['x-breeze-upload'] || '').toLowerCase();
  const expected = String(config.tokenHash || '').toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(supplied) || !/^[0-9a-f]{64}$/.test(expected)) return false;
  // The phone derives the bearer token from its hub password. The config
  // stores only SHA-256(token), so reading the config does not reveal a
  // reusable upload credential.
  const suppliedHash = sha256(supplied);
  return crypto.timingSafeEqual(Buffer.from(suppliedHash, 'hex'), Buffer.from(expected, 'hex'));
}

function safeError(message) {
  return String(message || '读取在线歌单失败')
    .replace(/MUSIC_[A-Z_]+=[^;,\s]+/gi, 'MUSIC_TOKEN=[redacted]')
    .replace(/(cookie|token|uin|skey|p_skey|qm_keyst|qqmusic_key)=([^&\s;,]+)/gi, '$1=[redacted]')
    .replace(/[0-9a-f]{64,}/gi, '[redacted]')
    .slice(0, 500);
}

async function runOnlineWorker(provider, playlistId = '') {
  if (!['qq', 'netease'].includes(provider)) throw new Error('目前只支持 QQ 音乐和网易云音乐');
  if (playlistId && !/^[A-Za-z0-9_-]{1,200}$/.test(playlistId)) throw new Error('歌单 ID 无效');
  const resultFile = path.join(os.tmpdir(), `breeze-online-${crypto.randomUUID()}.json`);
  try {
    await execFileAsync(
      process.execPath,
      [workerPath, pluginRoot, dshMusicDir, provider, playlistId, resultFile],
      { timeout: 120_000, maxBuffer: 32 * 1024 * 1024, windowsHide: true },
    );
  } catch (error) {
    // A provider failure is written by the worker to resultFile. If it could
    // not even write that file, use only a generic message (never its logs,
    // which come from upstream libraries and may contain cookies).
    console.error('online playlist worker failed:', safeError(error?.killed ? '读取超时' : '进程异常退出'));
  }
  try {
    const result = JSON.parse(await fsp.readFile(resultFile, 'utf8'));
    if (!result?.ok) return { ok: false, error: safeError(result?.error) };
    return result;
  } catch {
    return { ok: false, error: '在线歌单读取失败，请检查 PC 上的 DSH 登录状态后重试' };
  } finally {
    await fsp.rm(resultFile, { force: true }).catch(() => {});
  }
}

function safeAudioName(input) {
  let name = String(input || '').replace(/\\/g, '/');
  name = name.slice(name.lastIndexOf('/') + 1);
  name = name.replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').replace(/[. ]+$/g, '').trim();
  if (!name || name === '.' || name === '..') name = 'upload.bin';
  const extension = path.extname(name).toLowerCase();
  if (!allowedExtensions.has(extension)) return null;
  const stem = path.basename(name, path.extname(name)).slice(0, 160) || 'audio';
  return stem + extension;
}

async function subsonic(view, parameters = {}) {
  const salt = crypto.randomBytes(8).toString('hex');
  const token = md5(String(config.navidromePassword || '') + salt);
  const url = new URL(`/rest/${view}`, config.navidromeUrl);
  url.searchParams.set('u', config.navidromeUsername || 'admin');
  url.searchParams.set('t', token);
  url.searchParams.set('s', salt);
  url.searchParams.set('v', '1.16.1');
  url.searchParams.set('c', 'BreezeMusicUpload');
  url.searchParams.set('f', 'json');
  for (const [key, value] of Object.entries(parameters)) url.searchParams.set(key, String(value));
  const response = await fetch(url, { signal: AbortSignal.timeout(15_000) });
  if (!response.ok) throw new Error(`Navidrome HTTP ${response.status}`);
  const body = await response.json();
  if (body?.['subsonic-response']?.status !== 'ok') throw new Error('Navidrome rejected scan request');
  return body['subsonic-response'];
}

async function triggerScanAndWait() {
  await subsonic('startScan.view');
  for (let attempt = 0; attempt < 60; attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, 500));
    const response = await subsonic('ping.view');
    if (response.scanStatus?.scanning !== true) return true;
  }
  return false;
}

const server = http.createServer(async (request, response) => {
  const url = new URL(request.url || '/', 'http://localhost');
  if (request.method === 'GET' && url.pathname === '/health') {
    sendJson(response, 200, { ok: true, service: 'breeze-music-upload' });
    return;
  }
  if (!authorized(request)) {
    sendJson(response, 401, { ok: false, error: 'Unauthorized' });
    return;
  }
  if (request.method === 'GET' && url.pathname === '/online/playlists') {
    const provider = String(url.searchParams.get('provider') || '').toLowerCase();
    const result = await runOnlineWorker(provider);
    sendJson(response, result.ok ? 200 : 502, result);
    return;
  }
  if (request.method === 'GET' && url.pathname === '/online/playlist') {
    const provider = String(url.searchParams.get('provider') || '').toLowerCase();
    const id = String(url.searchParams.get('id') || '');
    const result = await runOnlineWorker(provider, id);
    sendJson(response, result.ok ? 200 : 502, result);
    return;
  }
  if (request.method !== 'POST' || url.pathname !== '/upload') {
    sendJson(response, 404, { ok: false, error: 'Not found' });
    return;
  }
  const name = safeAudioName(url.searchParams.get('name'));
  if (!name) {
    sendJson(response, 415, { ok: false, error: 'Unsupported audio filename' });
    return;
  }
  const declared = Number(request.headers['content-length'] || 0);
  if (declared > maxBytes) {
    sendJson(response, 413, { ok: false, error: 'File too large' });
    return;
  }
  const temporary = path.join(inbox, `.upload-${crypto.randomUUID()}.part`);
  let bytes = 0;
  let tooLarge = false;
  try {
    const limiter = new Transform({
      transform(chunk, encoding, callback) {
        bytes += chunk.length;
        if (bytes > maxBytes) {
          tooLarge = true;
          callback(new Error('File too large'));
        } else {
          callback(null, chunk);
        }
      },
    });
    await pipeline(request, limiter, fs.createWriteStream(temporary, { flags: 'wx' }));
    if (tooLarge || bytes === 0) throw new Error(tooLarge ? 'File too large' : 'Empty upload');
    const finalName = `${Date.now()}-${name}`;
    const finalPath = path.join(inbox, finalName);
    await fsp.rename(temporary, finalPath);
    let scanCompleted = false;
    try {
      scanCompleted = await triggerScanAndWait();
    } catch (error) {
      console.error('scan trigger failed:', error instanceof Error ? error.message : error);
    }
    sendJson(response, 200, { ok: true, file: finalName, bytes, scanCompleted });
  } catch (error) {
    await fsp.rm(temporary, { force: true }).catch(() => {});
    console.error('upload failed:', error instanceof Error ? error.message : error);
    sendJson(response, tooLarge ? 413 : 400, { ok: false, error: error instanceof Error ? error.message : 'Upload failed' });
  }
});

server.listen(Number(config.port) || 4534, config.host || '0.0.0.0', () => {
  console.log(`Breeze upload inbox listening on ${config.host || '0.0.0.0'}:${Number(config.port) || 4534}, inbox=${inbox}`);
});

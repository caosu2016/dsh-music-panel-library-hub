/**
 * HiFi（mpv）路由：安装、配置、载入、传输控制与状态。
 *
 * 命中时返回 true；依赖由 ctx 注入，未接入时统一 503。
 */
import { randomBytes } from 'node:crypto'
import { stat } from 'node:fs/promises'
import { basename } from 'node:path'
import { fail, readJson, sendJson } from '../http.js'
import { mimeOf } from '../../stores/config.js'
import { createMpvInstallHelp } from '../../services/hifi/install-help.js'

function ok(res, ...args) { sendJson(res, ...args); return true }
function err(res, ...args) { fail(res, ...args); return true }

export async function handleHifiRoutes(ctx, req, res, route) {
  const { hifi, hifiInstaller, hifiSession, settings, resolveTrack } = ctx
  const { pathname, method, params } = route
    if (pathname === '/hifi/install' && method === 'POST') {
      if (hifiInstaller === undefined || hifiInstaller === null) return err(res, 503, 'HIFI_UNAVAILABLE', 'HiFi 未接入')
      try {
        // Start the download and return immediately; the client polls /hifi/status.
        void hifiInstaller.install().then(() => hifi?.detect?.()).catch((error) => console.warn('[HiFi] install failed', error))
        return ok(res, 202, { ok: true, installing: true })
      } catch (error) {
        return err(res, 502, 'HIFI_INSTALL_FAILED', error instanceof Error ? error.message : 'HiFi 安装失败')
      }
    }

    if (pathname === '/hifi/install/cancel' && method === 'POST') {
      if (hifiInstaller === undefined || hifiInstaller === null) return err(res, 503, 'HIFI_UNAVAILABLE', 'HiFi 未接入')
      try {
        await hifiInstaller.cancel()
        return ok(res, 200, { ok: true, installing: false })
      } catch (error) {
        return err(res, 502, 'HIFI_INSTALL_FAILED', error instanceof Error ? error.message : '取消安装失败')
      }
    }

    if (pathname === '/hifi/config' && method === 'POST') {
      if (hifiSession === undefined || hifiSession === null) return err(res, 503, 'HIFI_UNAVAILABLE', 'HiFi 未接入')
      try {
        const body = await readJson(req)
        const config = {
          mpvPath: null,
          audioDevice: typeof body?.audioDevice === 'string' && body.audioDevice !== '' ? body.audioDevice : 'auto',
          exclusive: body?.exclusive !== false,
          dsdMode: body?.dsdMode === 'dop' ? 'dop' : 'pcm',
          softwareVolume: body?.softwareVolume === true,
          volume: Number.isFinite(body?.volume) ? Math.max(0, Math.min(100, Number(body.volume))) : 100,
          muted: body?.muted === true,
        }
        await hifiSession.configure(config)
        return ok(res, 200, { ok: true, config })
      } catch (error) {
        return err(res, 502, 'HIFI_CONFIG_FAILED', error instanceof Error ? error.message : 'HiFi 配置失败')
      }
    }

    if (pathname === '/hifi/load' && method === 'POST') {
      if (hifiSession === undefined || hifiSession === null) return err(res, 503, 'HIFI_UNAVAILABLE', 'HiFi 未接入')
      try {
        const body = await readJson(req)
        const config = await settings.read()
        const roots = Array.isArray(config.roots) ? config.roots : []
        let source
        let sourceKey = ''
        let songKey = typeof body?.songKey === 'string' ? body.songKey : ''
        if (typeof body?.url === 'string' && body.url !== '') {
          // Navidrome goes through this Host's own stream proxy, so mpv never sees the account token.
          let parsed = null
          try { parsed = new URL(body.url) } catch { return err(res, 400, 'BAD_URL', 'HiFi 来源地址无效') }
          const host = parsed.hostname === 'localhost' ? '127.0.0.1' : parsed.hostname
          if ((parsed.protocol !== 'http:' && parsed.protocol !== 'https:') || (host !== '127.0.0.1' && host !== '::1')) {
            return err(res, 400, 'BAD_URL', 'HiFi 来源必须是本机代理')
          }
          if (parsed.pathname !== '/music/online/stream' && parsed.pathname !== '/music/stream') {
            return err(res, 400, 'BAD_URL', 'HiFi 来源路径不允许')
          }
          if (parsed.pathname === '/music/online/stream' && parsed.searchParams.get('provider') !== 'navidrome') {
            return err(res, 400, 'BAD_URL', 'HiFi 来源只接受 Navidrome')
          }
          source = { kind: 'navidrome', url: parsed.toString(), fileName: typeof body?.fileName === 'string' ? body.fileName : 'stream' }
          songKey = songKey || parsed.toString()
        } else {
          const path = await resolveTrack(body?.path, roots)
          if (path === null) return err(res, 404, 'NOT_FOUND', '曲目不在曲库中')
          const info = await stat(path)
          sourceKey = randomBytes(16).toString('hex')
          source = {
            kind: 'local',
            sourceKey,
            size: info.size,
            mimeType: mimeOf(path),
            fileName: basename(path),
            path,
          }
          songKey = songKey || path
        }
        const result = await hifiSession.load({
          trackKey: typeof body?.trackKey === 'string' ? body.trackKey : (sourceKey || songKey),
          songKey,
          source,
          startSec: Number.isFinite(body?.startSec) ? Math.max(0, Number(body.startSec)) : 0,
          paused: body?.paused === true,
          loopFile: body?.loopFile === true,
        })
        return ok(res, 200, { ok: result?.ok === true, result })
      } catch (error) {
        return err(res, 502, 'HIFI_LOAD_FAILED', error instanceof Error ? error.message : 'HiFi 载入失败')
      }
    }

    if (pathname === '/hifi/play' && method === 'POST') {
      if (hifiSession === undefined || hifiSession === null) return err(res, 503, 'HIFI_UNAVAILABLE', 'HiFi 未接入')
      try { await hifiSession.play(); return ok(res, 200, { ok: true }) } catch (error) { return err(res, 502, 'HIFI_TRANSPORT_FAILED', error instanceof Error ? error.message : 'HiFi 播放失败') }
    }

    if (pathname === '/hifi/pause' && method === 'POST') {
      if (hifiSession === undefined || hifiSession === null) return err(res, 503, 'HIFI_UNAVAILABLE', 'HiFi 未接入')
      try { await hifiSession.pause(); return ok(res, 200, { ok: true }) } catch (error) { return err(res, 502, 'HIFI_TRANSPORT_FAILED', error instanceof Error ? error.message : 'HiFi 暂停失败') }
    }

    if (pathname === '/hifi/seek' && method === 'POST') {
      if (hifiSession === undefined || hifiSession === null) return err(res, 503, 'HIFI_UNAVAILABLE', 'HiFi 未接入')
      try {
        const body = await readJson(req)
        const position = Number(body?.positionSec)
        if (!Number.isFinite(position) || position < 0) return err(res, 400, 'BAD_POSITION', '位置无效')
        await hifiSession.seek(position)
        return ok(res, 200, { ok: true })
      } catch (error) { return err(res, 502, 'HIFI_TRANSPORT_FAILED', error instanceof Error ? error.message : 'HiFi 跳转失败') }
    }

    if (pathname === '/hifi/stop' && method === 'POST') {
      if (hifiSession === undefined || hifiSession === null) return err(res, 503, 'HIFI_UNAVAILABLE', 'HiFi 未接入')
      try { await hifiSession.stop(); return ok(res, 200, { ok: true }) } catch (error) { return err(res, 502, 'HIFI_TRANSPORT_FAILED', error instanceof Error ? error.message : 'HiFi 停止失败') }
    }

    if (pathname === '/hifi/devices' && method === 'GET') {
      if (hifiSession === undefined || hifiSession === null) return err(res, 503, 'HIFI_UNAVAILABLE', 'HiFi 未接入')
      try {
        return ok(res, 200, { ok: true, devices: await hifiSession.devices() })
      } catch (error) {
        return err(res, 502, 'HIFI_DEVICES_FAILED', error instanceof Error ? error.message : '设备列表失败')
      }
    }

    if (pathname === '/hifi/session' && method === 'GET') {
      if (hifiSession === undefined || hifiSession === null) return err(res, 503, 'HIFI_UNAVAILABLE', 'HiFi 未接入')
      return ok(res, 200, {
        ok: true,
        state: hifiSession.snapshot(),
        clock: hifiSession.clock(),
        error: hifiSession.error(),
      })
    }

    if (pathname === '/hifi/status' && method === 'GET') {
      if (hifi === undefined || hifi === null) return err(res, 503, 'HIFI_UNAVAILABLE', 'HiFi 未接入')
      try {
        const status = params.get('refresh') === '1' ? await hifi.detect() : (hifi.status() || await hifi.detect())
        // The installer knows the phase, byte counts and the failure code; without them
        // the page can only say "installing…" and a stalled download looks alive forever.
        const progress = typeof hifiInstaller?.progress === 'function' ? hifiInstaller.progress() : null
        const withProgress = progress === null || progress === undefined || status?.download === undefined
          ? status
          : { ...status, download: { ...status.download, ...progress } }
        return ok(res, 200, { ok: true, status: withProgress, runtimeDir: await hifi.runtimeDir() })
      } catch (error) {
        return err(res, 502, 'HIFI_FAILED', error instanceof Error ? error.message : 'HiFi 检测失败')
      }
    }

    // The copyable "install mpv yourself" prompt: the settings page shows it for networks
    // where the built-in download cannot succeed, and the listener hands it to their DSH
    // session. Generated from the manifest so version/url/sha never go stale.
    if (pathname === '/hifi/install-help' && method === 'GET') {
      if (hifi === undefined || hifi === null) return err(res, 503, 'HIFI_UNAVAILABLE', 'HiFi 未接入')
      try {
        const status = await hifi.detect()
        const help = createMpvInstallHelp({ dataDir: settings.dir, status })
        return ok(res, 200, { ok: true, ...help })
      } catch (error) {
        return err(res, 502, 'HIFI_FAILED', error instanceof Error ? error.message : '提示词生成失败')
      }
    }
  return false
}

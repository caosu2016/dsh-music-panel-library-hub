/**
 * mpv session over the DSH Host.
 *
 * The state machine is Folia's verbatim mpvSession.cjs. This adapter supplies:
 * - resolveRuntime: Folia's runtime detection
 * - source bridge: local files are read by this host process (the renderer has no File)
 * - in-memory latest state/clock for HTTP polling
 */
import { createRequire } from 'node:module'
import { open, stat } from 'node:fs/promises'

const require = createRequire(import.meta.url)
const { createMpvSession } = require('../../vendor/folia-hifi/mpvSession.cjs')
const { createSourceBridge } = require('../../vendor/folia-hifi/sourceBridge.cjs')

const DEFAULT_CONFIG = Object.freeze({
  mpvPath: null,
  audioDevice: 'auto',
  exclusive: false,
  dsdMode: 'pcm',
  softwareVolume: false,
  volume: 100,
  muted: false,
})

export function createHifiSession({ runtime, dataDir } = {}) {
  if (!runtime) throw new Error('hifi session needs a runtime')
  const localSources = new Map()
  let latestState = null
  let latestClock = null
  let latestError = null
  const bridge = createSourceBridge({
    async requestRead(ownerId, request) {
      const path = localSources.get(String(request?.sourceKey || ''))
      if (!path) return { status: 'unknown-source' }
      try {
        const info = await stat(path)
        const offset = Math.max(0, Math.min(Number(request.offset) || 0, info.size))
        const length = Math.max(0, Math.min(Number(request.length) || 0, info.size - offset))
        const handle = await open(path, 'r')
        try {
          const data = Buffer.alloc(length)
          const { bytesRead } = await handle.read(data, 0, length, offset)
          return { status: 'ok', data: data.subarray(0, bytesRead) }
        } finally {
          await handle.close()
        }
      } catch {
        return { status: 'failed' }
      }
    },
  })
  const session = createMpvSession({
    resolveRuntime: async () => {
      const status = await runtime.detect()
      return status && status.available && status.path ? { path: status.path, version: status.version } : null
    },
    bridge,
    onState(state) { latestState = state },
    onClock(clock) { latestClock = clock },
    onError(error) { latestError = error },
  })
  let configured = false
  async function ensureConfigured() {
    if (!configured) {
      await session.configure(DEFAULT_CONFIG)
      configured = true
    }
  }
  return {
    async devices() {
      await ensureConfigured()
      return await session.listDevices()
    },
    async configure(config) {
      await session.configure(config)
      configured = true
    },
    async load(request) {
      await ensureConfigured()
      if (request?.source?.kind === 'local' && request.source.path) {
        localSources.set(String(request.source.sourceKey || ''), request.source.path)
      }
      return await session.load(request)
    },
    async play() { await ensureConfigured(); return await session.play() },
    async pause() { await ensureConfigured(); return await session.pause() },
    async seek(positionSec) { await ensureConfigured(); return await session.seek(positionSec) },
    async stop() { return await session.stop() },
    snapshot() { return latestState },
    clock() { return latestClock },
    error() { return latestError },
    async dispose() {
      localSources.clear()
      await session.dispose()
      await bridge.stop()
    },
    async stopSync() { session.killSync(); await bridge.stop() },
    /** 进程退出路径：同步杀掉 mpv，别让它继续占着 WASAPI 独占设备。 */
    kill() { try { session.killSync() } catch (error) { /* best effort */ } },
    dataDir,
  }
}

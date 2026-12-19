/**
 * Folia mpv runtime installer adapter.
 *
 * The download, SHA256 check and archive extraction are the verbatim Folia module.
 * This adapter supplies the host data directory and wraps the module with the two
 * protections the Electron original left to a user who knows to press Cancel:
 *
 *   1. A transfer watchdog on EVERY source. Folia only watches a source when another
 *      one follows it; its last source (the only mirror we have) could stall forever.
 *      The fetch below errors the body after STALL_TIMEOUT_MS without data, or after
 *      SLOW_AFTER_MS when the average rate is under MIN_BYTES_PER_SECOND.
 *   2. A whole-install deadline. It covers the phases a stream cannot watch (Windows
 *      unzip, spawning the freshly installed mpv) and reports INSTALL_FAILED instead
 *      of waiting forever.
 *
 * The adapter also remembers the last progress event so /hifi/status can tell the
 * settings page what phase the install is in and why it failed.
 */
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const { createMpvRuntimeInstaller } = require('../../vendor/folia-hifi/mpvRuntimeInstaller.cjs')
const { createHifiError } = require('../../vendor/folia-hifi/hifiErrors.cjs')
const manifest = require('../../vendor/folia-hifi/mpvRuntimeManifest.json')

/** No body data for this long aborts the source (the UI shows a retry instead of a spinner). */
export const STALL_TIMEOUT_MS = 60_000
/** The average rate is checked after this much transfer time. */
export const SLOW_AFTER_MS = 30_000
/** Below this average the download is treated as dead: 28 MB at 32 KB/s still fits the deadline. */
export const MIN_BYTES_PER_SECOND = 32 * 1024
/** Download + verify + extract + probe, end to end. */
export const TOTAL_INSTALL_TIMEOUT_MS = 20 * 60_000

const hostOf = (url) => {
  try {
    return new URL(url).host
  } catch {
    return 'download'
  }
}

/**
 * Wrap fetch so the response body itself is watched. Errors thrown out of the stream
 * surface to the installer as a failed source, which is exactly the INSTALL_FAILED
 * path we want for a stalled or dead-slow mirror.
 */
function guardedFetch(baseFetch, { stallTimeoutMs, slowAfterMs, minBytesPerSecond }) {
  return async function guarded(url, init) {
    const response = await baseFetch(url, init)
    if (!response || response.ok !== true || response.body === null || response.body === undefined) return response
    const host = hostOf(url)
    const reader = response.body.getReader()
    const startedAt = Date.now()
    let received = 0
    let finished = false
    const fail = (controller, error) => {
      if (finished) return
      finished = true
      try {
        reader.cancel(error).catch(() => {})
      } catch {}
      try {
        controller.error(error)
      } catch {}
    }
    const stream = new ReadableStream({
      async pull(controller) {
        if (finished) return
        let timer = null
        let settled = false
        const stall = new Promise((resolve, reject) => {
          timer = setTimeout(() => {
            if (!settled) reject(createHifiError('INSTALL_FAILED', `${host}: no data for ${Math.round(stallTimeoutMs / 1000)}s`))
          }, stallTimeoutMs)
        })
        let chunk
        try {
          chunk = await Promise.race([reader.read(), stall])
        } catch (error) {
          fail(controller, error)
          return
        } finally {
          settled = true
          if (timer !== null) clearTimeout(timer)
        }
        if (finished) return
        if (chunk.done === true) {
          finished = true
          try {
            controller.close()
          } catch {}
          return
        }
        received += chunk.value.byteLength
        const elapsed = Date.now() - startedAt
        if (elapsed >= slowAfterMs && received * 1000 < minBytesPerSecond * elapsed) {
          fail(controller, createHifiError('INSTALL_FAILED', `${host}: too slow (${Math.round(received / elapsed)} KB/s)`))
          return
        }
        controller.enqueue(chunk.value)
      },
      cancel(reason) {
        finished = true
        return reader.cancel(reason)
      },
    })
    return new Response(stream, { status: response.status, statusText: response.statusText, headers: response.headers })
  }
}

export function createHifiInstaller({
  dataDir,
  onProgress,
  fetchFn = (...args) => fetch(...args),
  manifest: manifestOverride = manifest,
  stallTimeoutMs = STALL_TIMEOUT_MS,
  slowAfterMs = SLOW_AFTER_MS,
  minBytesPerSecond = MIN_BYTES_PER_SECOND,
  totalTimeoutMs = TOTAL_INSTALL_TIMEOUT_MS,
} = {}) {
  if (typeof dataDir !== 'string' || dataDir === '') throw new Error('hifi installer needs a data directory')

  let progress = null
  const installer = createMpvRuntimeInstaller({
    manifest: manifestOverride,
    getUserDataPath: () => dataDir,
    fetchFn: guardedFetch(fetchFn, { stallTimeoutMs, slowAfterMs, minBytesPerSecond }),
    onProgress: (event) => {
      progress = { ...event, at: Date.now() }
      try {
        onProgress?.(progress)
      } catch {}
    },
    systemVersion: process.platform === 'darwin' ? process.getSystemVersion?.() : null,
  })

  async function install() {
    let timer = null
    const deadline = new Promise((resolve) => {
      timer = setTimeout(() => {
        try {
          installer.cancel()
        } catch {}
        resolve(null)
      }, totalTimeoutMs)
    })
    try {
      const running = installer.install()
      const outcome = await Promise.race([running, deadline])
      if (outcome !== null) {
        recordFailure(outcome)
        return outcome
      }
      // The cancel above ends that same run; if it happened to succeed in the
      // meantime, keep the success instead of reporting a timeout.
      const settled = await running.catch(() => null)
      if (settled !== null && settled.ok === true) return settled
      const version = progress?.version ?? null
      progress = {
        ...(progress ?? {}),
        phase: 'error',
        errorCode: 'INSTALL_FAILED',
        detail: `timed out after ${Math.round(totalTimeoutMs / 60000)} min`,
        at: Date.now(),
      }
      return { ok: false, errorCode: 'INSTALL_FAILED', version, executablePath: null }
    } finally {
      if (timer !== null) clearTimeout(timer)
    }
  }

  /** Failures with no progress event of their own (UNSUPPORTED_PLATFORM and the like) must
   *  still reach the page, otherwise the button just appears to do nothing. */
  function recordFailure(outcome) {
    if (outcome === null || outcome.ok !== false) return
    if (outcome.errorCode === 'INSTALL_CANCELLED') return
    if (progress !== null && progress.phase === 'error') return
    progress = {
      ...(progress ?? {}),
      phase: 'error',
      errorCode: outcome.errorCode ?? 'INSTALL_FAILED',
      version: outcome.version ?? progress?.version ?? null,
      at: Date.now(),
    }
  }

  return {
    install,
    cancel: () => installer.cancel(),
    isInstalling: () => installer.isInstalling(),
    listInstalled: () => installer.listInstalled(),
    pruneLeftovers: () => installer.pruneLeftovers(),
    /** Last progress/error event, for /hifi/status. */
    progress: () => progress,
  }
}

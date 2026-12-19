/**
 * Folia HiFi runtime adapter for the DSH Host.
 *
 * The mpv discovery/version probing stays in the verbatim Folia vendor module. This
 * adapter only supplies the two host values Folia got from Electron: the user-data
 * directory and the platform/arch/system version.
 */
import { createRequire } from 'node:module'
import { join } from 'node:path'

const require = createRequire(import.meta.url)
const { createMpvRuntime } = require('../../vendor/folia-hifi/mpvRuntime.cjs')
const manifest = require('../../vendor/folia-hifi/mpvRuntimeManifest.json')

export function createHifiRuntime({ dataDir, isInstalling = () => false } = {}) {
  if (typeof dataDir !== 'string' || dataDir === '') throw new Error('hifi runtime needs a data directory')
  let runtime = null
  function current() {
    if (runtime === null) {
      runtime = createMpvRuntime({
        manifest,
        getUserDataPath: () => dataDir,
        isInstalling,
        systemVersion: process.platform === 'darwin' ? process.getSystemVersion?.() : null,
      })
    }
    return runtime
  }
  return {
    /** Find mpv on PATH / installed runtime and report the HifiRuntimeStatus shape. */
    async detect() {
      return await current().detect()
    },
    /** Last detection without starting another probe. */
    status() {
      return current().getCachedStatus()
    },
    /** The directory Folia's installer uses for downloaded mpv builds. */
    async runtimeDir() {
      return join(dataDir, 'hifi-runtime', 'mpv')
    },
  }
}

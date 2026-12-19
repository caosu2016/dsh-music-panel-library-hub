/**
 * 设置路由：读取/写入 /config、版本检查与文件夹浏览。
 *
 * 命中返回 true；validateRoots 等依赖由 ctx 注入。
 */
import { mkdir, readdir, stat, unlink, writeFile } from 'node:fs/promises'
import { dirname, isAbsolute, join } from 'node:path'
import { fail, readJson, sendJson } from '../http.js'

function ok(res, ...args) { sendJson(res, ...args); return true }
function err(res, ...args) { fail(res, ...args); return true }

export async function handleConfigRoutes(ctx, req, res, route) {
  const { settings, updateChecker, cacheDirOf, defaultCacheDir, mediaCache, watcher, validateRoots } = ctx
  const { pathname, method, params } = route
    if (pathname === '/config' && method === 'GET') {
      const config = await settings.read()
      return ok(res, 200, {
        ok: true,
        config,
        home: settings.home,
        file: settings.file,
        effectiveCacheDir: cacheDirOf(config),
        defaultCacheDir,
      })
    }

    // New-version check. The answer comes from the Host's disk cache unless it is stale
    // or the client forces a manual check; nothing here talks to npm from the browser.
    if (pathname === '/update' && method === 'GET') {
      if (updateChecker === undefined || updateChecker === null) {
        return err(res, 503, 'UPDATE_UNAVAILABLE', '版本检查不可用')
      }
      const update = await updateChecker.read({ force: params.get('force') === '1' })
      return ok(res, 200, { ok: true, ...update })
    }

    // Folder browser backing the library picker (read-only directory listing).
    if (pathname === '/browse' && method === 'GET') {
      const requested = (params.get('path') || '').trim()

      // Empty path is a virtual root: list drives so other disks are reachable.
      if (requested === '') {
        const dirs = []
        if (process.platform === 'win32') {
          for (let code = 65; code <= 90; code += 1) {
            const drive = String.fromCharCode(code) + ':\\'
            try {
              await stat(drive)
              dirs.push({ name: drive.slice(0, 2), path: drive })
            } catch {
              // Drive letter not present.
            }
          }
        } else {
          dirs.push({ name: '/', path: '/' })
        }
        return ok(res, 200, { ok: true, path: '', parent: null, dirs })
      }

      const target = requested
      if (!isAbsolute(target)) return err(res, 400, 'BAD_PATH', '需要绝对路径')

      let entries
      try {
        entries = await readdir(target, { withFileTypes: true })
      } catch {
        return err(res, 404, 'NOT_FOUND', '目录不存在或不可读')
      }

      const dirs = entries
        .filter((entry) => entry.isDirectory() && !entry.name.startsWith('.'))
        .map((entry) => ({ name: entry.name, path: join(target, entry.name) }))
        .sort((left, right) => left.name.localeCompare(right.name))

      const up = dirname(target)
      // A drive root goes back to the virtual root (drive list), not nowhere.
      const parent = up === target ? '' : up
      return ok(res, 200, { ok: true, path: target, parent, dirs })
    }

    if (pathname === '/config' && method === 'POST') {
      let body
      try {
        body = await readJson(req)
      } catch {
        return err(res, 400, 'BAD_JSON', '请求体不是合法 JSON')
      }
      const rawRoots = Array.isArray(body?.roots) ? body.roots : null
      const patch = {}
      let skippedRoots = []
      if (rawRoots !== null) {
        const current = await settings.read()
        const known = new Set(Array.isArray(current.roots) ? current.roots : [])
        const { bad } = await validateRoots(rawRoots)
        // A root that was accepted before may be offline now (external drive, renamed
        // folder). That must not block editing another root; the scanner already warns
        // per missing root. Only a newly added non-folder is rejected.
        const addedMissing = bad.filter((root) => !known.has(root))
        const allowMissing = body?.allowMissingRoots === true
        if (addedMissing.length > 0 && !allowMissing) {
          return ok(res, 400, {
            ok: false,
            error: { code: 'BAD_ROOT', message: '目录不存在或不是文件夹' },
            bad: addedMissing,
          })
        }
        const blocked = new Set(addedMissing)
        // A backup imported on another machine can name folders that do not exist yet;
        // with allowMissingRoots they are dropped (and reported) instead of failing the
        // whole restore.
        patch.roots = rawRoots.filter((root) => !blocked.has(root))
        skippedRoots = addedMissing
      }
      // The folder row's visible/hidden switch lives here (normalizeConfig checks it is a
      // subset of roots); it used to be read by the scanner but never written by the route.
      if (Array.isArray(body?.hiddenRoots)) patch.hiddenRoots = body.hiddenRoots
      if (body?.depth !== undefined) patch.depth = body.depth
      if (Array.isArray(body?.extensions)) patch.extensions = body.extensions
      if (typeof body?.onlineQuality === 'string') patch.onlineQuality = body.onlineQuality
      if (body?.cacheDir !== undefined) {
        if (typeof body.cacheDir !== 'string' || (body.cacheDir.trim() !== '' && !isAbsolute(body.cacheDir.trim()))) {
          return err(res, 400, 'BAD_CACHE_DIR', '缓存目录需要绝对路径')
        }
        patch.cacheDir = body.cacheDir.trim()
        // Prove the target is writable before switching: a directory that cannot be
        // created would make /online/cache fail and the page silently show zeros.
        const cacheTarget = patch.cacheDir === '' ? defaultCacheDir : patch.cacheDir
        try {
          await mkdir(cacheTarget, { recursive: true })
          const probe = join(cacheTarget, '.write-test-' + process.pid + '-' + Date.now())
          await writeFile(probe, '')
          await unlink(probe)
        } catch {
          return err(res, 400, 'BAD_CACHE_DIR', '缓存目录不可写')
        }
      }
      if (body?.watchFolders !== undefined) patch.watchFolders = body.watchFolders === true
      if (body?.updateCheck !== undefined) patch.updateCheck = body.updateCheck === true
      if (body?.updateCheckIntervalHours !== undefined) patch.updateCheckIntervalHours = body.updateCheckIntervalHours
      const config = await settings.write(patch)
      // The cache store and the watchers follow the new settings without a restart.
      if (mediaCache !== undefined && typeof mediaCache.setDir === 'function') mediaCache.setDir(cacheDirOf(config))
      if (watcher !== undefined && typeof watcher.sync === 'function') void watcher.sync()
      return ok(res, 200, {
        ok: true,
        config,
        skippedRoots,
        home: settings.home,
        file: settings.file,
        effectiveCacheDir: cacheDirOf(config),
        defaultCacheDir,
      })
    }
  return false
}

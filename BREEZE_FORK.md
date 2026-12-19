# Breeze fork — Library Hub

This is a source fork of upstream `Aliboder/dsh-music-panel` v0.51.1
(tag commit `179dbb62ce4ce88c30fbad802d0b419b779051ae`), licensed
AGPL-3.0-only like upstream.

## What changed

- `src/host/hub/library-hub.js`: a Library Hub owned by the plugin process.
  - authenticated `:4534` HTTP API for the 「拾音库」 Android client;
  - upload audio to `D:\MusicLibrary\Inbox`, then ask Navidrome to rescan;
  - read the signed-in QQ Music / NetEase playlists from the panel's existing
    provider runtime;
  - match an online playlist against local Navidrome tracks and create a real
    local Navidrome playlist. Missing tracks are only reported, never downloaded.
  - authenticated app-update endpoints: `GET /app/latest.json` reads the
    manifest in `updateDir`, and `GET /app/apk` streams the signed APK with
    content length/SHA metadata for the Android updater.
- `index.js`: creates/starts/stops the Hub with the music plugin lifecycle.
- `client.js` and `client.visual.js`: their generated `__ModuleLoader__.load` registration ids now match the renamed local bundle `dsh-music-panel-breeze` (the rest of the original client is unchanged).
- `test/host/library-hub.test.mjs`: unit tests for matching, filenames, config,
  auth and Hub lifecycle.

The upstream runtime is otherwise unchanged, including the original PC player.
The Hub is disabled unless `<dsh-home>/music/library-hub.json` explicitly has
`enabled: true`; that file is separate from client code and holds no platform
cookie or Navidrome password.

## Baseline provenance

The baseline commit was initialized from the exact v0.51.1 npm package that
was installed in the desktop profile. The upstream repository is reachable and
the tag was verified at commit `179dbb62ce4ce88c30fbad802d0b419b779051ae`, but
the network transfer of the full repository archive was interrupted. Upstream
build scripts, unused client-source directories and screenshots are therefore
not present in this local snapshot; the complete upstream runtime, including
the original bundled client, is present. Do not mistake this for a GitHub
fork with shared history.

The code is published for private management at
`caosu2016/dsh-music-panel-library-hub` on GitHub via the existing SSH alias
`dsh-github`. It is a new repository initialized from the source snapshot, not
a GitHub "Fork" of the upstream repository.

## Local install

The local bundle is `dsh-music-panel-breeze` version `0.51.1-breeze.1`, a local
link to this directory. Existing Navidrome/account data stays under the
original `<dsh-home>/music` directory.

## API compatibility

The authenticated routes keep the same paths/payloads as the old temporary
companion service so existing Android clients do not need a new server URL:
`GET /health`, `GET /online/playlists`, `GET /online/playlist`,
`POST /online/import`, `POST /upload`.
Update endpoints: `GET /app/latest.json`, `GET /app/apk`.

## Verified in this workspace

- `node --test test/host/library-hub.test.mjs` — 4 passing tests.
- The fork was installed from this directory as local bundle
  `dsh-music-panel-breeze@0.51.1-breeze.1`; DSH reported `application: applied`
  and the Hub was served by the DSH process on port 4534.
- Real signed-in account reads, upload/rescan, local match + Navidrome playlist
  creation and the Android 0.10.0 UI path were exercised. Test playlists/files
  were removed afterwards.
- DSH was actually restarted on 2026-12-19; the new DSH process loaded the fork
  automatically and the Hub served authenticated QQ (5) and NetEase (4)
  playlists again.

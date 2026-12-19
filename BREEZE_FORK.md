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
- `index.js`: creates/starts/stops the Hub with the music plugin lifecycle.
- `test/host/library-hub.test.mjs`: unit tests for matching, filenames, config,
  auth and Hub lifecycle.

The upstream runtime is otherwise unchanged, including the original PC player.
The Hub is disabled unless `<dsh-home>/music/library-hub.json` explicitly has
`enabled: true`; that file is separate from client code and holds no platform
cookie or Navidrome password.

## Local install

The local bundle is `dsh-music-panel-breeze` version `0.51.1-breeze.1`, a local
link to this directory. Existing Navidrome/account data stays under the
original `<dsh-home>/music` directory.

## API compatibility

The authenticated routes keep the same paths/payloads as the old temporary
companion service so existing Android clients do not need a new server URL:
`GET /health`, `GET /online/playlists`, `GET /online/playlist`,
`POST /online/import`, `POST /upload`.

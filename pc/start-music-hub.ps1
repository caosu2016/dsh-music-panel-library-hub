$ErrorActionPreference = 'Stop'
& (Join-Path $PSScriptRoot 'start-navidrome.ps1')
# Port 4534 (upload and online playlists) is now owned by the
# dsh-music-panel-breeze Library Hub inside DSH. It starts when DSH starts;
# this script only starts the always-on Navidrome main library.

$ErrorActionPreference = 'Stop'
& (Join-Path $PSScriptRoot 'start-navidrome.ps1')

$node = 'D:\DeepSeek Harness\resources\runtime\primary-runtime\dependencies\node\bin\node.exe'
$script = Join-Path $PSScriptRoot 'upload-server.mjs'
$config = 'D:\AndroidDev\music-hub\upload-config.json'
$logs = 'D:\MusicLibraryData'

$running = Get-CimInstance Win32_Process | Where-Object {
    $_.Name -eq 'node.exe' -and $_.CommandLine -match 'upload-server\.mjs'
}
if ($running) {
    Write-Output 'Breeze upload receiver is already running.'
    exit 0
}
if (-not (Test-Path -LiteralPath $node)) { throw "Bundled Node runtime not found: $node" }
if (-not (Test-Path -LiteralPath $script)) { throw "Upload server not found: $script" }
if (-not (Test-Path -LiteralPath $config)) { throw "Upload config not found: $config" }

Start-Process -FilePath $node -ArgumentList @($script, $config) -WindowStyle Hidden `
    -RedirectStandardOutput (Join-Path $logs 'upload.stdout.log') `
    -RedirectStandardError (Join-Path $logs 'upload.stderr.log')
Write-Output 'Breeze upload receiver started on http://0.0.0.0:4534.'

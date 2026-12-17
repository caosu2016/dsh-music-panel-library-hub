$ErrorActionPreference = 'Stop'
$exe = 'D:\AndroidDev\navidrome\navidrome.exe'
$config = 'D:\AndroidDev\navidrome\navidrome.toml'
$logs = 'D:\MusicLibraryData'

if (Get-Process navidrome -ErrorAction SilentlyContinue) {
    Write-Output 'Navidrome is already running.'
    exit 0
}

if (-not (Test-Path -LiteralPath $exe)) { throw "Navidrome not found: $exe" }
if (-not (Test-Path -LiteralPath $config)) { throw "Navidrome config not found: $config" }
New-Item -ItemType Directory -Force -Path $logs | Out-Null

Start-Process -FilePath $exe `
    -ArgumentList @('-c', $config) `
    -WorkingDirectory (Split-Path $exe) `
    -WindowStyle Hidden `
    -RedirectStandardOutput (Join-Path $logs 'navidrome.stdout.log') `
    -RedirectStandardError (Join-Path $logs 'navidrome.stderr.log')
Write-Output 'Navidrome started on http://0.0.0.0:4533 (config: D:\AndroidDev\navidrome\navidrome.toml).'

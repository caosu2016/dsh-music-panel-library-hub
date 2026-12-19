[CmdletBinding()]
param(
    [string]$Destination = 'D:\MusicLibraryBackups',
    [string]$MusicDir = 'D:\MusicLibrary',
    [string]$DataDir = 'D:\MusicLibraryData',
    [string]$NavidromeConfig = 'D:\AndroidDev\navidrome\navidrome.toml',
    [string]$HubConfig = 'D:\AndroidDev\music-hub\upload-config.json',
    [string]$DshMusicDir = 'C:\Users\BreezeShaw\.dsh\music'
)

# Consistent, self-contained snapshot of the music hub:
#   Music\          original audio (including Inbox)
#   NavidromeData\  SQLite library metadata, playlists and favorites
#   Config\         Navidrome config + plugin/hub settings (and legacy rollback config)
#   manifest.tsv    relative path, bytes, SHA-256 for every copied file
#
# The hub is stopped only for the copy window and restarted in finally.
$ErrorActionPreference = 'Stop'
foreach ($required in @($MusicDir, $DataDir, $NavidromeConfig, $HubConfig)) {
    if (-not (Test-Path -LiteralPath $required)) { throw "备份源不存在：$required" }
}

$stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
$target = Join-Path $Destination "music-hub-$stamp"
if (Test-Path -LiteralPath $target) { throw "备份目录已存在：$target" }
New-Item -ItemType Directory -Force -Path $Destination | Out-Null

$hadNavidrome = [bool](Get-Process navidrome -ErrorAction SilentlyContinue)
$restartHub = $hadNavidrome

try {
    Get-Process navidrome -ErrorAction SilentlyContinue | Stop-Process -Force
    Start-Sleep -Milliseconds 800

    New-Item -ItemType Directory -Path $target | Out-Null
    foreach ($copy in @(
        @{ Source = $MusicDir; Target = (Join-Path $target 'Music') },
        @{ Source = $DataDir; Target = (Join-Path $target 'NavidromeData') }
    )) {
        & robocopy $copy.Source $copy.Target /E /COPY:DAT /DCOPY:T /R:2 /W:2 /XJ /NFL /NDL /NJH /NJS /NP | Out-Null
        if ($LASTEXITCODE -ge 8) { throw "复制失败（robocopy exit $LASTEXITCODE）：$($copy.Source)" }
    }
    $configDir = Join-Path $target 'Config'
    New-Item -ItemType Directory -Force -Path $configDir | Out-Null
    Copy-Item -LiteralPath $NavidromeConfig -Destination (Join-Path $configDir 'navidrome.toml')
    Copy-Item -LiteralPath $HubConfig -Destination (Join-Path $configDir 'upload-config.json')
    if (Test-Path -LiteralPath $DshMusicDir) {
        # Only the small non-cookie settings, never accounts/sessions/cookies.
        foreach ($name in @('library-hub.json', 'settings.json')) {
            $source = Join-Path $DshMusicDir $name
            if (Test-Path -LiteralPath $source) { Copy-Item -LiteralPath $source -Destination (Join-Path $configDir $name) }
        }
    }

    $rows = New-Object System.Collections.Generic.List[string]
    $rows.Add("relative_path`tbytes`tsha256")
    $files = Get-ChildItem -LiteralPath $target -Recurse -File | Where-Object { $_.Name -ne 'manifest.tsv' -and $_.Name -ne 'backup-info.json' }
    foreach ($file in $files) {
        $relative = $file.FullName.Substring($target.Length).TrimStart('\').Replace('\', '/')
        $hash = (Get-FileHash -LiteralPath $file.FullName -Algorithm SHA256).Hash.ToLowerInvariant()
        $rows.Add("$relative`t$($file.Length)`t$hash")
    }
    [IO.File]::WriteAllLines((Join-Path $target 'manifest.tsv'), $rows, (New-Object Text.UTF8Encoding($false)))
    $info = [ordered]@{
        createdAt = (Get-Date).ToString('o')
        sourceMusic = $MusicDir
        sourceData = $DataDir
        files = @($files).Count
        bytes = ($files | Measure-Object -Property Length -Sum).Sum
        containsSecrets = $true
    }
    [IO.File]::WriteAllText((Join-Path $target 'backup-info.json'), ($info | ConvertTo-Json), (New-Object Text.UTF8Encoding($false)))
    Write-Output "备份完成：$target"
    Write-Output "文件数：$($files.Count)，总字节：$($info.bytes)"
    Write-Output 'Config 含主库密码、旧上传服务密钥和 Hub 配置，请按私密资料保管。'
} finally {
    if ($restartHub) {
        & (Join-Path $PSScriptRoot 'start-music-hub.ps1')
    }
}

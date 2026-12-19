[CmdletBinding()]
param(
    [Parameter(Mandatory = $true)][string]$Apk,
    [string]$Destination = 'D:\AndroidDev\music-hub\apk',
    [string]$Aapt2 = 'D:\AndroidDev\android-sdk\build-tools\36.0.0\aapt2.exe',
    [string]$Notes = ''
)

$ErrorActionPreference = 'Stop'
if (-not (Test-Path -LiteralPath $Apk)) { throw "APK not found: $Apk" }
if (-not (Test-Path -LiteralPath $Aapt2)) { throw "aapt2 not found: $Aapt2" }
$apkPath = (Resolve-Path -LiteralPath $Apk).Path
New-Item -ItemType Directory -Force -Path $Destination | Out-Null

$badging = & $Aapt2 dump badging $apkPath 2>$null
if ($LASTEXITCODE -ne 0) { throw "aapt2 failed with exit $LASTEXITCODE" }
$first = @($badging | Where-Object { $_ -match '^package:' } | Select-Object -First 1)[0]
if ($first -notmatch "name='([^']+)' versionCode='(\d+)' versionName='([^']+)'") { throw 'Could not parse APK version metadata' }
$packageName = $Matches[1]
$versionCode = [int]$Matches[2]
$versionName = $Matches[3]
if ($packageName -ne 'com.breezeshaw.musiclibrary') { throw "Unexpected package: $packageName" }

$fileName = "shiyinku-$versionName-debug.apk"
$target = Join-Path $Destination $fileName
$tempApk = Join-Path $Destination ".$fileName.copying"
Copy-Item -LiteralPath $apkPath -Destination $tempApk -Force
Move-Item -LiteralPath $tempApk -Destination $target -Force
$hash = (Get-FileHash -LiteralPath $target -Algorithm SHA256).Hash.ToLowerInvariant()
$info = [ordered]@{
    versionCode = $versionCode
    versionName = $versionName
    fileName = $fileName
    sha256 = $hash
    size = [long](Get-Item -LiteralPath $target).Length
    notes = $Notes
    publishedAt = (Get-Date).ToUniversalTime().ToString('o')
}
$manifest = Join-Path $Destination 'latest.json'
$tempManifest = "$manifest.tmp"
[IO.File]::WriteAllText($tempManifest, ($info | ConvertTo-Json), (New-Object Text.UTF8Encoding($false)))
Move-Item -LiteralPath $tempManifest -Destination $manifest -Force
Write-Output "Published $versionName (versionCode $versionCode)"
Write-Output "File: $target ($($info.size) bytes)"
Write-Output "SHA256: $hash"
Write-Output "Manifest: $manifest"

param(
    [string]$TokenFile = 'D:\AndroidDev\music-hub\upload-token.txt',
    [string]$BaseUrl = 'http://127.0.0.1:4534'
)
$ErrorActionPreference = 'Stop'
if (-not (Test-Path -LiteralPath $TokenFile)) {
    Write-Host "找不到连接令牌文件：$TokenFile"
    Read-Host '按回车关闭'
    exit 1
}
$token = (Get-Content -Raw -LiteralPath $TokenFile).Trim()
if ($token -notmatch '^[0-9a-fA-F]{64}$') {
    Write-Host "连接令牌文件内容格式不正确：$TokenFile"
    Read-Host '按回车关闭'
    exit 1
}
$url = "$($BaseUrl.TrimEnd('/'))/big-playlists/manage?token=$([Uri]::EscapeDataString($token))"
Start-Process $url

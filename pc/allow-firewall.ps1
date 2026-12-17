# Run this once from an elevated PowerShell ("以管理员身份运行").
# Only devices on the same LAN subnet may reach the two music-hub ports.
$ErrorActionPreference = 'Stop'
$principal = [Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()
if (-not $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
    throw '请右键“以管理员身份运行”此脚本。'
}
foreach ($entry in @(
    @{ Name = 'BreezeMusic Navidrome LAN'; Port = 4533 },
    @{ Name = 'BreezeMusic Upload LAN'; Port = 4534 }
)) {
    Get-NetFirewallRule -DisplayName $entry.Name -ErrorAction SilentlyContinue | Remove-NetFirewallRule
    New-NetFirewallRule -DisplayName $entry.Name -Direction Inbound -Action Allow `
        -Protocol TCP -LocalPort $entry.Port -RemoteAddress LocalSubnet -Profile Any | Out-Null
    Write-Output "Allowed TCP $($entry.Port) from LocalSubnet: $($entry.Name)"
}

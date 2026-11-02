param(
    [Parameter(Mandatory = $true)][int]$OwnerPid,
    [Parameter(Mandatory = $true)][string]$CleanupRoot
)
$ErrorActionPreference = 'Stop'
$cleanupPath = [IO.Path]::GetFullPath($CleanupRoot).TrimEnd('\')
$tempPath = [IO.Path]::GetFullPath([IO.Path]::GetTempPath()).TrimEnd('\')
if ([IO.Path]::GetDirectoryName($cleanupPath) -ne $tempPath -or [IO.Path]::GetFileName($cleanupPath) -notmatch '^Localcast-uninstall-[0-9a-f]{32}$') { exit 1 }
if ((Get-Item -LiteralPath $cleanupPath).Attributes -band [IO.FileAttributes]::ReparsePoint) { exit 1 }
Wait-Process -Id $OwnerPid -ErrorAction SilentlyContinue
foreach ($name in @('Desinstalar Localcast.exe', 'Remove-Firewall.ps1', 'Finish-Uninstall.ps1')) {
    Remove-Item -LiteralPath (Join-Path $cleanupPath $name) -Force -ErrorAction SilentlyContinue
}
# No recursive removal: preserve any unexpected file placed in the temporary directory.
Remove-Item -LiteralPath $cleanupPath -ErrorAction SilentlyContinue

param(
    [Parameter(Mandatory = $true)][ValidateRange(1, 2147483647)][int]$OwnerPid,
    [Parameter(Mandatory = $true)][ValidatePattern('^[0-9a-fA-F-]{36}$')][string]$SessionId,
    [string]$StateRoot
)
$ErrorActionPreference = 'Stop'
$rootPath = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..\..'))
$helperFile = Join-Path $rootPath 'windows\firewall\FirewallHelper.ps1'
if (-not $StateRoot) { $StateRoot = $rootPath }
$StateRoot = [IO.Path]::GetFullPath($StateRoot)
try {
    $owner = Get-Process -Id $OwnerPid -ErrorAction Stop
    if ([IO.Path]::GetFileName($owner.Path) -ne 'node.exe') { throw 'El propietario no es Node.js.' }
    $ownerSid = [Security.Principal.WindowsIdentity]::GetCurrent().User.Value
    $powershellFile = Join-Path $PSHOME 'powershell.exe'
    Start-Process -FilePath $powershellFile -Verb RunAs -WindowStyle Hidden -ArgumentList @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', ('"' + $helperFile + '"'), '-OwnerPid', $OwnerPid, '-SessionId', $SessionId, '-OwnerSid', $ownerSid, '-StateRoot', ('"' + $StateRoot.TrimEnd('\') + '"')) | Out-Null
} catch {
    exit 1
}

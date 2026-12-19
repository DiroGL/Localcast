param(
    [Parameter(Mandatory = $true)][ValidateRange(1, 2147483647)][int]$OwnerPid,
    [Parameter(Mandatory = $true)][ValidatePattern('^[0-9a-fA-F-]{36}$')][string]$SessionId,
    [Parameter(Mandatory = $true)][ValidatePattern('^S-1-(\d+-)+\d+$')][string]$OwnerSid,
    [string]$StateRoot,
    # Panel port opened for LAN management: 3000, or 3050 when another program held 3000.
    [ValidateSet(3000, 3050)][int]$ManagementPort = 3000
)
$ErrorActionPreference = 'Stop'
$rootPath = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..\..'))
if ($StateRoot) { $rootPath = [IO.Path]::GetFullPath($StateRoot) }
$port = 3001
$ruleName = 'Localcast-LAN-' + ([BitConverter]::ToString([Security.Cryptography.SHA256]::Create().ComputeHash([Text.Encoding]::UTF8.GetBytes($rootPath.ToLowerInvariant())))).Replace('-', '').Substring(0, 16)
$guardRuleName = $ruleName + '-Untrusted'
$managementRuleName = $ruleName + '-Management'
$identity = [Security.Principal.WindowsIdentity]::GetCurrent()
if (-not ([Security.Principal.WindowsPrincipal]::new($identity)).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) { exit 5 }

Add-Type -TypeDefinition @'
using System;
using System.IO.Pipes;
using System.Runtime.InteropServices;
using System.Security.AccessControl;
using System.Security.Principal;
public static class LocalcastPipe {
    [DllImport("kernel32.dll", SetLastError=true)]
    public static extern bool GetNamedPipeClientProcessId(IntPtr pipe, out uint processId);
    public static NamedPipeServerStream Create(string name, string sid) {
        var acl = new PipeSecurity();
        acl.SetAccessRuleProtection(true, false);
        acl.AddAccessRule(new PipeAccessRule(new SecurityIdentifier(WellKnownSidType.NetworkSid, null), PipeAccessRights.FullControl, AccessControlType.Deny));
        acl.AddAccessRule(new PipeAccessRule(new SecurityIdentifier(sid), PipeAccessRights.ReadWrite, AccessControlType.Allow));
        acl.AddAccessRule(new PipeAccessRule(WindowsIdentity.GetCurrent().User, PipeAccessRights.FullControl, AccessControlType.Allow));
        acl.AddAccessRule(new PipeAccessRule(new SecurityIdentifier(WellKnownSidType.LocalSystemSid, null), PipeAccessRights.FullControl, AccessControlType.Allow));
        return new NamedPipeServerStream(name, PipeDirection.InOut, 1, PipeTransmissionMode.Byte, PipeOptions.Asynchronous, 8192, 8192, acl);
    }
    public static string Subnet(string address, int prefix) {
        var b = System.Net.IPAddress.Parse(address).GetAddressBytes();
        if (b.Length != 4 || prefix < 1 || prefix > 32) throw new ArgumentException("Subred IPv4 no admitida.");
        for (int i=0;i<4;i++) { int bits=Math.Max(0,Math.Min(8,prefix-i*8)); b[i]=(byte)(b[i] & (bits==0 ? 0 : 255 << (8-bits))); }
        return new System.Net.IPAddress(b).ToString()+"/"+prefix;
    }
}
'@

$owner = Get-Process -Id $OwnerPid -ErrorAction Stop
$ownerStarted = $owner.StartTime.ToUniversalTime().Ticks
$nodePath = $owner.Path
if ([IO.Path]::GetFileName($nodePath) -ne 'node.exe') { throw 'El proceso propietario no es Node.js.' }
$enabled = $false
$verified = $false
$network = $null
$networks = @()
$pipe = $null
$writer = $null
$reader = $null

function Test-OwnerAlive {
    try { $p = Get-Process -Id $OwnerPid -ErrorAction Stop; return ($p.StartTime.ToUniversalTime().Ticks -eq $ownerStarted) }
    catch { return $false }
}
function Get-OwnRule([string]$name = $ruleName, [string]$store = 'PersistentStore') {
    $found = @()
    try { $found += @(Get-NetFirewallRule -PolicyStore $store -Name $name -ErrorAction Stop) }
    catch { if ($_.CategoryInfo.Category -ne 'ObjectNotFound') { throw } }
    try { $found += @(Get-NetFirewallRule -PolicyStore $store -DisplayName $name -ErrorAction Stop) }
    catch { if ($_.CategoryInfo.Category -ne 'ObjectNotFound') { throw } }
    return @($found | Where-Object { $_ } | Sort-Object Name -Unique)
}
function Invoke-FirewallCommand([string[]]$nativeArguments) {
    $netshPath = Join-Path $env:WINDIR 'System32\netsh.exe'
    $output = @(& $netshPath @nativeArguments 2>&1)
    if ($LASTEXITCODE -ne 0) { throw ('No se pudo gestionar la regla de Localcast: ' + ($output -join ' ')) }
}
function Close-EmissionRule {
    $script:verified = $false
    foreach ($ownedName in @($ruleName, $guardRuleName, $managementRuleName)) {
        $existing = Get-OwnRule $ownedName
        foreach ($entry in @($existing)) {
            if (-not $entry) { continue }
            if ($entry.DisplayName -eq $ownedName) {
                Invoke-FirewallCommand @('advfirewall','firewall','delete','rule',('name=' + $ownedName))
            } else {
                # Compatibility cleanup for rules created by the earlier CIM backend.
                $entry | Remove-NetFirewallRule -ErrorAction Stop
            }
        }
    }
    foreach ($ownedName in @($ruleName, $guardRuleName, $managementRuleName)) {
        if (Get-OwnRule $ownedName) { throw 'No se ha podido confirmar la retirada de las reglas de Localcast.' }
    }
    $script:enabled = $false
    $script:verified = $true
    $script:network = $null
    $script:networks = @()
}
function Resolve-EmissionNetworks([string]$address) {
    $query = @{ AddressFamily = 'IPv4'; ErrorAction = 'Stop' }
    if ($address -ne 'all') {
        if ($address -notmatch '^\d{1,3}(\.\d{1,3}){3}$') { throw 'Dirección IPv4 no válida.' }
        $query.IPAddress = $address
    }
    $interfaces = @(Get-NetIPAddress @query | Where-Object { $_.IPAddress -notmatch '^(0\.|127\.|169\.254\.)' -and $_.AddressState -eq 'Preferred' })
    if (-not $interfaces.Count) { throw 'No hay interfaces IPv4 activas. Activa la red o Hamachi y vuelve a iniciar la emisión.' }
    foreach ($ip in $interfaces) {
        @{ address = [string]$ip.IPAddress; subnet = [LocalcastPipe]::Subnet($ip.IPAddress, $ip.PrefixLength); interfaceAlias = [string]$ip.InterfaceAlias }
    }
}
function Open-EmissionRule([string]$address, [bool]$managementLan = $false) {
    $script:verified = $false
    $selected = @(Resolve-EmissionNetworks $address)
    # Also removes the public/domain block used by older versions. Existing rules
    # are otherwise left alone; the server independently checks every peer subnet.
    Close-EmissionRule
    $script:verified = $false
    try {
        $localAddresses = (@($selected | ForEach-Object { $_.address } | Select-Object -Unique) -join ',')
        $remoteAddresses = (@($selected | ForEach-Object { $_.subnet } | Select-Object -Unique) -join ',')
        # Use the native Windows backend. The CIM writer returns invalid-handle /
        # referenced-object errors on some Windows builds. Each argument is separate.
        Invoke-FirewallCommand @('advfirewall','firewall','add','rule',('name=' + $ruleName),'dir=in','action=allow','enable=yes','profile=any','protocol=TCP',('localport=' + $port),('localip=' + $localAddresses),('remoteip=' + $remoteAddresses),('program=' + $nodePath),'edge=no')
        if ($managementLan) {
            $lan = @($selected | Where-Object { $_.address -match '^(10\.|192\.168\.|172\.(1[6-9]|2[0-9]|3[01])\.)' -and $_.interfaceAlias -notmatch '(?i)hamachi|vpn|tun|tap' })
            if ($lan.Count -gt 0) {
                $lanAddresses = (@($lan | ForEach-Object { $_.address }) -join ',')
                $lanSubnets = (@($lan | ForEach-Object { $_.subnet }) -join ',')
                Invoke-FirewallCommand @('advfirewall','firewall','add','rule',('name=' + $managementRuleName),'dir=in','action=allow','enable=yes','profile=any','protocol=TCP',('localport=' + $ManagementPort),('localip=' + $lanAddresses),('remoteip=' + $lanSubnets),('program=' + $nodePath),'edge=no')
                if (-not (Get-OwnRule $managementRuleName 'ActiveStore')) { throw 'La regla de gestión no está activa.' }
            }
        }
        $script:enabled = $true
        if (-not (Get-OwnRule $ruleName 'ActiveStore')) { throw 'La regla no está activa.' }
        $script:verified = $true
        $script:networks = @($selected)
        $script:network = $selected[0]
    } catch {
        $failure = $_
        try { [IO.File]::AppendAllText((Join-Path $rootPath 'runtime\logs\firewall.log'), ([DateTime]::UtcNow.ToString('o') + ' OPEN ' + $failure.FullyQualifiedErrorId + ' ' + $failure.InvocationInfo.PositionMessage + ' ' + $failure.Exception.Message + [Environment]::NewLine)) } catch {}
        try { Close-EmissionRule } catch { $script:verified = $false }
        throw $failure
    }
}
function Send-Reply($requestId, $ok, $message) {
    $reply = @{ id = $requestId; ok = $ok; connected = $true; enabled = $script:enabled; verified = $script:verified; message = $message; network = $script:network; networks = @($script:networks); ownerPid = $OwnerPid }
    $writer.WriteLine(($reply | ConvertTo-Json -Compress -Depth 5))
}

try {
    Close-EmissionRule
    $pipe = [LocalcastPipe]::Create(('Localcast-' + $SessionId), $OwnerSid)
    $connecting = $pipe.WaitForConnectionAsync()
    while (-not $connecting.Wait(250)) { if (-not (Test-OwnerAlive)) { exit } }
    [uint32]$clientId = 0
    if (-not [LocalcastPipe]::GetNamedPipeClientProcessId($pipe.SafePipeHandle.DangerousGetHandle(), [ref]$clientId) -or $clientId -ne $OwnerPid) { throw 'El cliente no pertenece a la sesión.' }
    $reader = [IO.StreamReader]::new($pipe, [Text.UTF8Encoding]::new($false))
    $writer = [IO.StreamWriter]::new($pipe, [Text.UTF8Encoding]::new($false))
    $writer.AutoFlush = $true
    $lastHeartbeat = [DateTime]::UtcNow
    $lastNetworkCheck = [DateTime]::UtcNow
    $pendingRead = $reader.ReadLineAsync()
    $finished = $false
    while (-not $finished -and (Test-OwnerAlive)) {
        if (([DateTime]::UtcNow - $lastHeartbeat).TotalSeconds -gt 20) { throw 'Se ha perdido la comunicación con el servidor.' }
        if ($enabled -and ([DateTime]::UtcNow - $lastNetworkCheck).TotalSeconds -ge 3) {
            $lastNetworkCheck = [DateTime]::UtcNow
            foreach ($scope in @($networks)) {
                $currentIp = Get-NetIPAddress -AddressFamily IPv4 -IPAddress $scope.address -ErrorAction Stop | Select-Object -First 1
                if ([LocalcastPipe]::Subnet($scope.address, $currentIp.PrefixLength) -ne $scope.subnet) {
                    Close-EmissionRule
                    $verified = $false
                    break
                }
            }
        }
        if (-not $pendingRead.Wait(250)) { continue }
        $line = $pendingRead.Result
        if ($null -eq $line) { break }
        if ($line.Length -gt 4096) { throw 'Petición demasiado grande.' }
        $request = $line | ConvertFrom-Json
        if ($null -eq $request.id -or $request.id -notmatch '^\d+$') { throw 'Identificador de petición no válido.' }
        $lastHeartbeat = [DateTime]::UtcNow
        try {
            switch ($request.action) {
                'status' { Send-Reply $request.id $true $(if ($enabled) { 'Puerto 3001 habilitado en las redes seleccionadas, en cualquier perfil.' } else { 'Auxiliar preparado. Puerto cerrado.' }) }
                'open' { Open-EmissionRule ([string]$request.address) ($request.managementLan -eq $true); Send-Reply $request.id $true 'Acceso LAN y VPN habilitado en todos los perfiles de Windows.' }
                'close' { Close-EmissionRule; Send-Reply $request.id $true 'Reglas de Localcast retiradas. Puerto cerrado.' }
                'shutdown' { Close-EmissionRule; Send-Reply $request.id $true 'Auxiliar cerrado.'; $finished = $true }
                default { Send-Reply $request.id $false 'Operación no permitida.' }
            }
        } catch {
            try { [IO.File]::AppendAllText((Join-Path $rootPath 'runtime\logs\firewall.log'), ([DateTime]::UtcNow.ToString('o') + ' REQUEST ' + $_.FullyQualifiedErrorId + ' ' + $_.InvocationInfo.PositionMessage + ' ' + $_.Exception.Message + [Environment]::NewLine)) } catch {}
            Send-Reply $request.id $false $_.Exception.Message
        }
        $lastHeartbeat = [DateTime]::UtcNow
        if (-not $finished) { $pendingRead = $reader.ReadLineAsync() }
    }
} catch {
    # No media URLs or credentials are included in the helper log.
    try { [IO.File]::AppendAllText((Join-Path $rootPath 'runtime\logs\firewall.log'), ([DateTime]::UtcNow.ToString('o') + ' ' + $_.Exception.Message + [Environment]::NewLine)) } catch {}
} finally {
    try { Close-EmissionRule } catch {}
    if ($writer) { $writer.Dispose() }
    if ($reader) { $reader.Dispose() }
    if ($pipe) { $pipe.Dispose() }
}

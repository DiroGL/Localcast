$ErrorActionPreference = 'Stop'
$rootPath = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
$helperPath = Join-Path $rootPath 'windows\firewall\FirewallHelper.ps1'
$errors = $null
$ast = [Management.Automation.Language.Parser]::ParseFile($helperPath, [ref]$null, [ref]$errors)
if ($errors.Count) { throw 'Firewall helper does not parse.' }
$typeCommand = $ast.Find({ param($node) $node -is [Management.Automation.Language.CommandAst] -and $node.GetCommandName() -eq 'Add-Type' }, $true)
Add-Type -TypeDefinition $typeCommand.CommandElements[2].Value
if ([LocalcastPipe]::Subnet('192.168.7.52', 24) -ne '192.168.7.0/24') { throw 'Incorrect LAN subnet.' }
if ([LocalcastPipe]::Subnet('25.27.183.33', 8) -ne '25.0.0.0/8') { throw 'Incorrect Hamachi subnet.' }
$sid = [Security.Principal.WindowsIdentity]::GetCurrent().User.Value
$testPipe = [LocalcastPipe]::Create(('Localcast-test-' + [Guid]::NewGuid().ToString()), $sid)
try {
    $acl = $testPipe.GetAccessControl()
    if (-not $acl.AreAccessRulesProtected) { throw 'Pipe ACL inherits access.' }
    $networkSid = [Security.Principal.SecurityIdentifier]::new([Security.Principal.WellKnownSidType]::NetworkSid, $null)
    $deny = @($acl.GetAccessRules($true, $true, [Security.Principal.SecurityIdentifier]) | Where-Object { $_.IdentityReference -eq $networkSid -and $_.AccessControlType -eq 'Deny' })
    if ($deny.Count -ne 1) { throw 'Network pipe access is not explicitly denied.' }
} finally { $testPipe.Dispose() }

# Load definitions only. The real privileged entry point is never executed.
foreach ($definition in $ast.FindAll({ param($node) $node -is [Management.Automation.Language.FunctionDefinitionAst] }, $true)) { Invoke-Expression $definition.Extent.Text }
# Keep simulated failures out of the running application's diagnostic log.
$rootPath = Join-Path $rootPath '.cache\mock-firewall-test-no-log'
$port = 3001
$ManagementPort = 3000
$ruleName = 'Localcast-Test-OwnRule'
$guardRuleName = $ruleName + '-Untrusted'
$managementRuleName = $ruleName + '-Management'
$nodePath = 'C:\Program Files\nodejs\node.exe'
$script:enabled = $false
$script:verified = $false
$script:network = $null
$script:networks = @()
$script:stored = @{ 'Other-Application' = [pscustomobject]@{ Name = 'Other-Application' } }
$script:created = $null
$script:createdRules = @{}
$script:removals = @()
$script:failCreation = $false
$script:interfaces = @(
    [pscustomobject]@{ IPAddress='192.168.7.52'; PrefixLength=24; InterfaceAlias='Ethernet'; AddressState='Preferred' },
    [pscustomobject]@{ IPAddress='25.27.183.33'; PrefixLength=8; InterfaceAlias='Hamachi'; AddressState='Preferred' },
    [pscustomobject]@{ IPAddress='127.0.0.1'; PrefixLength=8; InterfaceAlias='Loopback'; AddressState='Preferred' },
    [pscustomobject]@{ IPAddress='169.254.2.3'; PrefixLength=16; InterfaceAlias='Disconnected'; AddressState='Preferred' },
    [pscustomobject]@{ IPAddress='10.1.1.1'; PrefixLength=24; InterfaceAlias='Disabled'; AddressState='Invalid' }
)
function Get-NetIPAddress { param($AddressFamily, $IPAddress, $ErrorAction)
    if (-not $IPAddress) { return $script:interfaces }
    $found = @($script:interfaces | Where-Object { $_.IPAddress -eq $IPAddress })
    if (-not $found.Count) { throw 'Unknown address.' }
    return $found
}
function Get-NetConnectionProfile { throw 'The selected network profile must not restrict emission.' }
function Get-NetFirewallRule { param($PolicyStore, $Name, $DisplayName, $ErrorAction)
    if ($Name) { return $script:stored[$Name] }
    if ($DisplayName) { return @($script:stored.Values | Where-Object { $_.DisplayName -eq $DisplayName }) }
    throw 'Unrelated rules must not be queried or changed.'
}
function Invoke-FirewallCommand([string[]]$nativeArguments) {
    $values = @{}
    foreach ($argument in $nativeArguments) { if ($argument.Contains('=')) { $parts=$argument -split '=',2; $values[$parts[0]]=$parts[1] } }
    if ($nativeArguments[2] -eq 'delete') {
        foreach ($entry in @($script:stored.Values | Where-Object { $_.DisplayName -eq $values.name })) { $script:removals += $entry.DisplayName; $script:stored.Remove($entry.Name) }
        return
    }
    if ($nativeArguments[2] -ne 'add') { throw 'Unexpected native operation.' }
    $script:created = @{ Profile=$values.profile; Protocol=$values.protocol; LocalPort=$values.localport; Direction='Inbound'; Action=$values.action; Program=$values.program; EdgeTraversalPolicy='Block'; LocalAddress=$values.localip.Split(','); RemoteAddress=$values.remoteip.Split(',') }
    $script:createdRules[$values.name] = $script:created
    $script:stored[$values.name] = [pscustomobject]@{ Name=$values.name; DisplayName=$values.name }
    if ($script:failCreation) { throw 'Simulated rule creation failure.' }
}
function Remove-NetFirewallRule { [CmdletBinding()] param([Parameter(ValueFromPipeline=$true)]$InputObject)
    process { $script:removals += $InputObject.Name; $script:stored.Remove($InputObject.Name) }
}
function Assert-Closed {
    if ($script:enabled -or $script:stored.ContainsKey($ruleName) -or $script:stored.ContainsKey($guardRuleName) -or $script:stored.ContainsKey($managementRuleName)) { throw 'An owned rule remained active.' }
    if (-not $script:stored.ContainsKey('Other-Application')) { throw 'An unrelated rule was changed.' }
}

# Upgrade must remove the old public/domain block before creating an all-profile allow.
$script:stored[$guardRuleName] = [pscustomobject]@{ Name=$guardRuleName }
Open-EmissionRule '192.168.7.52'
if (-not $script:enabled -or -not $script:verified) { throw 'Rule not confirmed.' }
foreach ($pair in @{ Profile='Any'; Protocol='TCP'; LocalPort=3001; Direction='Inbound'; Action='Allow'; Program=$nodePath; EdgeTraversalPolicy='Block' }.GetEnumerator()) {
    if ($script:created[$pair.Key] -ne $pair.Value) { throw ('Incorrect rule setting: ' + $pair.Key) }
}
if (@($script:created.LocalAddress).Count -ne 1 -or @($script:created.LocalAddress) -notcontains '192.168.7.52') { throw 'Wrong local address.' }
if (@($script:created.RemoteAddress) -notcontains '192.168.7.0/24') { throw 'Wrong LAN peer scope.' }
if ($script:stored.ContainsKey($guardRuleName) -or $script:createdRules.ContainsKey($guardRuleName)) { throw 'The obsolete public/domain block is still used.' }
Close-EmissionRule
Assert-Closed

Open-EmissionRule 'all'
if ($script:networks.Count -ne 2) { throw 'LAN and Hamachi must be available simultaneously.' }
foreach ($ip in @('192.168.7.52','25.27.183.33')) { if (@($script:created.LocalAddress) -notcontains $ip) { throw 'Missing local interface.' } }
foreach ($subnet in @('192.168.7.0/24','25.0.0.0/8')) { if (@($script:created.RemoteAddress) -notcontains $subnet) { throw 'Missing peer subnet.' } }
if (@($script:created.RemoteAddress) -contains 'Any') { throw 'Remote access must remain limited to the chosen networks.' }
Close-EmissionRule
Assert-Closed

Open-EmissionRule '25.27.183.33'
if ($script:networks.Count -ne 1 -or $script:network.interfaceAlias -ne 'Hamachi') { throw 'Hamachi-only selection was not honored.' }
Close-EmissionRule
Assert-Closed
foreach ($bad in @('127.0.0.1','169.254.2.3','10.1.1.1','8.8.8.8','all; unexpected')) {
    $rejected = $false
    try { Open-EmissionRule $bad } catch { $rejected = $true }
    if (-not $rejected) { throw 'An invalid or unavailable interface was accepted.' }
    Assert-Closed
}
$script:failCreation = $true
$rejected = $false
try { Open-EmissionRule 'all' } catch { $rejected = $true }
if (-not $rejected) { throw 'A rule creation failure was not reported.' }
Assert-Closed
$script:failCreation = $false
$script:createdRules = @{}
Open-EmissionRule 'all' $true
$management = $script:createdRules[$managementRuleName]
if (-not $management -or $management.LocalPort -ne 3000) { throw 'Management port was not opened.' }
if ($management.LocalAddress.Count -ne 1 -or $management.LocalAddress[0] -ne '192.168.7.52') { throw 'Management must exclude Hamachi.' }
if ($management.RemoteAddress.Count -ne 1 -or $management.RemoteAddress[0] -ne '192.168.7.0/24') { throw 'Management must stay in the LAN subnet.' }
Close-EmissionRule
Assert-Closed
# Another program held 3000, so the panel moved to 3050: management follows it.
$ManagementPort = 3050
$script:createdRules = @{}
Open-EmissionRule 'all' $true
if ($script:createdRules[$managementRuleName].LocalPort -ne 3050) { throw 'Management did not follow the panel to 3050.' }
Close-EmissionRule
Assert-Closed
$ManagementPort = 3000
$script:createdRules = @{}
Open-EmissionRule 'all' $false
if ($script:createdRules.ContainsKey($managementRuleName)) { throw 'Disabled management opened a rule.' }
Close-EmissionRule
Assert-Closed
if (@($script:removals | Where-Object { $_ -notin @($ruleName,$guardRuleName,$managementRuleName) }).Count) { throw 'An unrelated rule was removed.' }
Write-Output 'PASS: pipe ACL, LAN/Hamachi subnet scope, all Windows profiles, concurrent adapters, single-adapter selection, cleanup of obsolete blocks, partial-failure rollback and preservation of unrelated rules. No real firewall rule was read or changed.'

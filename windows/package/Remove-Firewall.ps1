param(
    [Parameter(Mandatory = $true)][string]$StateRoot,
    [switch]$CheckOnly
)
$ErrorActionPreference = 'Stop'
$statePath = [IO.Path]::GetFullPath($StateRoot)
$ruleName = 'Localcast-LAN-' + ([BitConverter]::ToString([Security.Cryptography.SHA256]::Create().ComputeHash([Text.Encoding]::UTF8.GetBytes($statePath.ToLowerInvariant())))).Replace('-', '').Substring(0, 16)

function Find-OwnedRules([string]$Name) {
    $found = @()
    foreach ($property in @('Name', 'DisplayName')) {
        try {
            $query = @{ PolicyStore = 'PersistentStore'; ErrorAction = 'Stop' }
            $query[$property] = $Name
            $found += @(Get-NetFirewallRule @query)
        } catch {
            if ($_.CategoryInfo.Category -ne 'ObjectNotFound') { throw }
        }
    }
    return @($found | Sort-Object Name -Unique)
}

function Remove-OwnedRules {
    foreach ($name in @($ruleName, ($ruleName + '-Untrusted'), ($ruleName + '-Management'))) {
        foreach ($entry in @(Find-OwnedRules $name)) {
            if ($entry.Name -ne $name -and $entry.DisplayName -ne $name) { throw 'Regla ajena a Localcast.' }
            $entry | Remove-NetFirewallRule -ErrorAction Stop
        }
        if (@(Find-OwnedRules $name).Count) { throw 'No se pudo confirmar la retirada de la regla.' }
    }
}

try {
    $existing = @()
    foreach ($name in @($ruleName, ($ruleName + '-Untrusted'), ($ruleName + '-Management'))) { $existing += @(Find-OwnedRules $name) }
    if ($CheckOnly) { if ($existing.Count) { exit 2 } else { exit 0 } }
    if ($existing.Count) {
        $identity = [Security.Principal.WindowsIdentity]::GetCurrent()
        if (-not ([Security.Principal.WindowsPrincipal]::new($identity)).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) { exit 5 }
        Remove-OwnedRules
    }
    exit 0
} catch { exit 1 }

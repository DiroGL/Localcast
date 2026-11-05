$ErrorActionPreference = 'Stop'
$projectRoot = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
$scriptFile = Join-Path $projectRoot 'windows\package\Remove-Firewall.ps1'
$parseErrors = $null
$ast = [Management.Automation.Language.Parser]::ParseFile($scriptFile, [ref]$null, [ref]$parseErrors)
if ($parseErrors.Count) { throw 'Uninstall firewall script does not parse.' }
# Load functions only: never execute the script entry point or request elevation.
foreach ($definition in $ast.FindAll({ param($node) $node -is [Management.Automation.Language.FunctionDefinitionAst] }, $true)) {
    Invoke-Expression $definition.Extent.Text
}
$ruleName = 'Localcast-Uninstall-Test'
$script:rules = @{
    'ours' = [pscustomobject]@{ Name = $ruleName; DisplayName = $ruleName }
    'legacy' = [pscustomobject]@{ Name = 'Legacy-Guid'; DisplayName = ($ruleName + '-Untrusted') }
    'management' = [pscustomobject]@{ Name = ($ruleName + '-Management'); DisplayName = ($ruleName + '-Management') }
    'unrelated' = [pscustomobject]@{ Name = 'Other-App'; DisplayName = 'Other-App' }
}
$script:failRemoval = $false
function Get-NetFirewallRule {
    param($PolicyStore, $Name, $DisplayName, $ErrorAction)
    return @($script:rules.Values | Where-Object { ($Name -and $_.Name -eq $Name) -or ($DisplayName -and $_.DisplayName -eq $DisplayName) })
}
function Remove-NetFirewallRule {
    param([Parameter(ValueFromPipeline = $true)]$InputObject)
    process {
        if ($script:failRemoval) { throw 'Simulated failure' }
        $entry = $InputObject
        if ($entry.Name -eq 'Other-App') { throw 'Attempted to remove another application rule' }
        foreach ($key in @($script:rules.Keys)) { if ($script:rules[$key].Name -eq $entry.Name) { $script:rules.Remove($key) } }
    }
}
Remove-OwnedRules
if ($script:rules.Count -ne 1 -or -not $script:rules.ContainsKey('unrelated')) { throw 'Unrelated rules were changed.' }
Remove-OwnedRules
if ($script:rules.Count -ne 1) { throw 'Cleanup is not idempotent.' }
$script:rules['ours'] = [pscustomobject]@{ Name = $ruleName; DisplayName = $ruleName }
$script:failRemoval = $true
$failed = $false
try { Remove-OwnedRules } catch { $failed = $true }
if (-not $failed -or -not $script:rules.ContainsKey('ours') -or -not $script:rules.ContainsKey('unrelated')) { throw 'Removal failure was not reported safely.' }
Write-Output 'PASS: uninstall removes only its two exact rule names, handles legacy names, preserves other applications and reports failures. Firewall simulated; no UAC.'

param([Parameter(Mandatory=$true)][string]$SessionId, [Parameter(Mandatory=$true)][int]$OwnerPid)
$ErrorActionPreference = 'Stop'
$rootPath = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
$ast = [Management.Automation.Language.Parser]::ParseFile((Join-Path $rootPath 'windows\firewall\FirewallHelper.ps1'), [ref]$null, [ref]$null)
$definition = $ast.Find({ param($node) $node -is [Management.Automation.Language.CommandAst] -and $node.GetCommandName() -eq 'Add-Type' }, $true)
Add-Type -TypeDefinition $definition.CommandElements[2].Value
$sid = [Security.Principal.WindowsIdentity]::GetCurrent().User.Value
$pipe = [LocalcastPipe]::Create(('Localcast-' + $SessionId), $sid)
$reader = $null
$writer = $null
try {
    $connecting = $pipe.WaitForConnectionAsync()
    if (-not $connecting.Wait(15000)) { throw 'No pipe client arrived.' }
    [uint32]$client = 0
    if (-not [LocalcastPipe]::GetNamedPipeClientProcessId($pipe.SafePipeHandle.DangerousGetHandle(), [ref]$client) -or $client -ne $OwnerPid) { throw 'Wrong pipe client identity.' }
    $reader = [IO.StreamReader]::new($pipe, [Text.UTF8Encoding]::new($false))
    $writer = [IO.StreamWriter]::new($pipe, [Text.UTF8Encoding]::new($false)); $writer.AutoFlush = $true
    $enabled = $false
    while ($true) {
        $line = $reader.ReadLine()
        if ($null -eq $line) { break }
        $request = $line | ConvertFrom-Json
        $ok = $true
        switch ($request.action) {
            'open' { $enabled = $true }
            'close' { $enabled = $false }
            'status' {}
            'shutdown' { $enabled = $false }
            default { $ok = $false }
        }
        $writer.WriteLine((@{ id=$request.id; ok=$ok; ownerPid=$OwnerPid; connected=$true; enabled=$enabled; verified=$true; message='Simulated firewall; real Windows named pipe.' } | ConvertTo-Json -Compress))
        if ($request.action -eq 'shutdown') { break }
    }
} finally { if ($writer) { $writer.Dispose() }; if ($reader) { $reader.Dispose() }; $pipe.Dispose() }

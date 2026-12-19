$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms
$rootPath = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..\..'))
try {
    $identity = [Security.Principal.WindowsIdentity]::GetCurrent()
    if (([Security.Principal.WindowsPrincipal]::new($identity)).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
        throw 'Abre Iniciar.cmd normalmente, sin usar Ejecutar como administrador. Solo el auxiliar del firewall debe elevar sus permisos.'
    }
    $node = (Get-Command node.exe -ErrorAction Stop).Source
    $serverFile = Join-Path $rootPath 'dist\apps\server\src\index.js'
    if (-not (Test-Path -LiteralPath $serverFile -PathType Leaf)) { throw 'Primero ejecuta Preparar.cmd para instalar y compilar la aplicacion.' }
    # The panel uses 3000; when another program already holds it, 3050 (as the packaged launcher).
    $panelPorts = @(3000, 3050)
    $listening = @([Net.NetworkInformation.IPGlobalProperties]::GetIPGlobalProperties().GetActiveTcpListeners() | ForEach-Object { $_.Port })
    foreach ($candidate in $panelPorts) {
        if ($listening -notcontains $candidate) { continue }
        try {
            $existing = Invoke-RestMethod -Uri "http://127.0.0.1:$candidate/api/health" -TimeoutSec 2
            if ($existing.name -eq 'localcast') { Start-Process "http://127.0.0.1:$candidate"; exit }
        } catch {}
    }
    $adminPort = $panelPorts | Where-Object { $listening -notcontains $_ } | Select-Object -First 1
    if (-not $adminPort) { throw 'Los puertos 3000 y 3050 estan ocupados por otros programas. Cierra uno de ellos y vuelve a abrir Localcast.' }
    # Only the normal server starts here. Emitir requests the elevated helper on demand.
    $sessionId = [Guid]::NewGuid().ToString()
    $env:LOCALCAST_SESSION_ID = $sessionId
    Remove-Item Env:LOCALCAST_TEST -ErrorAction SilentlyContinue
    $env:LOCALCAST_ADMIN_PORT = [string]$adminPort
    Remove-Item Env:LOCALCAST_VIEWER_PORT -ErrorAction SilentlyContinue
    $server = Start-Process -FilePath $node -ArgumentList @('--disable-warning=ExperimentalWarning', ('"' + $serverFile + '"')) -WorkingDirectory $rootPath -WindowStyle Hidden -RedirectStandardOutput (Join-Path $rootPath 'runtime\logs\server.log') -RedirectStandardError (Join-Path $rootPath 'runtime\logs\server-error.log') -PassThru
    $ready = $false
    for ($attempt = 0; $attempt -lt 50; $attempt++) {
        if ($server.HasExited) { throw 'El servidor no pudo iniciarse. Revisa runtime\logs\server-error.log.' }
        try {
            $health = Invoke-RestMethod -Uri "http://127.0.0.1:$adminPort/api/health" -TimeoutSec 1
            if ($health.name -eq 'localcast' -and $health.pid -eq $server.Id) { $ready = $true; break }
        } catch {}
        Start-Sleep -Milliseconds 200
    }
    if (-not $ready) { Stop-Process -Id $server.Id -ErrorAction SilentlyContinue; throw "El panel no respondio a tiempo. Comprueba que el puerto $adminPort este disponible." }
    Start-Process "http://127.0.0.1:$adminPort"
} catch {
    [Windows.Forms.MessageBox]::Show($_.Exception.Message, 'Localcast no pudo iniciarse', 'OK', 'Error') | Out-Null
    exit 1
}

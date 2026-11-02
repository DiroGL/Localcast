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
    try {
        $existing = Invoke-RestMethod -Uri 'http://127.0.0.1:3000/api/health' -TimeoutSec 2
        if ($existing.name -eq 'localcast') { Start-Process 'http://127.0.0.1:3000'; exit }
    } catch {}
    # Only the normal server starts here. Emitir requests the elevated helper on demand.
    $sessionId = [Guid]::NewGuid().ToString()
    $env:LOCALCAST_SESSION_ID = $sessionId
    Remove-Item Env:LOCALCAST_TEST -ErrorAction SilentlyContinue
    Remove-Item Env:LOCALCAST_ADMIN_PORT -ErrorAction SilentlyContinue
    Remove-Item Env:LOCALCAST_VIEWER_PORT -ErrorAction SilentlyContinue
    $server = Start-Process -FilePath $node -ArgumentList @('--disable-warning=ExperimentalWarning', ('"' + $serverFile + '"')) -WorkingDirectory $rootPath -WindowStyle Hidden -RedirectStandardOutput (Join-Path $rootPath 'runtime\logs\server.log') -RedirectStandardError (Join-Path $rootPath 'runtime\logs\server-error.log') -PassThru
    $ready = $false
    for ($attempt = 0; $attempt -lt 50; $attempt++) {
        if ($server.HasExited) { throw 'El servidor no pudo iniciarse. Revisa runtime\logs\server-error.log.' }
        try {
            $health = Invoke-RestMethod -Uri 'http://127.0.0.1:3000/api/health' -TimeoutSec 1
            if ($health.name -eq 'localcast' -and $health.pid -eq $server.Id) { $ready = $true; break }
        } catch {}
        Start-Sleep -Milliseconds 200
    }
    if (-not $ready) { Stop-Process -Id $server.Id -ErrorAction SilentlyContinue; throw 'El panel no respondio a tiempo. Comprueba que el puerto 3000 este disponible.' }
    Start-Process 'http://127.0.0.1:3000'
} catch {
    [Windows.Forms.MessageBox]::Show($_.Exception.Message, 'Localcast no pudo iniciarse', 'OK', 'Error') | Out-Null
    exit 1
}

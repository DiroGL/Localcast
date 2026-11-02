@echo off
cd /d "%~dp0"
echo Preparando Localcast dentro de esta carpeta...
where node.exe >nul 2>nul
if errorlevel 1 goto missingnode
call npm.cmd ci
if errorlevel 1 goto failed
call npm.cmd run setup:media
if errorlevel 1 goto failed
call npm.cmd run build
if errorlevel 1 goto failed
call npm.cmd run import
if errorlevel 1 goto failed
echo.
echo Todo preparado. Abre Iniciar.cmd normalmente, sin ejecutar como administrador.
pause
exit /b 0
:missingnode
echo Necesitas Node.js 22.13 o posterior. Instala una version LTS desde nodejs.org.
pause
exit /b 1
:failed
echo.
echo No se pudo completar la preparacion. Revisa el mensaje anterior.
pause
exit /b 1

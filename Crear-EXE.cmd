@echo off
setlocal
cd /d "%~dp0"
echo Creando el ejecutable de Localcast para Windows x64...
where node.exe >nul 2>nul
if errorlevel 1 goto missingnode
call npm.cmd ci --prefer-offline --no-audit --no-fund
if errorlevel 1 goto failed
call npm.cmd run package:windows
if errorlevel 1 goto failed
echo.
echo Listo: release\Localcast.exe
echo Comparte solo ese archivo. Tus listas y datos personales no se incluyen.
if /i not "%~1"=="--no-pause" pause
exit /b 0
:missingnode
echo Necesitas Node.js 22.13 o posterior para crear el paquete.
goto failed
:failed
echo.
echo No se pudo crear el EXE. Revisa el error anterior.
if /i not "%~1"=="--no-pause" pause
exit /b 1

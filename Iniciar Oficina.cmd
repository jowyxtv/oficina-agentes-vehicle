@echo off
rem Abre Oficina Agentes Vehicle. La primera vez instala lo necesario (tarda un par de minutos).
cd /d "%~dp0"

where node >nul 2>nul
if errorlevel 1 (
  echo.
  echo  Falta Node.js. Instalalo desde https://nodejs.org ^(version LTS^) y vuelve a abrir este archivo.
  echo.
  pause
  exit /b 1
)

if not exist "node_modules\electron\dist\electron.exe" (
  echo Primera vez: instalando Oficina Agentes Vehicle...
  call npm install --no-fund --no-audit
  if errorlevel 1 goto error
  call node node_modules\electron\install.js
  if errorlevel 1 goto error
)

start "" "node_modules\electron\dist\electron.exe" "%~dp0."
exit /b 0

:error
echo.
echo  La instalacion ha fallado. Revisa tu conexion a internet y vuelve a intentarlo.
pause
exit /b 1

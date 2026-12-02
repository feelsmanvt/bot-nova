@echo off
title Tunnel nocturne.velox-panel.org
cd /d "%~dp0"

if not exist "config.yml" (
  echo [tunnel] Configuration absente : creation du tunnel Nocturne...
  powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0setup-tunnel.ps1"
  if errorlevel 1 (pause & exit /b 1)
)

set "CF=cloudflared"
where cloudflared >nul 2>nul || set "CF=C:\Program Files (x86)\cloudflared\cloudflared.exe"

:loop
"%CF%" tunnel --config "%~dp0config.yml" run
echo Tunnel arrete, relance dans 5 secondes...
ping -n 6 127.0.0.1 >nul
goto loop

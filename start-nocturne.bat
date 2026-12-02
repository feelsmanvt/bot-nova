@echo off
chcp 65001 >nul
setlocal EnableExtensions
title Bot Nocturne
cd /d "%~dp0"

where node >nul 2>nul
if errorlevel 1 (
  echo [nocturne] Installation de Node.js LTS via winget...
  winget install --id OpenJS.NodeJS.LTS -e --accept-source-agreements --accept-package-agreements
  where node >nul 2>nul || (echo [ERREUR] Node.js introuvable. & pause & exit /b 1)
)

if not exist ".env" (
  copy /y ".env.example" ".env" >nul
  echo [ERREUR] Fichier .env cree a partir de .env.example : remplis DISCORD_TOKEN, CLIENT_ID, CLIENT_SECRET et SESSION_SECRET puis relance.
  pause
  exit /b 1
)

:loop
rem Verification des dependances, mise a jour depuis GitHub et compilation si besoin.
node scripts\ensure.js
if errorlevel 1 (
  echo [nocturne] Preparation impossible, nouvel essai dans 30 secondes...
  ping -n 31 127.0.0.1 >nul
  goto loop
)
node dist\index.js
echo [nocturne] Bot arrete (code %errorlevel%), relance dans 5 secondes...
ping -n 6 127.0.0.1 >nul
goto loop

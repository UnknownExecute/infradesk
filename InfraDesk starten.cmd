@echo off
chcp 65001 >nul
title InfraDesk
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo Node.js fehlt. Bitte Version 22 von https://nodejs.org installieren.
  pause
  exit /b 1
)
set CI=true
set INFRADESK_OPEN=1
echo InfraDesk wird vorbereitet. Beim ersten Mal dauert das etwas.
call npx --yes pnpm@10.28.0 install --frozen-lockfile --reporter=silent
if errorlevel 1 (
  echo Die Vorbereitung ist fehlgeschlagen. Besteht eine Internetverbindung?
  pause
  exit /b 1
)
echo.
echo Dieses Fenster offen lassen, solange du mit InfraDesk arbeitest. Beenden mit Strg+C.
echo.
call npx --yes pnpm@10.28.0 --silent start
pause

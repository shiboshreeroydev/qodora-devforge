@echo off
title Qodora DevForge
cd /d %~dp0
where node >nul 2>nul || (echo Node.js 18+ is required. Install from https://nodejs.org & pause & exit /b 1)
if "%PORT%"=="" set PORT=3000
echo Starting Qodora DevForge at http://localhost:%PORT%
start "" http://localhost:%PORT%
node server.js
pause

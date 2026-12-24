@echo off
cd /d "%~dp0"
where node >nul 2>&1
if errorlevel 1 (echo Node.js 18 or newer is required. & pause & exit /b 1)
echo Open http://127.0.0.1:6180/
echo Keep this window open. Press Ctrl+C to stop.
node server.js
pause

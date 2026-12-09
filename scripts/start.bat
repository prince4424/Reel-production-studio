@echo off
REM Local start for Windows. Needs Node.js 20.19+ and FFmpeg (winget install Gyan.FFmpeg).
cd /d "%~dp0\.."
where node >nul 2>nul || (echo Install Node.js 20.19 or newer from https://nodejs.org & exit /b 1)
where ffmpeg >nul 2>nul || (echo Install FFmpeg: winget install Gyan.FFmpeg & exit /b 1)
if not exist node_modules call npm install
call npm run build
echo Open http://localhost:8080
node server\dist\index.js

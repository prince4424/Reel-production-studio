#!/usr/bin/env bash
# Local start for Linux / macOS. Needs Node.js 20.19+ and FFmpeg installed.
set -e
cd "$(dirname "$0")/.."
command -v node >/dev/null || { echo "Install Node.js 20.19 or newer: https://nodejs.org"; exit 1; }
command -v ffmpeg >/dev/null || { echo "Install FFmpeg (macOS: brew install ffmpeg, Ubuntu: sudo apt install ffmpeg)"; exit 1; }
[ -d node_modules ] || npm install
npm run build
echo "Open http://localhost:${PORT:-8080}"
node server/dist/index.js

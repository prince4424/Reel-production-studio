#!/usr/bin/env bash
# Starts the app in the background inside GitHub Codespaces (port 8080, private to your GitHub account).
# Media lives in /workspaces/reel-studio-data, which survives stopping and restarting the codespace.
set -e
cd "$(dirname "$0")/.."
mkdir -p "${DATA_DIR:-/workspaces/reel-studio-data}"
if [ ! -f server/dist/index.js ] || [ ! -f web/dist/index.html ]; then npm run build; fi
pkill -f "node server/dist/index.js" 2>/dev/null || true
nohup node server/dist/index.js > /tmp/reel-studio.log 2>&1 &
echo "Reel Studio is starting on port 8080 (log: /tmp/reel-studio.log)"

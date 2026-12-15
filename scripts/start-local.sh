#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
export NEIGONG_HR_HOST="${NEIGONG_HR_HOST:-127.0.0.1}"
export NEIGONG_HR_PORT="${NEIGONG_HR_PORT:-8095}"
export NEIGONG_HR_DATABASE_URL="${NEIGONG_HR_DATABASE_URL:-postgres://neigong@127.0.0.1:55439/neigong_hr}"
export NEIGONG_DATABASE_URL="$NEIGONG_HR_DATABASE_URL"

if [ ! -f "$ROOT_DIR/webui/dist/index.html" ]; then
  echo "[NeiGong-HR] Building WebUI..."
  (cd "$ROOT_DIR/webui" && npx vite build)
fi

echo "[NeiGong-HR] Seeding clean-room HR demo data (idempotent)..."
node "$ROOT_DIR/scripts/seed-hr-demo.js"

echo "[NeiGong-HR] Starting server on http://${NEIGONG_HR_HOST}:${NEIGONG_HR_PORT} ..."
exec node "$ROOT_DIR/src/server/cli.js"

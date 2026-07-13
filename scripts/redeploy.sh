#!/usr/bin/env bash
#
# eduscola2 redeploy — called manually or by the AI Fixer after a successful
# auto-fix (AI_FIXER_REDEPLOY=true). Two modes, picked automatically:
#
#   compose  — the production stack (docker-compose.yml) is running: rebuild the
#              images and restart core/gateway/web. Caddy keeps serving during
#              the swap; no config change needed (subdomain routing is wildcard).
#   local    — dev/staging host running via ts-node/pm2: rebuild the web bundle
#              and restart the pm2 processes if they exist.
#
# Env: COMPOSE (default "docker compose"), PM2_CORE / PM2_GATEWAY (process
# names, default eduscola-core / eduscola-gateway).
set -euo pipefail

cd "$(dirname "$0")/.."
COMPOSE="${COMPOSE:-docker compose}"

echo "[$(date -Iseconds)] redeploy: typecheck first (never ship a broken build)"
npm run build

if $COMPOSE ps --status running 2>/dev/null | grep -q core; then
  echo "[$(date -Iseconds)] redeploy: compose mode — rebuilding + restarting services"
  $COMPOSE build core gateway web
  $COMPOSE up -d core gateway web
else
  echo "[$(date -Iseconds)] redeploy: local mode — rebuilding web bundle"
  npm run build --workspace apps/web
  if command -v pm2 >/dev/null 2>&1; then
    pm2 restart "${PM2_CORE:-eduscola-core}" 2>/dev/null || true
    pm2 restart "${PM2_GATEWAY:-eduscola-gateway}" 2>/dev/null || true
    pm2 restart eduscola-ai-fixer 2>/dev/null || true
  fi
fi

echo "[$(date -Iseconds)] redeploy: done"

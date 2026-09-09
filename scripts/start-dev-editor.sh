#!/usr/bin/env bash
# Start the Dev Editor service (the "describe a change on this page" panel of
# the DEV stack) under PM2. Loopback-only; the SPA reaches it through Vite's
# /__dev-editor proxy, so nothing is opened in the firewall.
#   ./scripts/start-dev-editor.sh
set -euo pipefail
cd "$(dirname "$0")/.."

if pm2 describe eduscola2-dev-editor >/dev/null 2>&1; then
  pm2 restart eduscola2-dev-editor --update-env
else
  pm2 start automation/dev-editor.ecosystem.config.cjs
fi
pm2 save >/dev/null 2>&1 || true
echo "Dev Editor running on 127.0.0.1:4090 — open the dev app (Vite :5180) as an Admin and click the wand, bottom-left."

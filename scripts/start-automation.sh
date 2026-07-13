#!/usr/bin/env bash
# Start the AI Fixer watcher under PM2 (the AutoFeed pattern).
set -euo pipefail
cd "$(dirname "$0")/.."
pm2 start automation/ecosystem.config.cjs
pm2 save
echo "AI Fixer watcher started. Logs: pm2 logs eduscola-ai-fixer"

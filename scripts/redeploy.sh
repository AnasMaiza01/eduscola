#!/usr/bin/env bash
#
# scripts/redeploy.sh — thin forwarder to ../deploy.sh, the single deploy
# script at the repo root. Keeps this filename because the watcher hard-codes it. Called by the AI Fixer watcher after a successful auto-fix
# (automation/src/feedback-watcher.js) and referenced from CLAUDE.md.
#
# It used to be a SECOND implementation that guessed between a Docker Compose
# stack and pm2 processes named eduscola-core / eduscola-gateway. Neither exists
# on this host (the live process is eduscola2-prod), so its pm2 branch ended in
# `|| true` and the watcher reported a successful redeploy having restarted
# nothing. Forwarding means there is one deploy path, and it is the one that is
# actually exercised by hand.
set -euo pipefail

exec "$(dirname "$0")/../deploy.sh" "$@"

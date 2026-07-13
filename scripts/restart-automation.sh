#!/usr/bin/env bash
# Restart the AI Fixer watcher.
set -euo pipefail
pm2 restart eduscola-ai-fixer

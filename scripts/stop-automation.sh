#!/usr/bin/env bash
# Stop the AI Fixer watcher.
set -euo pipefail
pm2 stop eduscola-ai-fixer

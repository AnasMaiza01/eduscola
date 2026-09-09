#!/usr/bin/env bash
# Stop the Dev Editor service. A running job's agent process is killed with it.
set -euo pipefail
pm2 delete eduscola2-dev-editor >/dev/null 2>&1 && echo "Dev Editor stopped." || echo "Dev Editor was not running."
pm2 save >/dev/null 2>&1 || true

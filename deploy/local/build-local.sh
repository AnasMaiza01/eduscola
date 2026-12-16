#!/usr/bin/env bash
# Reproducible local production build.
# Backend: compiled JavaScript (node, not ts-node). Frontends: Vite bundles.
# The compiled server stays in dist/. Customer data stays in LOCAL_DATA_DIR.
set -euo pipefail
cd "$(dirname "$0")/../.."
npm run build
npm run build:standalone
npm run web:typecheck
npm run admin:typecheck
npm run build --prefix apps/web
npm run build --prefix apps/admin
echo "standalone server: dist/apps/server/src/dev.js"
echo "web bundle: apps/web/dist"
echo "admin bundle: apps/admin/dist"

#!/usr/bin/env bash
# Reproducible local production build.
# Backend: typecheck (the server runs TypeScript via ts-node, the same entry
# the hosted process uses). Frontends: Vite production bundles.
set -euo pipefail
cd "$(dirname "$0")/../.."
npm run build
npm run web:typecheck
npm run admin:typecheck
npm run build --prefix apps/web
npm run build --prefix apps/admin
echo "web bundle: apps/web/dist"
echo "admin bundle: apps/admin/dist"

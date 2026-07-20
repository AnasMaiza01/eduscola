#!/usr/bin/env bash
#
# deploy.sh — THE deploy script. Rebuilds and restarts EduScola on
# https://test.admin.iteam.courses (nginx + pm2 + system Postgres).
#
#   ./deploy.sh
#
# Safe to run as often as you like. Does not touch nginx or the other
# iteam.courses sites. scripts/redeploy.sh (used by the AI Fixer watcher)
# forwards here, so there is exactly one deploy path to keep working.
#
# There used to be a second script, deploy.sh, that stood up a Docker Compose
# stack (postgres + nats + caddy) on a fresh VPS. This host does not run Docker
# — it runs pm2 behind the existing nginx — so that script deployed to
# infrastructure that was never here. It was removed; docker-compose.prod.yml
# and deploy/Caddyfile.prod remain in the tree if a containerised host is ever
# wanted (see DEPLOYMENT.md).
set -euo pipefail
cd "$(dirname "$0")"

case "${1:-}" in
  -h|--help) grep '^#' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
  "") ;;
  *) echo "unknown option: $1 (try --help)" >&2; exit 1 ;;
esac

DOMAIN=test.admin.iteam.courses          # where the app is served
BASE_DOMAIN=iteam.courses                # tenant subdomains are {code}.$BASE_DOMAIN
WEB_ROOT=/var/www/test.admin.iteam.courses   # nginx serves the SPA from HERE, not apps/web/dist
BACKOFFICE_ROOT=/var/www/eduscola-backoffice     # loopback-only vhost (127.0.0.1:8081), NOT public
PM2_APP=eduscola2-prod                   # the process nginx proxies to (127.0.0.1:4020)

echo "▶ 1/7  Config"
# The gateway must know the base domain, or it reads "test" out of
# test.admin.iteam.courses and 403s every request with
# "Token does not belong to this tenant subdomain".
grep -q '^PUBLIC_DOMAIN=' .env || echo "PUBLIC_DOMAIN=$BASE_DOMAIN" >> .env
ENV_DOMAIN=$(grep '^PUBLIC_DOMAIN=' .env | cut -d= -f2)
echo "   .env PUBLIC_DOMAIN=$ENV_DOMAIN"
# ...but PM2's ecosystem `env:` block is injected into process.env BEFORE dotenv
# runs, and dotenv does not overwrite existing vars — so whatever the PM2 config
# says WINS and the line above is inert. Report the disagreement instead of
# implying .env is in force. Harmless while the app is served from a single
# domain (both values resolve to "no tenant subdomain"), but it silently breaks
# {code}.$BASE_DOMAIN tenant routing, so it should be visible at deploy time.
PM2_CONF=/root/eduscola2-prod.config.cjs
if [ -f "$PM2_CONF" ]; then
  PM2_DOMAIN=$(grep -o "PUBLIC_DOMAIN: *'[^']*'" "$PM2_CONF" | sed "s/.*'\(.*\)'/\1/")
  if [ -n "$PM2_DOMAIN" ] && [ "$PM2_DOMAIN" != "$ENV_DOMAIN" ]; then
    echo "   ! PM2 config sets PUBLIC_DOMAIN=$PM2_DOMAIN and OVERRIDES .env"
    echo "     tenant subdomains ({code}.$BASE_DOMAIN) will not resolve until they agree"
  fi
fi

echo "▶ 2/7  Dependencies"
npm install --no-audit --no-fund

echo "▶ 3/7  Database migrations"
npm run prisma:generate
npm run prisma:migrate                   # control-plane + every tenant schema

echo "▶ 4/7  Build"
npm run build                            # typecheck — stops here if the tree is broken
VITE_GATEWAY_URL="https://$DOMAIN/api" \
VITE_PUBLIC_DOMAIN="$BASE_DOMAIN" \
  npm run build --workspace @eduscola/web

echo "▶ 4b/7 Build the Super Admin backoffice (loopback-only)"
# The backoffice is NOT public. It is served by the 127.0.0.1:8081 vhost
# (/etc/nginx/sites-available/eduscola-backoffice-local) and reached over an SSH
# tunnel. Built at base '/' with a RELATIVE api base (.env.production), so the
# SPA and /api share one origin and no CORS is involved.
#   ssh -L 8081:127.0.0.1:8081 root@<server>   →   http://localhost:8081
# Do NOT publish this bundle under $WEB_ROOT — that would put the platform-owner
# panel back on the public internet.
ADMIN_BASE=/ npm run build --workspace @eduscola/admin

echo "▶ 5/7  Publish + restart"
rsync -a --delete apps/web/dist/ "$WEB_ROOT"/
# Backoffice goes to its OWN loopback-only root, never under $WEB_ROOT.
rsync -a --delete apps/admin/dist/ "$BACKOFFICE_ROOT"/
pm2 restart "$PM2_APP" --update-env      # --update-env so PUBLIC_DOMAIN is picked up

echo "▶ 6/7  Health"
# ts-node compiles on boot and takes ~10-30s. Until it listens, nginx returns
# 502 to every request — so WAIT for it here instead of reporting success while
# users are still getting "Login failed (502)".
for i in $(seq 1 45); do
  if curl -fsS --max-time 3 http://127.0.0.1:4020/health >/dev/null 2>&1; then
    echo "   gateway up after ${i}0% of the 90s budget" >/dev/null
    break
  fi
  [ "$i" = 45 ] && { echo "❌ gateway did not come up in 90s — pm2 logs $PM2_APP"; exit 1; }
  printf '\r   waiting for the gateway to boot… %ss' "$((i * 2))"
  sleep 2
done
printf '\r'
curl -fsS "http://127.0.0.1:4020/health" && echo
curl -fsS "https://$DOMAIN/api/health" >/dev/null 2>&1 \
  && echo "   public https://$DOMAIN/api/health → ok" \
  || echo "   ! public health check failed — check nginx"
curl -fsS --max-time 5 http://127.0.0.1:8081/ >/dev/null 2>&1 \
  && echo "   backoffice (loopback) http://127.0.0.1:8081 → ok" \
  || echo "   ! backoffice not answering on 127.0.0.1:8081"

echo "▶ 7/7  Verify the new bundle is actually being SERVED"
# A green health check only proves the API is up. It says nothing about whether
# users receive the frontend we just built — and for a long time they did not:
# nginx sent index.html with NO Cache-Control, so browsers cached the entry
# point heuristically and kept booting the PREVIOUS deploy's asset hashes, which
# they also still held under the 30d `immutable` rule for /assets/*. Deploys
# landed on disk and were invisible in the browser. These checks make that class
# of failure fail the deploy instead of being discovered days later.
BUILT_ASSET=$(grep -o 'assets/[^"]*\.js' apps/web/dist/index.html | head -1)
SERVED_ASSET=$(curl -fsS --max-time 10 "https://$DOMAIN/" 2>/dev/null | grep -o 'assets/[^"]*\.js' | head -1 || true)
if [ -z "$SERVED_ASSET" ]; then
  echo "   ! could not read index.html from https://$DOMAIN — check nginx"
elif [ "$BUILT_ASSET" = "$SERVED_ASSET" ]; then
  echo "   serving the bundle just built ($BUILT_ASSET)"
else
  echo "❌ STALE: built $BUILT_ASSET but https://$DOMAIN serves $SERVED_ASSET"
  echo "   the deploy did not reach users — check \$WEB_ROOT and the nginx root"
  exit 1
fi

# index.html is the ONLY unhashed file; if it is cacheable the next deploy is
# invisible again no matter how correct everything else is.
HTML_CC=$(curl -fsSI --max-time 10 "https://$DOMAIN/" 2>/dev/null | grep -i '^cache-control:' || true)
case "$HTML_CC" in
  *no-store*|*no-cache*) echo "   index.html is uncacheable → next deploy will be picked up" ;;
  "") echo "   ! index.html has NO Cache-Control — browsers will cache it and miss the next deploy" ;;
  *)  echo "   ! index.html is cacheable ($HTML_CC) — browsers may miss the next deploy" ;;
esac

echo "✅ Deployed → https://$DOMAIN   (backoffice: ssh -L 8081:127.0.0.1:8081 then http://localhost:8081)"
echo "   users on an old tab still need one refresh; the cached shell is only replaced on reload"

#!/usr/bin/env bash
#
# deploy.sh — THE deploy script. Rebuilds and restarts EduScola on
# https://www.eduscola.net (nginx + pm2 + system Postgres).
# (Migrated 2026-08-17 from https://test.admin.iteam.courses, whose vhosts and
# frozen last bundle remain live as the legacy front door to the SAME backend.)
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

DOMAIN=www.eduscola.net                  # where the app is served (canonical host)
BASE_DOMAIN=eduscola.net                 # tenant subdomains are {slug}.$BASE_DOMAIN — must MATCH the gateway's PUBLIC_DOMAIN
WEB_ROOT=/var/www/eduscola.net           # nginx serves the SPA from HERE, not apps/web/dist
ADMIN_DOMAIN=admin.eduscola.net          # Super Admin backoffice (public, super-admin JWT only) since 2026-08-18.
                                         # The legacy admin.test.admin.iteam.courses vhost stays live and serves
                                         # the SAME bundle (relative /api base), so both names keep working.
BACKOFFICE_ROOT=/var/www/eduscola-backoffice # served by BOTH the public vhost and 127.0.0.1:8081
PM2_APP=eduscola2-prod                   # the process nginx proxies to (127.0.0.1:4020)
PM2_CONF=/root/eduscola2-prod.config.cjs # prod's PM2 ecosystem file (outside the repo; holds the secrets)

# Build with the SAME Node the production app runs on. The app is pinned to a
# project-specific Node by its PM2 config (`interpreter`, e.g. /opt/node24/bin/node)
# while /usr/bin/node stays the host default for the other apps — so a plain
# `./deploy.sh` would otherwise build with the system Node and fail step 1b.
# This only prefixes PATH for THIS script (and, through `pm2 restart --update-env`,
# the app it restarts, whose config already puts that directory first); no shell
# profile or system setting is touched. No `interpreter` in the config → unchanged.
if [ -f "$PM2_CONF" ]; then
  APP_NODE=$(node -e 'const a=(require(process.argv[1]).apps||[]).find((x)=>x.name===process.argv[2]);process.stdout.write((a&&a.interpreter)||"")' "$PM2_CONF" "$PM2_APP" 2>/dev/null || true)
  case "$APP_NODE" in
    /*) if [ -x "$APP_NODE" ]; then export PATH="$(dirname "$APP_NODE"):$PATH"
        else echo "❌ $PM2_CONF pins $PM2_APP to $APP_NODE, which does not exist"; exit 1; fi ;;
  esac
fi
echo "   using node $(node -v) ($(command -v node)), npm $(npm -v)"

# Production runs releases: a commit built in a folder of its own (deploy/release/README.md). Started from a
# checkout, this script builds one and continues inside it. Until PM2's configuration is moved over
# (`release.mjs adopt`), production still runs from this folder and the old path below applies.
pm2_conf() { node -e 'const a=require(process.argv[1]).apps||[];const m=a.find((x)=>x.name===process.argv[2]);process.stdout.write(process.argv[3]==="cwd"?(m&&m.cwd)||"":a.map((x)=>x.name).join(" "))' "$PM2_CONF" "$PM2_APP" "$1"; }
PM2_NAMES=$PM2_APP
SOURCE_ENV=.env                          # the dev stack's file, read only to refuse its database
if [ -f .release ]; then
  RELEASE_ID=$(node -p 'JSON.parse(require("fs").readFileSync(".release","utf8")).id')
  SOURCE_ENV=$(node -p 'JSON.parse(require("fs").readFileSync(".release","utf8")).source')/.env
  PM2_NAMES=$(pm2_conf names)            # the workers too: their old folder is deleted some deployments later
  case "$(pm2_conf cwd)" in */current) ;; *) echo "❌ production has not been moved to releases: deploy/release/README.md"; exit 1 ;; esac
elif case "$(pm2_conf cwd)" in */current) true ;; *) false ;; esac; then
  RELEASE_DIR=$(node deploy/release/release.mjs build HEAD | tail -1)
  exec "$RELEASE_DIR/deploy.sh"
else
  echo "   ! production still runs from this checkout: every saved edit goes live at its next restart (deploy/release/README.md)"
fi

echo "▶ 1/7  Config"
# Production's PUBLIC_DOMAIN / TENANT_SUBDOMAINS come from PM2, never from .env:
# .env is the DEV stack's file (dev runs on loopback with PUBLIC_DOMAIN empty on
# purpose), and prod only falls back to it for variables PM2 does not set. The old
# check compared prod's PM2 value with that dev .env and reported a "mismatch" on
# every deploy — and it also APPENDED the prod domain to .env when the line was
# missing, i.e. into the dev stack's config. Both are gone.
#
# scripts/check-deploy-config.mjs computes the value prod will ACTUALLY run with
# after `pm2 restart --update-env` (deploy-shell export, else the running process,
# else the ecosystem file) and fails on a genuine conflict: an empty domain, a
# domain the SPA is not built for, an ecosystem-file edit that was never applied.
# The SPA's VITE_TENANT_SUBDOMAINS is baked from the SAME value (step 4), so the
# build and the server cannot disagree. Read-only; prints only these two keys.
EFFECTIVE_TENANT_SUBDOMAINS=$(node scripts/check-deploy-config.mjs --pm2-config "$PM2_CONF" --app "$PM2_APP" --base-domain "$BASE_DOMAIN" --print tenant-subdomains)
# Configuration only: whether {slug}.$BASE_DOMAIN actually resolves and has a
# certificate is DNS/TLS, which this check does not (and cannot) prove.

echo "▶ 1b/7 Node.js runtime"
# The deploy shell builds native modules (argon2) that the pm2 app then loads, so
# both must be a supported Node and the same major (see DEPLOYMENT.md "Node.js").
node scripts/check-node-runtime.mjs --app "$PM2_APP"

echo "▶ 1c/7 Off-site backup"
# Passes with a notice while off-site backup is not enabled; once it is, an unhealthy one
# stops the deploy here, before anything is built (deploy/backup/README.md).
node deploy/backup/offsite-backup.mjs preflight

echo "▶ 2/7  Dependencies"
[ -f .release ] || npm install --no-audit --no-fund   # a release installed its own when it was built

echo "▶ 3/7  Database migrations"
# The database in .env is the dev stack's: a release has none, leaves it alone, and generated its clients when built.
if [ ! -f .release ]; then
npm run prisma:generate
npm run prisma:migrate                   # control-plane + every tenant schema
# Plugin-owned tables (not in the Prisma template). The script takes its database from
# the environment only, never .env, so name dev's explicitly here (prod's is step 4d).
DATABASE_URL="$(grep -E '^DATABASE_URL=' .env | tail -1 | cut -d= -f2-)" npm run plugins:migrate
fi

echo "▶ 4/7  Build"
npm run build                            # typecheck — stops here if the tree is broken
# VITE_PUBLIC_DOMAIN must MATCH the gateway's PUBLIC_DOMAIN, or the SPA parses
# a different base than the server and either misreads the tenant or sends no
# X-Tenant-Code at all. On eduscola.net the app is served at www.$BASE_DOMAIN
# ('www' is a RESERVED label on both sides → resolves to "no tenant") and
# tenants live one label under the APEX ({code}.$BASE_DOMAIN) — so the base is
# $BASE_DOMAIN, unlike the old test deployment where the serving host and the
# tenant base were the same deep name.
#
# VITE_TENANT_SUBDOMAINS turns on the post-login REDIRECT to {slug}.$BASE_DOMAIN
# (the hostname carries the tenant's public SLUG — underscores→hyphens, see
# tenantSlugFromCode in contracts — because DNS/certs forbid underscores).
# LIVE since 2026-08-17: wildcard DNS *.eduscola.net → this VPS, the wildcard
# nginx vhost and the per-tenant-slug SAN cert all exist, and the PM2 prod
# config sets TENANT_SUBDOMAINS='true' (server-side email/SSO links honour the
# same switch — build and PM2 config MUST agree, so the build now takes the
# value step 1 resolved for the running app). Exporting TENANT_SUBDOMAINS=false
# for a deliberate no-subdomain build still works: --update-env pushes the same
# value into the app, and step 1 warns that the PM2 file no longer matches.
VITE_GATEWAY_URL="https://$DOMAIN/api" \
VITE_PUBLIC_DOMAIN="$BASE_DOMAIN" \
VITE_TENANT_SUBDOMAINS="$EFFECTIVE_TENANT_SUBDOMAINS" \
  npm run build --workspace @eduscola/web
# Keep Vite's plain SPA shell as app.html BEFORE the prerender below overwrites
# index.html with the landing page. The landing HTML modulepreloads the landing
# chunk + ~45 icons (~80 KB gz) — wasted on every cold /login and /dashboard
# load when nginx falls back to it. nginx serves app.html for app routes once
# scripts/nginx-spa-shell.sh has been applied (it falls back to index.html when
# app.html is absent, so the order of the two changes does not matter).
cp apps/web/dist/index.html apps/web/dist/app.html

# §15 «contenus indexables»: the SPA serves the same empty shell on every route,
# so a crawler that does not run JavaScript saw ZERO headings and no copy. This
# renders each public route in a real browser at build time and writes the
# settled HTML to <route>/index.html, which nginx serves via try_files. React
# still re-renders on the client — see the header of scripts/prerender.mjs for
# why this is a browser prerender and not SSR.
# Annexe A «Performance : médias optimisés». The captures are 1440x900 PNGs and
# the /modules page shows all fifteen; WebP variants cut the set by ~67%. The
# PNGs stay as the <picture> fallback. No-op if ImageMagick is absent.
echo "▶ 4b/7 Optimise the ERP screenshots"
node scripts/optimize-screenshots.mjs || echo "   ! screenshot optimisation skipped"

echo "▶ 4c/7 Prerender the public routes"
node scripts/prerender.mjs apps/web/dist || echo "   ! prerender reported problems (see above) — deploy continues"

echo "▶ 4b/7 Build the Super Admin backoffice"
# ONE bundle, served by TWO vhosts from $BACKOFFICE_ROOT:
#   https://$ADMIN_DOMAIN                     (public, TLS, eduscola-backoffice-public)
#   http://127.0.0.1:8081 via an SSH tunnel   (loopback, eduscola-backoffice-local)
# Built at base '/' with a RELATIVE api base (apps/admin/.env.production), so the
# SPA and /api share one origin on EITHER vhost and no CORS is involved.
#
# Still do NOT publish this bundle under $WEB_ROOT: the backoffice must stay a
# separate ORIGIN from the tenant app so the two SPAs never share localStorage
# (they use distinct token keys, but same-origin would put a platform-owner
# token within reach of tenant-app code).
#
# Access control lives in the API, not in nginx: /admin/* is guarded by
# AuthGuard + SuperAdminGuard (JWT `isSuperAdmin`), so serving this SPA publicly
# exposes no data — an ordinary tenant Admin gets 403 on every route.
ADMIN_BASE=/ npm run build --workspace @eduscola/admin

echo "▶ 4d/7 Migrate the PROD database"
# Step 3 migrates the database in .env, which is DEV's. Since 4104ba5 (2026-11-09) a pm2
# restart no longer migrates anything, so without this step prod restarts on code that
# reads columns its database lacks ("column … does not exist": feedback #604, #605, #613).
# Placed after the typecheck, so a broken tree never touches prod, and before the
# restart, so the new code never runs against the old schema. Migrations are additive
# and idempotent, and the code still running tolerates them.
#
# It must run as app_migrator: that role owns every prod table. The app role
# (eduscola2_user) gets "permission denied for schema" and leaves a failed row in
# _prisma_migrations. Both URLs come from the PM2 ecosystem file, never from .env.
# NEVER `export` them: `pm2 restart --update-env` (step 5) pushes this shell's environment
# into the app, which would then run as app_migrator on prod.
read_pm2_env() {
  node -e 'const a=(require(process.argv[1]).apps||[]).find((x)=>x.name===process.argv[2]);process.stdout.write(((a&&a.env)||{})[process.argv[3]]||"")' "$PM2_CONF" "$PM2_APP" "$1"
}
PROD_MIGRATOR_URL=$(read_pm2_env MIGRATOR_DATABASE_URL)
PROD_APP_URL=$(read_pm2_env DATABASE_URL)
DEV_URL=$(grep -E '^DATABASE_URL=' "$SOURCE_ENV" 2>/dev/null | tail -1 | cut -d= -f2- || true)
if [ -z "$PROD_MIGRATOR_URL" ]; then
  echo "❌ $PM2_CONF sets no MIGRATOR_DATABASE_URL for $PM2_APP; prod cannot be migrated, so it is not restarted"; exit 1
elif [ "$PROD_MIGRATOR_URL" = "$PROD_APP_URL" ]; then
  echo "❌ MIGRATOR_DATABASE_URL is the app's own DATABASE_URL; it must be the app_migrator role"; exit 1
elif [ -n "$DEV_URL" ] && [ "$PROD_MIGRATOR_URL" = "$DEV_URL" ]; then
  echo "❌ MIGRATOR_DATABASE_URL points at the DEV database (.env); refusing to treat it as prod"; exit 1
fi
# Everything committed so far must be recoverable off-site before prod's schema changes; it
# prints the time to restore to. Exits non-zero (and so stops the deploy) if that fails.
node deploy/backup/offsite-backup.mjs pre-migration
DATABASE_URL="$PROD_MIGRATOR_URL" MIGRATOR_DATABASE_URL="$PROD_MIGRATOR_URL" npm run prisma:migrate
# Marketplace plugins whose tables are NOT in the Prisma template (health-internships) are
# created only by their own manifest migrations, which nothing else runs on an
# already-enabled plugin since 4104ba5: without this, a new migration in such a plugin
# never reaches prod (the health tables of 0006 were missing after a deploy). It skips,
# and reports, a tenant whose installed version differs from the code (marketplace Update).
DATABASE_URL="$PROD_MIGRATOR_URL" MIGRATOR_DATABASE_URL="$PROD_MIGRATOR_URL" npm run plugins:migrate
# Year-split tenants (prod: iteam_university, y6..y8) need a new PER-YEAR table in every
# year schema too. Run it before the restart: until it has run, writes land in the base table
# and become invisible once the year table exists. Additive; a no-op for unsplit tenants.
DATABASE_URL="$PROD_MIGRATOR_URL" MIGRATOR_DATABASE_URL="$PROD_MIGRATOR_URL" npm run years:sync
# Prove that the migration reached prod. The Prisma configs prefer process.env over .env, but a
# PRISMA_*_DATABASE_URL in .env would silently send it elsewhere. So check the prod ledger
# itself: every active tenant must have the newest tenant migration recorded as finished.
LATEST_TENANT_MIGRATION=$(find prisma/tenant/migrations -mindepth 1 -maxdepth 1 -type d -printf '%f\n' | sort | tail -1)
source scripts/lib/tenant-schema.sh
mapfile -t PROD_SCHEMAS < <(psql "$PROD_MIGRATOR_URL" -Atc "SELECT schema_name FROM control_plane.tenants WHERE status = 'active' ORDER BY id")
for schema in "${PROD_SCHEMAS[@]}"; do
  validate_tenant_schema "$schema"
  applied=$(psql "$PROD_MIGRATOR_URL" -At -v s="$schema" -v m="$LATEST_TENANT_MIGRATION" <<'SQL'
SELECT count(*) FROM :"s"._prisma_migrations
 WHERE migration_name = :'m' AND finished_at IS NOT NULL AND rolled_back_at IS NULL;
SQL
)
  [ "$applied" = "1" ] || { echo "❌ prod $schema does not record $LATEST_TENANT_MIGRATION as applied; not restarting"; exit 1; }
done
echo "   prod: ${#PROD_SCHEMAS[@]} tenant schema(s) at $LATEST_TENANT_MIGRATION"
unset PROD_MIGRATOR_URL PROD_APP_URL DEV_URL

echo "▶ 5/7  Publish + restart"
rsync -a --delete apps/web/dist/ "$WEB_ROOT"/
# Backoffice goes to its OWN loopback-only root, never under $WEB_ROOT.
rsync -a --delete apps/admin/dist/ "$BACKOFFICE_ROOT"/
# --update-env merges THIS shell's environment over the app's saved env (it does
# not re-read $PM2_CONF) — which is exactly what step 1 modelled.
[ -z "${RELEASE_ID:-}" ] || node deploy/release/release.mjs activate "$RELEASE_ID"
# shellcheck disable=SC2086 # a list of names
pm2 restart $PM2_NAMES --update-env

echo "▶ 6/7  Health"
# ts-node compiles on boot. Until it listens, nginx returns 502 to every
# request — so WAIT for it here instead of reporting success while users are
# still getting "Login failed (502)".
#
# The budget was 90s, which a normal boot clears easily but a change to
# packages/contracts does not: every plugin and both apps re-typecheck against
# it, and a 24-schema edit pushed the boot past 90s. The script then exited 1
# AFTER it had already published the bundle and restarted pm2 — so a completely
# correct deploy reported ❌ while the site was in fact coming up fine, which
# is the worst possible signal to hand an operator. 240s covers a full
# contracts rebuild with room to spare; a genuine boot failure still fails,
# just four minutes later.
BOOT_BUDGET=240
for i in $(seq 1 $((BOOT_BUDGET / 2))); do
  if curl -fsS --max-time 3 http://127.0.0.1:4020/health >/dev/null 2>&1; then
    break
  fi
  [ "$i" = "$((BOOT_BUDGET / 2))" ] && { echo "❌ gateway did not come up in ${BOOT_BUDGET}s — pm2 logs $PM2_APP"; [ -z "${RELEASE_ID:-}" ] || echo "   to go back: node deploy/release/release.mjs rollback --apply"; exit 1; }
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
curl -fsS --max-time 10 "https://$ADMIN_DOMAIN/" >/dev/null 2>&1 \
  && echo "   backoffice (public) https://$ADMIN_DOMAIN → ok" \
  || echo "   ! backoffice not answering on https://$ADMIN_DOMAIN — check nginx/DNS/TLS"
# The panel is public, so prove the bouncer is actually in front of the data:
# an unauthenticated /admin call must never be anything but 401.
ADMIN_ANON=$(curl -s --max-time 10 -o /dev/null -w '%{http_code}' "https://$ADMIN_DOMAIN/api/admin/stats" 2>/dev/null || echo "000")
case "$ADMIN_ANON" in
  401) echo "   backoffice API rejects anonymous callers (401)" ;;
  000) echo "   ! could not reach the backoffice API to verify it is guarded" ;;
  *)   echo "❌ SECURITY: https://$ADMIN_DOMAIN/api/admin/stats returned $ADMIN_ANON to an ANONYMOUS caller (expected 401)"; exit 1 ;;
esac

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

# The Content-Security-Policy in snippets/eduscola-security-headers.conf pins the
# sha256 of the ONE inline <script> in index.html (the anti-FOUC tab bootstrap).
# Edit that script and the hash no longer matches: the browser silently refuses
# to run it and the tenant tab-icon flash comes back, with nothing in any log to
# say why. Catch the drift here, at the moment it is introduced.
CSP_HEADER=$(curl -fsSI --max-time 10 "https://$DOMAIN/" 2>/dev/null | grep -i '^content-security-policy:' || true)
if [ -n "$CSP_HEADER" ]; then
  LIVE_HASH=$(python3 - "$WEB_ROOT/index.html" <<'PY' 2>/dev/null || true
import re, sys, hashlib, base64
html = open(sys.argv[1], encoding='utf-8').read()
# Only EXECUTABLE inline scripts are subject to script-src. Since the public
# routes are prerendered, index.html also carries
# <script type="application/ld+json"> blocks (CDC §15 structured data) —
# those are data, are never executed, and are not covered by the hash.
# Counting them made this check report "no longer exactly one inline script"
# on a page that is entirely correct.
inline = [b for t, b in re.findall(r'<script((?![^>]*\bsrc=)[^>]*)>(.*?)</script>', html, re.S) if 'ld+json' not in t]
if len(inline) == 1:
    print('sha256-' + base64.b64encode(hashlib.sha256(inline[0].encode()).digest()).decode())
PY
)
  if [ -z "$LIVE_HASH" ]; then
    echo "   ! index.html no longer has exactly one inline <script> — review the CSP script-src hash"
  elif printf '%s' "$CSP_HEADER" | grep -qF "$LIVE_HASH"; then
    echo "   CSP script-src hash matches the deployed inline script"
  else
    echo "❌ CSP DRIFT: index.html's inline script is $LIVE_HASH, which the served CSP does not allow"
    echo "   update 'script-src' in /etc/nginx/snippets/eduscola-security-headers.conf, then: nginx -t && systemctl reload nginx"
    exit 1
  fi
fi

[ -z "${RELEASE_ID:-}" ] || node deploy/release/release.mjs prune || true
echo "✅ Deployed → https://$DOMAIN   (backoffice: https://$ADMIN_DOMAIN — super admins only)"
echo "   users on an old tab still need one refresh; the cached shell is only replaced on reload"

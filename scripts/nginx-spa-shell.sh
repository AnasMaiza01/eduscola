#!/usr/bin/env bash
# Serve the plain SPA shell (app.html) instead of the prerendered landing page
# for application routes (/login, /dashboard/…, and the ROOT of a school
# subdomain). Performance pass 2026-11-20.
#
# Why: scripts/prerender.mjs overwrites index.html with the landing page, which
# modulepreloads the landing chunk + ~45 icon chunks (~80 KB gzipped). nginx's
# SPA fallback served THAT file for every app route, so each cold /login or
# /dashboard load downloaded and parsed the marketing page's code too.
# deploy.sh now keeps Vite's own shell as app.html before prerendering.
#
# Safe in either order with a deploy: the fallback tries /app.html, then
# /index.html, so before the first deploy that ships app.html nothing changes.
# Idempotent; backs the vhost up, runs `nginx -t`, restores the backup if the
# test fails, and only then reloads.
#
#   sudo ./scripts/nginx-spa-shell.sh            # apply
#   sudo ./scripts/nginx-spa-shell.sh --dry-run  # print the patched vhost diff
set -euo pipefail

VHOST=${VHOST:-/etc/nginx/sites-available/eduscola.net}
DRY=${1:-}

if grep -q '@spa_shell' "$VHOST"; then
  echo "already applied to $VHOST"
  exit 0
fi

TMP=$(mktemp)
python3 - "$VHOST" "$TMP" <<'PY'
import sys, re
src, dst = sys.argv[1], sys.argv[2]
s = open(src).read()
# The www server's fallback may also try the English prerender first
# (`$uri/index$prerender_lang.html`, DEPLOYMENT.md "Prerendered public pages").
fallback = re.compile(r"try_files \$uri (\$uri/index\$prerender_lang\.html )?\$uri/index\.html \$uri/ /index\.html;")
s, n = fallback.subn(lambda m: m.group(0)[:-len("/index.html;")] + "@spa_shell;", s)
if n != 2:
    sys.exit(f"expected 2 SPA fallbacks in {src}, found {n}: refusing to guess")
named = """
    # Application routes get the plain SPA shell, not the prerendered landing
    # page (scripts/nginx-spa-shell.sh). Falls back to index.html until a deploy
    # has published app.html.
    location @spa_shell {
        include snippets/eduscola-security-headers.conf;
        add_header Cache-Control "no-store, no-cache, must-revalidate" always;
        try_files /app.html /index.html;
    }
"""
root_app = """
    # A school subdomain's root is the sign-in, never the marketing landing.
    location = / {
        include snippets/eduscola-security-headers.conf;
        add_header Cache-Control "no-store, no-cache, must-revalidate" always;
        try_files /app.html /index.html;
    }
"""
# Insert the named location before each `location / {` that holds a patched
# fallback (the port-80 redirect servers have `location /` blocks too). The
# second one is the *.eduscola.net (school subdomain) server: it also gets `= /`.
marker = re.compile(r"try_files \$uri (\$uri/index\$prerender_lang\.html )?\$uri/index\.html \$uri/ @spa_shell;")
out, pos, search, k = [], 0, 0, 0
while True:
    m = marker.search(s, search)
    if not m:
        break
    i = m.start()
    start = s.rfind("    location / {", 0, i)
    if start < pos:
        sys.exit("could not find the location block of a fallback: refusing to guess")
    k += 1
    out.append(s[pos:start] + named + (root_app if k == 2 else "") + "\n")
    pos, search = start, m.end()
if k != 2:
    sys.exit(f"patched {k} fallback blocks, expected 2: refusing to guess")
out.append(s[pos:])
s = "".join(out)
open(dst, "w").write(s)
PY

if [ "$DRY" = "--dry-run" ]; then
  diff -u "$VHOST" "$TMP" || true
  rm -f "$TMP"
  exit 0
fi

BACKUP="$VHOST.bak-$(date +%Y%m%d-%H%M%S)"
cp "$VHOST" "$BACKUP"
cp "$TMP" "$VHOST"
rm -f "$TMP"
if ! nginx -t; then
  echo "nginx -t failed — restoring $BACKUP"
  cp "$BACKUP" "$VHOST"
  exit 1
fi
systemctl reload nginx
echo "applied; backup at $BACKUP"

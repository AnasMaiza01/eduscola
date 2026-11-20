#!/usr/bin/env bash
# render-rasters.sh — render the raster brand assets from the SVGs that
# build-logo-assets.py writes into apps/web/public/brand/.
#
#   bash scripts/brand/render-rasters.sh
#
# Needs a Chromium (E2E_CHROMIUM, default /snap/bin/chromium) and ImageMagick.
# The work directory stays inside the repo: snap Chromium cannot read /tmp.
set -euo pipefail
cd "$(dirname "$0")/../.."
CHROMIUM="${E2E_CHROMIUM:-/snap/bin/chromium}"
PUB=apps/web/public
BRAND=$PUB/brand
WORK=.tmp-brand
mkdir -p "$WORK"

# shot <out.png> <width> <height> <body-html> [background]
shot() {
  local out=$1 w=$2 h=$3 body=$4 bg=${5:-transparent}
  printf '<!doctype html><html><body style="margin:0;width:%spx;height:%spx;overflow:hidden;background:%s">%s</body></html>' "$w" "$h" "$bg" "$body" > "$WORK/page.html"
  "$CHROMIUM" --headless --no-sandbox --disable-gpu --hide-scrollbars --allow-file-access-from-files \
    --default-background-color=00000000 --window-size="$w,$h" \
    --screenshot="$PWD/$WORK/out.png" "file://$PWD/$WORK/page.html" >/dev/null 2>&1
  mv "$WORK/out.png" "$out"
  echo "   $out  ${w}x${h}"
}
img() { printf '<img src="file://%s/%s/%s" style="%s">' "$PWD" "$BRAND" "$1" "$2"; }
centered() { printf '<div style="width:100%%;height:100%%;display:flex;align-items:center;justify-content:center">%s</div>' "$1"; }

# Favicon: the mark alone. A square viewBox so browsers do not letterbox it.
sed -e 's/viewBox="122 253 412 359" width="412" height="359"/viewBox="121.75 226.5 412 412" width="412" height="412"/' "$BRAND/eduscola-mark.svg" > "$PUB/favicon.svg"
for s in 16 32 48 192 512; do
  shot "$WORK/icon-$s.png" $s $s "$(centered "$(img eduscola-mark.svg "width:100%;height:100%;object-fit:contain")")"
done
cp "$WORK/icon-16.png" "$PUB/favicon-16x16.png"
cp "$WORK/icon-32.png" "$PUB/favicon-32x32.png"
convert "$WORK/icon-16.png" "$WORK/icon-32.png" "$WORK/icon-48.png" "$PUB/favicon.ico"
echo "   $PUB/favicon.ico  16+32+48"

# apple-touch-icon: iOS composites onto black and rounds the corners itself, so the
# icon is OPAQUE white with the mark inside a ~17% safe area.
shot "$PUB/apple-touch-icon.png" 180 180 "$(centered "$(img eduscola-mark.svg "width:118px;height:118px;object-fit:contain")")" "#ffffff"

# Installable app (PWA) — the PLATFORM icons: what the apex host installs, and what
# a school falls back to until icons are drawn from its own logo. Opaque white
# (a transparent icon is composited onto whatever the launcher likes).
#   icon-*      purpose "any": the mark fills ~64% of the tile.
#   maskable-*  purpose "maskable": launchers crop to a circle/squircle, so the
#               mark stays inside the central 80% safe zone (here ~50%).
#   badge-96    Android status-bar glyph for notifications: ALPHA ONLY is used,
#               so it is the mark as a white silhouette on transparent.
mkdir -p "$PUB/pwa"
for s in 192 512; do
  shot "$PUB/pwa/icon-$s.png" $s $s "$(centered "$(img eduscola-mark.svg "width:64%;height:64%;object-fit:contain")")" "#ffffff"
  shot "$PUB/pwa/maskable-$s.png" $s $s "$(centered "$(img eduscola-mark.svg "width:50%;height:50%;object-fit:contain")")" "#ffffff"
done
cp "$PUB/apple-touch-icon.png" "$PUB/pwa/apple-touch-icon.png"
shot "$PUB/pwa/badge-96.png" 96 96 "$(centered "$(img eduscola-mark.svg "width:84%;height:84%;object-fit:contain;filter:brightness(0) invert(1)")")"

# Open Graph / Twitter card, 1200x630: full lockup on the brand's deep navy.
shot "$PUB/og-image.png" 1200 630 "<div style=\"width:100%;height:100%;display:flex;align-items:center;justify-content:center;background:radial-gradient(900px 500px at 78% 8%,rgba(1,197,126,.28),transparent 60%),radial-gradient(700px 420px at 8% 100%,rgba(1,197,126,.16),transparent 60%),#0d1826\">$(img eduscola-lockup-dark.svg "width:860px;height:auto")</div>" "#0d1826"

# PNGs for mail clients (no SVG support). Same paths as before, so mails already
# sent pick up the new logo too.
shot "$PUB/assets/images/png/eduscola_logo_transparent.png" 728 180 "$(img eduscola-logo.svg "width:728px;height:180px")"
shot "$PUB/assets/images/png/eduscola_logo_img_transparent.png" 512 512 "$(centered "$(img eduscola-mark.svg "width:100%;height:100%;object-fit:contain")")"
shot "$BRAND/eduscola-lockup.png" 1530 359 "$(img eduscola-lockup.svg "width:1530px;height:359px")"

# The back-office SPA ships its own copies.
mkdir -p apps/admin/public/brand
cp "$PUB/favicon.svg" "$PUB/favicon.ico" "$PUB/apple-touch-icon.png" apps/admin/public/
cp "$BRAND/eduscola-logo.svg" "$BRAND/eduscola-logo-dark.svg" "$BRAND/eduscola-mark.svg" apps/admin/public/brand/
rm -rf "$WORK"

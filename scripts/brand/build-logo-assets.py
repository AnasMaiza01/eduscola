#!/usr/bin/env python3
"""
build-logo-assets.py — derive every EduScola logo asset from the source artwork.

    python3 scripts/brand/build-logo-assets.py          (needs: pillow, numpy)

SOURCE OF TRUTH: new_design/assets/ (the blue identity, 2026-11-27):
    eduscola-logo.png        1222×257, transparent, navy "Edu" + blue "Scola" + tagline
    eduscola-logo-light.png  the same for DARK surfaces (white "Edu", white cap face)
    eduscola-icon.png        301×301, the cap alone

The artwork is raster with real transparency, so nothing is traced or redrawn:
every file written here is a crop, a resize or a composition of those three.
Never recolour, stretch or redraw the logo anywhere else.

Colours sampled from the artwork (median of each region):
    blue  #0061D1 ("Scola", the cap)   navy  #021C3F ("Edu")   slate  #43566B (tagline)
The interface blue (#0A66E0, --brand-600) is the design's, one step brighter.

Writes apps/web/public/{brand,pwa,assets}/…, the favicons, the Open Graph card and
the back-office copies. Re-run after changing the source, and commit the result.
"""
import os
import numpy as np
from PIL import Image

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
SRC = os.path.join(ROOT, 'new_design', 'assets')
PUB = os.path.join(ROOT, 'apps', 'web', 'public')
BRAND = os.path.join(PUB, 'brand')
ADMIN = os.path.join(ROOT, 'apps', 'admin', 'public')

NAVY = (11, 31, 68)        # #0B1F44
DEEP = (7, 21, 48)         # #071530
BLUE = (10, 102, 224)      # #0A66E0

# In the 1222×257 lockups: the cap ends at x=301, the wordmark starts at x=370 and
# the tagline occupies rows 218–250 to the right of the cap.
MARK_W, TAGLINE_TOP, WORD_LEFT = 301, 200, 340


def load(name):
    return Image.open(os.path.join(SRC, name)).convert('RGBA')


def save(im, path, **kw):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    im.save(path, **kw)
    print('   %-62s %dx%d' % (os.path.relpath(path, ROOT), im.width, im.height))


def without_tagline(lockup):
    a = np.asarray(lockup).copy()
    a[TAGLINE_TOP:, WORD_LEFT:, 3] = 0
    return Image.fromarray(a, 'RGBA')


def tile(mark, size, fraction, background=(255, 255, 255, 255)):
    """The mark centred on a square tile, filling `fraction` of its side."""
    out = Image.new('RGBA', (size, size), background)
    side = max(1, round(size * fraction))
    m = mark.resize((side, side), Image.LANCZOS)
    out.alpha_composite(m, ((size - side) // 2, (size - side) // 2))
    return out


def glow(w, h, cx, cy, rx, ry, colour, strength):
    """An elliptical radial highlight, as an RGBA layer."""
    y, x = np.mgrid[0:h, 0:w].astype(float)
    d = np.sqrt(((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2)
    alpha = np.clip(1 - d / 0.6, 0, 1) * strength * 255
    layer = np.zeros((h, w, 4), dtype=np.uint8)
    layer[..., :3] = colour
    layer[..., 3] = alpha.astype(np.uint8)
    return Image.fromarray(layer, 'RGBA')


lockup, lockup_dark, icon = load('eduscola-logo.png'), load('eduscola-logo-light.png'), load('eduscola-icon.png')
# The header logo is shown at most 48 px tall: 3× that is enough, and a third of the bytes.
LOGO_H = 144
compact = lambda im: im.resize((round(LOGO_H * im.width / im.height), LOGO_H), Image.LANCZOS)
logo, logo_dark = compact(without_tagline(lockup)), compact(without_tagline(lockup_dark))
# The cap as drawn for dark surfaces (its left face is white, not navy), squared up.
mark_dark = Image.new('RGBA', (MARK_W, MARK_W), (0, 0, 0, 0))
mark_dark.alpha_composite(lockup_dark.crop((0, 0, MARK_W, lockup_dark.height)), (0, (MARK_W - lockup_dark.height) // 2))

print('brand/')
WEBP = dict(format='WEBP', quality=92, method=6)
save(logo, os.path.join(BRAND, 'eduscola-logo.webp'), **WEBP)
save(logo_dark, os.path.join(BRAND, 'eduscola-logo-dark.webp'), **WEBP)
save(lockup, os.path.join(BRAND, 'eduscola-lockup.webp'), **WEBP)
save(lockup_dark, os.path.join(BRAND, 'eduscola-lockup-dark.webp'), **WEBP)
save(icon, os.path.join(BRAND, 'eduscola-mark.webp'), **WEBP)
save(mark_dark, os.path.join(BRAND, 'eduscola-mark-dark.webp'), **WEBP)
# PNG, for structured data (Organization.logo) and anything that cannot take WebP.
save(lockup, os.path.join(BRAND, 'eduscola-lockup.png'), optimize=True)

print('favicons')
sizes = {s: tile(icon, s, 1.0, (0, 0, 0, 0)) for s in (16, 32, 48)}
save(sizes[16], os.path.join(PUB, 'favicon-16x16.png'), optimize=True)
save(sizes[32], os.path.join(PUB, 'favicon-32x32.png'), optimize=True)
sizes[48].save(os.path.join(PUB, 'favicon.ico'), format='ICO', sizes=[(16, 16), (32, 32), (48, 48)])
print('   apps/web/public/favicon.ico  16+32+48')
# iOS composites onto black and rounds the corners itself: OPAQUE white, mark inside a safe area.
save(tile(icon, 180, 0.72).convert('RGB'), os.path.join(PUB, 'apple-touch-icon.png'), optimize=True)

# Installable app (PWA) — the PLATFORM icons: what the apex host installs, and what a
# school falls back to until icons are drawn from its own logo.
#   icon-*      purpose "any": the mark fills ~70 % of an opaque white tile.
#   maskable-*  launchers crop to a circle/squircle: the mark stays in the central safe zone.
#   badge-96    Android status-bar glyph: ALPHA ONLY is used, so a white silhouette.
print('pwa/')
for s in (192, 512):
    save(tile(icon, s, 0.70).convert('RGB'), os.path.join(PUB, 'pwa', 'icon-%d.png' % s), optimize=True)
    save(tile(icon, s, 0.54).convert('RGB'), os.path.join(PUB, 'pwa', 'maskable-%d.png' % s), optimize=True)
save(tile(icon, 180, 0.72).convert('RGB'), os.path.join(PUB, 'pwa', 'apple-touch-icon.png'), optimize=True)
silhouette = np.asarray(tile(icon, 96, 0.9, (0, 0, 0, 0))).copy()
silhouette[..., :3] = 255
save(Image.fromarray(silhouette, 'RGBA'), os.path.join(PUB, 'pwa', 'badge-96.png'), optimize=True)

# Open Graph / Twitter card, 1200×630: the full lockup on the brand's navy.
print('cards and mail')
og = Image.new('RGBA', (1200, 630), DEEP + (255,))
og.alpha_composite(glow(1200, 630, 940, 50, 900, 500, BLUE, 0.55))
og.alpha_composite(glow(1200, 630, 100, 630, 700, 420, BLUE, 0.35))
w = 860
big = lockup_dark.resize((w, round(w * lockup_dark.height / lockup_dark.width)), Image.LANCZOS)
og.alpha_composite(big, ((1200 - w) // 2, (630 - big.height) // 2))
save(og.convert('RGB'), os.path.join(PUB, 'og-image.png'), optimize=True)

# PNGs for mail clients (no WebP/SVG support). Same paths as before, so mails
# already sent pick up the new logo too. The mail layout sets the height only.
h = 180
mail = without_tagline(lockup)
save(mail.resize((round(h * mail.width / mail.height), h), Image.LANCZOS), os.path.join(PUB, 'assets', 'images', 'png', 'eduscola_logo_transparent.png'), optimize=True)
save(tile(icon, 512, 1.0, (0, 0, 0, 0)), os.path.join(PUB, 'assets', 'images', 'png', 'eduscola_logo_img_transparent.png'), optimize=True)

# The back-office SPA ships its own copies.
print('admin')
for name in ('favicon.ico', 'apple-touch-icon.png', 'favicon-32x32.png'):
    with open(os.path.join(PUB, name), 'rb') as f:
        data = f.read()
    with open(os.path.join(ADMIN, name), 'wb') as f:
        f.write(data)
for name in ('eduscola-logo.webp', 'eduscola-logo-dark.webp', 'eduscola-mark.webp', 'eduscola-mark-dark.webp'):
    os.makedirs(os.path.join(ADMIN, 'brand'), exist_ok=True)
    with open(os.path.join(BRAND, name), 'rb') as f:
        data = f.read()
    with open(os.path.join(ADMIN, 'brand', name), 'wb') as f:
        f.write(data)
print('done')

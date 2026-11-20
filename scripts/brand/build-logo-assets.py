#!/usr/bin/env python3
"""
build-logo-assets.py — derive every EduScola logo asset from the one source PNG.

    python3 scripts/brand/build-logo-assets.py          (needs: pillow, numpy, potracer)

SOURCE OF TRUTH: new_logo/Logo éducatif moderne EduScola.png (1774×887, opaque
off-white background, tagline baked in). It is a raster with no transparency, so
it cannot be used on a tinted or dark surface, and it blurs above ~1× size.

WHAT THIS DOES: traces the artwork instead of redrawing it. Every outline (mark
silhouette, "Edu", "Scola", tagline, divider) is the source's own contour, traced
by potrace on a 4× supersample. The only thing rebuilt by hand is the SHADING of
the mark: the source's gradients are noisy and trace into blotches, so the four
facets (cap, left face, two right faces) are painted as linear gradients whose
stops were sampled from the source, clipped to the traced silhouette.

Colours sampled from the source (median of each region):
    green  #01C57E   navy  #1D2F3C   slate (tagline)  #808B93

Writes SVGs into apps/web/public/brand/. The rasters (favicons, apple-touch-icon,
Open Graph card, e-mail PNGs) are rendered from those SVGs by render-rasters.mjs.
"""
import os
import numpy as np
import potrace
from PIL import Image, ImageFilter

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
SRC = os.path.join(ROOT, 'new_logo', 'Logo éducatif moderne EduScola.png')
OUT = os.path.join(ROOT, 'apps', 'web', 'public', 'brand')
K = 4  # supersampling factor: potrace fits smoother curves on a larger bitmap

NAVY, SLATE = '#1d2f3c', '#808b93'
ON_DARK, SLATE_ON_DARK = '#f4f7f9', '#a9b5be'

im = Image.open(SRC).convert('RGB')
big = im.resize((im.width * K, im.height * K), Image.LANCZOS).filter(ImageFilter.GaussianBlur(K * 0.5))
red = np.asarray(big).astype(float)[..., 0]
H, W = red.shape
X = np.arange(W)[None, :] / K
Y = np.arange(H)[:, None] / K


def region(x0, y0, x1, y1):
    return (X >= x0) & (X < x1) & (Y >= y0) & (Y < y1)


def trace(mask, turd=8):
    # potracer treats True as background, hence the inversion.
    curves = potrace.Bitmap(~mask).trace(turdsize=turd * K, alphamax=1.0, opttolerance=0.5)
    f = lambda p: '%.1f %.1f' % (p.x / K, p.y / K)
    out = []
    for c in curves:
        out.append('M' + f(c.start_point))
        for s in c.segments:
            out.append('L' + f(s.c) + 'L' + f(s.end_point) if s.is_corner else 'C' + f(s.c1) + ' ' + f(s.c2) + ' ' + f(s.end_point))
        out.append('Z')
    return ''.join(out)


# Ink coverage from the red channel: white is 254, green ink ~2, navy 29, slate ~123.
green = (254 - red) / 252 > 0.5
navy = (254 - red) / (254 - 29) > 0.5
slate = (254 - red) / (254 - 123) > 0.5

MARK = trace(green & region(120, 250, 560, 615))
EDU = trace(navy & region(640, 300, 1058, 515))
SCOLA = trace(green & region(1058, 300, 1660, 515))
TAG = trace(slate & region(640, 520, 1660, 600), turd=2)
DIV = trace(slate & region(575, 315, 610, 585), turd=2)

# Mark bbox 131,262 → 524.5,603. Facet gradients, stops sampled from the source.
MARK_DEFS = '''<linearGradient id="{p}c" gradientUnits="userSpaceOnUse" x1="0" y1="262" x2="0" y2="428"><stop offset="0" stop-color="#04e18c"/><stop offset=".25" stop-color="#02d487"/><stop offset=".5" stop-color="#02c783"/><stop offset=".75" stop-color="#02b47e"/><stop offset="1" stop-color="#02a879"/></linearGradient>
<linearGradient id="{p}l" gradientUnits="userSpaceOnUse" x1="195" y1="0" x2="330" y2="0"><stop offset="0" stop-color="#029b74"/><stop offset=".45" stop-color="#029773"/><stop offset=".72" stop-color="#028a6b"/><stop offset="1" stop-color="#02775f"/></linearGradient>
<linearGradient id="{p}u" gradientUnits="userSpaceOnUse" x1="455" y1="405" x2="335" y2="500"><stop offset="0" stop-color="#029f76"/><stop offset=".5" stop-color="#02b77f"/><stop offset="1" stop-color="#02d386"/></linearGradient>
<linearGradient id="{p}d" gradientUnits="userSpaceOnUse" x1="455" y1="500" x2="335" y2="600"><stop offset="0" stop-color="#01bf80"/><stop offset="1" stop-color="#03de8a"/></linearGradient>
<clipPath id="{p}m"><path d="{mark}"/></clipPath>'''
MARK_BODY = '''<g clip-path="url(#{p}m)"><path fill="url(#{p}c)" d="M100 240H560V358L330 441 100 350Z"/><path fill="url(#{p}l)" d="M100 350 330 441V630H100Z"/><path fill="url(#{p}u)" d="M330 441 484 380V456L330 525Z"/><path fill="url(#{p}d)" d="M330 525 484 456V630H330Z"/><path fill="#019d75" d="M484 366 560 336V630H484Z"/></g>'''
SCOLA_DEF = '<linearGradient id="{p}s" gradientUnits="userSpaceOnUse" x1="1063" y1="0" x2="1642" y2="0"><stop offset="0" stop-color="#01bd7d"/><stop offset=".6" stop-color="#02c680"/><stop offset=".85" stop-color="#01ae79"/><stop offset="1" stop-color="#01aa78"/></linearGradient>'


def svg(name, view, body, defs, title='EduScola'):
    x, y, w, h = view
    doc = (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="{x} {y} {w} {h}" width="{w}" height="{h}" role="img" aria-label="{title}">'
           f'<title>{title}</title><defs>{defs}</defs>{body}</svg>')
    path = os.path.join(OUT, name)
    with open(path, 'w') as fh:
        fh.write(doc)
    print('%-28s %6.1f kB  %dx%d' % (name, len(doc) / 1024, w, h))


def build(prefix, dark):
    p = prefix
    defs = MARK_DEFS.format(p=p, mark=MARK) + SCOLA_DEF.format(p=p)
    mark = MARK_BODY.format(p=p)
    edu = ON_DARK if dark else NAVY
    slate_c = SLATE_ON_DARK if dark else SLATE
    word = f'<path fill="{edu}" d="{EDU}"/><path fill="url(#{p}s)" d="{SCOLA}"/>'
    suffix = '-dark' if dark else ''
    # Full lockup, exactly the source composition (mark · divider · wordmark · tagline),
    # cropped to the artwork with a 9px bleed.
    svg(f'eduscola-lockup{suffix}.svg', (122, 253, 1530, 359),
        mark + f'<path fill="{slate_c}" d="{DIV}"/>' + word + f'<path fill="{slate_c}" d="{TAG}"/>', defs,
        'EduScola — Innovative ERP for Education')
    # Compact lockup for small sizes: no tagline, no divider (it only exists to separate
    # the tagline block), wordmark closed up to the mark and centred on it.
    svg(f'eduscola-logo{suffix}.svg', (122, 253, 1454, 359),
        mark + f'<g transform="translate(-76 23)">{word}</g>', defs)


os.makedirs(OUT, exist_ok=True)
build('l', False)
build('d', True)
svg('eduscola-mark.svg', (122, 253, 412, 359), MARK_BODY.format(p='k'), MARK_DEFS.format(p='k', mark=MARK))

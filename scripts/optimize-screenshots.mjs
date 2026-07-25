#!/usr/bin/env node
/**
 * optimize-screenshots.mjs — turn the raw ERP captures into web-ready images
 * (cahier des charges §13 «temps de chargement optimisés» / Annexe A
 * «Performance : chargement fluide et médias optimisés»).
 *
 *   node scripts/optimize-screenshots.mjs
 *
 * THE PROBLEM. scripts/capture-screenshots.mjs writes 1440×900 PNGs — about
 * 1.7 MB across fifteen files. The /modules page shows every one of them, so a
 * visitor on a phone was being asked to download nearly two megabytes of
 * screenshots to read a feature list.
 *
 * WHAT THIS DOES. For each capture it writes:
 *   - a WebP at full width  (typically 70–80 % smaller than the PNG),
 *   - a WebP at 720 px wide (for phones and the two-column card layout).
 * The PNGs are KEPT: they are the source of truth, they are what a `<picture>`
 * falls back to, and re-running the capture must not require re-deriving them.
 *
 * WHY IMAGEMAGICK AND NOT sharp. `sharp` would be the obvious choice, but it is
 * a native dependency with a platform-specific binary, and adding one to the
 * web app's install just to compress fifteen build-time images is a poor trade —
 * it would be downloaded by everyone who ever runs `npm install`, forever, for a
 * task that runs when someone re-takes a screenshot. ImageMagick is already on
 * the build host. If it is absent, this exits cleanly and the PNGs are served:
 * a missing optimiser must never break a deploy.
 */
import { execFileSync } from 'child_process';
import { readdirSync, statSync, existsSync } from 'fs';
import { join } from 'path';

const DIR = join(process.cwd(), 'apps/web/public/screenshots');
/** Width for the small variant. The module cards render at ~620 px at most. */
const SMALL_WIDTH = 720;
const QUALITY = 82;

function has(cmd) {
  try {
    execFileSync('sh', ['-c', `command -v ${cmd}`], { stdio: 'pipe' });
    return true;
  } catch {
    return false;
  }
}

function main() {
  if (!existsSync(DIR)) {
    console.log('   no screenshots directory — nothing to optimise');
    return;
  }
  if (!has('convert')) {
    console.log('   ! ImageMagick (convert) not found — serving the PNGs unoptimised');
    return;
  }

  const pngs = readdirSync(DIR).filter((f) => f.endsWith('.png'));
  let before = 0;
  let after = 0;

  for (const png of pngs) {
    const base = png.replace(/\.png$/, '');
    const src = join(DIR, png);
    const full = join(DIR, `${base}.webp`);
    const small = join(DIR, `${base}-720.webp`);
    before += statSync(src).size;
    try {
      execFileSync('convert', [src, '-strip', '-quality', String(QUALITY), full], { stdio: 'pipe' });
      execFileSync('convert', [src, '-strip', '-resize', `${SMALL_WIDTH}x`, '-quality', String(QUALITY), small], { stdio: 'pipe' });
      after += statSync(full).size;
      console.log(`   ✓ ${base.padEnd(26)} ${(statSync(src).size / 1024).toFixed(0).padStart(4)} kB → ${(statSync(full).size / 1024).toFixed(0).padStart(4)} kB webp, ${(statSync(small).size / 1024).toFixed(0).padStart(3)} kB @${SMALL_WIDTH}px`);
    } catch (e) {
      // One bad file must not stop the rest, and must not fail a deploy.
      console.log(`   ! ${base}: ${String(e.message).slice(0, 80)}`);
    }
  }

  if (before > 0) {
    const saved = Math.round(((before - after) / before) * 100);
    console.log(`\n   ${pngs.length} image(s): ${(before / 1024 / 1024).toFixed(2)} MB PNG → ${(after / 1024 / 1024).toFixed(2)} MB WebP (${saved}% smaller)`);
  }
}

main();

/**
 * Derive a tenant's brand palette from its LOGO.
 *
 * A tenant that uploaded a mark but never picked colours still gets an auth page
 * (and app) themed to match it: the two most prominent, sufficiently-saturated
 * hues in the logo become the primary (buttons/links) and accent colours.
 * Near-white, near-black and greyish pixels are ignored — those are backgrounds,
 * outlines and text-on-white, not the brand.
 *
 * Runs entirely client-side on the data-URI logo (which never taints the canvas),
 * and every failure path returns null so the caller keeps the platform defaults.
 * The algorithm is a plain hue histogram, not k-means: cheap enough to run on
 * every branding load and predictable enough to reason about. Verified against
 * the iTeam University mark → navy #13304E + maroon #A0414F.
 */

export interface LogoPalette {
  primary: string;
  /** Null when the logo has no second sufficiently-distinct hue (mono-colour mark). */
  secondary: string | null;
}

const MAX_SIDE = 120; // downscale the logo to this longest side before sampling
const HUE_BUCKETS = 24; // 15°-wide hue bins
const MIN_HUE_GAP = 40; // the accent must differ from the primary by at least this many degrees
const MIN_PIXELS = 20; // ignore a palette built from a handful of stray coloured pixels

const toHex = (r: number, g: number, b: number): string =>
  '#' +
  [r, g, b]
    .map((n) => Math.round(n).toString(16).padStart(2, '0'))
    .join('')
    .toUpperCase();

/** Hue (0..360), lightness & saturation (0..1) — matches Python's colorsys.rgb_to_hls. */
function rgbToHls(r: number, g: number, b: number): { h: number; l: number; s: number } {
  r /= 255;
  g /= 255;
  b /= 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  if (max === min) return { h: 0, l, s: 0 };
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h: number;
  if (max === r) h = ((g - b) / d) % 6;
  else if (max === g) h = (b - r) / d + 2;
  else h = (r - g) / d + 4;
  h *= 60;
  if (h < 0) h += 360;
  return { h, l, s };
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    // i18n-ignore: internal — the caller falls back to the default palette, nothing is shown
    img.onerror = () => reject(new Error('logo load failed'));
    img.src = src;
  });
}

interface Bin {
  count: number;
  r: number;
  g: number;
  b: number;
}

const avg = (x: Bin) => ({ r: x.r / x.count, g: x.g / x.count, b: x.b / x.count });
const hueOf = (x: Bin) => {
  const a = avg(x);
  return rgbToHls(a.r, a.g, a.b).h;
};

export async function extractLogoPalette(dataUri: string | null | undefined): Promise<LogoPalette | null> {
  if (!dataUri || typeof document === 'undefined') return null;
  try {
    const img = await loadImage(dataUri);
    const nw = img.naturalWidth;
    const nh = img.naturalHeight;
    if (!nw || !nh) return null;

    const scale = Math.min(1, MAX_SIDE / Math.max(nw, nh));
    const cw = Math.max(1, Math.round(nw * scale));
    const ch = Math.max(1, Math.round(nh * scale));
    const canvas = document.createElement('canvas');
    canvas.width = cw;
    canvas.height = ch;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return null;
    ctx.drawImage(img, 0, 0, cw, ch);
    const { data } = ctx.getImageData(0, 0, cw, ch);

    const bins: Bin[] = Array.from({ length: HUE_BUCKETS }, () => ({ count: 0, r: 0, g: 0, b: 0 }));
    for (let i = 0; i < data.length; i += 4) {
      const r = data[i];
      const g = data[i + 1];
      const b = data[i + 2];
      if (data[i + 3] < 200) continue; // near-transparent → not the mark
      const { h, l, s } = rgbToHls(r, g, b);
      if (l > 0.9 || l < 0.08 || s < 0.15) continue; // near-white / near-black / greyish → background & outlines
      const bin = bins[Math.min(HUE_BUCKETS - 1, Math.floor((h / 360) * HUE_BUCKETS))];
      bin.count++;
      bin.r += r;
      bin.g += g;
      bin.b += b;
    }

    const ranked = bins.filter((x) => x.count > 0).sort((a, b) => b.count - a.count);
    if (!ranked.length || ranked[0].count < MIN_PIXELS) return null;

    const p = avg(ranked[0]);
    const primary = toHex(p.r, p.g, p.b);
    const ph = hueOf(ranked[0]);

    let secondary: string | null = null;
    for (let i = 1; i < ranked.length; i++) {
      const diff = Math.abs(hueOf(ranked[i]) - ph);
      if (Math.min(diff, 360 - diff) >= MIN_HUE_GAP) {
        const c = avg(ranked[i]);
        secondary = toHex(c.r, c.g, c.b);
        break;
      }
    }
    return { primary, secondary };
  } catch {
    return null; // tainted canvas, load failure, etc. — keep the defaults
  }
}

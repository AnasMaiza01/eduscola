import { APP_ICON_FILES, APP_ICON_KINDS, AppIconKind, HEX_COLOR_RE, DEFAULT_PRIMARY_COLOR } from '@eduscola/contracts';

/**
 * Home-screen icons for a school's installable app, generated from its logo
 * (or from its favicon when that is a large square mark: `squareMark`).
 *
 * A browser installs a web app only if the manifest offers real PNG icons at
 * 192 and 512 px, and a phone's launcher crops them differently per platform —
 * so one uploaded logo becomes five files (see APP_ICON_FILES): two drawn as-is,
 * two "maskable" with the mark inside the safe zone, and an opaque one for iOS.
 * A school with no logo gets a tile carrying its initials on its brand colour.
 *
 * `sharp` is loaded LAZILY and its absence is a supported state: dev and prod
 * share one node_modules, so the library arrives with a planned deploy, and this
 * code may be running before it does. Without it (or when a logo cannot be
 * decoded) generation returns null and the gateway serves the static EduScola
 * icons — an app with the platform's icon installs; one with a missing icon
 * does not.
 */

/** The slice of the `sharp` API used here (the package also ships its own types). */
interface SharpPipeline {
  metadata(): Promise<{ width?: number; height?: number; format?: string }>;
  resize(width: number, height: number, options?: Record<string, unknown>): SharpPipeline;
  composite(layers: Array<Record<string, unknown>>): SharpPipeline;
  flatten(options: Record<string, unknown>): SharpPipeline;
  ensureAlpha(): SharpPipeline;
  raw(): SharpPipeline;
  png(options?: Record<string, unknown>): SharpPipeline;
  timeout(options: { seconds: number }): SharpPipeline;
  toBuffer(): Promise<Buffer>;
}
type SharpFactory = (input: Buffer | { create: Record<string, unknown> }, options?: Record<string, unknown>) => SharpPipeline;

let sharpModule: SharpFactory | null | undefined;

/** The `sharp` factory, or null when the library is not installed on this host. */
export function loadSharp(): SharpFactory | null {
  if (sharpModule !== undefined) return sharpModule;
  try {
    sharpModule = require('sharp') as SharpFactory;
  } catch {
    sharpModule = null;
  }
  return sharpModule;
}

/** Decoded-pixel ceiling for an uploaded logo: refuses a decompression bomb before it allocates. */
const MAX_LOGO_PIXELS = 4096 * 4096;
/** A logo that takes longer than this to rasterise is not worth an icon. */
const RENDER_TIMEOUT_SECONDS = 10;
const LOGO_DATA_URI_RE = /^data:(image\/(?:png|jpeg|gif|webp|svg\+xml));base64,([A-Za-z0-9+/=]+)$/i;

const WHITE = { r: 255, g: 255, b: 255, alpha: 1 };
const TRANSPARENT = { r: 0, g: 0, b: 0, alpha: 0 };

/**
 * How much of the canvas the logo may fill, per purpose.
 *  - any:      nearly all of it (a little air so it does not touch the edge).
 *  - maskable: the launcher may crop to a circle of 80% diameter; the largest
 *              square inside that circle is 0.8/√2 ≈ 56% of the side.
 *  - apple:    iOS only rounds the corners.
 */
const LOGO_FILL: Record<'any' | 'maskable' | 'apple', number> = { any: 0.88, maskable: 0.56, apple: 0.72 };

export interface AppIconSource {
  /** The school's logo as stored (a data: URI), or null when none was uploaded. */
  logoDataUri: string | null;
  /**
   * The school's favicon as stored, or null. Preferred over the logo when it is a
   * real square mark (see `squareMark`): a logo is usually a wide lockup — emblem
   * + name — that shrinks to a sliver in a square tile, while a school that
   * uploads a large square icon has drawn exactly what a home screen wants.
   */
  iconDataUri?: string | null;
  /** Effective brand colour `#rrggbb` — the tile behind initials, and behind a very light logo. */
  color: string;
  /** One or two letters/digits for the no-logo tile (deriveAppInitials). */
  initials: string;
}

function hexToRgb(hex: string): { r: number; g: number; b: number; alpha: number } {
  const h = HEX_COLOR_RE.test(hex) ? hex : DEFAULT_PRIMARY_COLOR;
  return { r: parseInt(h.slice(1, 3), 16), g: parseInt(h.slice(3, 5), 16), b: parseInt(h.slice(5, 7), 16), alpha: 1 };
}

/** White or near-black text, whichever reads on the given colour (WCAG relative luminance). */
function textColorOn(bg: { r: number; g: number; b: number }): string {
  const lin = (c: number) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  const luminance = 0.2126 * lin(bg.r) + 0.7152 * lin(bg.g) + 0.0722 * lin(bg.b);
  return luminance > 0.55 ? '#0F172A' : '#FFFFFF';
}

/**
 * Is the mark itself (its opaque pixels) almost white? Such a logo was drawn for
 * a dark header and vanishes on a white tile, so it goes on the brand colour.
 */
async function isVeryLight(sharp: SharpFactory, logo: Buffer): Promise<boolean> {
  const px = await sharp(logo, { limitInputPixels: MAX_LOGO_PIXELS })
    .resize(32, 32, { fit: 'inside' })
    .ensureAlpha()
    .raw()
    .timeout({ seconds: RENDER_TIMEOUT_SECONDS })
    .toBuffer();
  let sum = 0;
  let n = 0;
  for (let i = 0; i + 3 < px.length; i += 4) {
    if (px[i + 3] < 128) continue;
    sum += (0.2126 * px[i] + 0.7152 * px[i + 1] + 0.0722 * px[i + 2]) / 255;
    n += 1;
  }
  return n > 0 && sum / n > 0.9;
}

/** Smallest side, in px, of a raster favicon worth a 512 px home-screen icon. */
const MIN_ICON_SIDE = 192;
/** How far from square a favicon may be and still be used as the mark (width / height). */
const SQUARE_RATIO: [number, number] = [0.75, 1 / 0.75];

/**
 * The favicon as a buffer when it can stand in for the logo on a home screen:
 * decodable, about square, and either a vector or at least MIN_ICON_SIDE px.
 * A classic 16/32 px favicon upscaled to 512 px would be a blur, so it is not used.
 */
async function squareMark(sharp: SharpFactory, dataUri: string | null | undefined): Promise<Buffer | null> {
  const m = LOGO_DATA_URI_RE.exec(dataUri ?? '');
  if (!m) return null;
  const buffer = Buffer.from(m[2], 'base64');
  try {
    const { width, height, format } = await sharp(buffer, { limitInputPixels: MAX_LOGO_PIXELS }).metadata();
    if (!width || !height) return null;
    const ratio = width / height;
    if (ratio < SQUARE_RATIO[0] || ratio > SQUARE_RATIO[1]) return null;
    return format === 'svg' || Math.min(width, height) >= MIN_ICON_SIDE ? buffer : null;
  } catch {
    return null; // undecodable favicon → the logo decides, as before
  }
}

async function drawLogoIcon(
  sharp: SharpFactory,
  logo: Buffer,
  size: number,
  purpose: 'any' | 'maskable' | 'apple',
  tile: { r: number; g: number; b: number; alpha: number },
): Promise<Buffer> {
  const inner = Math.round(size * LOGO_FILL[purpose]);
  const mark = await sharp(logo, { limitInputPixels: MAX_LOGO_PIXELS, density: 192 })
    .resize(inner, inner, { fit: 'contain', background: TRANSPARENT })
    .png()
    .timeout({ seconds: RENDER_TIMEOUT_SECONDS })
    .toBuffer();
  // "any" keeps the logo's own transparency (the launcher supplies the plate);
  // the two cropped/opaque kinds need a solid tile behind the mark.
  const background = purpose === 'any' ? TRANSPARENT : tile;
  return sharp({ create: { width: size, height: size, channels: 4, background } })
    .composite([{ input: mark, gravity: 'centre' }])
    .png({ compressionLevel: 9 })
    .toBuffer();
}

async function drawInitialsIcon(
  sharp: SharpFactory,
  initials: string,
  size: number,
  purpose: 'any' | 'maskable' | 'apple',
  tile: { r: number; g: number; b: number; alpha: number },
): Promise<Buffer> {
  // Defence in depth: this string is interpolated into SVG. deriveAppInitials
  // already yields letters/digits only; anything else is dropped here.
  const text = [...initials].filter((c) => /[\p{L}\p{N}]/u.test(c)).slice(0, 2).join('') || 'E';
  const fill = `rgb(${tile.r},${tile.g},${tile.b})`;
  // Two letters must stay inside the maskable safe zone; one letter can be larger.
  const scale = (purpose === 'maskable' ? 0.3 : 0.4) * (text.length > 1 ? 1 : 1.25);
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}">` +
    `<rect width="${size}" height="${size}" fill="${fill}"/>` +
    `<text x="50%" y="50%" font-family="DejaVu Sans, Liberation Sans, Arial, sans-serif" font-weight="700" ` +
    `font-size="${Math.round(size * scale)}" fill="${textColorOn(tile)}" text-anchor="middle" dominant-baseline="central">${text}</text>` +
    `</svg>`;
  return sharp(Buffer.from(svg)).png({ compressionLevel: 9 }).timeout({ seconds: RENDER_TIMEOUT_SECONDS }).toBuffer();
}

/**
 * Draw every icon kind for one school. Returns null when `sharp` is unavailable;
 * an undecodable logo falls back to the initials tile rather than failing.
 */
export async function generateAppIcons(source: AppIconSource): Promise<Record<AppIconKind, Buffer> | null> {
  const sharp = loadSharp();
  if (!sharp) return null;
  const brand = hexToRgb(source.color);

  const m = LOGO_DATA_URI_RE.exec(source.logoDataUri ?? '');
  const icon = await squareMark(sharp, source.iconDataUri);
  let logo: Buffer | null = icon ?? (m ? Buffer.from(m[2], 'base64') : null);
  const hadMark = logo !== null;
  let tile = WHITE;
  if (logo) {
    try {
      if (await isVeryLight(sharp, logo)) tile = brand;
    } catch {
      logo = null; // not an image sharp can read → initials tile
    }
  }

  const out = {} as Record<AppIconKind, Buffer>;
  for (const kind of APP_ICON_KINDS) {
    const { size, purpose } = APP_ICON_FILES[kind];
    if (logo) {
      try {
        out[kind] = await drawLogoIcon(sharp, logo, size, purpose, tile);
        continue;
      } catch {
        logo = null; // fails on one size → fails on all; draw the tile from here on
      }
    }
    out[kind] = await drawInitialsIcon(sharp, source.initials, size, purpose, brand);
  }
  // A logo that failed part-way leaves earlier kinds drawn from it and later ones
  // as tiles; redraw so the set is consistent.
  if (hadMark && !logo) {
    for (const kind of APP_ICON_KINDS) {
      const { size, purpose } = APP_ICON_FILES[kind];
      out[kind] = await drawInitialsIcon(sharp, source.initials, size, purpose, brand);
    }
  }
  return out;
}

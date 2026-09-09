/**
 * Runtime theming: turn a tenant's two brand colours into the full Tailwind
 * shade ramps the app already paints with.
 *
 * Why this exists. Every surface in this app is styled with static Tailwind
 * classes (`bg-brand-600`, `text-accent-500`, `ring-brand-200`, …) — hundreds of
 * them. Tailwind compiles those to fixed hex values at BUILD time, so a colour
 * chosen by a tenant at RUNTIME can't reach them by any amount of class
 * rewriting. The fix is one level of indirection: `tailwind.config.js` defines
 * the `brand`/`accent` palettes as `rgb(var(--brand-600) / <alpha-value>)`, and
 * this module rewrites those CSS variables on `<html>`. Every existing class
 * then re-themes itself with no markup change.
 *
 * The `/ <alpha-value>` form is what keeps opacity utilities (`bg-brand-600/40`)
 * working, which is why the variables hold SPACE-SEPARATED RGB triplets
 * ("79 70 229") rather than hex strings.
 *
 * The defaults in `index.css` are exactly Tailwind indigo/cyan — the palette the
 * app shipped with — so a tenant that has chosen no colours renders identically
 * to before this feature existed.
 */

/** Tailwind's shade stops, and how far each sits from the anchor colour. */
const RAMP: { shade: number; mix: number }[] = [
  // mix > 0 → that fraction of WHITE; mix < 0 → that fraction of BLACK.
  { shade: 50, mix: 0.95 },
  { shade: 100, mix: 0.9 },
  { shade: 200, mix: 0.78 },
  { shade: 300, mix: 0.62 },
  { shade: 400, mix: 0.4 },
  { shade: 500, mix: 0.18 },
  { shade: 600, mix: 0 },
  { shade: 700, mix: -0.15 },
  { shade: 800, mix: -0.3 },
  { shade: 900, mix: -0.42 },
  { shade: 950, mix: -0.6 },
];

export interface Rgb {
  r: number;
  g: number;
  b: number;
}

/** Parse `#rrggbb` (with or without the hash). Returns null when unparseable. */
export function parseHex(hex: string | null | undefined): Rgb | null {
  if (!hex) return null;
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return null;
  const n = parseInt(m[1], 16);
  return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255 };
}

const clamp = (n: number): number => Math.max(0, Math.min(255, Math.round(n)));

/** Blend `c` toward white (mix > 0) or black (mix < 0). */
function shift(c: Rgb, mix: number): Rgb {
  const target = mix > 0 ? 255 : 0;
  const t = Math.abs(mix);
  return {
    r: clamp(c.r + (target - c.r) * t),
    g: clamp(c.g + (target - c.g) * t),
    b: clamp(c.b + (target - c.b) * t),
  };
}

/**
 * Build a 50→950 ramp around `base`, treating it as the shade at `anchor`.
 *
 * The anchor matters: Tailwind's indigo-600 is the app's primary button colour
 * while cyan-500 is the accent, so the same hex has to land on a different rung
 * of each ramp for the defaults to stay put.
 */
export function buildRamp(base: Rgb, anchor: number): Record<number, Rgb> {
  const anchorMix = RAMP.find((r) => r.shade === anchor)?.mix ?? 0;
  const out: Record<number, Rgb> = {};
  for (const { shade, mix } of RAMP) {
    // Re-base every stop so `base` lands exactly on the anchor shade rather than
    // always on 600 — otherwise picking a colour would visibly shift the accent.
    const delta = (mix - anchorMix) / (1 - Math.abs(anchorMix) || 1);
    out[shade] = shift(base, Math.max(-1, Math.min(1, delta)));
  }
  out[anchor] = base;
  return out;
}

/**
 * The shell chrome's tint (sidebar + header), derived from the brand HUE
 * rather than from a blend of the brand colour.
 *
 * Why not just `brand-100`: the ramp above blends toward white by a fixed
 * FRACTION, so how much colour survives depends entirely on how light the
 * tenant's own colour is. Verified against the real thing — iTeam University's
 * logo-derived navy (#132F4D, lightness 0.19) came out as rgb(231 234 237):
 * a dull grey, muddier than the app's own slate, with no blue left in it. A
 * vivid mid-tone like indigo-600 looked fine, which is exactly how the problem
 * hides.
 *
 * Pinning the LIGHTNESS and flooring the SATURATION instead makes the tint
 * perceptually the same strength for every tenant: a navy, a pastel and a neon
 * all land on an equally-deep version of their own hue. A greyscale mark has no
 * hue to keep, so it stays neutral — a near-black rail, which is the right
 * answer for it.
 *
 * The chrome is DARK IN BOTH MODES (l 0.17 / 0.12). A pale tint was tried first
 * and rejected on sight: washed 90% toward white, a logo-derived navy is
 * indistinguishable from grey, and the whole point is for the rail to look like
 * the school's mark. Dark also matches where these logos actually come from —
 * they are designed for letterheads, not for pale UI chrome.
 */
const CHROME_LIGHT = { l: 0.17, minS: 0.25, maxS: 0.55 };
const CHROME_DARK = { l: 0.12, minS: 0.2, maxS: 0.35 };

function rgbToHsl(c: Rgb): { h: number; s: number; l: number } {
  const r = c.r / 255;
  const g = c.g / 255;
  const b = c.b / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  if (max === min) return { h: 0, s: 0, l };
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h: number;
  if (max === r) h = ((g - b) / d) % 6;
  else if (max === g) h = (b - r) / d + 2;
  else h = (r - g) / d + 4;
  h *= 60;
  if (h < 0) h += 360;
  return { h, s, l };
}

function hslToRgb(h: number, s: number, l: number): Rgb {
  if (s === 0) return { r: clamp(l * 255), g: clamp(l * 255), b: clamp(l * 255) };
  const hk = h / 360;
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  const channel = (t: number): number => {
    if (t < 0) t += 1;
    if (t > 1) t -= 1;
    if (t < 1 / 6) return p + (q - p) * 6 * t;
    if (t < 1 / 2) return q;
    if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
    return p;
  };
  return { r: clamp(channel(hk + 1 / 3) * 255), g: clamp(channel(hk) * 255), b: clamp(channel(hk - 1 / 3) * 255) };
}

/** A chrome tint carrying `base`'s hue at a fixed lightness. */
export function chromeTint(base: Rgb, mode: { l: number; minS: number; maxS: number }): Rgb {
  const { h, s } = rgbToHsl(base);
  // A near-grey mark has no hue worth keeping — leave it grey rather than
  // inventing a colour out of rounding noise.
  if (s < 0.08) return hslToRgb(0, 0, mode.l);
  return hslToRgb(h, Math.min(mode.maxS, Math.max(mode.minS, s)), mode.l);
}

const varName = (name: string, shade: number): string => `--${name}-${shade}`;

/** Write one ramp onto an element's inline style as `R G B` triplets. */
function applyRamp(el: HTMLElement, name: string, ramp: Record<number, Rgb>): void {
  for (const { shade } of RAMP) {
    const c = ramp[shade];
    el.style.setProperty(varName(name, shade), `${c.r} ${c.g} ${c.b}`);
  }
}

/** Remove a ramp's overrides, falling back to the defaults in index.css. */
function clearRamp(el: HTMLElement, name: string): void {
  for (const { shade } of RAMP) el.style.removeProperty(varName(name, shade));
}

/**
 * Apply a tenant palette to the whole document.
 *
 * Both arguments are optional and independently so — a tenant may set only a
 * primary colour. An unparseable or absent value CLEARS that ramp back to the
 * stylesheet default rather than leaving the previous tenant's colour in place,
 * which matters because this runs again on sign-out.
 */
export function applyTenantTheme(primary?: string | null, secondary?: string | null): void {
  const root = document.documentElement;
  const p = parseHex(primary);
  if (p) {
    applyRamp(root, 'brand', buildRamp(p, 600));
    const light = chromeTint(p, CHROME_LIGHT);
    const dark = chromeTint(p, CHROME_DARK);
    root.style.setProperty('--chrome', `${light.r} ${light.g} ${light.b}`);
    root.style.setProperty('--chrome-dark', `${dark.r} ${dark.g} ${dark.b}`);
  } else {
    clearRamp(root, 'brand');
    root.style.removeProperty('--chrome');
    root.style.removeProperty('--chrome-dark');
  }

  const s = parseHex(secondary);
  if (s) applyRamp(root, 'accent', buildRamp(s, 500));
  else clearRamp(root, 'accent');
}

/** Restore the default EduScola palette (used on sign-out / unmount). */
export function clearTenantTheme(): void {
  clearRamp(document.documentElement, 'brand');
  clearRamp(document.documentElement, 'accent');
  document.documentElement.style.removeProperty('--chrome');
  document.documentElement.style.removeProperty('--chrome-dark');
}

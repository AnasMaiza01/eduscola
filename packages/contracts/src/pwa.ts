/**
 * Installable app (PWA) contracts — the per-tenant web app manifest and its icons.
 *
 * Every school is its own ORIGIN ({slug}.<domain>), so each gets its own
 * manifest and its own home-screen icon from the same static index.html: the
 * page links `/api/tenants/manifest.webmanifest` and the gateway answers for
 * whichever tenant the Host names. On a host that names no school (the apex) the
 * platform's own EduScola manifest is served instead.
 *
 * Nothing here reads `window.location`: a future native shell (Capacitor) has no
 * subdomain, and names the school with X-Tenant-Code like every other public read.
 */

/** The icon variants an installable app needs. The value is the file name served. */
export const APP_ICON_FILES = {
  /** Android/Chromium launcher icon, drawn as-is. */
  'icon-192': { size: 192, purpose: 'any' },
  'icon-512': { size: 512, purpose: 'any' },
  /** Android adaptive icon: the OS crops it to a circle/squircle, so the mark sits in the safe zone. */
  'maskable-192': { size: 192, purpose: 'maskable' },
  'maskable-512': { size: 512, purpose: 'maskable' },
  /** iOS home screen. Opaque — iOS paints transparency black. */
  'apple-touch-icon': { size: 180, purpose: 'apple' },
} as const;

export type AppIconKind = keyof typeof APP_ICON_FILES;
export const APP_ICON_KINDS = Object.keys(APP_ICON_FILES) as AppIconKind[];

export function isAppIconKind(v: unknown): v is AppIconKind {
  return typeof v === 'string' && Object.prototype.hasOwnProperty.call(APP_ICON_FILES, v);
}

/**
 * Bump when the way icons are DRAWN changes (apps/core/src/branding/app-icons.ts):
 * it is part of the version the gateway stamps on icon URLs and core stores next
 * to the files, so every school's icons are regenerated on their next request.
 */
export const APP_ICON_GENERATOR_VERSION = 2; // 2: a large square favicon is preferred over the logo

/**
 * Static EduScola icons shipped in the web bundle (`apps/web/public/pwa/`). They
 * are the platform's own app icons AND the fallback when a tenant's icons cannot
 * be generated — a missing icon makes a browser refuse to install the app.
 */
export function platformAppIconPath(kind: AppIconKind): string {
  return `/pwa/${kind}.png`;
}

/** The platform's own identity, used on any host that names no school. */
export const PLATFORM_APP_NAME = 'EduScola';
/** Light / dark splash background (white, tailwind slate-900 — the app's two surfaces). */
export const APP_BACKGROUND_LIGHT = '#FFFFFF';
export const APP_BACKGROUND_DARK = '#0F172A';

/** Home-screen labels are truncated by the launcher at roughly this length. */
export const APP_SHORT_NAME_MAX = 12;

/** Words that carry no identity in a school's name (French + English). */
const NAME_STOP_WORDS = new Set(['de', 'du', 'des', 'la', 'le', 'les', 'l', 'd', 'et', 'of', 'the', 'and', 'for', 'a', 'au', 'aux', 'en']);

/** The kind of institution, not its identity — never the word to keep from a two-word name. */
const GENERIC_NAME_WORDS = new Set([
  'école', 'ecole', 'institut', 'université', 'universite', 'lycée', 'lycee', 'collège', 'college', 'centre',
  'académie', 'academie', 'faculté', 'faculte', 'groupe', 'school', 'university', 'institute', 'academy', 'center',
]);

function nameWords(name: string): string[] {
  return name
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean)
    .filter((w) => !NAME_STOP_WORDS.has(w.toLowerCase()));
}

/**
 * The label under the home-screen icon. A name that fits is used whole; a longer
 * multi-word name becomes its acronym ("Institut Supérieur de Gestion" → "ISG");
 * a long single word is cut. Never empty.
 */
export function deriveAppShortName(name: string): string {
  const trimmed = name.trim().replace(/\s+/g, ' ');
  if (!trimmed) return PLATFORM_APP_NAME;
  if ([...trimmed].length <= APP_SHORT_NAME_MAX) return trimmed;
  const words = nameWords(trimmed);
  // In a two-word name the distinctive word reads better than a two-letter
  // acronym ("iTeam University" → "iTeam"). When it does not fit
  // ("École Polytechnique"), the acronym below is used after all ("ÉP").
  if (words.length === 2) {
    const distinctive = words.find((w) => !GENERIC_NAME_WORDS.has(w.toLowerCase()));
    const len = distinctive ? [...distinctive].length : 0;
    if (distinctive && len >= 3 && len <= APP_SHORT_NAME_MAX) return distinctive;
  }
  if (words.length >= 2) return words.map((w) => [...w][0].toUpperCase()).join('').slice(0, APP_SHORT_NAME_MAX);
  return [...trimmed].slice(0, APP_SHORT_NAME_MAX).join('');
}

/**
 * One or two letters for the icon of a school that has uploaded no logo
 * ("Acme Institute" → "AI", "Globex" → "G"). Letters and digits only — this is
 * drawn into an SVG, so nothing else may pass through.
 */
export function deriveAppInitials(name: string): string {
  const words = nameWords(name);
  if (words.length === 0) return 'E';
  const letters = words.length === 1 ? [[...words[0]][0]] : [[...words[0]][0], [...words[1]][0]];
  return letters.join('').toUpperCase();
}

/** One entry of the manifest's `icons` array. */
export interface WebAppManifestIcon {
  src: string;
  sizes: string;
  type: 'image/png';
  purpose: 'any' | 'maskable';
}

/** The subset of the W3C Web App Manifest this platform emits. */
export interface WebAppManifest {
  id: string;
  name: string;
  short_name: string;
  start_url: string;
  scope: string;
  display: 'standalone';
  /** Tried in order by browsers that know them; `display` is the fallback. */
  display_override: Array<'standalone' | 'minimal-ui'>;
  description: string;
  lang: string;
  categories: string[];
  /** Long-press / right-click entries. Root-relative, inside `scope`; each is an authenticated page. */
  shortcuts: Array<{ name: string; url: string }>;
  theme_color: string;
  background_color: string;
  icons: WebAppManifestIcon[];
}

/** Manifest icon entries (the Apple icon is not a manifest icon — it is a <link>). */
export function manifestIcons(src: (kind: AppIconKind) => string): WebAppManifestIcon[] {
  return APP_ICON_KINDS.filter((k) => APP_ICON_FILES[k].purpose !== 'apple').map((k) => ({
    src: src(k),
    sizes: `${APP_ICON_FILES[k].size}x${APP_ICON_FILES[k].size}`,
    type: 'image/png' as const,
    purpose: APP_ICON_FILES[k].purpose as 'any' | 'maskable',
  }));
}

/**
 * The parts of a manifest that do not depend on the school. The shortcuts are
 * pages every role can open (each role sees its own version of them); a page a
 * role cannot reach simply lands on its dashboard, as it does in a browser tab.
 */
export function manifestCommon(appName: string): Pick<
  WebAppManifest,
  'id' | 'start_url' | 'scope' | 'display' | 'display_override' | 'description' | 'lang' | 'categories' | 'shortcuts'
> {
  return {
    // `id` is the installed app's identity. It is resolved against the manifest's
    // ORIGIN, so "/" on iteam.eduscola.net and "/" on another school's host are
    // two different apps — and it must never change, or a browser treats an
    // update as a second application.
    id: '/',
    // `?source=pwa` is not read by the app: it lets server logs tell a launch of
    // the installed app from a visit. start_url must stay inside `scope`.
    start_url: '/dashboard?source=pwa',
    scope: '/',
    display: 'standalone',
    display_override: ['standalone', 'minimal-ui'],
    description: `${appName} — espace numérique de l'établissement : cours, notes, emploi du temps, documents et messages.`,
    lang: 'fr',
    categories: ['education', 'productivity'],
    shortcuts: [
      { name: 'Tableau de bord', url: '/dashboard' },
      { name: 'Messages', url: '/dashboard/messages' },
    ],
  };
}

import { z } from 'zod';
import type { StudentNameOrder } from './class';

/**
 * Tenant branding contracts — the per-organization white-label assets an Admin
 * can upload: a logo (shown in the dashboard sidebar and on the sign-in page in
 * place of the default eduscola wordmark), a favicon (the browser tab icon), a
 * pair of brand colours, and an optional sign-in background image.
 *
 * The image assets are carried as `data:` URIs — the image bytes are
 * base64-inlined into a string and stored on the control-plane tenant row. That
 * keeps the gateway database-free (it just relays the string over the bus) and
 * avoids standing up a blob store / static-file volume for what are tiny files.
 * Sizes are bounded here so a client can't push a huge payload through the door.
 */

/** Max data-URI string lengths (base64 is ~1.33× the raw bytes). */
export const MAX_LOGO_DATA_URI = 1_500_000; // ~1.1 MB image
export const MAX_FAVICON_DATA_URI = 512_000; // ~375 KB icon
/**
 * The sign-in background is deliberately the SMALLEST practical cap, not the
 * largest: unlike the logo and favicon it is served by the PUBLIC, unauthenticated
 * branding endpoint, so every anonymous hit on a tenant's sign-in page transfers
 * it in full. A data: URI cannot be cached separately from the JSON that carries
 * it, so a large background is re-sent on every page load and is trivially cheap
 * to request in a loop. ~1.5 MB of image is plenty for a background that is
 * displayed behind a form, and keeps the public payload bounded.
 */
export const MAX_LOGIN_BACKGROUND_DATA_URI = 2_000_000; // ~1.5 MB image

/**
 * Default EduScola palette: the blue of the logo as the 2026-11-27 design sets
 * it (white text on it is 5.3:1) and its cyan accent. These are `--brand-600` and
 * `--accent-500` in apps/web/src/index.css — a tenant holding exactly these two
 * values has "set no colours", and the web app then paints from the stylesheet's
 * own ramps.
 *
 * The pair was indigo/cyan (#4F46E5 / #06B6D4), then green/teal (#078359 /
 * #14B8A6, control-plane migration 0056); migration 0059 repoints every tenant
 * row that still held the green pair.
 */
export const DEFAULT_PRIMARY_COLOR = '#0A66E0';
export const DEFAULT_SECONDARY_COLOR = '#06B6D4';

/** `#rrggbb`. Kept strict (no 3-digit shorthand, no named colours) because the
 *  frontend derives a whole shade ramp from these by parsing the pairs. */
export const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;

/** The shape returned by GET /branding and echoed by PUT /branding. */
export interface BrandingResponse {
  tenantId: string;
  /** The organization's display name (used as the sidebar wordmark fallback). */
  name: string;
  /** Logo image as a data: URI, or null when none has been uploaded. */
  logoUrl: string | null;
  /** Favicon image as a data: URI, or null when none has been uploaded. */
  faviconUrl: string | null;
  /** Primary brand colour as `#rrggbb`. Never null — falls back to the default. */
  primaryColor: string;
  /** Secondary/accent brand colour as `#rrggbb`. Never null. */
  secondaryColor: string;
  /** Sign-in background image as a data: URI, or null when none has been set. */
  loginBackground: string | null;
  /**
   * Selected theme id (see theme.ts), clamped to the tenant's tier — 'default'
   * when none/locked. When it is a real theme, `primaryColor`/`secondaryColor`
   * above are already the theme's colours (the theme overrides custom colours).
   */
  theme: string;
  /** Whether the effective theme is a DARK one → the SPA toggles the `dark` class. */
  dark: boolean;
  /** Whether generated documents (PDFKit layout + a school's own template) carry the logo. Default true. */
  showLogoOnDocuments: boolean;
  /** How grade lists order and write student names (feedback #551): 'last' = "Nom Prénom" (default) | 'first'. */
  studentNameOrder: StudentNameOrder;
  /**
   * The school's OWN stored colours, whichever theme is selected. `primaryColor`
   * above is the EFFECTIVE one (a real theme overrides it), so the Settings page
   * needs these to keep showing "Current theme" / the brand colour pickers as the
   * school's own palette while another theme is active. Authenticated response only.
   */
  customPrimaryColor?: string;
  customSecondaryColor?: string;
}

/**
 * The shape returned by the PUBLIC `GET /tenants/branding` endpoint, which the
 * sign-in page reads before anyone has a token. It is deliberately a SUBSET of
 * the authenticated response: it carries only what is needed to paint a login
 * screen, and no tenant identifier, because it is readable by anyone who can
 * resolve the subdomain.
 */
export interface PublicBrandingResponse {
  tenantName: string;
  logoUrl: string | null;
  faviconUrl: string | null;
  primaryColor: string;
  secondaryColor: string;
  loginBackground: string | null;
  /** Effective theme id (tier-clamped) — so the login page paints the theme. */
  theme: string;
  /** Whether the effective theme is dark → the login page toggles the `dark` class. */
  dark: boolean;
}

/** A base64 image data: URI, length-bounded. `null` clears the asset. */
const imageDataUri = (max: number, label: string) =>
  z
    .string()
    .trim()
    .max(max, `${label} is too large`)
    .refine((s) => /^data:image\/[a-z0-9.+-]+;base64,/i.test(s), `${label} must be an image data URI`);

/** A `#rrggbb` colour. Normalised to upper case so stored values are consistent. */
const hexColor = (label: string) =>
  z
    .string()
    .trim()
    .regex(HEX_COLOR_RE, `${label} must be a hex colour like #0A66E0`)
    .transform((s) => s.toUpperCase());

/**
 * Partial update — supply any subset. `null` clears that asset back to the
 * default; omitting a field leaves it unchanged. At least one field is required.
 *
 * NOTE: the colours are nullable too — clearing them restores the EduScola
 * palette, which is the only way back once a tenant has picked its own.
 */
export const UpdateBrandingSchema = z
  .object({
    logoUrl: imageDataUri(MAX_LOGO_DATA_URI, 'logo').nullable().optional(),
    faviconUrl: imageDataUri(MAX_FAVICON_DATA_URI, 'favicon').nullable().optional(),
    primaryColor: hexColor('primary colour').nullable().optional(),
    secondaryColor: hexColor('secondary colour').nullable().optional(),
    loginBackground: imageDataUri(MAX_LOGIN_BACKGROUND_DATA_URI, 'login background').nullable().optional(),
    /** Whether generated documents carry the logo. Not nullable — a plain on/off toggle, not an asset to clear. */
    showLogoOnDocuments: z.boolean().optional(),
    studentNameOrder: z.enum(['first', 'last']).optional(),
  })
  .refine(
    (v) =>
      v.logoUrl !== undefined ||
      v.faviconUrl !== undefined ||
      v.primaryColor !== undefined ||
      v.secondaryColor !== undefined ||
      v.loginBackground !== undefined ||
      v.showLogoOnDocuments !== undefined ||
      v.studentNameOrder !== undefined,
    { message: 'at least one branding field is required' },
  );
export type UpdateBrandingDto = z.infer<typeof UpdateBrandingSchema>;

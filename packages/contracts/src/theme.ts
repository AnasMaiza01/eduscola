import { z } from 'zod';
import { SUBSCRIPTION_TIERS, SubscriptionTier } from './subscription';

/**
 * Tenant THEMES — predefined, curated looks an Admin can apply to the whole
 * tenant (sign-in page + dashboard) in one click, layered on top of the existing
 * per-tenant branding (logo/favicon/colours/background — see branding.ts).
 *
 * A theme is intentionally a THIN, high-leverage thing: two brand colours plus a
 * light/dark MODE. That is all it takes, because the app is already built for
 * both — every surface is a runtime CSS-variable palette (src/theme.ts drives
 * `--brand-*`/`--accent-*`) AND the whole component tree already carries Tailwind
 * `dark:` variants toggled by a `dark` class on <html>. So "apply a theme" =
 * repoint the two colour ramps + toggle the mode, and the entire product
 * restyles with zero per-component work. The richer `colors` object below is
 * declared for accurate preview swatches and future deep-theming; the two that
 * actually drive the runtime are `primary` (→ brand) and `accent` (→ accent).
 *
 * Extensibility: adding a theme is adding one entry to THEMES — no schema change,
 * no migration, no new endpoint. The `requires` tier gates who may select it.
 *
 * The DEFAULT theme is special: selecting it means "use my own branding colours"
 * (the custom primary/secondary an Admin set, or derived from the logo), NOT the
 * green values declared here — and it is shown as "Current theme"; the
 * platform default (EduScola green) is the separate `eduscola` theme, displayed as "Default" — the gateway resolves default → the tenant's own
 * palette. Every other theme's colours OVERRIDE the custom branding colours.
 */

export type ThemeMode = 'light' | 'dark';

/**
 * A theme's colour set. `primary` and `accent` drive the runtime ramps; the rest
 * describe the neutral surfaces the chosen MODE produces (light vs dark), so a
 * preview swatch shows exactly what the tenant will get.
 */
export interface ThemeColors {
  /** Buttons, links, active nav — becomes the `--brand-600` anchor. */
  primary: string;
  /** A secondary brand tone, for gradients and preview accents. */
  secondary: string;
  /** Highlights and the auth-panel gradient tail — becomes the `--accent-500` anchor. */
  accent: string;
  /** Page background (reflects the mode). */
  background: string;
  /** Body text colour (reflects the mode). */
  text: string;
  /** Sidebar background (reflects the mode). */
  sidebar: string;
  /** Top-bar background (reflects the mode). */
  header: string;
  /** Card / panel background (reflects the mode). */
  card: string;
  /** Divider / border colour (reflects the mode). */
  border: string;
}

export interface TenantTheme {
  /** Stable identifier stored on the tenant row (e.g. 'ocean'). */
  id: string;
  name: string;
  description: string;
  /** Minimum subscription tier that may SELECT this theme. */
  requires: SubscriptionTier;
  mode: ThemeMode;
  colors: ThemeColors;
  /** Optional thumbnail (data URI or path); previews are colour-driven without it. */
  previewImage?: string;
}

/** The neutral surfaces each MODE renders — kept truthful to the app's actual
 *  light (`surface-50`/white) and dark (`surface-950`/`surface-900`) styling so a
 *  theme card previews what the tenant really gets. */
const LIGHT_SURFACES = {
  background: '#F8FAFC',
  text: '#0F172A',
  sidebar: '#FFFFFF',
  header: '#FFFFFF',
  card: '#FFFFFF',
  border: '#E2E8F0',
} as const;
const DARK_SURFACES = {
  background: '#020617',
  text: '#F1F5F9',
  sidebar: '#0F172A',
  header: '#0F172A',
  card: '#0F172A',
  border: '#1E293B',
} as const;

const light = (primary: string, secondary: string, accent: string): ThemeColors => ({
  primary,
  secondary,
  accent,
  ...LIGHT_SURFACES,
});
const dark = (primary: string, secondary: string, accent: string): ThemeColors => ({
  primary,
  secondary,
  accent,
  ...DARK_SURFACES,
});

/**
 * The curated theme catalogue. Order is display order. Primary colours are chosen
 * to keep white button text readable (≈4:1+), which is why several are the -700
 * rather than the -600 Tailwind step.
 */
export const THEMES: readonly TenantTheme[] = [
  // --- Starter (3) ---------------------------------------------------------
  {
    // The platform's standard look (EduScola green) as an explicit, selectable theme.
    // Same two values as DEFAULT_PRIMARY_COLOR / DEFAULT_SECONDARY_COLOR (branding.ts).
    id: 'eduscola',
    name: 'Default',
    description: 'The standard EduScola look, in the green of its logo.',
    requires: 'starter',
    mode: 'light',
    colors: light('#078359', '#01C57E', '#14B8A6'),
  },
  {
    // The stored id stays 'default' (existing tenant rows, the read-time clamp and
    // the resolver all key on it) but it is NOT the stock look: it means "use my own
    // colours" — custom ones, or derived from the logo — so it is shown as the
    // school's CURRENT theme, and the stock look is the separate "Default" below.
    id: 'default',
    name: 'Current theme',
    description: 'Your own colours: set in Brand colours below, or taken from your logo.',
    requires: 'starter',
    mode: 'light',
    colors: light('#078359', '#01C57E', '#14B8A6'),
  },
  {
    id: 'ocean',
    name: 'Ocean',
    description: 'Calm, professional blues inspired by the sea.',
    requires: 'starter',
    mode: 'light',
    colors: light('#0369A1', '#0284C7', '#38BDF8'),
  },
  {
    id: 'forest',
    name: 'Forest',
    description: 'Fresh, natural greens for a grounded feel.',
    requires: 'starter',
    mode: 'light',
    colors: light('#15803D', '#16A34A', '#4ADE80'),
  },
  // --- Professional (+2) ---------------------------------------------------
  {
    id: 'sunset',
    name: 'Sunset',
    description: 'Warm oranges and amber — energetic and welcoming.',
    requires: 'professional',
    mode: 'light',
    colors: light('#C2410C', '#EA580C', '#F59E0B'),
  },
  {
    id: 'midnight',
    name: 'Midnight',
    description: 'A dark theme in deep indigo and violet for low-light comfort.',
    requires: 'professional',
    mode: 'dark',
    colors: dark('#6366F1', '#7C3AED', '#A78BFA'),
  },
  // --- Enterprise (+3) -----------------------------------------------------
  {
    id: 'premium',
    name: 'Premium Dark',
    description: 'A refined dark theme finished with warm gold accents.',
    requires: 'enterprise',
    mode: 'dark',
    colors: dark('#A16207', '#CA8A04', '#FBBF24'),
  },
  {
    id: 'elegant',
    name: 'Elegant',
    description: 'Minimalist and understated, in soft mauve and taupe.',
    requires: 'enterprise',
    mode: 'light',
    colors: light('#7E6B8F', '#9E8AAE', '#C9ADA7'),
  },
  {
    id: 'vibrant',
    name: 'Vibrant',
    description: 'Bold and expressive — electric magenta over deep space with cyan.',
    requires: 'enterprise',
    mode: 'dark',
    colors: dark('#DB2777', '#7C3AED', '#22D3EE'),
  },
];

/** The theme applied when a tenant has selected none (or an unknown/locked one). */
export const DEFAULT_THEME_ID = 'default';

/** Rank tiers so `requires <= tenant tier` is a simple comparison. */
const TIER_RANK: Record<SubscriptionTier, number> = SUBSCRIPTION_TIERS.reduce(
  (acc, tier, i) => ({ ...acc, [tier]: i }),
  {} as Record<SubscriptionTier, number>,
);

export function themeById(id: string | null | undefined): TenantTheme | undefined {
  return THEMES.find((t) => t.id === id);
}

/** The theme for `id`, or the default when it is null / unknown. Never throws. */
export function resolveThemeId(id: string | null | undefined): TenantTheme {
  return themeById(id) ?? THEMES.find((t) => t.id === DEFAULT_THEME_ID)!;
}

/** Is `themeId` selectable at `tier`? (Its `requires` must be ≤ the tier.) */
export function themeAvailableForTier(themeId: string, tier: SubscriptionTier): boolean {
  const theme = themeById(themeId);
  if (!theme) return false;
  return TIER_RANK[theme.requires] <= TIER_RANK[tier];
}

/** Every theme, each tagged with whether the given tier may select it. */
export function themesWithAvailability(
  tier: SubscriptionTier,
): { theme: TenantTheme; available: boolean }[] {
  return THEMES.map((theme) => ({
    theme,
    available: TIER_RANK[theme.requires] <= TIER_RANK[tier],
  }));
}

/** PUT /tenants/theme body — the id of the theme to apply. */
export const UpdateThemeSchema = z.object({ themeId: z.string().min(1).max(64) });
export type UpdateThemeDto = z.infer<typeof UpdateThemeSchema>;

/** One row of GET /tenants/themes. */
export interface ThemeListEntry {
  id: string;
  name: string;
  description: string;
  requires: SubscriptionTier;
  mode: ThemeMode;
  colors: ThemeColors;
  /** Whether the caller's tenant tier may select it. */
  available: boolean;
}

/** GET /tenants/themes response. */
export interface ThemeListResponse {
  themes: ThemeListEntry[];
  /** The tenant's currently selected (effective) theme id. */
  current: string;
  /** The tenant's tier, so the UI can label the upgrade needed for locked ones. */
  tier: SubscriptionTier;
}

/** GET/PUT /tenants/theme response — the effective theme after tier-clamping. */
export interface ThemeResponse {
  /** The selected theme id, clamped to the tier (default if the selection is locked). */
  current: string;
  mode: ThemeMode;
  colors: ThemeColors;
}

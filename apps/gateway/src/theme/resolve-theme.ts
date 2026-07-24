import {
  DEFAULT_PRIMARY_COLOR,
  DEFAULT_SECONDARY_COLOR,
  DEFAULT_THEME_ID,
  SubscriptionTier,
  resolveThemeId,
  themeAvailableForTier,
} from '@eduscola/contracts';

/** The subset of a tenant row this resolver reads. */
export interface ThemeSourceRow {
  theme?: string | null;
  primary_color?: string | null;
  secondary_color?: string | null;
  subscription_tier?: string | null;
}

/** The effective look a tenant should be painted with. */
export interface ResolvedTheme {
  /** The applied theme id, clamped to the tier (default when none/locked). */
  theme: string;
  dark: boolean;
  primaryColor: string;
  secondaryColor: string;
}

/**
 * Resolve a tenant's EFFECTIVE theme — the single source of truth used by both
 * branding controllers (authenticated + public sign-in) so login and dashboard
 * always agree.
 *
 * Rules:
 *   - A selected theme is CLAMPED to the tenant's current tier. If the tier no
 *     longer includes it (e.g. after a downgrade), it falls back to the default
 *     with NO write — a read-time clamp, so a downgrade instantly stops showing a
 *     premium theme without a migration or a background job, and re-upgrading
 *     restores the previously-chosen theme.
 *   - The DEFAULT theme means "use the tenant's own branding colours" (the custom
 *     primary/secondary an Admin set, or the EduScola defaults) in LIGHT mode —
 *     NOT the indigo values the default theme declares. This is what keeps the
 *     existing logo-derived / custom-colour behaviour intact.
 *   - Any OTHER theme OVERRIDES the custom colours with its own palette + mode.
 */
export function resolveTenantTheme(row: ThemeSourceRow): ResolvedTheme {
  const tier = (row.subscription_tier ?? 'starter') as SubscriptionTier;
  const selected = row.theme ?? DEFAULT_THEME_ID;
  const usable = themeAvailableForTier(selected, tier) ? selected : DEFAULT_THEME_ID;
  const theme = resolveThemeId(usable);

  if (theme.id === DEFAULT_THEME_ID) {
    return {
      theme: DEFAULT_THEME_ID,
      dark: false,
      primaryColor: row.primary_color ?? DEFAULT_PRIMARY_COLOR,
      secondaryColor: row.secondary_color ?? DEFAULT_SECONDARY_COLOR,
    };
  }
  return {
    theme: theme.id,
    dark: theme.mode === 'dark',
    primaryColor: theme.colors.primary,
    secondaryColor: theme.colors.accent,
  };
}

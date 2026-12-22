import { render } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { HelmetProvider } from 'react-helmet-async';
import { DEFAULT_ROLE_PERMISSIONS, FEATURES_MAP, TIER_LIMITS, type SubscriptionTier } from '@eduscola/contracts';
import App from '../../src/App';
import { changeLanguage, initI18n } from '../../src/i18n/runtime';
import type { Subscription } from '../../src/api';
import { GATEWAY, server } from './server';

export type Role = 'Admin' | 'Manager' | 'Teacher' | 'Student' | 'Parent';

interface Options {
  /** Signed in as this role; omit for a visitor. */
  role?: Role;
  tier?: SubscriptionTier;
  lang?: 'en' | 'fr';
  /** Role grants, when they differ from the ones a new school gets. */
  permissions?: { view: string[]; write: string[] };
  billing?: Partial<NonNullable<Subscription['billing']>>;
}

export const NO_BILLING: NonNullable<Subscription['billing']> = {
  configured: false,
  prices: { starter: { month: false, year: false }, professional: { month: false, year: false }, enterprise: { month: false, year: false } },
  status: null, interval: null, cancelAtPeriodEnd: false, linked: false, publishableKey: null, access: 'legacy',
};

/**
 * Open the REAL app (router, guards, providers, pages) at a URL, with the gateway mocked at the
 * network edge. Plan features and role grants come from @eduscola/contracts, the tables the
 * server enforces, so these tests cannot drift from the rules.
 */
export async function openApp(path: string, { role, tier = 'enterprise', lang = 'en', permissions, billing }: Options = {}) {
  localStorage.setItem('eduscola.lang', lang);
  if (role) {
    localStorage.setItem('eduscola.token', 'test-token');
    localStorage.setItem('eduscola.user', JSON.stringify({ userId: 'u1', tenantId: 'school', school: 'Test School', role }));
    sessionStorage.setItem('eduscola.mfaDismiss', '1');
  }
  const granted = permissions ?? (role ? DEFAULT_ROLE_PERMISSIONS[role] ?? null : null);
  server.use(
    http.get(`${GATEWAY}/subscription`, () => HttpResponse.json({
      tier, features: FEATURES_MAP[tier], limits: TIER_LIMITS[tier], expiresAt: null, pluginFeatures: [], enabledPluginFeatures: [],
      enabledPlugins: ['internships', 'health-internships'], billing: { ...NO_BILLING, ...billing },
    } satisfies Subscription)),
    http.get(`${GATEWAY}/subscription/limits`, () => HttpResponse.json({ studentCount: 5, teacherCount: 3, classCount: 2, ...TIER_LIMITS[tier] })),
    http.get(`${GATEWAY}/subscription/requests`, () => HttpResponse.json({ requests: [] })),
    http.get(`${GATEWAY}/auth/my-features`, () => HttpResponse.json({ permissions: granted })),
  );
  window.history.replaceState(null, '', path);
  await initI18n(path.startsWith('/dashboard') ? 'app' : 'site');
  await changeLanguage(lang);
  return render(<HelmetProvider><App /></HelmetProvider>);
}

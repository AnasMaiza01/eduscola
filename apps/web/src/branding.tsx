import { createContext, useContext, useEffect, useState, useCallback, ReactNode } from 'react';
import {
  apiGetBranding,
  apiGetPublicBranding,
  Branding,
  DEFAULT_PRIMARY_COLOR,
  DEFAULT_SECONDARY_COLOR,
  getToken,
} from './api';
import { applyTenantTheme } from './theme';
import { useAuth } from './auth';

/**
 * Per-tenant branding — logo, favicon, palette, sign-in background and the
 * organisation's name — applied to the whole application.
 *
 * It loads from one of TWO endpoints, because the app has to look like the
 * institution before anyone has signed in:
 *   - signed in  → GET /branding, scoped to the caller's tenant by their JWT;
 *   - signed out → GET /tenants/branding, public, resolved from the SUBDOMAIN
 *     ({tenant}.<domain>). On the apex, or any host that names no tenant, this
 *     returns nothing and the default EduScola branding stands.
 *
 * Every failure path is silent and falls back to the defaults: branding is
 * decoration, and a slow or broken branding endpoint must never stop someone
 * signing in.
 */
interface BrandingValue {
  branding: Branding | null;
  /** Name/logo/colours available BEFORE sign-in (public endpoint). */
  publicBranding: {
    tenantName: string;
    logoUrl: string | null;
    loginBackground: string | null;
  } | null;
  loading: boolean;
  /** Replace the cached branding (e.g. right after an Admin saves new assets). */
  setBranding: (b: Branding) => void;
  refresh: () => Promise<void>;
}

const BrandingContext = createContext<BrandingValue | null>(null);

/** The default tab icon shipped in index.html — restored when no favicon is set. */
const DEFAULT_FAVICON = '/favicon.ico';
/** The document title when no tenant is resolved. */
const DEFAULT_TITLE = 'EduScola';

/** Point the document's <link rel="icon"> at the given href (creating it if absent). */
function applyFavicon(href: string): void {
  let link = document.querySelector<HTMLLinkElement>('link[rel~="icon"]');
  if (!link) {
    link = document.createElement('link');
    link.rel = 'icon';
    document.head.appendChild(link);
  }
  link.href = href;
}

export function BrandingProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  const [branding, setBrandingState] = useState<Branding | null>(null);
  const [publicBranding, setPublicBranding] = useState<BrandingValue['publicBranding']>(null);
  const [loading, setLoading] = useState(true);

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      if (getToken()) {
        const b = await apiGetBranding();
        setBrandingState(b);
        // Keep the public copy in step so signing out doesn't flash the
        // EduScola name on a tenant's own sign-in page.
        setPublicBranding({ tenantName: b.name, logoUrl: b.logoUrl, loginBackground: b.loginBackground });
        return;
      }
      // Signed out: the subdomain decides whose sign-in page this is.
      const p = await apiGetPublicBranding();
      setBrandingState(null);
      setPublicBranding(p ? { tenantName: p.tenantName, logoUrl: p.logoUrl, loginBackground: p.loginBackground } : null);
      applyBrandingSideEffects(p?.tenantName ?? null, p?.faviconUrl ?? null, p?.primaryColor, p?.secondaryColor);
    } catch {
      /* keep defaults — a missing/unreachable branding endpoint must not break the app */
    } finally {
      setLoading(false);
    }
  }, []);

  // Reload whenever the session changes. The provider now wraps the whole app,
  // so it does NOT remount on sign-in the way it did when it only wrapped
  // /dashboard — without this dependency a user would sign in and keep the
  // anonymous branding until a full page reload.
  useEffect(() => {
    refresh();
  }, [refresh, user?.userId]);

  // Tab title, favicon and palette follow the AUTHENTICATED branding once it
  // arrives (it is the authoritative copy, and an Admin editing branding sees
  // the change immediately through setBranding).
  useEffect(() => {
    if (!branding) return;
    applyBrandingSideEffects(branding.name, branding.faviconUrl, branding.primaryColor, branding.secondaryColor);
  }, [branding]);

  // Restore the stock look on unmount (sign-out), so one tenant's colours never
  // linger into another's sign-in page in the same tab.
  useEffect(
    () => () => {
      applyFavicon(DEFAULT_FAVICON);
      document.title = DEFAULT_TITLE;
      applyTenantTheme(null, null);
    },
    [],
  );

  return (
    <BrandingContext.Provider value={{ branding, publicBranding, loading, setBranding: setBrandingState, refresh }}>
      {children}
    </BrandingContext.Provider>
  );
}

/** Paint the document chrome: tab title, favicon and the two colour ramps. */
function applyBrandingSideEffects(
  name: string | null,
  faviconUrl: string | null,
  primary: string | undefined,
  secondary: string | undefined,
): void {
  document.title = name ? `${name} — EduScola` : DEFAULT_TITLE;
  applyFavicon(faviconUrl || DEFAULT_FAVICON);
  applyTenantTheme(primary ?? DEFAULT_PRIMARY_COLOR, secondary ?? DEFAULT_SECONDARY_COLOR);
}

export function useBranding(): BrandingValue {
  const ctx = useContext(BrandingContext);
  if (!ctx) throw new Error('useBranding must be used inside <BrandingProvider>');
  return ctx;
}

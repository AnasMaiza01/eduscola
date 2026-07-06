import { createContext, useContext, useEffect, useState, useCallback, ReactNode } from 'react';
import { apiGetBranding, Branding, getToken } from './api';

/**
 * Per-tenant branding, loaded once the user is authenticated. Supplies the
 * uploaded logo to the dashboard shell and swaps the browser-tab favicon to the
 * org's uploaded icon. Falls back to the default eduscola assets when a tenant
 * hasn't uploaded anything (or while loading / on error).
 */
interface BrandingValue {
  branding: Branding | null;
  loading: boolean;
  /** Replace the cached branding (e.g. right after an Admin saves new assets). */
  setBranding: (b: Branding) => void;
  refresh: () => Promise<void>;
}

const BrandingContext = createContext<BrandingValue | null>(null);

/** The default tab icon shipped in index.html — restored when no favicon is set. */
const DEFAULT_FAVICON = '/favicon.ico';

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
  const [branding, setBrandingState] = useState<Branding | null>(null);
  const [loading, setLoading] = useState(true);

  const refresh = useCallback(async () => {
    if (!getToken()) {
      setLoading(false);
      return;
    }
    try {
      setBrandingState(await apiGetBranding());
    } catch {
      /* keep defaults — a missing/unreachable branding endpoint must not break the app */
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    refresh();
  }, [refresh]);

  // Reflect the tenant favicon in the tab; restore the default on unmount (logout).
  useEffect(() => {
    applyFavicon(branding?.faviconUrl || DEFAULT_FAVICON);
    return () => applyFavicon(DEFAULT_FAVICON);
  }, [branding?.faviconUrl]);

  return (
    <BrandingContext.Provider value={{ branding, loading, setBranding: setBrandingState, refresh }}>
      {children}
    </BrandingContext.Provider>
  );
}

export function useBranding(): BrandingValue {
  const ctx = useContext(BrandingContext);
  if (!ctx) throw new Error('useBranding must be used inside <BrandingProvider>');
  return ctx;
}

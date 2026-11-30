import { createContext, useContext, useEffect, useState, useCallback, useRef, ReactNode } from 'react';
import { useLocation } from 'react-router-dom';
import {
  apiGetBranding,
  apiGetPublicBranding,
  Branding,
  DEFAULT_PRIMARY_COLOR,
  DEFAULT_SECONDARY_COLOR,
  getToken,
  getTenantCode,
} from './api';
import { applyTenantTheme } from './theme';
import { extractLogoPalette } from './logoTheme';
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
  /** The public branding request FAILED (not "no such school"): show a retry, not "not found". */
  publicUnavailable: boolean;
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
  // Remove ALL existing favicon links
  document.querySelectorAll('link[rel~="icon"]').forEach((el) => el.remove());
  
  // Create a single new one
  const link = document.createElement('link');
  link.rel = 'icon';
  link.href = href;
  document.head.appendChild(link);
}

/** The static values index.html ships — restored whenever no school is being painted. */
// Keep equal to index.html's <meta name="theme-color"> (the brand navy); the old indigo outlived the rebrand.
const DEFAULT_THEME_COLOR = '#071530';
const DEFAULT_TOUCH_ICON = '/apple-touch-icon.png';
/**
 * A school's generated home-screen icon. Same-origin and relative on purpose:
 * the gateway resolves the school from the Host (see index.html's manifest link),
 * which only works on the school's own host — hence the getTenantCode() guard below.
 */
const TENANT_TOUCH_ICON = '/api/tenants/app-icon/apple-touch-icon.png';

function setMeta(name: string, content: string | null): void {
  let el = document.querySelector<HTMLMetaElement>(`meta[name="${name}"]`);
  if (content === null) {
    el?.remove();
    return;
  }
  if (!el) {
    el = document.createElement('meta');
    el.name = name;
    document.head.appendChild(el);
  }
  el.content = content;
}

/**
 * What a phone reads when the page is added to the home screen, or shown in the
 * installed app: the status-bar colour, and — on iOS, which takes these from the
 * live DOM rather than the manifest — the label and icon. `name === null` means
 * "no school on this surface": back to the EduScola defaults.
 */
function applyAppChrome(name: string | null, themeColor: string): void {
  setMeta('theme-color', name ? themeColor : DEFAULT_THEME_COLOR);
  setMeta('apple-mobile-web-app-title', name);
  const icon = document.querySelector<HTMLLinkElement>('link[rel="apple-touch-icon"]');
  if (icon) icon.href = name && getTenantCode() !== null ? TENANT_TOUCH_ICON : DEFAULT_TOUCH_ICON;
}

export function BrandingProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  const location = useLocation();
  const [branding, setBrandingState] = useState<Branding | null>(null);
  const [publicBranding, setPublicBranding] = useState<BrandingValue['publicBranding']>(null);
  const [loading, setLoading] = useState(true);
  const [publicUnavailable, setPublicUnavailable] = useState(false);

  const refresh = useCallback(async () => {
    setLoading(true);
    setPublicUnavailable(false);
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
      // The signed-out branch paints the AUTH page, which is ALWAYS light — a dark
      // theme is a dashboard (post-login) look, never a sign-in one. Force light
      // here regardless of what the endpoint says (the server also forces it), so
      // no dark surface can ever reach the sign-in page.
      // On the apex (no school) the page's own <Seo> title stands: see the platform
      // branch of the effect below for the race this used to lose.
      applyBrandingSideEffects(p?.tenantName ?? null, p?.faviconUrl ?? null, p?.primaryColor, p?.secondaryColor, p?.logoUrl ?? null, false, !!p?.theme && p.theme !== 'default', getTenantCode() !== null || !!p?.tenantName);
    } catch {
      /* keep defaults — a missing/unreachable branding endpoint must not break the app.
         Signed out, remember it FAILED so the sign-in page offers a retry rather than
         claiming the institution does not exist. */
      if (!getToken()) setPublicUnavailable(true);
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
  // the change immediately through setBranding) — but ONLY on the tenant's OWN
  // surfaces. A tenant's theme must never repaint the PLATFORM's public site
  // (landing + marketing), which the apex serves and which a signed-in session
  // can still be browsing — the single-host dev/CI build especially shares one
  // origin for everything. Tenant surfaces are the tenant's subdomain (its
  // sign-in page + dashboard, getTenantCode() non-null) and, on hosts where no
  // subdomain can ever be parsed, the /dashboard shell. Everywhere else the
  // default EduScola look stands, even while signed in.
  const appliedRef = useRef<{ kind: 'tenant' | 'platform'; branding: typeof branding } | null>(null);
  useEffect(() => {
    if (!branding) return;
    const tenantSurface = getTenantCode() !== null || location.pathname.startsWith('/dashboard');
    const kind: 'tenant' | 'platform' = tenantSurface ? 'tenant' : 'platform';
    const applied = appliedRef.current;
    // Re-apply only when the branding copy CHANGES (an Admin edit repaints
    // immediately) or when the surface kind flips (dashboard ↔ public site).
    // Navigating within the same surface must NOT re-apply: it would clobber
    // the dashboard header's per-session manual dark toggle on every route.
    if (applied && applied.kind === kind && applied.branding === branding) return;
    appliedRef.current = { kind, branding };
    if (tenantSurface) {
      applyBrandingSideEffects(branding.name, branding.faviconUrl, branding.primaryColor, branding.secondaryColor, branding.logoUrl, branding.dark, !!branding.theme && branding.theme !== 'default');
    } else {
      // The platform's pages own their title (<Seo>, else index.html's). Writing
      // "EduScola" here raced with it: branding arrives after the page mounted, so
      // the public pages' titles — what a search engine shows — were overwritten
      // with the bare name, in the prerendered HTML too. Only leaving a school's
      // surface (its title is in the tab) resets it.
      applyBrandingSideEffects(null, null, undefined, undefined, null, false, false, applied?.kind === 'tenant');
    }
  }, [branding, location.pathname]);

  // Restore the stock look on unmount (sign-out), so one tenant's colours never
  // linger into another's sign-in page in the same tab.
  useEffect(
    () => () => {
      applyFavicon(DEFAULT_FAVICON);
      document.title = DEFAULT_TITLE;
      applyTenantTheme(null, null);
      document.documentElement.classList.remove('dark');
      applyAppChrome(null, DEFAULT_THEME_COLOR);
    },
    [],
  );

  return (
    <BrandingContext.Provider value={{ branding, publicBranding, loading, publicUnavailable, setBranding: setBrandingState, refresh }}>
      {children}
    </BrandingContext.Provider>
  );
}

/**
 * Monotonic token so a slow logo-colour extraction can't paint OVER a newer
 * branding that has since loaded (sign-in, Admin edit, tenant switch). Each call
 * claims the next token; an async result only applies if it still holds it.
 */
let themeGeneration = 0;

const sameColor = (a: string | null | undefined, b: string): boolean =>
  !!a && a.trim().toLowerCase() === b.toLowerCase();

/**
 * Cache this tenant's TAB identity (title + favicon) keyed by host, so the inline
 * boot script in index.html can repaint them on the NEXT visit BEFORE branding is
 * fetched — killing the EduScola favicon/title flash on every repeat visit.
 *
 * Only for tenant subdomains (getTenantCode() non-null): the apex keeps the
 * static index.html defaults, and marketing/helmet titles are left alone. Best
 * effort — a full or disabled localStorage must never break sign-in, so any
 * error is swallowed (the flash is cosmetic).
 */
function persistTabIdentity(title: string, favicon: string): void {
  try {
    if (getTenantCode() === null) return;
    localStorage.setItem(`eduscola:tab:${window.location.hostname}`, JSON.stringify({ title, favicon }));
  } catch {
    /* localStorage unavailable/full — ignore */
  }
}

/** Paint the document chrome: tab title, favicon, the two colour ramps and the
 *  light/dark mode a selected theme carries. */
function applyBrandingSideEffects(
  name: string | null,
  faviconUrl: string | null,
  primary: string | undefined,
  secondary: string | undefined,
  logoUrl: string | null,
  dark: boolean,
  /** A theme other than 'default' is selected: its palette is final, never re-derived from the logo. */
  explicitTheme: boolean,
  /** Write the tab title (always for a tenant; see the caller for the platform). */
  setTitle = true,
): void {
  const title = name ? `${name} — EduScola` : DEFAULT_TITLE;
  const faviconHref = faviconUrl || DEFAULT_FAVICON;
  if (setTitle) document.title = title;
  applyFavicon(faviconHref);
  persistTabIdentity(title, faviconHref);

  const generation = ++themeGeneration;
  const p = primary ?? DEFAULT_PRIMARY_COLOR;
  const s = secondary ?? DEFAULT_SECONDARY_COLOR;
  // The platform default is not "a colour to derive a ramp from": it IS the
  // stylesheet's own hand-tuned ramps and navy chrome (index.css), which a
  // generated ramp would only approximate. So a default clears the override.
  applyTenantTheme(sameColor(p, DEFAULT_PRIMARY_COLOR) ? null : p, sameColor(s, DEFAULT_SECONDARY_COLOR) ? null : s);
  applyAppChrome(name, p);
  // A dark theme toggles the `dark` class the whole component tree already keys
  // off (Tailwind darkMode:'class'); a light theme (incl. default) clears it.
  document.documentElement.classList.toggle('dark', dark);

  // A tenant that uploaded a logo but never chose colours keeps the stock EduScola
  // palette — which clashes with its own mark. Fill that gap: derive the palette
  // FROM the logo so the sign-in page (and the app) matches it. Explicit colours
  // ALWAYS win — this only runs on the DEFAULT theme with the platform-default
  // palette — so it is additive and an Admin can override it from Settings (a
  // picked theme is skipped via `explicitTheme` — the platform's own "Default" theme
  // has the very same hex values as the unset palette, so comparing colours alone
  // would repaint it with the logo's and make that theme look unselectable).
  if (!dark && !explicitTheme && logoUrl && sameColor(p, DEFAULT_PRIMARY_COLOR) && sameColor(s, DEFAULT_SECONDARY_COLOR)) {
    void extractLogoPalette(logoUrl).then((palette) => {
      if (!palette || generation !== themeGeneration) return; // superseded by newer branding
      applyTenantTheme(palette.primary, palette.secondary ?? DEFAULT_SECONDARY_COLOR);
      applyAppChrome(name, palette.primary);
    });
  }
}

export function useBranding(): BrandingValue {
  const ctx = useContext(BrandingContext);
  // i18n-ignore: a programming error, never shown to a user
  if (!ctx) throw new Error('useBranding must be used inside <BrandingProvider>');
  return ctx;
}

import { ReactNode } from 'react';
import { Loader2 } from 'lucide-react';
import { Logo } from './Logo';
import { useBranding } from '../branding';
import { getTenantCode } from '../api';
import { msg, useI18n, type TranslationKey } from '../i18n';

/** The three promises under the brand panel's headline. */
const BADGES: TranslationKey[] = [msg('Cloud LMS'), msg('Always in sync'), msg('Secure by design')];

/**
 * Two-column auth layout ported from the original eduscola login: the form on the
 * left (logo + heading + fields), a brand→accent gradient brand panel on the right
 * (hidden on small screens). Shared by the Login and Register pages.
 *
 * White-labelled per tenant. On {tenant}.<domain> the branding provider has
 * already resolved the institution from the subdomain (no token needed), so this
 * shows THEIR logo, name and sign-in background. The gradient behind the panel
 * is painted with the `brand`/`accent` CSS variables, which the same provider
 * has already repointed at the tenant's palette — so the panel re-themes itself
 * with no change here. On the apex, or an unknown tenant, everything falls back
 * to the stock EduScola look.
 */
export function AuthShell({
  title,
  subtitle,
  children,
  footer,
  tagline,
}: {
  title: string;
  subtitle: string;
  children: ReactNode;
  footer: ReactNode;
  tagline?: string;
}) {
  const { publicBranding, loading, publicUnavailable, refresh } = useBranding();
  const { t, rich } = useI18n();

  // Anti-FOUC. On a tenant subdomain this page is white-labelled, but the branding
  // is fetched async — so for the first frames publicBranding is null and the
  // stock EduScola logo, name and indigo brand panel would paint, then snap to
  // the tenant's. That flash reads as "the wrong company for a moment". Hold a
  // neutral placeholder until the tenant branding has resolved, so the sign-in
  // page only ever paints AS the tenant. On the apex there is no tenant to wait
  // for — EduScola IS the brand — so render immediately. If the fetch finished
  // (loading=false) with no branding, fall through to the EduScola fallback
  // rather than spin forever.
  if (getTenantCode() !== null && loading && !publicBranding) {
    return (
      <div className="grid min-h-full place-items-center">
        <Loader2 className="animate-spin text-surface-300 dark:text-surface-600" size={28} aria-label={t('Loading')} />
      </div>
    );
  }

  // The request itself failed (rate limit, server restarting, offline): the school
  // may well exist, so do NOT say it does not. Offer a retry.
  if (getTenantCode() !== null && !loading && !publicBranding && publicUnavailable) {
    return (
      <div className="grid min-h-screen place-items-center px-4">
        <div className="w-full max-w-sm text-center">
          <Logo to="/" className="mx-auto h-8 w-auto" />
          <h1 className="mt-8 text-2xl font-semibold tracking-tight">{t('Temporarily unavailable')}</h1>
          <p className="mt-2 text-sm text-surface-500">
            {t('We could not load this sign-in page. This is usually brief.')}
          </p>
          <button type="button" onClick={() => void refresh()} className="btn-primary mt-8">
            {t('Try again')}
          </button>
        </div>
      </div>
    );
  }

  // After the branding fetch finishes on a tenant subdomain, if no branding
  // resolved, the institution does not exist at this address (the server
  // returned 404). Show a clear message instead of the login form — a sign-in
  // page that belongs to no institution is confusing and unusable.
  if (getTenantCode() !== null && !loading && !publicBranding) {
    return (
      <div className="grid min-h-screen place-items-center px-4">
        <div className="w-full max-w-sm text-center">
          <Logo to="/" className="mx-auto h-8 w-auto" />
          <h1 className="mt-8 text-2xl font-semibold tracking-tight">{t('Institution not found')}</h1>
          <p className="mt-2 text-sm text-surface-500">
            {rich('No institution is registered at <strong>{host}</strong>.', {
              strong: (c) => <strong translate="no">{c}</strong>,
              host: window.location.hostname,
            })}
          </p>
          <p className="mt-1 text-sm text-surface-500">
            {t('Check the address or contact your administrator.')}
          </p>
          <a href="/" className="mt-8 inline-block text-sm font-medium text-brand-600 hover:text-brand-700">
            {t('Back to EduScola')}
          </a>
        </div>
      </div>
    );
  }

  const tenantName = publicBranding?.tenantName ?? null;
  const logoUrl = publicBranding?.logoUrl ?? null;
  const background = publicBranding?.loginBackground ?? null;
  // A tenant's own institution name makes a better headline than our strapline.
  const heading = tagline ?? (tenantName ? t('Welcome to {name}.', { name: tenantName }) : t('Teaching and learning, all in one place.'));

  return (
    <div className="grid min-h-screen lg:grid-cols-2">
      {/* Form column */}
      <div className="flex items-center justify-center px-4 py-10 sm:px-6">
        <div className="w-full max-w-sm animate-fade-up">
          {logoUrl ? (
            // Uploaded logos are arbitrary aspect ratios, so bound the height and
            // let the width follow rather than stretching someone's wordmark.
            <img src={logoUrl} alt={tenantName ?? t('Logo')} className="h-10 w-auto max-w-[12rem] object-contain" draggable={false} />
          ) : (
            <Logo to="/" className="h-8 w-auto" />
          )}
          <h1 className="mt-8 text-2xl font-semibold tracking-tight">{title}</h1>
          <p className="mt-1.5 text-sm text-surface-500 dark:text-surface-400">{subtitle}</p>
          <div className="mt-8">{children}</div>
          <div className="mt-6 text-center text-sm text-surface-500 dark:text-surface-400">{footer}</div>
        </div>
      </div>

      {/* Brand panel */}
      <div className="relative hidden overflow-hidden bg-gradient-to-br from-brand-600 via-brand-700 to-accent-600 lg:block">
        {background ? (
          <>
            <img src={background} alt="" aria-hidden className="absolute inset-0 h-full w-full object-cover" />
            {/* Scrim: the background is chosen by the tenant and the copy on top
                of it is white, so guarantee contrast rather than trusting the
                image to be dark enough. */}
            <div className="absolute inset-0 bg-gradient-to-br from-brand-900/80 to-brand-950/70" />
          </>
        ) : (
          <div className="bg-grid absolute inset-0 opacity-20" />
        )}
        <div className="relative flex h-full flex-col justify-center px-12 text-white">
          <h2 className="max-w-md text-3xl font-semibold leading-tight tracking-tight">{heading}</h2>
          <p className="mt-4 max-w-md text-white/80">
            {t('Courses, students and teachers together in one place — build lessons, grade work and track progress from a single platform.')}
          </p>
          <div className="mt-8 flex flex-wrap gap-2">
            {BADGES.map((b) => (
              <span key={b} className="rounded-full bg-white/15 px-3 py-1 text-xs font-medium ring-1 ring-inset ring-white/20">
                {t(b)}
              </span>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

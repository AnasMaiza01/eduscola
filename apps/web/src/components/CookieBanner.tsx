import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Cookie } from 'lucide-react';
import {
  COOKIE_CONSENT_EVENT,
  CookieConsent,
  readCookieConsent,
  setCookieConsent,
} from '../cookie-consent';

/**
 * The cookie banner (cahier des charges §11). Appears on the first visit, offers
 * "Accepter" and "Refuser", stores the choice, and does not come back until the
 * visitor clears it from the privacy page.
 *
 * FRENCH and `data-no-translate`, like the two legal pages: this is a consent
 * prompt, and the wording a person consented to must be the wording that was
 * written, not a machine translation of it that varies per page load.
 *
 * Rendered app-wide rather than only on the marketing pages — consent is a
 * site-wide obligation, and a visitor who lands directly on a tenant sign-in
 * page is owed the same notice.
 *
 * It renders NOTHING until the stored preference has been read (`ready`). Without
 * that, the banner flashes on every page load for visitors who answered months
 * ago, which is exactly the annoyance the stored preference exists to prevent.
 */
export function CookieBanner() {
  const [choice, setChoice] = useState<CookieConsent | null>(null);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    setChoice(readCookieConsent());
    setReady(true);
    const onChange = (e: Event) => setChoice((e as CustomEvent<CookieConsent | null>).detail);
    window.addEventListener(COOKIE_CONSENT_EVENT, onChange);
    return () => window.removeEventListener(COOKIE_CONSENT_EVENT, onChange);
  }, []);

  if (!ready || choice !== null) return null;

  return (
    <div
      data-no-translate
      // Not in the prerendered HTML (scripts/prerender.mjs): the first client
      // render never contains it (see `ready`), and a page is only hydrated when
      // it matches that render. It appears after mount, as it always has.
      data-prerender-omit
      lang="fr"
      role="dialog"
      aria-live="polite"
      aria-label="Préférences de confidentialité"
      // Below the dashboard's modals (z-50, see components/ui/Modal.tsx) so an
      // unanswered banner never covers a dialog's action buttons (feedback #1,
      // test_tenant_2026's "Ajouter un module" — the Save button was hidden
      // behind this banner on a fresh session that hadn't dismissed it yet).
      // Dev only: the four floating dev buttons run in a HORIZONTAL row along the
      // bottom-right (DevEditor.tsx), wide enough to cover "Accepter" on a laptop
      // viewport. Production has only the two-button vertical stack, which never
      // reaches the centred content.
      className={
        'fixed inset-x-0 bottom-0 z-30 border-t border-surface-200 bg-white/95 px-4 py-4 shadow-elevated backdrop-blur dark:border-surface-800 dark:bg-surface-900/95'
        + (import.meta.env.DEV ? ' lg:pr-[19rem]' : '')
      }
    >
      <div className="mx-auto flex max-w-5xl flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-start gap-3">
          <span className="mt-0.5 grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-brand-50 text-brand-600 dark:bg-brand-500/10 dark:text-brand-300">
            <Cookie size={18} />
          </span>
          <p className="text-sm text-surface-600 dark:text-surface-300">
            Ce site utilise uniquement le stockage nécessaire à son fonctionnement. Aucune mesure d'audience n'est
            activée sans votre accord.{' '}
            <Link to="/politique-cookies" className="text-brand-600 underline hover:text-brand-700">
              Politique de cookies
            </Link>{' '}
            ·{' '}
            <Link to="/confidentialite" className="text-brand-600 underline hover:text-brand-700">
              Confidentialité
            </Link>
            .
          </p>
        </div>
        <div className="flex shrink-0 gap-3">
          <button
            type="button"
            className="rounded-lg border border-surface-300 px-4 py-2 text-sm font-medium text-surface-700 transition hover:bg-surface-50 dark:border-surface-700 dark:text-surface-200 dark:hover:bg-surface-800"
            onClick={() => setCookieConsent('refused')}
          >
            Refuser
          </button>
          <button type="button" className="btn-primary" onClick={() => setCookieConsent('accepted')}>
            Accepter
          </button>
        </div>
      </div>
    </div>
  );
}

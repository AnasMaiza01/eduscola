import { useEffect, useState } from 'react';
import { Download, RefreshCw, WifiOff, X } from 'lucide-react';
import { Link } from 'react-router-dom';
import { useI18n } from '../i18n';
import { applyUpdate, detectPlatform, dismissInstallHint, installHintDismissed, isInAppBrowser, promptInstall, usePwa } from '../pwa/runtime';
import { syncPush } from '../pwa/push';

/**
 * The installable app's three shell-level messages, in order of importance:
 *   offline      nothing can be loaded or saved right now — said plainly, so a
 *                failed action is never mistaken for a saved one;
 *   update       a new version is downloaded; the user chooses when to switch;
 *   install      a one-line suggestion, dismissible, that stays dismissed.
 * Rendered by AppShell above the page; `role="status"` announces changes politely.
 */
export function AppStatus() {
  const { t } = useI18n();
  const pwa = usePwa();
  const [hintClosed, setHintClosed] = useState(() => installHintDismissed());
  const [updateLater, setUpdateLater] = useState(false);

  useEffect(() => {
    // Signed in (AppShell only renders then): repair or drop this browser's push subscription.
    void syncPush();
    const onMessage = (e: MessageEvent): void => {
      if ((e.data as { type?: string } | null)?.type === 'PUSH_SUBSCRIPTION_CHANGED') void syncPush();
    };
    navigator.serviceWorker?.addEventListener('message', onMessage);
    return () => navigator.serviceWorker?.removeEventListener('message', onMessage);
  }, []);

  const platform = detectPlatform();
  // The suggestion: only where it can lead somewhere — a browser prompt we hold,
  // or an iPhone/iPad in a real browser (where the profile page explains the steps).
  const suggestInstall =
    !pwa.standalone && !pwa.justInstalled && !hintClosed && (pwa.canPrompt || (platform === 'ios' && !isInAppBrowser()));

  const bar = 'mx-auto mb-4 flex max-w-6xl flex-wrap items-center gap-x-3 gap-y-2 rounded-xl border px-4 py-3 text-sm';

  return (
    <div role="status" aria-live="polite">
      {!pwa.online && (
        <div className={`${bar} border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-500/40 dark:bg-amber-500/10 dark:text-amber-200`}>
          <WifiOff size={18} className="shrink-0" aria-hidden="true" />
          <p className="min-w-0 flex-1">
            <strong className="font-semibold">{t('You are offline.')}</strong>{' '}
            {t('Nothing can be loaded or saved until the connection is back.')}
          </p>
        </div>
      )}

      {pwa.updateReady && !updateLater && (
        <div className={`${bar} border-brand-200 bg-brand-50 text-brand-900 dark:border-brand-500/30 dark:bg-brand-500/10 dark:text-brand-100`}>
          <RefreshCw size={18} className="shrink-0" aria-hidden="true" />
          <p className="min-w-0 flex-1">
            <strong className="font-semibold">{t('A new version is available.')}</strong>{' '}
            {t('Save your work, then refresh to use it.')}
          </p>
          <button type="button" className="btn-primary px-3 py-1.5" onClick={applyUpdate}>
            {t('Refresh now')}
          </button>
          <button type="button" className="btn-secondary px-3 py-1.5" onClick={() => setUpdateLater(true)}>
            {t('Later')}
          </button>
        </div>
      )}

      {suggestInstall && pwa.online && (
        <div className={`${bar} border-surface-200 bg-white text-surface-700 dark:border-surface-700 dark:bg-surface-800 dark:text-surface-200`}>
          <Download size={18} className="shrink-0 text-brand-600 dark:text-brand-300" aria-hidden="true" />
          <p className="min-w-0 flex-1">{t('Install this application on your device for quicker access.')}</p>
          {pwa.canPrompt ? (
            <button type="button" className="btn-primary px-3 py-1.5" onClick={() => void promptInstall()}>
              {t('Install')}
            </button>
          ) : (
            <Link to="/dashboard/profile?tab=app" className="btn-secondary px-3 py-1.5">
              {t('How to install')}
            </Link>
          )}
          <button
            type="button"
            className="grid h-9 w-9 place-items-center rounded-lg text-surface-500 hover:bg-surface-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/50 dark:hover:bg-surface-700"
            aria-label={t('Dismiss the installation suggestion')}
            onClick={() => {
              dismissInstallHint();
              setHintClosed(true);
            }}
          >
            <X size={16} aria-hidden="true" />
          </button>
        </div>
      )}
    </div>
  );
}

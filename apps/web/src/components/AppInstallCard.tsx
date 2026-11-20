import { useCallback, useEffect, useState } from 'react';
import { Bell, BellOff, CheckCircle2, Download, Loader2, Monitor, Plus, RefreshCw, Share, Smartphone, Trash2 } from 'lucide-react';
import { apiPushDevices, apiPushTest, apiPushUnsubscribe, PushDevice } from '../api';
import { useBranding } from '../branding';
import { useI18n } from '../i18n';
import { useToast } from '../toast';
import { applyUpdate, detectPlatform, isInAppBrowser, isSafari, promptInstall, usePwa } from '../pwa/runtime';
import { currentSubscription, disablePush, enablePush, pushAvailability, pushIsOn, PushAvailability } from '../pwa/push';
import { SectionTitle } from './ProfileLayout';

/**
 * "Application" — everything about using the school's space as an installed app,
 * for every role: install it (or how to, where a page cannot trigger it), turn
 * notifications on for THIS device, see and remove one's devices.
 *
 * Installing changes how the app is opened, nothing else: same account, same
 * rights. Notification permission is asked only by the "Turn on" button.
 */
export function AppInstallCard() {
  const { t, formatDate } = useI18n();
  const toast = useToast();
  const pwa = usePwa();
  const { branding } = useBranding();
  const appName = branding?.name ?? 'EduScola';
  const platform = detectPlatform();
  const installed = pwa.standalone || pwa.justInstalled;

  const [availability, setAvailability] = useState<PushAvailability | 'loading'>('loading');
  const [publicKey, setPublicKey] = useState<string | null>(null);
  const [on, setOn] = useState(false);
  const [devices, setDevices] = useState<PushDevice[]>([]);
  const [busy, setBusy] = useState(false);

  const refresh = useCallback(async () => {
    try {
      const a = await pushAvailability(pwa.standalone, platform);
      setAvailability(a.availability);
      setPublicKey(a.publicKey);
      setOn(a.availability === 'ready' ? await pushIsOn() : false);
      if (a.availability === 'ready' || a.availability === 'blocked') {
        setDevices(await apiPushDevices((await currentSubscription())?.endpoint));
      }
    } catch {
      setAvailability('disabled');
    }
  }, [pwa.standalone, pwa.workerReady, platform]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    void refresh();
  }, [refresh]);

  async function act(fn: () => Promise<void>): Promise<void> {
    setBusy(true);
    try {
      await fn();
    } catch (err) {
      toast((err as Error).message, 'error');
    } finally {
      setBusy(false);
      void refresh();
    }
  }

  const row = 'flex flex-wrap items-center justify-between gap-3 rounded-xl border border-surface-200 bg-surface-50 px-4 py-3 dark:border-surface-700 dark:bg-surface-800/60';
  const steps = 'list-decimal space-y-1.5 pl-5 text-sm text-surface-600 dark:text-surface-300';

  return (
    <section className="card space-y-4">
      <SectionTitle title={t('Application')} icon={Smartphone} />

      {/* ── install ─────────────────────────────────────────────────────── */}
      <div className={row}>
        <div className="min-w-0 text-sm">
          <div className="font-medium" translate="no">{appName}</div>
          <div className="text-xs text-surface-500">
            {installed
              ? t('Installed on this device.')
              : t('Add it to your home screen or desktop: it opens in its own window, like any application.')}
          </div>
        </div>
        {installed ? (
          <span className="inline-flex items-center gap-1.5 text-sm font-medium text-brand-700 dark:text-brand-300">
            <CheckCircle2 size={16} aria-hidden="true" /> {t('Installed')}
          </span>
        ) : pwa.canPrompt ? (
          <button type="button" className="btn-primary whitespace-nowrap" onClick={() => void promptInstall()}>
            <Download size={16} aria-hidden="true" /> {t('Install the application')}
          </button>
        ) : null}
      </div>

      {!installed && !pwa.canPrompt && (
        <div className="space-y-2">
          <h3 className="text-sm font-semibold">{t('How to install')}</h3>
          {platform === 'ios' ? (
            isInAppBrowser() ? (
              <p className="text-sm text-surface-600 dark:text-surface-300">
                {t('This page is open inside another application. Open it in Safari first, then follow these steps.')}
              </p>
            ) : (
              <ol className={steps}>
                <li>
                  {isSafari() ? t('Tap the Share button in the Safari toolbar.') : t('Tap the Share button in your browser’s toolbar or menu.')}{' '}
                  <Share size={15} className="inline align-text-bottom" aria-hidden="true" />
                </li>
                <li>
                  {t('Scroll down and choose “Add to Home Screen”.')} <Plus size={15} className="inline align-text-bottom" aria-hidden="true" />
                </li>
                <li>{t('Confirm with “Add”. The application appears on your home screen.')}</li>
              </ol>
            )
          ) : platform === 'android' ? (
            <ol className={steps}>
              <li>{t('Open your browser’s menu (the three dots).')}</li>
              <li>{t('Choose “Install app” or “Add to Home screen”.')}</li>
              <li>{t('Confirm. The application appears with your other applications.')}</li>
            </ol>
          ) : (
            <ol className={steps}>
              <li>
                <Monitor size={15} className="inline align-text-bottom" aria-hidden="true" />{' '}
                {t('In Chrome or Edge, click the install icon at the right of the address bar, or open the browser menu and choose “Install”.')}
              </li>
              <li>{t('In Safari on a Mac, open the File menu (or the Share button) and choose “Add to Dock”.')}</li>
              <li>{t('Firefox on a computer cannot install web applications: use Chrome, Edge or Safari for this step.')}</li>
            </ol>
          )}
        </div>
      )}

      {pwa.updateReady && (
        <div className={row}>
          <div className="min-w-0 text-sm">
            <div className="font-medium">{t('A new version is available.')}</div>
            <div className="text-xs text-surface-500">{t('Save your work, then refresh to use it.')}</div>
          </div>
          <button type="button" className="btn-secondary whitespace-nowrap" onClick={applyUpdate}>
            <RefreshCw size={16} aria-hidden="true" /> {t('Refresh now')}
          </button>
        </div>
      )}

      {/* ── notifications ───────────────────────────────────────────────── */}
      <div className={row}>
        <div className="min-w-0 flex-1 text-sm">
          <div className="font-medium">{t('Notifications on this device')}</div>
          <div className="text-xs text-surface-500" aria-live="polite">
            {availability === 'loading' ? t('Loading…')
              : availability === 'ready' ? (on
                ? t('On. A notification only says that something is waiting for you: its content is shown after you open the application.')
                : t('Off. Turn them on to be told when something new is waiting for you.'))
              : availability === 'needs-install' ? t('On iPhone and iPad, notifications work only once the application is added to the Home Screen (iOS 16.4 or later). Install it, open it from the Home Screen, then come back here.')
              : availability === 'blocked' ? t('Notifications are blocked for this site in your browser’s settings. Allow them there, then reload this page.')
              : availability === 'unsupported' ? t('This browser cannot receive notifications.')
              : availability === 'no-worker' ? t('Notifications are not available in this window. Reload the page and try again.')
              : t('Notifications are not enabled on this platform yet.')}
          </div>
        </div>
        {availability === 'ready' && (
          on ? (
            <div className="flex flex-wrap gap-2">
              <button type="button" className="btn-secondary whitespace-nowrap" disabled={busy}
                onClick={() => void act(async () => { const n = await apiPushTest(); toast(n > 0 ? t('Test notification sent.') : t('The test could not be delivered to any device.'), n > 0 ? 'success' : 'error'); })}>
                {t('Send a test')}
              </button>
              <button type="button" className="btn-secondary whitespace-nowrap" disabled={busy} onClick={() => void act(disablePush)}>
                <BellOff size={16} aria-hidden="true" /> {t('Turn off')}
              </button>
            </div>
          ) : (
            <button type="button" className="btn-primary whitespace-nowrap" disabled={busy || !publicKey}
              onClick={() => void act(async () => {
                if ((await enablePush(publicKey as string)) === 'refused') toast(t('Notifications were not allowed.'), 'info');
              })}>
              {busy ? <Loader2 size={16} className="animate-spin" aria-hidden="true" /> : <Bell size={16} aria-hidden="true" />} {t('Turn on')}
            </button>
          )
        )}
      </div>

      {devices.length > 0 && (
        <div className="space-y-2">
          <h3 className="text-sm font-semibold">{t('Devices receiving your notifications')}</h3>
          <ul className="divide-y divide-surface-200 rounded-xl border border-surface-200 dark:divide-surface-700 dark:border-surface-700">
            {devices.map((d) => (
              <li key={d.id} className="flex items-center justify-between gap-3 px-4 py-2.5 text-sm">
                <div className="min-w-0">
                  <span className="font-medium" translate="no">{d.label}</span>
                  {d.current && <span className="ml-2 rounded-full bg-brand-50 px-2 py-0.5 text-xs font-medium text-brand-700 dark:bg-brand-500/10 dark:text-brand-300">{t('This device')}</span>}
                  <div className="text-xs text-surface-500">{t('Added on {date}', { date: formatDate(d.createdAt) })}</div>
                </div>
                <button
                  type="button"
                  className="grid h-9 w-9 shrink-0 place-items-center rounded-lg text-surface-500 hover:bg-surface-100 hover:text-red-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/50 disabled:opacity-50 dark:hover:bg-surface-700"
                  aria-label={t('Remove {device}', { device: d.label })}
                  disabled={busy}
                  onClick={() => void act(async () => (d.current ? disablePush() : apiPushUnsubscribe({ id: d.id })))}
                >
                  <Trash2 size={16} aria-hidden="true" />
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}

import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Check, Loader2 } from 'lucide-react';
import {
  apiRegistrationCheckout,
  apiRegistrationStatus,
  storedRegistration,
  type RegistrationStatus,
  type RegistrationView,
} from '../api';
import { AuthShell } from '../components/AuthShell';
import { Button } from '../components/ui/Button';
import { msg, useI18n, type TranslationKey } from '../i18n';

const STEPS: TranslationKey[] = [
  msg('Payment confirmed'),
  msg('Creating your workspace'),
  msg('Setting up your administrator account'),
  msg('Workspace ready'),
];

/** How far along each status is (index of the step in progress). */
const PROGRESS: Partial<Record<RegistrationStatus, number>> = {
  checkout_open: 0,
  paid: 1,
  provisioning: 2,
  failed: 2,
  flagged: 2,
  completed: 4,
};

/** Statuses that change by themselves, so the page keeps asking. */
const MOVING: RegistrationStatus[] = ['checkout_open', 'paid', 'provisioning', 'failed'];

/**
 * "/register/complete?registration=…" — where Stripe sends the person back.
 * The return itself proves nothing: this page only shows what the server
 * reports, and the server learns of the payment from Stripe. The workspace
 * address and sign-in instructions appear once the school really exists.
 */
export function RegisterCompletePage() {
  const { t, rich } = useI18n();
  const [params] = useSearchParams();
  const id = params.get('registration') ?? '';
  const canceled = params.get('checkout') === 'canceled';
  const stored = storedRegistration();
  const access = stored && stored.id === id ? stored.token : null;
  const [reg, setReg] = useState<RegistrationView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!access) return;
    let alive = true;
    let timer: number | undefined;
    const poll = async () => {
      try {
        const view = await apiRegistrationStatus(id, access);
        if (!alive) return;
        setReg(view);
        setError(null);
        if (MOVING.includes(view.status)) timer = window.setTimeout(poll, view.status === 'failed' ? 10_000 : 2_500);
      } catch (err) {
        if (!alive) return;
        setError((err as Error).message);
        timer = window.setTimeout(poll, 10_000);
      }
    };
    void poll();
    return () => {
      alive = false;
      window.clearTimeout(timer);
    };
  }, [id, access]);

  const footer = (
    <Link to="/" className="font-medium text-brand-600 hover:text-brand-700 dark:text-brand-400">
      {t('Back to the website')}
    </Link>
  );

  if (!access) {
    return (
      <AuthShell title={t('Registration status')} subtitle={t('Open this page from the browser you registered with.')} footer={footer}>
        <p className="text-sm text-surface-600 dark:text-surface-300">
          {t('To follow your registration here, open the confirmation link from your email in this browser. We also email you as soon as your workspace is ready.')}
        </p>
      </AuthShell>
    );
  }

  async function payAgain() {
    if (!access) return;
    setBusy(true);
    setError(null);
    try {
      const { url } = await apiRegistrationCheckout(id, access);
      window.location.assign(url);
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  }

  if (reg && (reg.status === 'email_verified' || (canceled && reg.status === 'checkout_open'))) {
    return (
      <AuthShell title={t('Payment not completed')} subtitle={t('Nothing was charged and no workspace was created.')} footer={footer}>
        <div className="space-y-4">
          <p className="text-sm text-surface-600 dark:text-surface-300">
            {t('You can return to the secure payment page whenever you are ready.')}
          </p>
          {error && <p className="text-sm text-red-600">{error}</p>}
          <Button type="button" size="lg" className="w-full" loading={busy} disabled={busy} onClick={() => void payAgain()}>
            {t('Return to payment')}
          </Button>
        </div>
      </AuthShell>
    );
  }

  if (reg && (reg.status === 'expired' || reg.status === 'canceled' || reg.status === 'pending_email')) {
    return (
      <AuthShell title={t('Registration status')} subtitle={t('This registration cannot be paid any more.')} footer={footer}>
        <Link to="/register" className="btn-primary w-full">
          {t('Start a new registration')}
        </Link>
      </AuthShell>
    );
  }

  const ready = reg?.status === 'completed' && reg.workspaceUrl;
  const progress = reg ? PROGRESS[reg.status] ?? 0 : 0;
  const stuck = reg?.status === 'failed' || reg?.status === 'flagged';

  return (
    <AuthShell
      title={ready ? t('Your workspace is ready') : t('Setting up your workspace')}
      subtitle={ready ? t('You can sign in now.') : t('This usually takes less than a minute. You can keep this page open.')}
      footer={footer}
    >
      <div className="space-y-5">
        <ol className="space-y-3" aria-live="polite">
          {STEPS.map((label, i) => {
            const done = i < progress;
            const active = i === progress && !ready;
            return (
              <li key={label} className="flex items-center gap-3 text-sm">
                <span
                  className={[
                    'flex h-6 w-6 shrink-0 items-center justify-center rounded-full',
                    done ? 'bg-emerald-500 text-white' : active ? 'bg-brand-100 text-brand-700 dark:bg-brand-500/20' : 'bg-surface-100 text-surface-400 dark:bg-surface-800',
                  ].join(' ')}
                >
                  {done ? <Check className="h-4 w-4" /> : active && !stuck ? <Loader2 className="h-4 w-4 animate-spin" /> : i + 1}
                </span>
                <span className={done || active ? 'text-surface-900 dark:text-white' : 'text-surface-400'}>{t(label)}</span>
              </li>
            );
          })}
        </ol>

        {reg?.status === 'checkout_open' && (
          <p className="text-sm text-surface-500">{t('Waiting for Stripe to confirm the payment…')}</p>
        )}

        {stuck && (
          <p className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800 ring-1 ring-inset ring-amber-600/20 dark:bg-amber-500/10 dark:text-amber-200">
            {t('Your payment is confirmed. Setting up your workspace is taking longer than expected: we retry automatically and our team has been notified. You will not be charged again, and we will email you when it is ready.')}
          </p>
        )}

        {ready && reg && (
          <div className="space-y-4">
            <div className="rounded-lg border border-surface-200 bg-surface-50 px-4 py-3 text-sm dark:border-surface-700 dark:bg-surface-800/50">
              <p className="text-surface-500">{t('Workspace address')}</p>
              <a href={reg.workspaceUrl!} className="font-medium text-brand-600 hover:text-brand-700 dark:text-brand-400" translate="no">
                {reg.workspaceUrl}
              </a>
            </div>
            <p className="text-sm text-surface-600 dark:text-surface-300">
              {rich('Sign in with <strong>{email}</strong> and the password you chose during registration. You are the administrator of the workspace.', {
                strong: (c) => <strong className="text-surface-900 dark:text-white" translate="no">{c}</strong>,
                email: reg.adminEmail,
              })}
            </p>
            <a href={`${reg.workspaceUrl}/login`} className="btn-primary w-full">
              {t('Go to my workspace')}
            </a>
          </div>
        )}

        {error && !reg && <p className="text-sm text-red-600">{error}</p>}
      </div>
    </AuthShell>
  );
}

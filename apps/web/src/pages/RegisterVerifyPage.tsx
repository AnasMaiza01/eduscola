import { useEffect, useRef, useState, FormEvent } from 'react';
import { Link, Navigate, useSearchParams } from 'react-router-dom';
import {
  apiRegistrationCheckout,
  apiRegistrationPlans,
  apiResendRegistration,
  apiVerifyRegistration,
  storeRegistration,
  type RegistrationInterval,
  type RegistrationPlanPrice,
  type RegistrationTier,
  type RegistrationView,
} from '../api';
import { AuthShell } from '../components/AuthShell';
import { RegistrationPlanPicker } from '../components/RegistrationPlanPicker';
import { Button } from '../components/ui/Button';
import { useI18n } from '../i18n';

type State =
  | { kind: 'checking' }
  | { kind: 'verified'; id: string; token: string; registration: RegistrationView }
  | { kind: 'expired' | 'invalid' }
  | { kind: 'error'; message: string };

/**
 * "/register/verify?token=…" — the link from the confirmation email. Redeeming
 * it proves the address and gives this browser the registration's access
 * token, so payment can continue on any device. Then the plan is confirmed and
 * the person is sent to Stripe Checkout.
 */
export function RegisterVerifyPage() {
  const { t } = useI18n();
  const [params] = useSearchParams();
  const token = params.get('token') ?? '';
  const [state, setState] = useState<State>({ kind: 'checking' });
  const [plans, setPlans] = useState<RegistrationPlanPrice[] | null>(null);
  const [tier, setTier] = useState<RegistrationTier>('professional');
  const [interval, setInterval] = useState<RegistrationInterval>('year');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [resendEmail, setResendEmail] = useState('');
  const [resent, setResent] = useState(false);
  const started = useRef(false);

  useEffect(() => {
    // The token is single-use: never redeem it twice (React StrictMode runs effects twice).
    if (started.current) return;
    started.current = true;
    if (!token) {
      setState({ kind: 'invalid' });
      return;
    }
    apiVerifyRegistration(token)
      .then((res) => {
        if (res.result !== 'verified') {
          setState({ kind: res.result });
          return;
        }
        storeRegistration(res.id, res.accessToken);
        setTier(res.registration.tier);
        setInterval(res.registration.interval);
        setState({ kind: 'verified', id: res.id, token: res.accessToken, registration: res.registration });
      })
      .catch((err: Error) => setState({ kind: 'error', message: err.message }));
    apiRegistrationPlans()
      .then((res) => setPlans(res.plans))
      .catch(() => setPlans([]));
  }, [token]);

  if (state.kind === 'verified' && !['email_verified', 'checkout_open'].includes(state.registration.status)) {
    return <Navigate to={`/register/complete?registration=${encodeURIComponent(state.id)}`} replace />;
  }

  async function pay() {
    if (state.kind !== 'verified') return;
    setBusy(true);
    setError(null);
    try {
      const { url } = await apiRegistrationCheckout(state.id, state.token, { tier, interval });
      window.location.assign(url);
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  }

  async function resend(e: FormEvent) {
    e.preventDefault();
    if (!resendEmail.trim()) return;
    await apiResendRegistration(resendEmail.trim()).catch(() => undefined);
    setResent(true);
  }

  const footer = (
    <Link to="/register" className="font-medium text-brand-600 hover:text-brand-700 dark:text-brand-400">
      {t('Start a new registration')}
    </Link>
  );

  if (state.kind === 'checking') {
    return (
      <AuthShell title={t('Confirming your email…')} subtitle={t('One moment.')} footer={footer}>
        <p className="text-sm text-surface-500">{t('Checking your confirmation link…')}</p>
      </AuthShell>
    );
  }

  if (state.kind !== 'verified') {
    return (
      <AuthShell
        title={state.kind === 'expired' ? t('This link has expired') : t('This link is not valid')}
        subtitle={t('Ask for a new confirmation link below.')}
        footer={footer}
      >
        {state.kind === 'error' && <p className="mb-4 text-sm text-red-600">{state.message}</p>}
        {resent ? (
          <p className="text-sm text-surface-600 dark:text-surface-300">
            {t('If a registration is waiting for this address, a new link is on its way.')}
          </p>
        ) : (
          <form onSubmit={resend} className="space-y-3">
            <label className="block text-sm font-medium text-surface-700 dark:text-surface-300">
              {t('Administrator email')}
              <input
                className="field mt-1.5"
                type="email"
                value={resendEmail}
                onChange={(e) => setResendEmail(e.target.value)}
                autoComplete="email"
                required
              />
            </label>
            <Button type="submit" className="w-full">
              {t('Send a new link')}
            </Button>
          </form>
        )}
      </AuthShell>
    );
  }

  const reg = state.registration;
  return (
    <AuthShell title={t('Email confirmed')} subtitle={t('Choose your plan and pay securely with Stripe.')} footer={footer}>
      <div className="space-y-5">
        <div className="rounded-lg border border-surface-200 bg-surface-50 px-4 py-3 text-sm dark:border-surface-700 dark:bg-surface-800/50">
          <p className="font-medium text-surface-900 dark:text-white">{reg.tenantName}</p>
          <p className="text-surface-500" translate="no">
            {reg.adminEmail}
          </p>
        </div>
        {plans ? (
          <RegistrationPlanPicker
            plans={plans}
            tier={tier}
            interval={interval}
            onChange={(nextTier, nextInterval) => {
              setTier(nextTier);
              setInterval(nextInterval);
            }}
          />
        ) : (
          <p className="text-sm text-surface-500">{t('Loading plans…')}</p>
        )}
        {error && (
          <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 ring-1 ring-inset ring-red-600/10 dark:bg-red-500/10 dark:text-red-300">
            {error}
          </p>
        )}
        <Button
          type="button"
          size="lg"
          className="w-full"
          loading={busy}
          disabled={busy || !plans?.some((p) => p.tier === tier && p.interval === interval && p.available)}
          onClick={() => void pay()}
        >
          {t('Continue to secure payment')}
        </Button>
        <p className="text-center text-xs text-surface-400">
          {t('Payment is handled by Stripe. Your workspace is created as soon as the payment is confirmed.')}
        </p>
      </div>
    </AuthShell>
  );
}

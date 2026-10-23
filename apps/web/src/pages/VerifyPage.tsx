import { useEffect, useState, FormEvent } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { apiVerifyEmail, apiResendVerification } from '../api';
import { AuthShell } from '../components/AuthShell';
import { Button } from '../components/ui/Button';
import { useI18n } from '../i18n';

/**
 * Public account-activation page (route "/verify?token=…").
 *
 * With a token it redeems it on mount and shows one of three states — verified,
 * expired, or invalid. Expired/invalid (and the tokenless "?email=" entry from
 * the sign-up notice) offer a "send me a new link" form. The resend endpoint
 * always answers success, so we never reveal whether an address exists.
 */
type State = 'checking' | 'verified' | 'expired' | 'invalid' | 'resend';

export function VerifyPage() {
  const { t } = useI18n();
  const [params] = useSearchParams();
  const token = params.get('token');
  const [state, setState] = useState<State>(token ? 'checking' : 'resend');
  const [email, setEmail] = useState(params.get('email') ?? '');
  const [resent, setResent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!token) return;
    let cancelled = false;
    apiVerifyEmail(token)
      .then((r) => {
        if (!cancelled) setState(r.result);
      })
      .catch(() => {
        if (!cancelled) setState('invalid');
      });
    return () => {
      cancelled = true;
    };
  }, [token]);

  async function onResend(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      await apiResendVerification(email.trim());
      setResent(true);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const backToLogin = (
    <Link to="/login" className="font-medium text-brand-600 hover:text-brand-700 dark:text-brand-400">
      {t('Back to sign in')}
    </Link>
  );

  if (state === 'checking') {
    return (
      <AuthShell title={t('Verifying…')} subtitle={t('Activating your account.')} footer={backToLogin}>
        <p className="text-sm text-surface-500 dark:text-surface-400">{t('Please wait a moment…')}</p>
      </AuthShell>
    );
  }

  if (state === 'verified') {
    return (
      <AuthShell title={t('Email verified!')} subtitle={t('Your account is now active.')} footer={backToLogin}>
        <div className="space-y-4">
          <p className="rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-700 ring-1 ring-inset ring-emerald-600/10 dark:bg-emerald-500/10 dark:text-emerald-300">
            {t('Email verified! You can now sign in.')}
          </p>
          <Link to="/login">
            <Button size="lg" className="w-full">
              {t('Sign in')}
            </Button>
          </Link>
        </div>
      </AuthShell>
    );
  }

  // expired | invalid | resend → the "request a new link" flow.
  const heading =
    state === 'expired' ? t('The link has expired') : state === 'invalid' ? t('Invalid link') : t('Resend the link');
  const intro =
    state === 'expired'
      ? t('This verification link has expired. Enter your email to receive a new one.')
      : state === 'invalid'
        ? t('This link is not valid. Enter your email to receive a new link.')
        : t('Enter your email to receive a new verification link.');

  return (
    <AuthShell
      title={heading}
      subtitle={intro}
      footer={
        <Link to="/login" className="font-medium text-brand-600 hover:text-brand-700 dark:text-brand-400">
          {t('Back to sign in')}
        </Link>
      }
    >
      {resent ? (
        <p className="rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-700 ring-1 ring-inset ring-emerald-600/10 dark:bg-emerald-500/10 dark:text-emerald-300">
          {t('If an account exists for this address, a new verification link has just been sent.')}
        </p>
      ) : (
        <form onSubmit={onResend} className="space-y-4">
          <div>
            <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">{t('Email')}</label>
            <input
              className="field"
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              autoComplete="email"
              placeholder={t('you@school.edu')}
              required
            />
          </div>
          {error && (
            <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 ring-1 ring-inset ring-red-600/10 dark:bg-red-500/10 dark:text-red-300">
              {error}
            </p>
          )}
          <Button type="submit" size="lg" className="w-full" loading={busy}>
            {busy ? t('Sending…') : t('Get a new link')}
          </Button>
        </form>
      )}
    </AuthShell>
  );
}

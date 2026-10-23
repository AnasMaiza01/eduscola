import { FormEvent, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { MailCheck } from 'lucide-react';
import { AuthShell } from '../components/AuthShell';
import { Button } from '../components/ui/Button';
import { apiForgotPassword } from '../api';
import { useI18n } from '../i18n';

/**
 * "Mot de passe oublié" — step 1 (cahier des charges §8).
 *
 * THE CONFIRMATION IS ALWAYS THE SAME. Whether the address has an account, has
 * none, belongs to a suspended user, or just asked thirty seconds ago, this page
 * says exactly one thing: if there is an account, a link is on its way. The
 * server took deliberate care to make those cases indistinguishable — surfacing
 * the difference here would hand back the account-enumeration oracle it closed.
 *
 * So there is no "no account found" state below, and there must never be one.
 */
export function ForgotPasswordPage() {
  const { t, rich } = useI18n();
  const [params] = useSearchParams();
  const [email, setEmail] = useState(params.get('email') ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await apiForgotPassword(email.trim());
      setSent(true);
    } catch (err) {
      // Only reaches here for a malformed address (HTTP 400) — see apiForgotPassword.
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <AuthShell
      title={sent ? t('Check your inbox') : t('Reset your password')}
      subtitle={
        sent
          ? t('If that address has an account, a reset link is on its way.')
          : t("Enter the address you sign in with and we'll send you a link to choose a new password.")
      }
      footer={
        <span>
          {rich('Remembered it? <link>Back to sign in</link>', {
            link: (c) => (
              <Link to="/login" className="font-medium text-brand-600 hover:text-brand-700 dark:text-brand-400">
                {c}
              </Link>
            ),
          })}
        </span>
      }
    >
      {sent ? (
        <div className="space-y-4">
          <div className="flex items-start gap-3 rounded-lg bg-emerald-50 px-3 py-3 text-sm text-emerald-800 ring-1 ring-inset ring-emerald-600/10 dark:bg-emerald-500/10 dark:text-emerald-300">
            <MailCheck size={18} className="mt-0.5 shrink-0" />
            <p>
              {rich(
                'If an account exists for <strong>{email}</strong>, we have sent it a link to choose a new password. The link expires in one hour and can be used once.',
                { strong: (c) => <strong translate="no">{c}</strong>, email: email.trim() },
              )}
            </p>
          </div>
          <p className="text-sm text-surface-500 dark:text-surface-400">
            {t('Nothing after a few minutes? Check your spam folder, and make sure you used the address your institution registered for you.')}
          </p>
          <Button type="button" variant="secondary" className="w-full" onClick={() => setSent(false)}>
            {t('Try another address')}
          </Button>
        </div>
      ) : (
        <form onSubmit={onSubmit} className="space-y-4">
          <div>
            <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">{t('Email')}</label>
            <input
              className="field"
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              autoComplete="username"
              placeholder={t('you@school.edu')}
              required
              autoFocus
            />
          </div>
          {error && (
            <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 ring-1 ring-inset ring-red-600/10 dark:bg-red-500/10 dark:text-red-300">
              {error}
            </p>
          )}
          <Button type="submit" size="lg" className="w-full" loading={busy}>
            {busy ? t('Sending…') : t('Send reset link')}
          </Button>
        </form>
      )}
    </AuthShell>
  );
}

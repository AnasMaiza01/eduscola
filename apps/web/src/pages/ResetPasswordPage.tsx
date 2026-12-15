import { FormEvent, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { AlertTriangle, CheckCircle2, Eye, EyeOff } from 'lucide-react';
import { AuthShell } from '../components/AuthShell';
import { Button } from '../components/ui/Button';
import { apiResetPassword } from '../api';
import { useI18n } from '../i18n';

/**
 * "Mot de passe oublié" — step 2 (cahier des charges §8): redeem the emailed
 * link and choose a new password.
 *
 * Three outcomes, and they are kept distinct on purpose. Once someone is holding
 * a token, telling them it EXPIRED is help rather than disclosure — the
 * alternative is a dead end where a user retypes a password five times against a
 * link that can never work. `invalid` stays vague, because that is the case a
 * guesser would be in.
 *
 * The "confirm password" field is a client-side typo guard only and is never
 * sent, exactly like the one in the registration wizard. Password strength is
 * enforced SERVER-side by the active policy; the hint below is advisory, and the
 * server's message is what gets shown when it refuses.
 */
export function ResetPasswordPage() {
  const { t } = useI18n();
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const token = params.get('token') ?? '';

  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [show, setShow] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [state, setState] = useState<'form' | 'done' | 'expired' | 'invalid'>(token ? 'form' : 'invalid');

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (password !== confirm) {
      setError(t('The two passwords do not match.'));
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const { result } = await apiResetPassword(token, password);
      if (result === 'ok') setState('done');
      else setState(result);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  if (state === 'done') {
    return (
      <AuthShell
        title={t('Password updated')}
        subtitle={t('You can now sign in with your new password.')}
        footer={
          <Link to="/login" className="font-medium text-brand-600 hover:text-brand-700 dark:text-brand-400">
            {t('Back to sign in')}
          </Link>
        }
      >
        <div className="space-y-4">
          <div className="flex items-start gap-3 rounded-lg bg-emerald-50 px-3 py-3 text-sm text-emerald-800 ring-1 ring-inset ring-emerald-600/10 dark:bg-emerald-500/10 dark:text-emerald-300">
            <CheckCircle2 size={18} className="mt-0.5 shrink-0" />
            <p>
              {t('Your password has been changed. For your security, every other session that was open has been signed out.')}
            </p>
          </div>
          <Button type="button" size="lg" className="w-full" onClick={() => navigate('/login')}>
            {t('Sign in')}
          </Button>
        </div>
      </AuthShell>
    );
  }

  if (state === 'expired' || state === 'invalid') {
    const expired = state === 'expired';
    return (
      <AuthShell
        title={expired ? t('This link has expired') : t('This link is not valid')}
        subtitle={expired ? t('Reset links last one hour and can be used once.') : t('Request a new one to continue.')}
        footer={
          <Link to="/login" className="font-medium text-brand-600 hover:text-brand-700 dark:text-brand-400">
            {t('Back to sign in')}
          </Link>
        }
      >
        <div className="space-y-4">
          <div className="flex items-start gap-3 rounded-lg bg-amber-50 px-3 py-3 text-sm text-amber-800 ring-1 ring-inset ring-amber-600/10 dark:bg-amber-500/10 dark:text-amber-300">
            <AlertTriangle size={18} className="mt-0.5 shrink-0" />
            <p>
              {expired
                ? t('For security, a reset link is only usable for one hour and only once. Ask for a fresh one and it will work.')
                : t('This link may already have been used, or it may have been truncated by your email client. Ask for a fresh one.')}
            </p>
          </div>
          <Button type="button" size="lg" className="w-full" onClick={() => navigate('/forgot-password')}>
            {t('Request a new link')}
          </Button>
        </div>
      </AuthShell>
    );
  }

  return (
    <AuthShell
      title={t('Choose a new password')}
      subtitle={t("Pick something you don't use anywhere else.")}
      footer={
        <Link to="/login" className="font-medium text-brand-600 hover:text-brand-700 dark:text-brand-400">
          {t('Back to sign in')}
        </Link>
      }
    >
      <form onSubmit={onSubmit} className="space-y-4">
        <div>
          <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">{t('New password')}</label>
          <div className="relative">
            <input
              className="field pe-11"
              type={show ? 'text' : 'password'}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              autoComplete="new-password"
              placeholder="••••••••"
              required
              autoFocus
            />
            <button
              type="button"
              onClick={() => setShow((v) => !v)}
              aria-label={show ? t('Hide password') : t('Show password')}
              aria-pressed={show}
              className="absolute inset-y-0 end-0 grid w-11 place-items-center text-surface-400 transition hover:text-surface-600 dark:hover:text-surface-200"
            >
              {show ? <EyeOff size={16} /> : <Eye size={16} />}
            </button>
          </div>
        </div>
        <div>
          <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">
            {t('Confirm new password')}
          </label>
          <div className="relative">
            <input
              className="field pe-11"
              type={showConfirm ? 'text' : 'password'}
              value={confirm}
              onChange={(e) => setConfirm(e.target.value)}
              autoComplete="new-password"
              placeholder="••••••••"
              required
            />
            <button
              type="button"
              onClick={() => setShowConfirm((v) => !v)}
              aria-label={showConfirm ? t('Hide password') : t('Show password')}
              aria-pressed={showConfirm}
              className="absolute inset-y-0 end-0 grid w-11 place-items-center text-surface-400 transition hover:text-surface-600 dark:hover:text-surface-200"
            >
              {showConfirm ? <EyeOff size={16} /> : <Eye size={16} />}
            </button>
          </div>
        </div>
        {error && (
          <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 ring-1 ring-inset ring-red-600/10 dark:bg-red-500/10 dark:text-red-300">
            {error}
          </p>
        )}
        <Button type="submit" size="lg" className="w-full" loading={busy}>
          {busy ? t('Updating…') : t('Update password')}
        </Button>
      </form>
    </AuthShell>
  );
}

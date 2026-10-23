import { useState, useEffect, FormEvent } from 'react';
import { useNavigate, Navigate, Link } from 'react-router-dom';
import { Eye, EyeOff } from 'lucide-react';
import { useAuth } from '../auth';
import { apiMfaLogin, apiMfaRecovery, ssoProviders, ssoEnabled, ssoLoginUrl, landOnTenantSubdomain, getTenantCode } from '../api';
import { AuthShell } from '../components/AuthShell';
import { Button } from '../components/ui/Button';
import { msg, useI18n, type TranslationKey } from '../i18n';

/** Friendly text for the #sso_error=<reason> the callback may redirect back with. */
const SSO_ERRORS: Record<string, TranslationKey> = {
  no_account: msg('No account matches that address. Ask your administrator to invite you first.'),
  no_tenant: msg('We could not determine which school to sign you into.'),
  exchange_failed: msg('The sign-in provider rejected the request. Please try again.'),
  invalid_state: msg('That sign-in link expired. Please try again.'),
  access_denied: msg('Sign-in was cancelled.'),
};

/**
 * Public sign-in page (route "/login"). Email/username + password → JWT → dashboard.
 * When the account has MFA, password success returns a challenge and a second
 * step (TOTP code, or a recovery code) is shown. Authenticated users are bounced.
 */
export function LoginPage() {
  const { user, login, adoptSession } = useAuth();
  const { t, rich } = useI18n();
  const navigate = useNavigate();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Set when the server refuses an unverified account (it auto-resends the link).
  const [needsVerify, setNeedsVerify] = useState(false);
  const [busy, setBusy] = useState(false);
  // MFA second step: the challenge token + the code the user types.
  const [mfaToken, setMfaToken] = useState<string | null>(null);
  const [code, setCode] = useState('');
  const [recoveryMode, setRecoveryMode] = useState(false);

  // Adopt the SSO callback's URL fragment: #sso_mfa=<token> → jump to the OTP
  // step; #sso_error=<reason> → show the message. (#session= is handled globally
  // by the auth provider.) Runs once on mount, then scrubs the hash.
  useEffect(() => {
    const hash = window.location.hash;
    const mfa = /#sso_mfa=([^&]+)/.exec(hash);
    const err = /#sso_error=([^&]+)/.exec(hash);
    if (mfa) setMfaToken(decodeURIComponent(mfa[1]));
    else if (err) {
      const reason = decodeURIComponent(err[1]);
      setError(t(SSO_ERRORS[reason] ?? msg('Sign-in failed. Please try again.')));
    }
    if (mfa || err) history.replaceState(null, '', window.location.pathname + window.location.search);
  }, []);

  // Already signed in. If this session belongs to a different tenant than the
  // host we're on, send it home rather than into a dashboard that would 403.
  if (user) {
    if (landOnTenantSubdomain(user)) return null; // navigating away
    return <Navigate to="/dashboard" replace />;
  }

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setNeedsVerify(false);
    setBusy(true);
    try {
      const result = await login(email.trim(), password);
      if (result.status === 'mfa') {
        setMfaToken(result.mfaToken);
        return; // show the OTP step
      }
      // Sign-in is host-agnostic (the server resolves the tenant from the email),
      // so the session may have been minted on the apex or on someone else's
      // subdomain. Land it on its own before routing — otherwise the gateway's
      // subdomain guard 403s every call from here on.
      if (landOnTenantSubdomain(result.user)) return; // navigating away
      navigate('/dashboard', { replace: true });
    } catch (err) {
      const msg = (err as Error).message;
      // The email-verification refusal is a distinct, actionable state.
      if (/verify your email/i.test(msg)) setNeedsVerify(true);
      setError(msg);
    } finally {
      setBusy(false);
    }
  }

  async function onMfaSubmit(e: FormEvent) {
    e.preventDefault();
    if (!mfaToken) return;
    setError(null);
    setBusy(true);
    try {
      const { token, user: u } = recoveryMode
        ? await apiMfaRecovery(mfaToken, code.trim())
        : await apiMfaLogin(mfaToken, code.trim());
      adoptSession(token, u);
      if (landOnTenantSubdomain(u)) return; // navigating away
      navigate('/dashboard', { replace: true });
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  // ── MFA second step ─────────────────────────────────────────────────────
  if (mfaToken) {
    return (
      <AuthShell
        title={t('Two-factor authentication')}
        subtitle={recoveryMode ? t('Enter one of your recovery codes.') : t('Enter the 6-digit code from your authenticator app.')}
        footer={
          <button
            type="button"
            onClick={() => { setRecoveryMode((v) => !v); setCode(''); setError(null); }}
            className="font-medium text-brand-600 hover:text-brand-700 dark:text-brand-400"
          >
            {recoveryMode ? t('Use an authenticator code instead') : t('Use a recovery code instead')}
          </button>
        }
      >
        <form onSubmit={onMfaSubmit} className="space-y-4">
          <input
            className="field text-center tracking-widest"
            value={code}
            onChange={(e) => setCode(e.target.value)}
            inputMode={recoveryMode ? 'text' : 'numeric'}
            autoComplete="one-time-code"
            placeholder={recoveryMode ? 'xxxxx-xxxxx' : '123456'}
            translate="no"
            autoFocus
          />
          {error && (
            <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 ring-1 ring-inset ring-red-600/10 dark:bg-red-500/10 dark:text-red-300">
              {error}
            </p>
          )}
          <Button type="submit" size="lg" className="w-full" loading={busy}>
            {busy ? t('Verifying…') : t('Verify')}
          </Button>
          <button
            type="button"
            onClick={() => { setMfaToken(null); setCode(''); setError(null); }}
            className="w-full text-center text-xs text-surface-400 hover:text-surface-600"
          >
            ← {t('Back to sign in')}
          </button>
        </form>
      </AuthShell>
    );
  }

  // On a tenant subdomain, this is that institution's own sign-in page — it does
  // NOT offer "create a new organisation" (an apex-only action). Registration is
  // hidden here; the apex login keeps the signup link.
  const onTenant = getTenantCode() !== null;

  // Assistance target. On a tenant subdomain the SPA is served from that host,
  // so a root-relative /contact would 404 into the institution's own app — send
  // those users to the apex marketing contact page instead.
  const publicDomain = (import.meta.env.VITE_PUBLIC_DOMAIN as string | undefined)?.trim();
  const helpUrl = onTenant && publicDomain ? `https://${publicDomain}/contact` : '/contact';

  return (
    <AuthShell
      title={t('Sign in')}
      subtitle={t("Welcome back — let's pick up where you left off.")}
      footer={
        <div className="space-y-1.5">
          {onTenant ? (
            <span className="text-surface-500 dark:text-surface-400">
              {t('Need access? Contact your administrator.')}
            </span>
          ) : (
            <span>
              {rich("Don't have an account? <link>Create one</link>", {
                link: (c) => (
                  <Link to="/register" className="font-medium text-brand-600 hover:text-brand-700 dark:text-brand-400">
                    {c}
                  </Link>
                ),
              })}
            </span>
          )}
          {/* Assistance link — CDC §8 "Lien d'assistance". Points at the public
              contact form rather than a mailto: it works from any device, and it
              is the same inbox the marketing site already feeds. */}
          <div className="text-xs text-surface-400">
            {rich('Having trouble signing in? <link>Get help</link>', {
              link: (c) => (
                <a href={helpUrl} className="font-medium text-brand-600 hover:text-brand-700 dark:text-brand-400">
                  {c}
                </a>
              ),
            })}
          </div>
        </div>
      }
    >
      <form onSubmit={onSubmit} className="space-y-4">
        <div>
          <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">{t('Email')}</label>
          <input
            className="field"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            autoComplete="username"
            placeholder={t('you@school.edu')}
          />
        </div>
        <div>
          <div className="mb-1.5 flex items-baseline justify-between gap-3">
            <label className="block text-sm font-medium text-surface-700 dark:text-surface-300">{t('Password')}</label>
            {/* "Mot de passe oublié" — CDC §8. Carries the typed address so the
                reset page can prefill it; it is only a convenience, the server
                answers identically whether or not the account exists. */}
            <Link
              to={`/forgot-password${email.trim() ? `?email=${encodeURIComponent(email.trim())}` : ''}`}
              className="text-xs font-medium text-brand-600 hover:text-brand-700 dark:text-brand-400"
            >
              {t('Forgot your password?')}
            </Link>
          </div>
          {/* Show/hide toggle — CDC §8 "Affichage ou masquage du mot de passe".
              Typing a password blind on a phone keyboard is the single most
              common cause of a "wrong password" that was never wrong. */}
          <div className="relative">
            <input
              className="field pe-11"
              type={showPassword ? 'text' : 'password'}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              autoComplete="current-password"
              placeholder="••••••••"
            />
            <button
              type="button"
              onClick={() => setShowPassword((v) => !v)}
              aria-label={showPassword ? t('Hide password') : t('Show password')}
              aria-pressed={showPassword}
              className="absolute inset-y-0 end-0 grid w-11 place-items-center text-surface-400 transition hover:text-surface-600 dark:hover:text-surface-200"
            >
              {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
            </button>
          </div>
        </div>

        {error && (
          <div
            className={
              needsVerify
                ? 'rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800 ring-1 ring-inset ring-amber-600/10 dark:bg-amber-500/10 dark:text-amber-300'
                : 'rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 ring-1 ring-inset ring-red-600/10 dark:bg-red-500/10 dark:text-red-300'
            }
          >
            <p>{error}</p>
            {needsVerify && (
              <Link
                to={`/verify?email=${encodeURIComponent(email.trim())}`}
                className="mt-1 inline-block font-medium underline"
              >
                {t('Resend verification link')}
              </Link>
            )}
          </div>
        )}

        <Button type="submit" size="lg" className="w-full" loading={busy}>
          {busy ? t('Signing in…') : t('Sign in')}
        </Button>
      </form>

      {ssoEnabled && (
        <div className="mt-5">
          <div className="relative mb-4 text-center">
            <span className="relative z-10 bg-white px-3 text-xs uppercase tracking-wide text-surface-400 dark:bg-surface-900">
              {t('or continue with')}
            </span>
            <span className="absolute inset-x-0 top-1/2 h-px bg-surface-200 dark:bg-surface-700" />
          </div>
          <div className="grid gap-2">
            {ssoProviders.google && (
              <a href={ssoLoginUrl('google')} className="btn-secondary w-full justify-center">{t('Sign in with Google')}</a>
            )}
            {ssoProviders.microsoft && (
              <a href={ssoLoginUrl('microsoft')} className="btn-secondary w-full justify-center">{t('Sign in with Microsoft')}</a>
            )}
          </div>
        </div>
      )}
    </AuthShell>
  );
}

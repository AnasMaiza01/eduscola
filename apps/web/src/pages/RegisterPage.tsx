import { useMemo, useState, FormEvent } from 'react';
import { useNavigate, Navigate, Link } from 'react-router-dom';
import { useAuth } from '../auth';
import { subdomainRedirectUrl, ssoEnabled, ssoProviders, ssoLoginUrl } from '../api';
import { AuthShell } from '../components/AuthShell';
import { useMarketingLocale } from '../i18n/MarketingLocaleProvider';
import { msg, useI18n, type TranslationKey } from '../i18n';
import { intlLocaleOf } from '../i18n/runtime';
import { Button } from '../components/ui/Button';
import {
  ORG_TYPE_OPTIONS,
  LANGUAGE_OPTIONS,
  countryOptions,
  timezoneOptions,
  detectTimezone,
  toCode,
  codeError,
  typedCode,
} from '../registration-options';

const STEPS: TranslationKey[] = [msg('Personal'), msg('Organization'), msg('Confirm')];

/**
 * Step indicator (1 → 2 → 3). Completed steps are clickable so a user can jump
 * back to fix something without losing what they typed; forward jumps stay
 * blocked because the later steps' validity depends on the earlier ones.
 */
function StepIndicator({ current, onJump }: { current: number; onJump: (i: number) => void }) {
  const { t } = useI18n();
  return (
    <ol className="mb-8 flex items-center gap-2" aria-label={t('Progress')}>
      {STEPS.map((label, i) => {
        const done = i < current;
        const active = i === current;
        return (
          <li key={label} className="flex flex-1 items-center gap-2">
            <button
              type="button"
              onClick={() => done && onJump(i)}
              disabled={!done}
              aria-current={active ? 'step' : undefined}
              className={[
                'flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-xs font-semibold transition',
                active
                  ? 'bg-brand-600 text-white ring-4 ring-brand-500/20'
                  : done
                    ? 'bg-brand-100 text-brand-700 hover:bg-brand-200 dark:bg-brand-500/20 dark:text-brand-300'
                    : 'bg-surface-100 text-surface-400 dark:bg-surface-800 dark:text-surface-500',
              ].join(' ')}
            >
              {i + 1}
            </button>
            <span
              className={[
                'hidden text-xs font-medium sm:block',
                active ? 'text-surface-900 dark:text-white' : 'text-surface-400',
              ].join(' ')}
            >
              {t(label)}
            </span>
            {i < STEPS.length - 1 && (
              <span
                className={[
                  'h-px flex-1 transition',
                  done ? 'bg-brand-400' : 'bg-surface-200 dark:bg-surface-700',
                ].join(' ')}
              />
            )}
          </li>
        );
      })}
    </ol>
  );
}

function Field({
  label,
  optional,
  hint,
  children,
}: {
  label: string;
  optional?: boolean;
  hint?: string;
  children: React.ReactNode;
}) {
  const { t } = useI18n();
  return (
    <div>
      <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">
        {label} {optional && <span className="text-surface-400">{t('(optional)')}</span>}
      </label>
      {children}
      {hint && <p className="mt-1 text-xs text-surface-400">{hint}</p>}
    </div>
  );
}

/** One line of the Step 3 summary. */
function SummaryRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex justify-between gap-4 py-1.5">
      <dt className="shrink-0 text-surface-400">{label}</dt>
      <dd className="truncate text-end font-medium text-surface-900 dark:text-surface-100">{value}</dd>
    </div>
  );
}

/**
 * Public sign-up page (route "/register"). Self-service: creates a NEW
 * organization AND its first Admin user in one call via POST /auth/register,
 * then lands on the dashboard. Already-authenticated users are redirected away.
 *
 * Three steps: personal details → organization profile → consent + summary.
 * Only email/password/organization name/organization code reach a required field
 * server-side; everything else is optional in the contract so the pre-wizard
 * payload keeps working. The wizard nonetheless requires full name and both
 * consents before it will submit.
 */
export function RegisterPage() {
  const { user, register } = useAuth();
  // Country names follow the site language (see DemoPage).
  const { locale } = useMarketingLocale();
  const { t, rich } = useI18n();
  const navigate = useNavigate();

  const [step, setStep] = useState(0);

  // Step 1 — personal
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [phone, setPhone] = useState('');

  // Step 2 — organization
  const [tenantName, setTenantName] = useState('');
  const [tenantCode, setTenantCode] = useState('');
  const [codeEdited, setCodeEdited] = useState(false);
  const [orgType, setOrgType] = useState('');
  const [country, setCountry] = useState('');
  const [timezone, setTimezone] = useState(detectTimezone);
  const [language, setLanguage] = useState('en');
  const [contactPerson, setContactPerson] = useState('');
  const [contactEdited, setContactEdited] = useState(false);

  // Step 3 — consent
  const [acceptTerms, setAcceptTerms] = useState(false);
  const [acceptPrivacy, setAcceptPrivacy] = useState(false);

  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // Set when verification is enforced: the account exists but must be activated
  // from the emailed link before first sign-in — we show a "check your inbox" card.
  const [pendingEmail, setPendingEmail] = useState<string | null>(null);

  // 249 entries × Intl.DisplayNames — build once, not on every keystroke.
  const countries = useMemo(() => countryOptions(intlLocaleOf(locale)), [locale]);
  const timezones = useMemo(() => timezoneOptions(), []);

  if (user) return <Navigate to="/dashboard" replace />;

  // Post-signup: organization created, awaiting email activation. eduscola has no
  // login of its own — the new admin signs in on THEIR institution's subdomain, so
  // point them there (falls back to a hint when the domain isn't configured).
  if (pendingEmail) {
    const signInUrl = subdomainRedirectUrl(tenantCode, '/login');
    return (
      <AuthShell
        title={t('Account created!')}
        subtitle={t('Your organization is ready — just one more step.')}
        footer={
          signInUrl ? (
            <a href={signInUrl} className="font-medium text-brand-600 hover:text-brand-700 dark:text-brand-400">
              {t('Go to your sign-in page')}
            </a>
          ) : (
            <span className="text-surface-500 dark:text-surface-400">
              {t("Once activated, sign in at your institution's web address.")}
            </span>
          )
        }
      >
        <div className="space-y-4 text-sm text-surface-600 dark:text-surface-300">
          <p>
            {rich(
              'Check your email to verify — we sent a link to <strong>{email}</strong>. Click it to activate your account, then sign in. The link expires in 24 hours.',
              {
                strong: (c) => <strong className="text-surface-900 dark:text-white" translate="no">{c}</strong>,
                email: pendingEmail,
              },
            )}
          </p>
          <p className="text-surface-400">
            {rich("Didn't get it? Check your spam folder, or <link>request a new link</link>.", {
              link: (c) => (
                <Link
                  to={`/verify?email=${encodeURIComponent(pendingEmail)}`}
                  className="font-medium text-brand-600 hover:text-brand-700 dark:text-brand-400"
                >
                  {c}
                </Link>
              ),
            })}
          </p>
        </div>
      </AuthShell>
    );
  }

  // Auto-suggest the org code from the org name until the user edits it directly.
  function onOrgNameChange(v: string) {
    setTenantName(v);
    if (!codeEdited) setTenantCode(toCode(v));
  }
  // Contact person pre-fills from the full name until the user edits it directly.
  function onFullNameChange(v: string) {
    setFullName(v);
    if (!contactEdited) setContactPerson(v);
  }

  const normalizedCode = typedCode(tenantCode.trim());
  const step2CodeError = codeError(normalizedCode);

  // Only worth showing the mismatch once they've actually typed a confirmation.
  const passwordsMatch = password === confirmPassword;
  const showMismatch = confirmPassword.length > 0 && !passwordsMatch;

  // Per-step validity — Next stays disabled until the current step is valid.
  const step1Valid =
    fullName.trim().length > 0 &&
    /\S+@\S+\.\S+/.test(email.trim()) &&
    password.length >= 6 &&
    passwordsMatch;
  const step2Valid = tenantName.trim().length > 0 && !step2CodeError && orgType !== '';
  const step3Valid = acceptTerms && acceptPrivacy;

  const stepValid = [step1Valid, step2Valid, step3Valid][step];

  function next() {
    setError(null);
    if (stepValid) setStep((s) => Math.min(s + 1, STEPS.length - 1));
  }
  function back() {
    setError(null);
    setStep((s) => Math.max(s - 1, 0));
  }

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    // The form spans all three steps; Enter on an early step should advance,
    // not submit a half-filled registration.
    if (step < STEPS.length - 1) {
      next();
      return;
    }
    if (!step3Valid) return;
    setError(null);
    setBusy(true);
    try {
      const result = await register({
        email: email.trim(),
        password,
        tenantName: tenantName.trim(),
        tenantCode: normalizedCode,
        userFullName: fullName.trim() || undefined,
        timezone: timezone || detectTimezone(),
        phone: phone.trim() || undefined,
        // confirmPassword is a typo guard, not data — it stays in the browser.
        orgType,
        country: country || undefined,
        language,
        contactPerson: contactPerson.trim() || undefined,
        acceptTerms: true,
        acceptPrivacy: true,
      });
      // Verification enforced → no session yet; ask the user to check their inbox.
      if ('verificationRequired' in result) {
        setPendingEmail(result.email);
        return;
      }
      // In production, move the new session onto the tenant's own subdomain
      // ({code}.eduscola.com). In dev (no VITE_PUBLIC_DOMAIN) this is null → stay put.
      const url = subdomainRedirectUrl(normalizedCode, '/dashboard');
      if (url) {
        window.location.href = url;
        return;
      }
      navigate('/dashboard', { replace: true });
    } catch (err) {
      const message = (err as Error).message;
      setError(message);
      // A taken code/email is a Step 2 / Step 1 problem — send the user to the
      // field they can actually fix rather than stranding them on the summary.
      if (/code|organization/i.test(message)) setStep(1);
      else if (/email/i.test(message)) setStep(0);
    } finally {
      setBusy(false);
    }
  }

  const countryLabel = countries.find((c) => c.value === country)?.label;
  const orgTypeLabel = ORG_TYPE_OPTIONS.find((o) => o.value === orgType)?.label;
  const languageLabel = LANGUAGE_OPTIONS.find((o) => o.value === language)?.label;

  return (
    <AuthShell
      title={t('Create your organization')}
      subtitle={t("Set up your school on EduScola — you'll be its administrator.")}
      tagline={t('Get your classroom online in minutes.')}
      footer={
        <span className="text-surface-500 dark:text-surface-400">
          {t("Already have an account? Sign in at your institution's own web address.")}
        </span>
      }
    >
      <StepIndicator current={step} onJump={setStep} />

      <form onSubmit={onSubmit} className="space-y-4">
        {step === 0 && (
          <>
            <Field label={t('Full name')}>
              <input
                className="field"
                value={fullName}
                onChange={(e) => onFullNameChange(e.target.value)}
                autoComplete="name"
                placeholder={t('Jane Doe')}
                required
              />
            </Field>
            <Field label={t('Work email')}>
              <input
                className="field"
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                autoComplete="email"
                placeholder={t('you@school.edu')}
                required
              />
            </Field>
            <Field label={t('Password')}>
              <input
                className="field"
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                autoComplete="new-password"
                placeholder={t('At least 8 characters, with letters and numbers')}
                minLength={8}
                required
              />
            </Field>
            <Field label={t('Confirm password')}>
              <input
                className="field"
                type="password"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                autoComplete="new-password"
                placeholder={t('Re-enter your password')}
                required
              />
              {showMismatch && <p className="mt-1 text-xs text-red-600">{t("Passwords don't match.")}</p>}
            </Field>
            <Field label={t('Phone number')} optional>
              <input
                className="field"
                type="tel"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                autoComplete="tel"
                placeholder="+216 20 123 456"
              />
            </Field>

            {ssoEnabled && (
              <div className="pt-1">
                <div className="relative mb-4 text-center">
                  <span className="relative z-10 bg-white px-3 text-xs uppercase tracking-wide text-surface-400 dark:bg-surface-900">
                    {t('or sign up with')}
                  </span>
                  <span className="absolute inset-x-0 top-1/2 h-px bg-surface-200 dark:bg-surface-700" />
                </div>
                <div className="grid gap-2">
                  {ssoProviders.google && (
                    <a href={ssoLoginUrl('google')} className="btn-secondary w-full">
                      {t('Sign up with Google')}
                    </a>
                  )}
                  {ssoProviders.microsoft && (
                    <a href={ssoLoginUrl('microsoft')} className="btn-secondary w-full">
                      {t('Sign up with Microsoft')}
                    </a>
                  )}
                </div>
              </div>
            )}
          </>
        )}

        {step === 1 && (
          <>
            <Field label={t('Organization name')}>
              <input
                className="field"
                value={tenantName}
                onChange={(e) => onOrgNameChange(e.target.value)}
                placeholder={t('Acme Institute')}
                required
              />
            </Field>
            <Field label={t('Organization code')} hint={t('Your workspace address. Lowercase letters, digits and hyphens.')}>
              <input
                className="field font-mono"
                value={tenantCode}
                onChange={(e) => {
                  setCodeEdited(true);
                  setTenantCode(typedCode(e.target.value));
                }}
                placeholder="acme"
                translate="no"
                required
              />
              {tenantCode && step2CodeError && <p className="mt-1 text-xs text-red-600">{t(step2CodeError)}</p>}
            </Field>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <Field label={t('Organization type')}>
                <select className="field" value={orgType} onChange={(e) => setOrgType(e.target.value)} required>
                  <option value="">{t('Select organization type…')}</option>
                  {ORG_TYPE_OPTIONS.map((o) => (
                    <option key={o.value} value={o.value}>
                      {t(o.label)}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label={t('Country')} optional>
                <select className="field" value={country} onChange={(e) => setCountry(e.target.value)}>
                  <option value="">{t('Select a country…')}</option>
                  {countries.map((c) => (
                    <option key={c.value} value={c.value}>
                      {c.label}
                    </option>
                  ))}
                </select>
              </Field>
            </div>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <Field label={t('Timezone')}>
                <select className="field" value={timezone} onChange={(e) => setTimezone(e.target.value)}>
                  {timezones.map((z) => (
                    <option key={z} value={z}>
                      {z}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label={t('Language')}>
                <select className="field" value={language} onChange={(e) => setLanguage(e.target.value)}>
                  {LANGUAGE_OPTIONS.map((o) => (
                    <option key={o.value} value={o.value}>
                      {t(o.label)}
                    </option>
                  ))}
                </select>
              </Field>
            </div>
            <Field label={t('Contact person')} optional>
              <input
                className="field"
                value={contactPerson}
                onChange={(e) => {
                  setContactEdited(true);
                  setContactPerson(e.target.value);
                }}
                placeholder={t('Jane Doe')}
              />
            </Field>
          </>
        )}

        {step === 2 && (
          <>
            <div className="rounded-lg border border-surface-200 bg-surface-50 px-4 py-3 text-sm dark:border-surface-700 dark:bg-surface-800/50">
              <dl className="divide-y divide-surface-200 dark:divide-surface-700">
                <SummaryRow label={t('Full name')} value={fullName.trim()} />
                <SummaryRow label={t('Email')} value={email.trim()} />
                {phone.trim() && <SummaryRow label={t('Phone')} value={phone.trim()} />}
                <SummaryRow label={t('Organization')} value={tenantName.trim()} />
                <SummaryRow label={t('Code')} value={normalizedCode} />
                <SummaryRow label={t('Type')} value={orgTypeLabel ? t(orgTypeLabel) : orgType} />
                {country && <SummaryRow label={t('Country')} value={countryLabel ?? country} />}
                <SummaryRow label={t('Timezone')} value={timezone} />
                <SummaryRow label={t('Language')} value={languageLabel ? t(languageLabel) : language} />
                {contactPerson.trim() && <SummaryRow label={t('Contact person')} value={contactPerson.trim()} />}
              </dl>
            </div>

            {/* The document names are plain text, not links: EduScola has no
                /terms or /privacy page yet (the marketing footer's legal links
                are href="#" placeholders). Point these at the real documents
                once they exist — a consent checkbox next to a dead link is
                worse than one next to none. */}
            <div className="space-y-3 pt-1">
              <label className="flex cursor-pointer items-start gap-3 text-sm text-surface-600 dark:text-surface-300">
                <input
                  type="checkbox"
                  className="mt-0.5 h-4 w-4 shrink-0 rounded border-surface-300 text-brand-600 focus:ring-brand-500"
                  checked={acceptTerms}
                  onChange={(e) => setAcceptTerms(e.target.checked)}
                />
                <span>
                  {rich('I accept the <doc>Terms & Conditions</doc>', {
                    doc: (c) => <span className="font-medium text-surface-900 dark:text-surface-100">{c}</span>,
                  })}
                </span>
              </label>
              <label className="flex cursor-pointer items-start gap-3 text-sm text-surface-600 dark:text-surface-300">
                <input
                  type="checkbox"
                  className="mt-0.5 h-4 w-4 shrink-0 rounded border-surface-300 text-brand-600 focus:ring-brand-500"
                  checked={acceptPrivacy}
                  onChange={(e) => setAcceptPrivacy(e.target.checked)}
                />
                <span>
                  {rich('I accept the <doc>Privacy Policy</doc>', {
                    doc: (c) => <span className="font-medium text-surface-900 dark:text-surface-100">{c}</span>,
                  })}
                </span>
              </label>
            </div>
          </>
        )}

        {error && (
          <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 ring-1 ring-inset ring-red-600/10 dark:bg-red-500/10 dark:text-red-300">
            {error}
          </p>
        )}

        <div className="flex gap-3 pt-1">
          {step > 0 && (
            <Button type="button" variant="outline" size="lg" onClick={back} disabled={busy}>
              {t('Back')}
            </Button>
          )}
          {step < STEPS.length - 1 ? (
            <Button type="button" size="lg" className="flex-1" onClick={next} disabled={!stepValid}>
              {t('Next')}
            </Button>
          ) : (
            <Button type="submit" size="lg" className="flex-1" loading={busy} disabled={!step3Valid || busy}>
              {busy ? t('Provisioning your school…') : t('Create organization')}
            </Button>
          )}
        </div>

        {step === STEPS.length - 1 && (
          <p className="text-center text-xs text-surface-400">
            {t('This creates a fresh, isolated workspace — it can take a few seconds.')}
          </p>
        )}
      </form>
    </AuthShell>
  );
}

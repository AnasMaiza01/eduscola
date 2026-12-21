import { useEffect, useMemo, useState, FormEvent } from 'react';
import { Navigate, Link, useSearchParams } from 'react-router-dom';
import { useAuth } from '../auth';
import {
  apiCreateRegistration,
  apiRegistrationCodeAvailable,
  apiRegistrationPlans,
  apiResendRegistration,
  storeRegistration,
  workspaceHostPreview,
  type RegistrationInterval,
  type RegistrationPlanPrice,
  type RegistrationTier,
} from '../api';
import { AuthShell } from '../components/AuthShell';
import { LocaleSwitcher } from '../i18n/MarketingLocaleProvider';
import { RegistrationPlanPicker } from '../components/RegistrationPlanPicker';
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

const STEPS: TranslationKey[] = [msg('Institution'), msg('Administrator'), msg('Plan'), msg('Confirm')];

const TIER_LABEL: Record<RegistrationTier, TranslationKey> = {
  starter: msg('Starter'),
  professional: msg('Professional'),
  enterprise: msg('Entreprise'),
};

/** Mirrors RESERVED_TENANT_CODES in @eduscola/contracts (hyphen form). The server checks again. */
const RESERVED_CODES = new Set([
  'www', 'api', 'app', 'admin', 'static', 'assets', 'cdn', 'mail', 'platform', 'control', 'eduscola', 'support',
  'billing', 'status', 'help', 'docs', 'blog', 'dev', 'staging', 'prod', 'test', 'demo', 'smtp', 'ftp', 'register', 'login',
]);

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

/** One line of the summary step. */
function SummaryRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex justify-between gap-4 py-1.5">
      <dt className="shrink-0 text-surface-400">{label}</dt>
      <dd className="truncate text-end font-medium text-surface-900 dark:text-surface-100">{value}</dd>
    </div>
  );
}

/**
 * Public paid registration (route "/register"). Four steps — institution,
 * administrator, plan, confirmation — then POST /registrations, which only
 * records the request and emails a confirmation link. The school is created
 * by the server after Stripe confirms the payment (see RegisterVerifyPage and
 * RegisterCompletePage). Prices are shown as the server read them from Stripe.
 */
export function RegisterPage() {
  const { user } = useAuth();
  const { locale } = useMarketingLocale();
  const { t, rich } = useI18n();

  const [step, setStep] = useState(0);

  // Step 1 — institution
  const [tenantName, setTenantName] = useState('');
  const [tenantCode, setTenantCode] = useState('');
  const [codeEdited, setCodeEdited] = useState(false);
  const [codeTaken, setCodeTaken] = useState(false);
  const [orgType, setOrgType] = useState('');
  const [country, setCountry] = useState('');
  const [contactEmail, setContactEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [timezone, setTimezone] = useState(detectTimezone);
  const [language, setLanguage] = useState(locale === 'en' ? 'en' : 'fr');

  // Step 2 — administrator
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');

  // Step 3 — plan
  const [plans, setPlans] = useState<RegistrationPlanPrice[] | null>(null);
  const [registrationOpen, setRegistrationOpen] = useState(true);
  // The pricing cards link here with ?plan=&interval=; anything else falls back to the defaults.
  const [params] = useSearchParams();
  const [tier, setTier] = useState<RegistrationTier>(() => {
    const plan = params.get('plan');
    return plan === 'starter' || plan === 'enterprise' ? plan : 'professional';
  });
  const [interval, setInterval] = useState<RegistrationInterval>(() => (params.get('interval') === 'month' ? 'month' : 'year'));

  // Step 4 — consent
  const [acceptTerms, setAcceptTerms] = useState(false);
  const [acceptPrivacy, setAcceptPrivacy] = useState(false);

  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [resent, setResent] = useState(false);

  const countries = useMemo(() => countryOptions(intlLocaleOf(locale)), [locale]);
  const timezones = useMemo(() => timezoneOptions(), []);

  useEffect(() => {
    let alive = true;
    apiRegistrationPlans()
      .then((res) => {
        if (!alive) return;
        setPlans(res.plans);
        setRegistrationOpen(res.open);
      })
      .catch(() => alive && setRegistrationOpen(false));
    return () => {
      alive = false;
    };
  }, []);

  const normalizedCode = typedCode(tenantCode.trim());
  const workspaceHost = workspaceHostPreview(normalizedCode);
  const shapeError = codeError(normalizedCode);
  const codeProblem: TranslationKey | null =
    shapeError ??
    (normalizedCode.length < 3
      ? msg('Too short — use at least 3 characters.')
      : RESERVED_CODES.has(normalizedCode)
        ? msg('This code is reserved. Please choose another one.')
        : null);

  // Availability is a hint while typing; the server decides when the registration is created.
  useEffect(() => {
    setCodeTaken(false);
    if (codeProblem) return;
    const timer = window.setTimeout(() => {
      apiRegistrationCodeAvailable(normalizedCode)
        .then((ok) => setCodeTaken(!ok))
        .catch(() => setCodeTaken(false));
    }, 400);
    return () => window.clearTimeout(timer);
  }, [normalizedCode, codeProblem]);

  if (user) return <Navigate to="/dashboard" replace />;

  if (sentTo) {
    return (
      <AuthShell
        title={t('Check your inbox')}
        subtitle={t('One more step before payment.')}
        footer={
          <Link to="/" className="font-medium text-brand-600 hover:text-brand-700 dark:text-brand-400">
            {t('Back to the website')}
          </Link>
        }
      >
        <div className="space-y-4 text-sm text-surface-600 dark:text-surface-300">
          <p>
            {rich(
              'We sent a confirmation link to <strong>{email}</strong>. Open it to confirm your address, then pay securely with Stripe. The link expires in 24 hours.',
              {
                strong: (c) => <strong className="text-surface-900 dark:text-white" translate="no">{c}</strong>,
                email: sentTo,
              },
            )}
          </p>
          <p>{t('Your workspace is created automatically as soon as the payment is confirmed.')}</p>
          <p className="text-surface-400">
            {resent ? (
              t('If a registration is waiting for this address, a new link is on its way.')
            ) : (
              <button
                type="button"
                className="font-medium text-brand-600 hover:text-brand-700 dark:text-brand-400"
                onClick={() => {
                  void apiResendRegistration(sentTo).finally(() => setResent(true));
                }}
              >
                {t("Didn't get it? Send the link again")}
              </button>
            )}
          </p>
        </div>
      </AuthShell>
    );
  }

  function onOrgNameChange(v: string) {
    setTenantName(v);
    if (!codeEdited) setTenantCode(toCode(v));
  }

  const passwordsMatch = password === confirmPassword;
  const showMismatch = confirmPassword.length > 0 && !passwordsMatch;
  const emailOk = (v: string) => /\S+@\S+\.\S+/.test(v.trim());

  const step1Valid =
    tenantName.trim().length >= 2 && !codeProblem && !codeTaken && orgType !== '' && country !== '' && emailOk(contactEmail);
  const step2Valid = fullName.trim().length >= 2 && emailOk(email) && password.length >= 8 && passwordsMatch;
  const selectedPrice = plans?.find((p) => p.tier === tier && p.interval === interval);
  const step3Valid = selectedPrice?.available === true;
  const step4Valid = acceptTerms && acceptPrivacy;
  const stepValid = [step1Valid, step2Valid, step3Valid, step4Valid][step];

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
    if (step < STEPS.length - 1) {
      next();
      return;
    }
    if (!step4Valid || !step1Valid || !step2Valid || !step3Valid) return;
    setError(null);
    setBusy(true);
    try {
      const res = await apiCreateRegistration({
        tenantName: tenantName.trim(),
        orgType,
        country,
        contactEmail: contactEmail.trim(),
        phone: phone.trim() || undefined,
        language,
        tenantCode: normalizedCode,
        timezone: timezone || detectTimezone(),
        adminFullName: fullName.trim(),
        adminEmail: email.trim(),
        password,
        tier,
        interval,
        acceptTerms: true,
        acceptPrivacy: true,
      });
      if (res.id && res.accessToken) storeRegistration(res.id, res.accessToken);
      setSentTo(email.trim());
    } catch (err) {
      const message = (err as Error).message;
      setError(message);
      if (/code|organization|school/i.test(message)) setStep(0);
      else if (/email|password|account/i.test(message)) setStep(1);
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
      subtitle={t('Register your institution, choose a plan and pay online. Your workspace is ready in minutes.')}
      tagline={t('Get your classroom online in minutes.')}
      footer={
        <div className="space-y-3 text-surface-500 dark:text-surface-400">
          <p>{t("Already have an account? Sign in at your institution's own web address.")}</p>
          <p>
            <Link to="/demo" className="font-medium text-brand-600 hover:text-brand-700 dark:text-brand-400">
              {t('Request a demonstration')}
            </Link>
          </p>
          <LocaleSwitcher />
        </div>
      }
    >
      {!registrationOpen && (
        <p className="mb-4 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800 ring-1 ring-inset ring-amber-600/20 dark:bg-amber-500/10 dark:text-amber-200">
          {rich('Online registration is not available right now. <link>Contact us</link> to open your workspace.', {
            link: (c) => (
              <Link to="/contact" className="font-medium underline">
                {c}
              </Link>
            ),
          })}
        </p>
      )}

      <StepIndicator current={step} onJump={setStep} />

      <form onSubmit={onSubmit} className="space-y-4">
        {/* Never filled by a person; a bot that fills it is ignored by the server. */}
        <input type="text" name="website" tabIndex={-1} autoComplete="off" className="hidden" aria-hidden="true" />

        {step === 0 && (
          <>
            <Field label={t('Institution name')}>
              <input
                className="field"
                value={tenantName}
                onChange={(e) => onOrgNameChange(e.target.value)}
                placeholder={t('Acme Institute')}
                autoComplete="organization"
                required
              />
            </Field>
            <Field label={t('Workspace code')} hint={t('Your workspace address. Lowercase letters, digits and hyphens.')}>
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
              {workspaceHost && !codeProblem && (
                <p className="mt-1 text-xs text-surface-500" translate="no">
                  {workspaceHost}
                </p>
              )}
              {tenantCode && codeProblem && <p className="mt-1 text-xs text-red-600">{t(codeProblem)}</p>}
              {!codeProblem && codeTaken && <p className="mt-1 text-xs text-red-600">{t('This code is already taken.')}</p>}
            </Field>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <Field label={t('Institution type')}>
                <select className="field" value={orgType} onChange={(e) => setOrgType(e.target.value)} required>
                  <option value="">{t('Select organization type…')}</option>
                  {ORG_TYPE_OPTIONS.map((o) => (
                    <option key={o.value} value={o.value}>
                      {t(o.label)}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label={t('Country')}>
                <select className="field" value={country} onChange={(e) => setCountry(e.target.value)} required>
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
              <Field label={t('Contact email')}>
                <input
                  className="field"
                  type="email"
                  value={contactEmail}
                  onChange={(e) => setContactEmail(e.target.value)}
                  autoComplete="email"
                  placeholder={t('contact@school.edu')}
                  required
                />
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
            </div>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <Field label={t('Language')}>
                <select className="field" value={language} onChange={(e) => setLanguage(e.target.value)}>
                  {LANGUAGE_OPTIONS.map((o) => (
                    <option key={o.value} value={o.value}>
                      {t(o.label)}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label={t('Timezone')}>
                <select className="field" value={timezone} onChange={(e) => setTimezone(e.target.value)}>
                  {timezones.map((z) => (
                    <option key={z} value={z}>
                      {z}
                    </option>
                  ))}
                </select>
              </Field>
            </div>
          </>
        )}

        {step === 1 && (
          <>
            <p className="text-sm text-surface-500 dark:text-surface-400">
              {t('This person becomes the administrator of the workspace and signs in with this email address.')}
            </p>
            <Field label={t('Full name')}>
              <input
                className="field"
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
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
          </>
        )}

        {step === 2 &&
          (plans ? (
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
          ))}

        {step === 3 && (
          <>
            <div className="rounded-lg border border-surface-200 bg-surface-50 px-4 py-3 text-sm dark:border-surface-700 dark:bg-surface-800/50">
              <dl className="divide-y divide-surface-200 dark:divide-surface-700">
                <SummaryRow label={t('Institution')} value={tenantName.trim()} />
                <SummaryRow label={t('Workspace')} value={workspaceHost ?? normalizedCode} />
                <SummaryRow label={t('Type')} value={orgTypeLabel ? t(orgTypeLabel) : orgType} />
                <SummaryRow label={t('Country')} value={countryLabel ?? country} />
                <SummaryRow label={t('Contact email')} value={contactEmail.trim()} />
                {phone.trim() && <SummaryRow label={t('Phone')} value={phone.trim()} />}
                <SummaryRow label={t('Language')} value={languageLabel ? t(languageLabel) : language} />
                <SummaryRow label={t('Administrator')} value={`${fullName.trim()} · ${email.trim()}`} />
                <SummaryRow
                  label={t('Plan')}
                  value={`${t(TIER_LABEL[tier])} · ${interval === 'month' ? t('Monthly') : t('Annual')}`}
                />
              </dl>
            </div>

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
                    doc: (c) => (
                      <a href="/conditions-generales" target="_blank" rel="noreferrer" className="font-medium text-brand-600 underline dark:text-brand-400">
                        {c}
                      </a>
                    ),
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
                    doc: (c) => (
                      <a href="/confidentialite" target="_blank" rel="noreferrer" className="font-medium text-brand-600 underline dark:text-brand-400">
                        {c}
                      </a>
                    ),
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
            <Button type="button" size="lg" className="flex-1" onClick={next} disabled={!stepValid || !registrationOpen}>
              {t('Next')}
            </Button>
          ) : (
            <Button
              type="submit"
              size="lg"
              className="flex-1"
              loading={busy}
              disabled={!step4Valid || busy || !registrationOpen}
            >
              {t('Confirm and continue')}
            </Button>
          )}
        </div>

        {step === STEPS.length - 1 && (
          <p className="text-center text-xs text-surface-400">
            {t('We will email you a link to confirm your address. Payment comes next, on Stripe.')}
          </p>
        )}
      </form>
    </AuthShell>
  );
}

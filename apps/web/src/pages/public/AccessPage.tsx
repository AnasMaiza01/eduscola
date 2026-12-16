import { FormEvent, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, Building2, GraduationCap, Users } from 'lucide-react';
import { MarketingLayout } from '../../components/MarketingLayout';
import { Seo } from '../../components/Seo';
import { tenantSlugFromCode } from '../../api';
import { gatewayBase } from '../../gateway-url';
import { useI18n } from '../../i18n';

/**
 * PUBLIC /acceder — the portal entry page (cahier des charges §8).
 *
 * WHY THIS PAGE HAS TO EXIST AT ALL
 * ---------------------------------
 * EduScola itself has no sign-in: the platform is not a place anyone logs into.
 * Every account belongs to exactly ONE institution and signs in on that
 * institution's own address — `{code}.<domaine>/login` — where the page is
 * white-labelled with its logo, colours and name. That is a deliberate design
 * (see the note in MarketingLayout's header), but it leaves a real gap for a
 * visitor who arrives at the apex and simply wants to get in: there is nowhere
 * for "Se connecter" to point.
 *
 * This page is that destination. It explains the model in one line, takes the
 * institution's code, and sends the visitor to their own branded sign-in page.
 *
 * It resolves NOTHING server-side and deliberately reveals nothing: entering an
 * unknown code navigates to a host that does not exist rather than answering
 * "no such institution". A public endpoint that confirms which codes are real is
 * an enumeration oracle over the platform's customer list.
 */
// The "not found" case carries the code the visitor typed: it fills the
// `{code}` slot of one translated sentence, as typed.
type AccessError = { kind: 'invalid' } | { kind: 'not-found'; code: string };

export function AccessPage() {
  const { t, rich } = useI18n();
  const [code, setCode] = useState('');
  const [error, setError] = useState<AccessError | null>(null);
  const [busy, setBusy] = useState(false);

  // Same shape the gateway enforces (TENANT_CODE_RE) — mirrored, since the web
  // app does not import @eduscola/contracts.
  // People type the hyphen form ("iteam-university"); an underscore is accepted and shown as a hyphen.
  const normalise = (v: string) => v.trim().toLowerCase().replace(/_/g, '-').replace(/[^a-z0-9-]/g, '');

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    const c = normalise(code);
    if (c.length < 2) {
      setError({ kind: 'invalid' });
      return;
    }
    setBusy(true);
    try {
      const BASE = gatewayBase();
      // `credentials: 'omit'`: this is a PUBLIC lookup and must not carry a session. On the apex the call is
      // same-origin, so a visitor still signed in to ANOTHER school sent that cookie, and the host/token guard
      // answered 403 "Token does not belong to this tenant subdomain" for a perfectly valid code.
      const res = await fetch(`${BASE}/tenants/branding`, { headers: { 'X-Tenant-Code': c }, credentials: 'omit' });
      // Only 404/400 mean "no such school" (same rule as apiGetPublicBranding). Anything else — 403, 429, a
      // restart's 5xx — is a failure of the CHECK, not an answer about the code: fall through to the login
      // page like a network error does, rather than telling a real school's user it does not exist.
      if (res.status === 404 || res.status === 400) {
        setBusy(false);
        setError({ kind: 'not-found', code: c });
        return;
      }
    } catch {
      // Network error — don't block the user, redirect anyway so they land
      // on the login page (which may show a better error).
    }
    const domain = (import.meta.env.VITE_PUBLIC_DOMAIN as string | undefined)?.trim();
    // Two switches, same contract as subdomainRedirectUrl (api.ts):
    // VITE_PUBLIC_DOMAIN says how to BUILD a tenant host; VITE_TENANT_SUBDOMAINS
    // says the wildcard DNS + vhost actually point at this app. Without the
    // second, `{code}.<domain>` is a dead host — so fall back to the sign-in
    // page on THIS origin (login is host-agnostic: the server resolves the
    // school from the account), exactly like local development does.
    const subdomainsLive = import.meta.env.VITE_TENANT_SUBDOMAINS === 'true';
    // The host carries the public SLUG (underscores → hyphens; underscores are
    // invalid in hostnames), so a user may type either `iteam_university` or
    // `iteam-university` and land on the same — correct — address.
    window.location.assign(
      domain && subdomainsLive
        ? `${window.location.protocol}//${tenantSlugFromCode(c)}.${domain}/login`
        : `/login?tenant=${encodeURIComponent(c)}`,
    );
  }

  return (
    <MarketingLayout>
      <Seo
        title={t('Access your space')}
        description={t("Sign in to your institution's EduScola space. Every institution has its own address and its own branded sign-in page.")}
        url="/acceder"
      />
      <div className="mx-auto max-w-3xl px-4 py-16">
        <h1 className="text-3xl font-bold tracking-tight sm:text-4xl">{t('Access your space')}</h1>
        <p className="mt-3 text-surface-500 dark:text-surface-400">
          {t('Each institution has its own address and its own sign-in page. Enter the code of your institution and we will take you there.')}
        </p>

        <form onSubmit={onSubmit} className="card mt-8">
          <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">
            {t('Institution code')}
          </label>
          <div className="flex flex-col gap-3 sm:flex-row">
            <input
              className="field flex-1"
              value={code}
              onChange={(e) => {
                setCode(e.target.value);
                setError(null);
              }}
              placeholder={t('my-institution')}
              autoComplete="organization"
              autoFocus
            />
            <button type="submit" className="btn-primary justify-center" disabled={busy}>
              {busy ? t('Checking…') : t('Continue')}
              {!busy && <ArrowRight size={16} className="ms-1.5" />}
            </button>
          </div>
          {error && (
            <p className="mt-2 text-sm text-red-600 dark:text-red-400">
              {error.kind === 'invalid'
                ? t('Enter the code of your institution (at least 2 characters).')
                : t('No institution found with the code "{code}". Check the code and try again.', { code: error.code })}
            </p>
          )}
          <p className="mt-3 text-xs text-surface-400">
            {rich(
              "This is the first part of your institution's web address, for example <b>my-institution</b> in <b>my-institution.eduscola.net</b>.",
              { b: (c) => <span className="font-medium">{c}</span> },
            )}
          </p>
        </form>

        <div className="mt-10 grid gap-4 sm:grid-cols-3">
          <Who icon={<GraduationCap size={18} />} title={t('Students')} body={t('Timetable, grades, attendance, documents and payments.')} />
          <Who icon={<Users size={18} />} title={t('Teachers & parents')} body={t('Classes, marks, attendance, internships and messages.')} />
          <Who icon={<Building2 size={18} />} title={t('Staff')} body={t('The full administrative, academic and financial back office.')} />
        </div>

        <div className="mt-10 rounded-xl border border-surface-200 bg-surface-50 p-5 text-sm dark:border-surface-800 dark:bg-surface-900/50">
          <p className="font-medium">{t("Don't know your institution's code?")}</p>
          <p className="mt-1 text-surface-500 dark:text-surface-400">
            {t("It is in the invitation email your institution sent you. If you cannot find it, ask your institution's administrator, for security reasons we cannot look it up for you.")}
          </p>
          <p className="mt-4 text-surface-500 dark:text-surface-400">
            {rich('Setting up a new institution instead? <link>Create your organization</link>.', {
              link: (c) => (
                <Link to="/register" className="text-brand-600 underline hover:text-brand-700">
                  {c}
                </Link>
              ),
            })}
          </p>
        </div>
      </div>
    </MarketingLayout>
  );
}

function Who({ icon, title, body }: { icon: React.ReactNode; title: string; body: string }) {
  return (
    <div className="card">
      <span className="grid h-10 w-10 place-items-center rounded-lg bg-brand-50 text-brand-600 dark:bg-brand-500/10 dark:text-brand-300">
        {icon}
      </span>
      <h2 className="mt-3 text-sm font-semibold">{title}</h2>
      <p className="mt-1 text-sm text-surface-500 dark:text-surface-400">{body}</p>
    </div>
  );
}

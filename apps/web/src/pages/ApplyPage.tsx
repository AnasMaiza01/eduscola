import { useEffect, useState, FormEvent } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Loader2, CheckCircle2, Send } from 'lucide-react';
import { apiSubmitApplication, apiGetPrograms, apiGetPublicBranding, getTenantCode, Program, PublicApplicantInput } from '../api';
import { Logo } from '../components/Logo';
import { Seo } from '../components/Seo';
import { useI18n } from '../i18n';

/**
 * PUBLIC application form (route "/apply", no auth). A prospective student
 * submits an application to an institution. The program field is populated from
 * the public Programs API (a dropdown of codes) when available — and prefillable
 * via ?program=<code> (e.g. the "Apply Now" button on a program page) and
 * ?org=<code> for the institution. Falls back to a free-text code input if the
 * public catalogue can't be resolved. Posts to the public admissions endpoint.
 *
 * Feedback #423 ("the admin should be able to create a page for application
 * that is public"): this IS that page, and it is shared from Admissions. On the
 * school's own subdomain ({slug}.<domain>/apply) or with ?org=<code> the
 * school is KNOWN — its name is shown, the code field is hidden and the
 * programme list is the school's — so an applicant never types an
 * "institution code" they have no way of knowing.
 */
export function ApplyPage() {
  const { t, rich } = useI18n();
  const [params] = useSearchParams();
  const [programs, setPrograms] = useState<Program[]>([]);
  // The host wins over ?org= — X-Tenant-Code outranks Host server-side too.
  const schoolCode = getTenantCode() ?? params.get('org')?.trim() ?? '';
  // EduScola's own site. On a school subdomain a root-relative "/" is that
  // school's app (→ its sign-in), so the mention must point at the apex.
  const publicDomain = (import.meta.env.VITE_PUBLIC_DOMAIN as string | undefined)?.trim();
  const eduscolaUrl = publicDomain ? `https://${publicDomain}/` : '/';
  const [school, setSchool] = useState<{ name: string; logoUrl: string | null } | null>(null);
  const [form, setForm] = useState<PublicApplicantInput>({
    tenantId: schoolCode,
    firstName: '',
    lastName: '',
    email: '',
    phone: '',
    programId: params.get('program') ?? '',
    preferredStartDate: '',
    notes: '',
  });

  // Populate the program dropdown from the public catalogue (best-effort).
  useEffect(() => {
    let alive = true;
    apiGetPrograms(undefined, schoolCode || undefined)
      .then((p) => alive && setPrograms(p))
      .catch(() => undefined);
    if (schoolCode) {
      apiGetPublicBranding(schoolCode)
        .then((b) => alive && b && setSchool({ name: b.tenantName, logoUrl: b.logoUrl }))
        .catch(() => undefined);
    }
    return () => {
      alive = false;
    };
  }, [schoolCode]);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  const set = <K extends keyof PublicApplicantInput>(k: K, v: PublicApplicantInput[K]) => setForm((f) => ({ ...f, [k]: v }));

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    try {
      const payload: PublicApplicantInput = {
        tenantId: form.tenantId.trim(),
        firstName: form.firstName.trim(),
        lastName: form.lastName.trim(),
        email: form.email.trim(),
        phone: form.phone?.trim() || undefined,
        programId: form.programId.trim(),
        preferredStartDate: form.preferredStartDate || undefined,
        notes: form.notes?.trim() || undefined,
      };
      await apiSubmitApplication(payload);
      setDone(true);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="min-h-full bg-surface-50 dark:bg-surface-950">
      <Seo title={t('Apply')} description={t('Apply for admission — submit your application in a few minutes.')} url="/apply" />
      <div className="mx-auto flex min-h-full max-w-2xl flex-col px-4 py-10">
        <div className="mb-8 flex items-center">
          {!schoolCode ? (
            <Logo to={null} />
          ) : school?.logoUrl ? (
            <img src={school.logoUrl} alt={school.name} className="h-8 w-auto" draggable={false} />
          ) : school ? (
            <span className="text-lg font-bold tracking-tight" translate="no">{school.name}</span>
          ) : null}
        </div>

        {done ? (
          <div className="card flex flex-col items-center gap-3 py-14 text-center">
            <div className="grid h-14 w-14 place-items-center rounded-full bg-emerald-50 text-emerald-600 dark:bg-emerald-500/10">
              <CheckCircle2 size={30} />
            </div>
            <h1 className="text-2xl font-bold tracking-tight">{t('Application submitted 🎉')}</h1>
            <p className="max-w-md text-surface-500">
              {t("Thank you, {name}. Your application has been received and will be reviewed by the admissions team. You'll be contacted at {email}.", { name: form.firstName, email: form.email })}
            </p>
            <button className="btn-primary mt-2" onClick={() => { setDone(false); setForm((f) => ({ ...f, firstName: '', lastName: '', email: '', phone: '', programId: '', preferredStartDate: '', notes: '' })); }}>
              {t('Submit another application')}
            </button>
          </div>
        ) : (
          <div className="card">
            <div className="mb-6 flex items-center gap-3">
              <div>
                <h1 className="text-xl font-bold tracking-tight">{t('Apply for admission')}</h1>
                {schoolCode ? (
                  <p className="text-sm text-surface-500">
                    {rich('Applying to <school>{name}</school>', {
                      school: (c) => <span className="font-semibold text-surface-800 dark:text-surface-100" translate="no">{c}</span>,
                      name: school?.name ?? schoolCode,
                    })}
                  </p>
                ) : (
                  <p className="text-sm text-surface-500">{t('Fill in your details to submit an application.')}</p>
                )}
              </div>
            </div>

            <form onSubmit={onSubmit} className="space-y-4">
              {!schoolCode && (
                <div>
                  <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">{t('Institution code')}</label>
                  <input className="field" value={form.tenantId} onChange={(e) => set('tenantId', e.target.value)} placeholder={t('e.g. acme')} required />
                </div>
              )}
              <div className="grid gap-4 sm:grid-cols-2">
                <div>
                  <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">{t('First name')}</label>
                  <input className="field" value={form.firstName} onChange={(e) => set('firstName', e.target.value)} required />
                </div>
                <div>
                  <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">{t('Last name')}</label>
                  <input className="field" value={form.lastName} onChange={(e) => set('lastName', e.target.value)} required />
                </div>
                <div>
                  <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">{t('Email')}</label>
                  <input className="field" type="email" value={form.email} onChange={(e) => set('email', e.target.value)} required />
                </div>
                <div>
                  <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">{t('Phone')} <span className="text-surface-400">{t('(optional)')}</span></label>
                  <input className="field" value={form.phone ?? ''} onChange={(e) => set('phone', e.target.value)} />
                </div>
                <div>
                  <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">{t('Program')}</label>
                  {programs.length > 0 ? (
                    <select className="field" value={form.programId} onChange={(e) => set('programId', e.target.value)} required>
                      <option value="" disabled>{t('Select a program…')}</option>
                      {programs.map((p) => (
                        <option key={p.id} value={p.code}>{p.name}</option>
                      ))}
                    </select>
                  ) : (
                    <input className="field" value={form.programId} onChange={(e) => set('programId', e.target.value)} placeholder={t('e.g. CS')} required />
                  )}
                </div>
              </div>
              <div>
                <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">{t('Notes')} <span className="text-surface-400">{t('(optional)')}</span></label>
                <textarea className="field min-h-[72px]" value={form.notes ?? ''} onChange={(e) => set('notes', e.target.value)} placeholder={t("Anything you'd like the admissions team to know")} />
              </div>
              {error && <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-300">{error}</p>}
              <button type="submit" className="btn-primary w-full justify-center" disabled={submitting}>
                {submitting ? <Loader2 size={16} className="me-1.5 animate-spin" /> : <Send size={16} className="me-1.5" />}
                {submitting ? t('Submitting…') : t('Submit application')}
              </button>
            </form>
          </div>
        )}

        {/* The platform behind the form, named on the page (product owner,
            2026-09-24): the school owns the form, EduScola runs it. */}
        <a
          href={eduscolaUrl}
          target="_blank"
          rel="noreferrer"
          className="mx-auto mt-8 flex flex-col items-center gap-1.5 text-center text-surface-500 transition hover:text-surface-700 dark:text-surface-400 dark:hover:text-surface-200"
        >
          <span className="flex items-center gap-2 text-sm">
            <span>{t('Powered by')}</span>
            <Logo mark to={null} className="h-5 w-auto" />
            <span className="font-semibold text-surface-800 dark:text-surface-100" translate="no">EduScola</span>
          </span>
          <span className="text-xs">{t('The management platform for schools and universities.')}</span>
        </a>
      </div>
    </div>
  );
}

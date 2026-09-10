import { useEffect, useMemo, useState, FormEvent } from 'react';
import { CheckCircle2, Loader2, Send } from 'lucide-react';
import { MarketingLayout } from '../../components/MarketingLayout';
import { Seo } from '../../components/Seo';
import { ConsentCheckbox, Field } from '../../components/ContactSection';
import { useAntiSpam, HoneypotField, TurnstileWidget } from '../../components/FormProtection';
import { apiSubmitLead, LeadInput, LeadModuleKey, LeadTimeframe, LEAD_TIMEFRAMES } from '../../api';
import { ORG_TYPE_OPTIONS, countryOptions } from '../../registration-options';
import { useMarketingLocale } from '../../i18n/MarketingLocaleProvider';
import { readUtm, currentPagePath } from '../../utm';
import { formTracker } from '../../analytics';

/**
 * PUBLIC /demo — the qualification form behind "Demander une démonstration"
 * (cahier des charges §6).
 *
 * The CDC asks for ten specific answers, and they are ten because a
 * demonstration cannot be prepared without them: showing a 200-student training
 * centre the multi-site deliberation jury wastes everybody's afternoon. Each
 * field below maps to one of them:
 *
 *   1. Nom et type de l'établissement   → organization + orgType
 *   2. Pays                             → country
 *   3. Nombre approximatif d'étudiants  → studentCount
 *   4. Nombre de sites                  → siteCount
 *   5. Système actuellement utilisé     → currentSystem
 *   6. Modules recherchés               → modules (multi-select)
 *   7. Besoin de migration              → migrationNeeded
 *   8. Période souhaitée                → timeframe
 *   9. Coordonnées du demandeur         → name + email + phone
 *  10. Commentaire complémentaire       → message
 *
 * Only name and email are REQUIRED. A prospect who will not disclose their
 * student count is still a prospect; a form that refuses them is not
 * qualification, it is attrition.
 *
 * Copy is ENGLISH on purpose — see the note in ContactSection.tsx.
 */

/** Module keys ↔ the wording used on the landing page's module cards. */
const MODULE_OPTIONS: { value: LeadModuleKey; label: string }[] = [
  { value: 'dashboard', label: 'Dashboard' },
  { value: 'analytics', label: 'Analytics' },
  { value: 'student-records', label: 'Student records' },
  { value: 'courses-programs', label: 'Courses & programs' },
  { value: 'planning', label: 'Planning & timetables' },
  { value: 'assessment', label: 'Assessment & deliberation' },
  { value: 'finance', label: 'Finance' },
  { value: 'documents', label: 'Documents' },
  { value: 'e-learning', label: 'Course materials' },
  { value: 'competency', label: 'Competency framework' },
  { value: 'quality', label: 'Quality & accreditation' },
  { value: 'educational-intelligence', label: 'Educational intelligence' },
  { value: 'internships', label: 'Internships' },
  { value: 'alumni', label: 'Alumni & employability' },
  { value: 'administration', label: 'Administration' },
];

const TIMEFRAME_LABELS: Record<LeadTimeframe, string> = {
  immediate: 'As soon as possible',
  under_3_months: 'Within 3 months',
  '3_to_6_months': 'In 3 to 6 months',
  over_6_months: 'In more than 6 months',
  undecided: 'Not decided yet',
};

/** Empty string → undefined, so an untouched optional field is simply omitted. */
function opt(v: string): string | undefined {
  const t = v.trim();
  return t === '' ? undefined : t;
}
/** Empty / non-numeric → undefined rather than 0, which would claim "zero students". */
function optNum(v: string): number | undefined {
  const t = v.trim();
  if (t === '') return undefined;
  const n = Number(t);
  return Number.isFinite(n) && n >= 0 ? Math.floor(n) : undefined;
}

export function DemoPage() {
  const [form, setForm] = useState({
    organization: '',
    orgType: '',
    country: '',
    studentCount: '',
    siteCount: '',
    currentSystem: '',
    migrationNeeded: '',
    timeframe: '',
    name: '',
    jobTitle: '',
    email: '',
    phone: '',
    message: '',
  });
  const [modules, setModules] = useState<LeadModuleKey[]>([]);
  const [consent, setConsent] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const antiSpam = useAntiSpam();

  const { locale } = useMarketingLocale();
  // Country names come from Intl.DisplayNames, so they follow the SITE language
  // rather than a hard-coded 'en' — 245 English country names on a French form
  // were the largest single block of untranslated text on the site.
  const countries = useMemo(() => countryOptions(locale), [locale]);

  // §16: this is the form whose abandonment matters most — ten fields is where
  // prospects give up, and knowing how often is the point of measuring it.
  const tracker = useMemo(() => formTracker('demo'), []);
  useEffect(() => tracker.dispose, [tracker]);

  const set = (k: keyof typeof form, v: string) => {
    tracker.onEngage();
    setForm((f) => ({ ...f, [k]: v }));
  };
  const toggleModule = (m: LeadModuleKey) => {
    tracker.onEngage();
    setModules((list) => (list.includes(m) ? list.filter((x) => x !== m) : [...list, m]));
  };

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    try {
      const payload: LeadInput = {
        kind: 'demo',
        name: form.name.trim(),
        email: form.email.trim(),
        phone: opt(form.phone),
        jobTitle: opt(form.jobTitle),
        organization: opt(form.organization),
        country: opt(form.country),
        message: opt(form.message),
        orgType: opt(form.orgType),
        studentCount: optNum(form.studentCount),
        siteCount: optNum(form.siteCount),
        currentSystem: opt(form.currentSystem),
        modules: modules.length ? modules : undefined,
        // Tri-state: '' means "not answered" and must not become `false`.
        migrationNeeded: form.migrationNeeded === '' ? undefined : form.migrationNeeded === 'yes',
        timeframe: opt(form.timeframe) as LeadTimeframe | undefined,
        utm: readUtm(),
        pageUrl: currentPagePath(),
        ...(consent ? { consent: true as const } : {}),
        ...antiSpam.payload(),
      };
      await apiSubmitLead(payload);
      tracker.onSubmit();
      setDone(true);
      antiSpam.reset();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <MarketingLayout>
      <Seo
        title="Request a demonstration"
        description="Tell us about your institution and we will prepare a demonstration of EduScola around the modules you actually need."
        url="/demo"
      />
      <div className="mx-auto max-w-3xl px-4 py-16">
        <h1 className="text-3xl font-bold tracking-tight sm:text-4xl">Request a demonstration</h1>
        <p className="mt-3 text-surface-500 dark:text-surface-400">
          A demonstration is only useful if it shows your institution's own reality. The more of this we know beforehand,
          the more precise the session will be. Only your name and email are required.
        </p>

        {done ? (
          <div className="card mt-10 flex flex-col items-center gap-3 py-16 text-center">
            <div className="grid h-14 w-14 place-items-center rounded-full bg-emerald-50 text-emerald-600 dark:bg-emerald-500/10">
              <CheckCircle2 size={30} />
            </div>
            <h2 className="text-2xl font-bold tracking-tight">Request received</h2>
            <p className="max-w-md text-surface-500 dark:text-surface-400">
              Thank you, {form.name}. We have sent a confirmation to {form.email} and our team will contact you to agree
              on a slot.
            </p>
          </div>
        ) : (
          <form onSubmit={onSubmit} className="card relative mt-10 space-y-6">
            <HoneypotField {...antiSpam.honeypot} />

            <Section title="Your institution">
              <div className="grid gap-4 sm:grid-cols-2">
                <Field label="Institution name" optional>
                  <input
                    className="field"
                    value={form.organization}
                    onChange={(e) => set('organization', e.target.value)}
                  />
                </Field>
                <Field label="Type of institution" optional>
                  <select className="field" value={form.orgType} onChange={(e) => set('orgType', e.target.value)}>
                    <option value="">Select…</option>
                    {ORG_TYPE_OPTIONS.map((o) => (
                      <option key={o.value} value={o.value}>
                        {o.label}
                      </option>
                    ))}
                  </select>
                </Field>
                <Field label="Country" optional>
                  <select className="field" value={form.country} onChange={(e) => set('country', e.target.value)}>
                    <option value="">Select…</option>
                    {countries.map((c) => (
                      <option key={c.value} value={c.value}>
                        {c.label}
                      </option>
                    ))}
                  </select>
                </Field>
                <Field label="Approximate number of students" optional>
                  <input
                    className="field"
                    type="number"
                    min={0}
                    value={form.studentCount}
                    onChange={(e) => set('studentCount', e.target.value)}
                  />
                </Field>
                <Field label="Number of sites" optional>
                  <input
                    className="field"
                    type="number"
                    min={0}
                    value={form.siteCount}
                    onChange={(e) => set('siteCount', e.target.value)}
                  />
                </Field>
                <Field label="System currently used" optional>
                  <input
                    className="field"
                    value={form.currentSystem}
                    onChange={(e) => set('currentSystem', e.target.value)}
                    placeholder="Spreadsheets, in-house tool, another ERP…"
                  />
                </Field>
              </div>
            </Section>

            <Section title="What you are looking for">
              <fieldset>
                <legend className="mb-2 block text-sm font-medium text-surface-700 dark:text-surface-300">
                  Modules of interest <span className="text-surface-400">(optional)</span>
                </legend>
                <div className="grid gap-2 sm:grid-cols-2">
                  {MODULE_OPTIONS.map((m) => (
                    <label
                      key={m.value}
                      className="flex cursor-pointer items-center gap-2.5 rounded-lg border border-surface-200 px-3 py-2 text-sm transition hover:border-brand-300 dark:border-surface-800"
                    >
                      <input
                        type="checkbox"
                        className="h-4 w-4 rounded border-surface-300 text-brand-600"
                        checked={modules.includes(m.value)}
                        onChange={() => toggleModule(m.value)}
                      />
                      {m.label}
                    </label>
                  ))}
                </div>
              </fieldset>

              <div className="mt-4 grid gap-4 sm:grid-cols-2">
                <Field label="Do you need to migrate existing data?" optional>
                  <select
                    className="field"
                    value={form.migrationNeeded}
                    onChange={(e) => set('migrationNeeded', e.target.value)}
                  >
                    <option value="">Select…</option>
                    <option value="yes">Yes</option>
                    <option value="no">No</option>
                  </select>
                </Field>
                <Field label="When would you like to go live?" optional>
                  <select className="field" value={form.timeframe} onChange={(e) => set('timeframe', e.target.value)}>
                    <option value="">Select…</option>
                    {LEAD_TIMEFRAMES.map((t) => (
                      <option key={t} value={t}>
                        {TIMEFRAME_LABELS[t]}
                      </option>
                    ))}
                  </select>
                </Field>
              </div>
            </Section>

            <Section title="Your details">
              <div className="grid gap-4 sm:grid-cols-2">
                <Field label="Name">
                  <input className="field" value={form.name} onChange={(e) => set('name', e.target.value)} required />
                </Field>
                {/* «Fonction» — who is asking is what decides who should be in
                    the room: a directeur général and a responsable scolarité
                    need different halves of the same demonstration. The lead
                    contract already carries `jobTitle` (the contact form uses
                    it), so this stores nothing new. */}
                <Field label="Role in the institution" optional>
                  <input
                    className="field"
                    value={form.jobTitle}
                    onChange={(e) => set('jobTitle', e.target.value)}
                    placeholder="Director, registrar, IT manager…"
                  />
                </Field>
                <Field label="Professional email">
                  <input
                    className="field"
                    type="email"
                    value={form.email}
                    onChange={(e) => set('email', e.target.value)}
                    required
                  />
                </Field>
                <Field label="Phone" optional>
                  <input
                    className="field"
                    type="tel"
                    value={form.phone}
                    onChange={(e) => set('phone', e.target.value)}
                  />
                </Field>
              </div>
              <div className="mt-4">
                <Field label="Anything else we should know?" optional>
                  <textarea
                    className="field min-h-[110px]"
                    value={form.message}
                    onChange={(e) => set('message', e.target.value)}
                  />
                </Field>
              </div>
            </Section>

            <ConsentCheckbox checked={consent} onChange={setConsent} />
            <TurnstileWidget onToken={antiSpam.onToken} />
            {error && (
              <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-300">
                {error}
              </p>
            )}
            <button type="submit" className="btn-primary w-full justify-center" disabled={submitting}>
              {submitting ? <Loader2 size={16} className="mr-1.5 animate-spin" /> : <Send size={16} className="mr-1.5" />}
              {submitting ? 'Sending…' : 'Request a demonstration'}
            </button>
          </form>
        )}
      </div>
    </MarketingLayout>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section>
      <h2 className="mb-3 text-sm font-semibold uppercase tracking-wide text-surface-400">{title}</h2>
      {children}
    </section>
  );
}

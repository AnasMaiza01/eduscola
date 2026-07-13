import { useEffect, useState, FormEvent } from 'react';
import { useSearchParams, Link } from 'react-router-dom';
import { GraduationCap, Loader2, CheckCircle2, Send } from 'lucide-react';
import { apiSubmitApplication, apiGetPrograms, Program, PublicApplicantInput } from '../api';
import { Logo } from '../components/Logo';
import { Seo } from '../components/Seo';

/**
 * PUBLIC application form (route "/apply", no auth). A prospective student
 * submits an application to an institution. The program field is populated from
 * the public Programs API (a dropdown of codes) when available — and prefillable
 * via ?program=<code> (e.g. the "Apply Now" button on a program page) and
 * ?org=<code> for the institution. Falls back to a free-text code input if the
 * public catalogue can't be resolved. Posts to the public admissions endpoint.
 */
export function ApplyPage() {
  const [params] = useSearchParams();
  const [programs, setPrograms] = useState<Program[]>([]);
  const [form, setForm] = useState<PublicApplicantInput>({
    tenantId: params.get('org') ?? '',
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
    apiGetPrograms()
      .then((p) => alive && setPrograms(p))
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, []);
  const [docName, setDocName] = useState('');
  const [docUrl, setDocUrl] = useState('');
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
        documents: docName.trim() && docUrl.trim() ? [{ name: docName.trim(), url: docUrl.trim() }] : undefined,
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
      <Seo title="Apply" description="Apply for admission — submit your application in a few minutes." url="/apply" />
      <div className="mx-auto flex min-h-full max-w-2xl flex-col px-4 py-10">
        <div className="mb-8 flex items-center justify-between">
          <Logo />
          <Link to="/login" className="text-sm font-medium text-surface-500 hover:text-surface-800 dark:hover:text-surface-200">Sign in</Link>
        </div>

        {done ? (
          <div className="card flex flex-col items-center gap-3 py-14 text-center">
            <div className="grid h-14 w-14 place-items-center rounded-full bg-emerald-50 text-emerald-600 dark:bg-emerald-500/10">
              <CheckCircle2 size={30} />
            </div>
            <h1 className="text-2xl font-bold tracking-tight">Application submitted 🎉</h1>
            <p className="max-w-md text-surface-500">
              Thank you, {form.firstName}. Your application has been received and will be reviewed by the admissions team. You'll be contacted at {form.email}.
            </p>
            <button className="btn-primary mt-2" onClick={() => { setDone(false); setForm((f) => ({ ...f, firstName: '', lastName: '', email: '', phone: '', programId: '', preferredStartDate: '', notes: '' })); }}>
              Submit another application
            </button>
          </div>
        ) : (
          <div className="card">
            <div className="mb-6 flex items-center gap-3">
              <div className="grid h-11 w-11 place-items-center rounded-lg bg-brand-600 text-white"><GraduationCap size={22} /></div>
              <div>
                <h1 className="text-xl font-bold tracking-tight">Apply for admission</h1>
                <p className="text-sm text-surface-500">Fill in your details to submit an application.</p>
              </div>
            </div>

            <form onSubmit={onSubmit} className="space-y-4">
              <div>
                <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">Institution code</label>
                <input className="field" value={form.tenantId} onChange={(e) => set('tenantId', e.target.value)} placeholder="e.g. acme" required />
              </div>
              <div className="grid gap-4 sm:grid-cols-2">
                <div>
                  <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">First name</label>
                  <input className="field" value={form.firstName} onChange={(e) => set('firstName', e.target.value)} required />
                </div>
                <div>
                  <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">Last name</label>
                  <input className="field" value={form.lastName} onChange={(e) => set('lastName', e.target.value)} required />
                </div>
                <div>
                  <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">Email</label>
                  <input className="field" type="email" value={form.email} onChange={(e) => set('email', e.target.value)} required />
                </div>
                <div>
                  <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">Phone <span className="text-surface-400">(optional)</span></label>
                  <input className="field" value={form.phone ?? ''} onChange={(e) => set('phone', e.target.value)} />
                </div>
                <div>
                  <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">Program</label>
                  {programs.length > 0 ? (
                    <select className="field" value={form.programId} onChange={(e) => set('programId', e.target.value)} required>
                      <option value="" disabled>Select a program…</option>
                      {programs.map((p) => (
                        <option key={p.id} value={p.code}>{p.name} ({p.code})</option>
                      ))}
                    </select>
                  ) : (
                    <input className="field" value={form.programId} onChange={(e) => set('programId', e.target.value)} placeholder="e.g. CS" required />
                  )}
                </div>
                <div>
                  <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">Preferred start <span className="text-surface-400">(optional)</span></label>
                  <input className="field" type="date" value={form.preferredStartDate ?? ''} onChange={(e) => set('preferredStartDate', e.target.value)} />
                </div>
              </div>
              <div className="grid gap-4 sm:grid-cols-2">
                <div>
                  <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">Document name <span className="text-surface-400">(optional)</span></label>
                  <input className="field" value={docName} onChange={(e) => setDocName(e.target.value)} placeholder="e.g. Transcript" />
                </div>
                <div>
                  <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">Document link <span className="text-surface-400">(optional)</span></label>
                  <input className="field" value={docUrl} onChange={(e) => setDocUrl(e.target.value)} placeholder="https://…" />
                </div>
              </div>
              <div>
                <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">Notes <span className="text-surface-400">(optional)</span></label>
                <textarea className="field min-h-[72px]" value={form.notes ?? ''} onChange={(e) => set('notes', e.target.value)} placeholder="Anything you'd like the admissions team to know" />
              </div>
              {error && <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-300">{error}</p>}
              <button type="submit" className="btn-primary w-full justify-center" disabled={submitting}>
                {submitting ? <Loader2 size={16} className="mr-1.5 animate-spin" /> : <Send size={16} className="mr-1.5" />}
                {submitting ? 'Submitting…' : 'Submit application'}
              </button>
            </form>
          </div>
        )}
      </div>
    </div>
  );
}

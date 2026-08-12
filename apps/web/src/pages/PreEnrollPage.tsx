import { useState, FormEvent, ChangeEvent } from 'react';
import { GraduationCap, Loader2, CheckCircle2, Send, Upload } from 'lucide-react';
import { apiPreEnroll } from '../api';
import { Logo } from '../components/Logo';
import { Seo } from '../components/Seo';

const PHOTO_MAX = 1_000_000; // ~750KB source file — this is stored inline on the student row, not a blob table

function readAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error('Could not read that file'));
    reader.readAsDataURL(file);
  });
}

interface FormState {
  firstName: string;
  lastName: string;
  dateOfBirth: string;
  placeOfBirth: string;
  cin: string;
  gender: string;
  email: string;
  phone: string;
  bacType: string;
  bacYear: string;
  previousInstitution: string;
}

const EMPTY: FormState = {
  firstName: '', lastName: '', dateOfBirth: '', placeOfBirth: '', cin: '', gender: '',
  email: '', phone: '', bacType: '', bacYear: '', previousInstitution: '',
};

/**
 * PUBLIC pre-enrollment form ("/pre-enroll", no auth) — a prospective student
 * asks a specific school to consider them, landing as a `status: 'pre_enrolled'`
 * row in that school's own students table (reviewed on the Scolarité page's
 * "Pré-inscriptions" tab). This is served ON the school's own subdomain (like
 * /login), so — unlike /apply's admissions pipeline, which asks the visitor to
 * name the institution — there is no institution field here: the gateway
 * resolves the school from the subdomain / X-Tenant-Code the same way /contact
 * and /login already do.
 */
export function PreEnrollPage() {
  const [form, setForm] = useState<FormState>(EMPTY);
  const [photo, setPhoto] = useState<string | null>(null);
  const [photoError, setPhotoError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  const set = <K extends keyof FormState>(k: K, v: FormState[K]) => setForm((f) => ({ ...f, [k]: v }));

  async function onPhotoChange(e: ChangeEvent<HTMLInputElement>) {
    setPhotoError(null);
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > PHOTO_MAX) {
      setPhotoError('Photo must be under 750KB.');
      e.target.value = '';
      return;
    }
    try {
      setPhoto(await readAsDataUrl(file));
    } catch {
      setPhotoError('Could not read that file.');
    }
  }

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    try {
      await apiPreEnroll({
        firstName: form.firstName.trim(),
        lastName: form.lastName.trim(),
        email: form.email.trim(),
        dateOfBirth: form.dateOfBirth || undefined,
        placeOfBirth: form.placeOfBirth.trim() || undefined,
        cin: form.cin.trim() || undefined,
        gender: form.gender || undefined,
        photo: photo ?? undefined,
        phone: form.phone.trim() || undefined,
        bacType: form.bacType.trim() || undefined,
        bacYear: form.bacYear ? Number(form.bacYear) : undefined,
        previousInstitution: form.previousInstitution.trim() || undefined,
      });
      setDone(true);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="min-h-screen bg-surface-50 px-4 py-10 dark:bg-surface-950">
      <Seo title="Pre-enrollment" description="Submit a pre-enrollment request." />
      <div className="mx-auto max-w-xl">
        <div className="mb-6 flex flex-col items-center gap-3 text-center">
          <Logo className="h-10" />
          <h1 className="flex items-center gap-2 text-2xl font-bold tracking-tight">
            <GraduationCap size={24} className="text-brand-600" /> Pre-enrollment
          </h1>
          <p className="text-surface-500">Tell us about yourself and we'll get back to you with the next steps.</p>
        </div>

        <div className="card">
          {done ? (
            <div className="flex flex-col items-center gap-3 py-8 text-center">
              <CheckCircle2 size={44} className="text-emerald-500" />
              <h2 className="text-lg font-semibold">Request received</h2>
              <p className="max-w-sm text-sm text-surface-500">
                We've emailed you a confirmation. Our admissions team will review your pre-enrollment and follow up soon.
              </p>
            </div>
          ) : (
            <form onSubmit={onSubmit} className="space-y-4">
              <div className="grid gap-4 sm:grid-cols-2">
                <div>
                  <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">First name</label>
                  <input className="field w-full" value={form.firstName} onChange={(e) => set('firstName', e.target.value)} required />
                </div>
                <div>
                  <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">Last name</label>
                  <input className="field w-full" value={form.lastName} onChange={(e) => set('lastName', e.target.value)} required />
                </div>
                <div>
                  <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">Date of birth</label>
                  <input type="date" className="field w-full" value={form.dateOfBirth} onChange={(e) => set('dateOfBirth', e.target.value)} />
                </div>
                <div>
                  <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">Place of birth</label>
                  <input className="field w-full" value={form.placeOfBirth} onChange={(e) => set('placeOfBirth', e.target.value)} />
                </div>
                <div>
                  <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">CIN / Passport</label>
                  <input className="field w-full" value={form.cin} onChange={(e) => set('cin', e.target.value)} />
                </div>
                <div>
                  <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">Gender</label>
                  <select className="field w-full" value={form.gender} onChange={(e) => set('gender', e.target.value)}>
                    <option value="">—</option>
                    <option value="male">Male</option>
                    <option value="female">Female</option>
                  </select>
                </div>
                <div className="sm:col-span-2">
                  <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">Photo <span className="text-surface-400">(optional, under 750KB)</span></label>
                  <label className="flex cursor-pointer items-center gap-2 rounded-lg border border-dashed border-surface-300 px-3 py-2.5 text-sm text-surface-600 hover:border-brand-300 dark:border-surface-700 dark:text-surface-300">
                    <Upload size={15} /> {photo ? 'Photo selected — click to change' : 'Choose a photo'}
                    <input type="file" accept="image/*" className="hidden" onChange={onPhotoChange} />
                  </label>
                  {photoError && <p className="mt-1 text-xs text-red-600 dark:text-red-400">{photoError}</p>}
                </div>
                <div>
                  <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">Email</label>
                  <input type="email" className="field w-full" value={form.email} onChange={(e) => set('email', e.target.value)} required />
                </div>
                <div>
                  <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">Phone</label>
                  <input className="field w-full" value={form.phone} onChange={(e) => set('phone', e.target.value)} />
                </div>
                <div>
                  <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">Bac type</label>
                  <input className="field w-full" value={form.bacType} onChange={(e) => set('bacType', e.target.value)} placeholder="e.g. Sciences" />
                </div>
                <div>
                  <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">Bac year</label>
                  <input type="number" className="field w-full" value={form.bacYear} onChange={(e) => set('bacYear', e.target.value)} placeholder="e.g. 2025" />
                </div>
                <div className="sm:col-span-2">
                  <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">Previous institution</label>
                  <input className="field w-full" value={form.previousInstitution} onChange={(e) => set('previousInstitution', e.target.value)} />
                </div>
              </div>

              {error && <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-300">{error}</p>}

              <button type="submit" className="btn-primary w-full justify-center" disabled={submitting}>
                {submitting ? <Loader2 size={16} className="mr-1.5 animate-spin" /> : <Send size={16} className="mr-1.5" />}
                {submitting ? 'Submitting…' : 'Submit pre-enrollment'}
              </button>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}

import { useState, FormEvent } from 'react';
import { Loader2, Send, CheckCircle2, Mail, MapPin, Phone } from 'lucide-react';
import { apiSubmitContact, ContactInquiryInput } from '../../api';
import { MarketingLayout } from '../../components/MarketingLayout';
import { Seo } from '../../components/Seo';

/** PUBLIC /contact — the marketing contact form (submits to POST /contact, no auth). */
export function ContactPage() {
  const [form, setForm] = useState<ContactInquiryInput>({ name: '', email: '', phone: '', subject: '', message: '' });
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  const set = <K extends keyof ContactInquiryInput>(k: K, v: ContactInquiryInput[K]) => setForm((f) => ({ ...f, [k]: v }));

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    try {
      await apiSubmitContact({
        name: form.name.trim(),
        email: form.email.trim(),
        phone: form.phone?.trim() || undefined,
        subject: form.subject?.trim() || undefined,
        message: form.message.trim(),
      });
      setDone(true);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <MarketingLayout>
      <Seo title="Contact" description="Get in touch — we'd love to hear from you." url="/contact" />

      <div className="mx-auto grid max-w-6xl gap-10 px-4 py-16 md:grid-cols-2">
        <div>
          <h1 className="text-3xl font-bold tracking-tight sm:text-4xl">Get in touch</h1>
          <p className="mt-3 text-surface-500">Have a question about admissions, programs, or anything else? Send us a message and our team will get back to you.</p>
          <div className="mt-8 space-y-5">
            <ContactLine icon={<Mail size={18} />} label="Email" value="hello@eduscola.com" />
            <ContactLine icon={<Phone size={18} />} label="Phone" value="+1 (555) 012-3456" />
            <ContactLine icon={<MapPin size={18} />} label="Address" value="123 Campus Drive, Education City" />
          </div>
        </div>

        <div className="card">
          {done ? (
            <div className="flex flex-col items-center gap-3 py-14 text-center">
              <div className="grid h-14 w-14 place-items-center rounded-full bg-emerald-50 text-emerald-600 dark:bg-emerald-500/10">
                <CheckCircle2 size={30} />
              </div>
              <h2 className="text-2xl font-bold tracking-tight">Message sent 🎉</h2>
              <p className="max-w-md text-surface-500">Thank you, {form.name}. We've received your message and will reply to {form.email} soon.</p>
              <button className="btn-primary mt-2" onClick={() => { setDone(false); setForm({ name: '', email: '', phone: '', subject: '', message: '' }); }}>
                Send another message
              </button>
            </div>
          ) : (
            <form onSubmit={onSubmit} className="space-y-4">
              <div className="grid gap-4 sm:grid-cols-2">
                <div>
                  <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">Name</label>
                  <input className="field" value={form.name} onChange={(e) => set('name', e.target.value)} required />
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
                  <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">Subject <span className="text-surface-400">(optional)</span></label>
                  <input className="field" value={form.subject ?? ''} onChange={(e) => set('subject', e.target.value)} />
                </div>
              </div>
              <div>
                <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">Message</label>
                <textarea className="field min-h-[120px]" value={form.message} onChange={(e) => set('message', e.target.value)} required />
              </div>
              {error && <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-300">{error}</p>}
              <button type="submit" className="btn-primary w-full justify-center" disabled={submitting}>
                {submitting ? <Loader2 size={16} className="mr-1.5 animate-spin" /> : <Send size={16} className="mr-1.5" />}
                {submitting ? 'Sending…' : 'Send message'}
              </button>
            </form>
          )}
        </div>
      </div>
    </MarketingLayout>
  );
}

function ContactLine({ icon, label, value }: { icon: React.ReactNode; label: string; value: string }) {
  return (
    <div className="flex items-center gap-3">
      <div className="grid h-10 w-10 place-items-center rounded-lg bg-brand-50 text-brand-600 dark:bg-brand-500/10 dark:text-brand-300">{icon}</div>
      <div>
        <div className="text-xs font-medium uppercase tracking-wide text-surface-400">{label}</div>
        <div className="text-sm font-medium">{value}</div>
      </div>
    </div>
  );
}

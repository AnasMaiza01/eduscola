import { useState, FormEvent } from 'react';
import { Loader2, Send, CheckCircle2, Mail, MapPin } from 'lucide-react';
import { apiSubmitContact, ContactInquiryInput } from '../api';

/** The one place the public contact address lives. */
export const CONTACT_EMAIL = 'contact@neivos-education.fr';
/** EduScola is a Tunisian product. No street address is published — and no phone. */
export const CONTACT_LOCATION = 'Tunisia';

/**
 * The public contact block (intro + details + form), shared by the one-page
 * marketing site (#contact) and the standalone /contact route so the two can
 * never drift apart. Submits to POST /contact — no auth.
 *
 * Copy is deliberately ENGLISH: autotranslate.ts treats the DOM as English and
 * restores it verbatim when switching back from French, so French literals here
 * would make English unreachable. French comes from the default language.
 */
export function ContactSection({ heading = 'h2' }: { heading?: 'h1' | 'h2' }) {
  const [form, setForm] = useState<ContactInquiryInput>({ name: '', email: '', phone: '', subject: '', message: '' });
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  const set = <K extends keyof ContactInquiryInput>(k: K, v: ContactInquiryInput[K]) =>
    setForm((f) => ({ ...f, [k]: v }));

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

  const Heading = heading;

  return (
    <div className="mx-auto grid max-w-6xl gap-10 px-4 md:grid-cols-2">
      <div>
        <Heading className="text-3xl font-bold tracking-tight sm:text-4xl">Get in touch</Heading>
        <p className="mt-3 text-surface-500 dark:text-surface-400">
          A question about admissions, programs, pricing, or a demo? Send us a message and our team in Tunisia will get
          back to you.
        </p>
        <div className="mt-8 space-y-5">
          <ContactLine
            icon={<Mail size={18} />}
            label="Email"
            value={CONTACT_EMAIL}
            href={`mailto:${CONTACT_EMAIL}`}
          />
          <ContactLine icon={<MapPin size={18} />} label="Based in" value={CONTACT_LOCATION} />
        </div>
      </div>

      <div className="card">
        {done ? (
          <div className="flex flex-col items-center gap-3 py-14 text-center">
            <div className="grid h-14 w-14 place-items-center rounded-full bg-emerald-50 text-emerald-600 dark:bg-emerald-500/10">
              <CheckCircle2 size={30} />
            </div>
            <h3 className="text-2xl font-bold tracking-tight">Message sent</h3>
            <p className="max-w-md text-surface-500 dark:text-surface-400">
              Thank you, {form.name}. We have received your message and will reply to {form.email} soon.
            </p>
            <button
              className="btn-primary mt-2"
              onClick={() => {
                setDone(false);
                setForm({ name: '', email: '', phone: '', subject: '', message: '' });
              }}
            >
              Send another message
            </button>
          </div>
        ) : (
          <form onSubmit={onSubmit} className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Name">
                <input className="field" value={form.name} onChange={(e) => set('name', e.target.value)} required />
              </Field>
              <Field label="Email">
                <input
                  className="field"
                  type="email"
                  value={form.email}
                  onChange={(e) => set('email', e.target.value)}
                  required
                />
              </Field>
              <Field label="Organization" optional>
                <input className="field" value={form.subject ?? ''} onChange={(e) => set('subject', e.target.value)} />
              </Field>
              <Field label="Role" optional>
                <input className="field" value={form.phone ?? ''} onChange={(e) => set('phone', e.target.value)} />
              </Field>
            </div>
            <Field label="Message">
              <textarea
                className="field min-h-[120px]"
                value={form.message}
                onChange={(e) => set('message', e.target.value)}
                required
              />
            </Field>
            {error && (
              <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-300">
                {error}
              </p>
            )}
            <button type="submit" className="btn-primary w-full justify-center" disabled={submitting}>
              {submitting ? <Loader2 size={16} className="mr-1.5 animate-spin" /> : <Send size={16} className="mr-1.5" />}
              {submitting ? 'Sending…' : 'Send message'}
            </button>
          </form>
        )}
      </div>
    </div>
  );
}

function Field({ label, optional, children }: { label: string; optional?: boolean; children: React.ReactNode }) {
  return (
    <div>
      <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">
        {label} {optional && <span className="text-surface-400">(optional)</span>}
      </label>
      {children}
    </div>
  );
}

function ContactLine({
  icon,
  label,
  value,
  href,
}: {
  icon: React.ReactNode;
  label: string;
  value: string;
  href?: string;
}) {
  const body = (
    <div>
      <div className="text-xs font-medium uppercase tracking-wide text-surface-400">{label}</div>
      <div className="text-sm font-medium">{value}</div>
    </div>
  );
  return (
    <div className="flex items-center gap-3">
      <div className="grid h-10 w-10 place-items-center rounded-lg bg-brand-50 text-brand-600 dark:bg-brand-500/10 dark:text-brand-300">
        {icon}
      </div>
      {href ? (
        <a href={href} className="hover:text-brand-600 dark:hover:text-brand-400">
          {body}
        </a>
      ) : (
        body
      )}
    </div>
  );
}

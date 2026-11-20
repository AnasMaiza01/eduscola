import { useEffect, useMemo, useState, FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { Loader2, Send, CheckCircle2, Mail, MapPin, CalendarClock } from 'lucide-react';
import { apiSubmitLead, LeadInput } from '../api';
import { readUtm, currentPagePath } from '../utm';
import { useAntiSpam, HoneypotField, TurnstileWidget } from './FormProtection';
import { formTracker } from '../analytics';
import { msg, useI18n, type TranslationKey } from '../i18n';

/** The one place the public contact address lives. */
export const CONTACT_EMAIL = 'contact@eduscola.net';
/** EduScola is a Tunisian product. No street address is published — and no phone. */
export const CONTACT_LOCATION: TranslationKey = msg('Tunisia');

/**
 * The public contact block (intro + details + form), shared by the one-page
 * marketing site (#contact) and the standalone /contact route so the two can
 * never drift apart.
 *
 * Submits to POST /leads — the PLATFORM's lead pipeline — not POST /contact.
 * /contact routes to the per-tenant contact plugin and needs a tenant to file
 * the inquiry under; served from the apex there is none, so it answered 400 and
 * every enquiry this form ever collected was thrown away. See
 * packages/contracts/src/lead.ts.
 *
 * The field mapping was ALSO wrong: "Organization" was stored in `subject` and
 * "Role" in `phone`, so the inbox showed a job title where a phone number
 * belonged. Both are now their own fields, and a real phone number can be given.
 *
 * Copy goes through `t()` (namespace `marketing`); what the visitor typed and
 * the server's error message are shown as they are.
 */
export function ContactSection({ heading = 'h2' }: { heading?: 'h1' | 'h2' }) {
  const { t } = useI18n();
  const [form, setForm] = useState({
    name: '',
    email: '',
    phone: '',
    organization: '',
    jobTitle: '',
    message: '',
  });
  const [consent, setConsent] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const antiSpam = useAntiSpam();

  // §16 «Envoi d'un formulaire» + «Abandon d'un formulaire». Created once per
  // mount and disposed on unmount, which is also when an in-SPA navigation away
  // from a half-filled form counts as an abandonment.
  const tracker = useMemo(() => formTracker('contact'), []);
  useEffect(() => tracker.dispose, [tracker]);

  const set = (k: keyof typeof form, v: string) => {
    tracker.onEngage();
    setForm((f) => ({ ...f, [k]: v }));
  };

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    try {
      const payload: LeadInput = {
        kind: 'contact',
        name: form.name.trim(),
        email: form.email.trim(),
        phone: form.phone.trim() || undefined,
        organization: form.organization.trim() || undefined,
        jobTitle: form.jobTitle.trim() || undefined,
        message: form.message.trim(),
        utm: readUtm(),
        pageUrl: currentPagePath(),
        // `true` or omitted — never `false`. The checkbox is required, so this
        // is always `true` here; the guard keeps a `false` off the wire anyway.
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

  const Heading = heading;

  return (
    <div className="mx-auto grid max-w-6xl gap-10 px-4 md:grid-cols-2">
      <div>
        <Heading className="text-3xl font-bold tracking-tight sm:text-4xl">{t('Get in touch')}</Heading>
        <p className="mt-3 text-surface-500 dark:text-surface-400">
          {t('A question about the modules, deployment, migration or pricing? Send us a message and our team in Tunisia will get back to you.')}
        </p>
        <div className="mt-8 space-y-5">
          <ContactLine
            icon={<Mail size={18} />}
            label={t('Email')}
            value={CONTACT_EMAIL}
            href={`mailto:${CONTACT_EMAIL}`}
          />
          <ContactLine icon={<MapPin size={18} />} label={t('Based in')} value={t(CONTACT_LOCATION)} />
        </div>
        <div className="mt-8 rounded-xl border border-surface-200 bg-surface-50 p-5 dark:border-surface-800 dark:bg-surface-900/50">
          <div className="flex items-center gap-2 text-sm font-semibold">
            <CalendarClock size={16} className="text-brand-600" />
            {t('Looking for a demonstration?')}
          </div>
          <p className="mt-1.5 text-sm text-surface-500 dark:text-surface-400">
            {t('Tell us about your institution and we will prepare a session around the modules you actually need.')}
          </p>
          <Link to="/demo" className="btn-primary mt-4">
            {t('Request a demonstration')}
          </Link>
        </div>
      </div>

      <div className="card">
        {done ? (
          <div className="flex flex-col items-center gap-3 py-14 text-center">
            <div className="grid h-14 w-14 place-items-center rounded-full bg-emerald-50 text-emerald-600 dark:bg-emerald-500/10">
              <CheckCircle2 size={30} />
            </div>
            <h3 className="text-2xl font-bold tracking-tight">{t('Message sent')}</h3>
            <p className="max-w-md text-surface-500 dark:text-surface-400">
              {t('Thank you, {name}. We have received your message and sent a confirmation to {email}.', {
                name: form.name,
                email: form.email,
              })}
            </p>
            <button
              className="btn-primary mt-2"
              onClick={() => {
                setDone(false);
                setForm({ name: '', email: '', phone: '', organization: '', jobTitle: '', message: '' });
                setConsent(false);
              }}
            >
              {t('Send another message')}
            </button>
          </div>
        ) : (
          <form onSubmit={onSubmit} className="relative space-y-4">
            <HoneypotField {...antiSpam.honeypot} />
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label={t('Name')}>
                <input className="field" value={form.name} onChange={(e) => set('name', e.target.value)} required />
              </Field>
              <Field label={t('Email')}>
                <input
                  className="field"
                  type="email"
                  value={form.email}
                  onChange={(e) => set('email', e.target.value)}
                  required
                />
              </Field>
              <Field label={t('Organization')} optional>
                <input
                  className="field"
                  value={form.organization}
                  onChange={(e) => set('organization', e.target.value)}
                />
              </Field>
              <Field label={t('Role')} optional>
                <input className="field" value={form.jobTitle} onChange={(e) => set('jobTitle', e.target.value)} />
              </Field>
              <Field label={t('Phone')} optional>
                <input className="field" type="tel" value={form.phone} onChange={(e) => set('phone', e.target.value)} />
              </Field>
            </div>
            <Field label={t('Message')}>
              <textarea
                className="field min-h-[120px]"
                value={form.message}
                onChange={(e) => set('message', e.target.value)}
                required
              />
            </Field>
            <ConsentCheckbox checked={consent} onChange={setConsent} />
            <TurnstileWidget onToken={antiSpam.onToken} />
            {error && (
              <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-300">
                {error}
              </p>
            )}
            <button type="submit" className="btn-primary w-full justify-center" disabled={submitting}>
              {submitting ? <Loader2 size={16} className="me-1.5 animate-spin" /> : <Send size={16} className="me-1.5" />}
              {submitting ? t('Sending…') : t('Send message')}
            </button>
          </form>
        )}
      </div>
    </div>
  );
}

/**
 * The privacy-notice tick. REQUIRED in the browser: the visitor cannot send the
 * contact or demo form without ticking it (native `required`, so the submit is
 * blocked before `onSubmit` runs). The server contract stays
 * `consent: literal(true).optional()` — other callers post the minimal payload —
 * and only an explicit acceptance is ever recorded, with a SERVER-side
 * timestamp, never the browser's clock.
 */
export function ConsentCheckbox({ checked, onChange }: { checked: boolean; onChange: (v: boolean) => void }) {
  const { rich } = useI18n();
  return (
    <label className="flex items-start gap-2.5 text-sm text-surface-500 dark:text-surface-400">
      <input
        type="checkbox"
        className="mt-0.5 h-4 w-4 rounded border-surface-300 text-brand-600"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
        required
      />
      <span>
        {rich('I agree that my details may be used to answer my request, as described in the <link>privacy policy</link>.', {
          link: (c) => (
            <Link to="/confidentialite" className="text-brand-600 underline hover:text-brand-700">
              {c}
            </Link>
          ),
        })}
      </span>
    </label>
  );
}

export function Field({ label, optional, children }: { label: string; optional?: boolean; children: React.ReactNode }) {
  const { t } = useI18n();
  return (
    // The label WRAPS its control, which is what names the field for a screen
    // reader: the two used to be siblings, and every input here was anonymous.
    <label className="block">
      <span className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">
        {label} {optional && <span className="font-normal text-surface-500 dark:text-surface-400">{t('(optional)')}</span>}
      </span>
      {children}
    </label>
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
      <div className="text-xs font-medium uppercase tracking-wide text-surface-500 dark:text-surface-400">{label}</div>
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

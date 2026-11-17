import { useState, FormEvent } from 'react';
import { Check, Copy, Eye, EyeOff, KeyRound, Loader2, RefreshCw, UserPlus, X } from 'lucide-react';
import { Overlay } from './ui/Modal';
import { apiCreateStudent, Program } from '../api';
import { generatePassword } from '../utils/generatePassword';
import { msg, useI18n, type TranslationKey } from '../i18n';
import { nationalityOptions, nationalityWithFlag } from '../utils/nationalities';

/**
 * "Ajouter un étudiant" (feedback #404): the whole enrolment record in one
 * dialog, and a login whose password is GENERATED — the admin never types one.
 *
 * Fields are the ones the students plugin's `create` actually binds (see
 * plugins/students/src/index.ts). Two are deliberately absent:
 *  - the CLASS: membership has one write path (classes.setStudentClass), and
 *    `create` does not bind class_id — assign it from "Affectation aux classes"
 *    or the student record afterwards;
 *  - fees (total_due/total_paid): derived by Finances, never typed in;
 *  - arrival_date: a legacy Audexy-import column that nothing reads (1 of
 *    iteam_university's 2 036 students carries one) — feedback #406 asked what
 *    it was for, and on a creation form the honest answer was "nothing". It
 *    still shows on the student record where a value exists;
 *  - previous_program / previous_level: removed from "Prior education" on
 *    request (feedback #407); no iteam student carries either, and the school
 *    and baccalaureate fields already say where the student comes from.
 *
 * The login goes through the SAME call as the record (`credentials.sendEmail`
 * with the generated password): the gateway creates the Student account,
 * Argon2-hashes the password gateway-side and emails the welcome message. It
 * is Admin-only server-side, so a Manager sees the record form without it.
 */

type Kind = 'text' | 'date' | 'number' | 'email';
interface FieldDef {
  key: string;
  label: TranslationKey;
  kind?: Kind;
  required?: boolean;
  full?: boolean;
  /** Renders a <select> of these instead of a free-text input ('nationalities': the nationality list). */
  options?: { value: string; label: TranslationKey }[] | 'nationalities';
}

const GENDERS = [
  { value: 'M', label: msg('Male') },
  { value: 'F', label: msg('Female') },
];

/**
 * Language proficiency as a choice (feedback #408), on the Common European
 * Framework scale every school and embassy already uses. The column is free
 * TEXT and no record carried a value, so the stored value is simply the level
 * code — readable as-is on the student record and in the export.
 */
export const LANGUAGE_LEVELS = [
  { value: 'A1', label: msg('A1 — Beginner') },
  { value: 'A2', label: msg('A2 — Elementary') },
  { value: 'B1', label: msg('B1 — Intermediate') },
  { value: 'B2', label: msg('B2 — Upper intermediate') },
  { value: 'C1', label: msg('C1 — Advanced') },
  { value: 'C2', label: msg('C2 — Proficient') },
  { value: 'Native', label: msg('Native French speaker') },
];

const SECTIONS: { title: TranslationKey; fields: FieldDef[] }[] = [
  {
    title: msg('Identity'),
    fields: [
      { key: 'first_name', label: msg('First name'), required: true },
      { key: 'last_name', label: msg('Last name'), required: true },
      { key: 'gender', label: msg('Gender'), options: GENDERS },
      { key: 'nationality', label: msg('Nationality'), options: 'nationalities' },
      { key: 'date_of_birth', label: msg('Date of birth'), kind: 'date' },
      { key: 'place_of_birth', label: msg('Place of birth') },
      { key: 'cin', label: msg('CIN') },
      { key: 'passport', label: msg('Passport') },
    ],
  },
  {
    title: msg('Contact'),
    fields: [
      { key: 'email', label: msg('Email'), kind: 'email', required: true },
      { key: 'email_pro', label: msg('Professional email'), kind: 'email' },
      { key: 'phone1', label: msg('Phone') },
      { key: 'phone2', label: msg('Phone (alternate)') },
      { key: 'address', label: msg('Address'), full: true },
    ],
  },
  {
    title: msg('record::Enrolment'),
    fields: [
      { key: 'pre_registration_date', label: msg('Pre-registration date'), kind: 'date' },
    ],
  },
  {
    title: msg('Family'),
    fields: [
      { key: 'father_name', label: msg("Father's name") },
      { key: 'mother_name', label: msg("Mother's name") },
      { key: 'parent_phone', label: msg('Parent phone') },
      { key: 'parent_email', label: msg('Parent email'), kind: 'email' },
    ],
  },
  {
    title: msg('Prior education'),
    fields: [
      { key: 'bac_type', label: msg('Baccalaureate type') },
      { key: 'bac_year', label: msg('Baccalaureate year'), kind: 'number' },
      { key: 'bac_mention', label: msg('Mention') },
      { key: 'previous_school', label: msg('Previous institution') },
      { key: 'previous_diploma', label: msg('Diploma obtained') },
      { key: 'previous_diploma_year', label: msg('Year obtained'), kind: 'number' },
    ],
  },
  {
    title: msg('International student'),
    fields: [
      { key: 'visa_type', label: msg('Visa type') },
      { key: 'visa_expiry', label: msg('Visa expiry'), kind: 'date' },
      { key: 'equivalence_assessment', label: msg('Equivalence assessment') },
      { key: 'language_proficiency', label: msg('French language proficiency'), options: LANGUAGE_LEVELS },
    ],
  },
];

/**
 * A PRE-registration is an application, not an enrolment (feedback #412: the
 * full record "looks like adding a new student"). These are exactly the fields
 * of the public /pre-enroll form (PreEnrollPage → the students plugin's
 * `preEnroll`), so a pre-registration taken at the counter holds the same
 * information as one sent online. Everything else is completed at
 * "Complete registration".
 */
const PRE_SECTIONS: { title: TranslationKey; fields: FieldDef[] }[] = [
  {
    title: msg('Candidate'),
    fields: [
      { key: 'first_name', label: msg('First name'), required: true },
      { key: 'last_name', label: msg('Last name'), required: true },
      { key: 'gender', label: msg('Gender'), options: GENDERS },
      { key: 'date_of_birth', label: msg('Date of birth'), kind: 'date' },
      { key: 'place_of_birth', label: msg('Place of birth') },
      { key: 'cin', label: msg('CIN') },
    ],
  },
  {
    title: msg('Contact'),
    fields: [
      { key: 'email', label: msg('Email'), kind: 'email', required: true },
      { key: 'phone1', label: msg('Phone') },
    ],
  },
  {
    title: msg('Prior education'),
    fields: [
      { key: 'bac_type', label: msg('Baccalaureate type') },
      { key: 'bac_year', label: msg('Baccalaureate year'), kind: 'number' },
      { key: 'previous_school', label: msg('Previous institution'), full: true },
    ],
  },
  { title: msg('Desired programme'), fields: [] },
];

export function AddStudentModal({
  programs,
  academicYearId,
  canCreateLogin,
  preEnrollment = false,
  onClose,
  onCreated,
}: {
  programs: Program[];
  academicYearId?: string;
  /** Admin only — the gateway refuses a login from anyone else. */
  canCreateLogin: boolean;
  /**
   * Record a PRE-registration (feedback #411): the row is saved with
   * status `pre_enrolled` and NO login. The login is created by the existing
   * "Complete registration" step, which is where a pre-registration becomes a
   * student.
   */
  preEnrollment?: boolean;
  onClose: () => void;
  onCreated: () => void;
}) {
  const { t, rich } = useI18n();
  const [form, setForm] = useState<Record<string, string>>({});
  const [programId, setProgramId] = useState('');
  const [createLogin, setCreateLogin] = useState(canCreateLogin && !preEnrollment);
  const [password, setPassword] = useState(() => generatePassword());
  const [copied, setCopied] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // After a successful create: what happened to the login, and the password to
  // hand over (shown once, here — it is never retrievable afterwards).
  const [done, setDone] = useState<{ name: string; email: string; login: { created: boolean; emailed: boolean; linked?: boolean } | null } | null>(null);

  const sections = preEnrollment ? PRE_SECTIONS : SECTIONS;
  const set = (key: string, value: string) => setForm((f) => ({ ...f, [key]: value }));

  function regenerate() {
    setPassword(generatePassword());
    setCopied(false);
  }

  async function copy() {
    try {
      await navigator.clipboard.writeText(password);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  }

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      const first = (form.first_name ?? '').trim();
      const last = (form.last_name ?? '').trim();
      const fields: Record<string, unknown> = {};
      for (const section of sections) {
        for (const f of section.fields) {
          const v = (form[f.key] ?? '').trim();
          if (!v) continue;
          fields[f.key] = f.kind === 'number' ? Number(v) : v;
        }
      }
      const name = `${first} ${last}`.trim();
      const email = String(fields.email ?? '');
      const res = await apiCreateStudent(
        {
          ...fields,
          name,
          email,
          ...(programId ? { programId } : {}),
          ...(academicYearId ? { academicYearId } : {}),
          ...(preEnrollment ? { status: 'pre_enrolled' } : {}),
        },
        createLogin ? { sendEmail: true, password } : undefined,
      );
      setDone({ name, email, login: createLogin ? res.credentials ?? { created: false, emailed: false } : null });
      onCreated();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <Overlay onClose={onClose}>
      <div className={`w-full ${preEnrollment ? 'max-w-2xl' : 'max-w-3xl'} rounded-xl bg-white shadow-xl dark:bg-surface-900`} onClick={(e) => e.stopPropagation()}>
        <div className="sticky top-0 z-10 flex items-center justify-between border-b border-surface-200 bg-white px-6 py-4 dark:border-surface-800 dark:bg-surface-900">
          <h2 className="flex items-center gap-2 text-lg font-semibold">
            <UserPlus size={18} className="text-brand-600" /> {preEnrollment ? t('New pre-registration') : t('Add Student')}
          </h2>
          <button type="button" className="btn-icon" onClick={onClose} aria-label={t('Close')}>
            <X size={18} />
          </button>
        </div>

        {done ? (
          <div className="space-y-4 p-6">
            <p className="rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-800 dark:bg-emerald-500/10 dark:text-emerald-300">
              {preEnrollment
                ? rich('{name} — {email}: the pre-registration was recorded. When the file is accepted, use {button} in the list.', {
                    name: done.name,
                    email: done.email,
                    button: <strong>{t('Complete registration')}</strong>,
                  })
                : t('{name} — {email}: the student record was created.', { name: done.name, email: done.email })}
            </p>
            {done.login && (
              done.login.linked ? (
                <p className="rounded-lg border border-surface-200 p-4 text-sm dark:border-surface-700">
                  {t('This email already has an account at another school. The student now has access here and signs in with their existing password.')}
                </p>
              ) : done.login.created || done.login.emailed ? (
                <div className="rounded-lg border border-surface-200 p-4 text-sm dark:border-surface-700">
                  <p className="font-medium">{t("The student's login is ready.")}</p>
                  <p className="mt-1 text-surface-500">
                    {done.login.emailed
                      ? t('The sign-in details were emailed to the student.')
                      : t('The email could not be sent — give the student this password yourself.')}
                  </p>
                  <div className="mt-3 flex items-center gap-2">
                    <MaskedPassword value={password} />
                    <button type="button" className="btn-secondary" onClick={copy}>
                      {copied ? <Check size={16} /> : <Copy size={16} />} {copied ? t('Copied') : t('Copy')}
                    </button>
                  </div>
                  <p className="mt-2 text-xs text-surface-500">{t("This password is shown only now. It can be reset later from the key icon on the student's row.")}</p>
                </div>
              ) : (
                <p className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800 dark:bg-amber-500/10 dark:text-amber-300">
                  {t("The record exists, but the login could not be created. Use the key icon on the student's row to set it.")}
                </p>
              )
            )}
            <div className="flex justify-end">
              <button type="button" className="btn-primary" onClick={onClose}>{t('Close')}</button>
            </div>
          </div>
        ) : (
          <form onSubmit={onSubmit} className="space-y-6 p-6">
            {preEnrollment && (
              <p className="rounded-lg bg-brand-50 px-4 py-3 text-sm text-brand-800 dark:bg-brand-500/10 dark:text-brand-200">
                {/* The step is named with the SAME catalogue label as the list's
                    button, so the sentence and the button can never disagree. */}
                {rich('An application, not an enrolment: record what the candidate gives you. The full student record, the class and the login come later, with the button {button}.', {
                  button: <strong>{t('Complete registration')}</strong>,
                })}
              </p>
            )}
            {sections.map((section) => (
              <fieldset key={section.title}>
                <legend className="mb-3 text-xs font-semibold uppercase tracking-wide text-surface-500">{t(section.title)}</legend>
                <div className="grid gap-4 sm:grid-cols-2">
                  {section.fields.map((f) => (
                    <div key={f.key} className={f.full ? 'sm:col-span-2' : undefined}>
                      <label className="label">
                        {t(f.label)} {f.required && <span className="text-red-500">*</span>}
                      </label>
                      {f.options ? (
                        <select className="field" value={form[f.key] ?? ''} onChange={(e) => set(f.key, e.target.value)}>
                          <option value="">—</option>
                          {f.options === 'nationalities'
                            ? nationalityOptions().map((o) => (<option key={o.value} value={o.value}>{nationalityWithFlag(o.value)}</option>))
                            : f.options.map((o) => (<option key={o.value} value={o.value}>{t(o.label)}</option>))}
                        </select>
                      ) : (
                        <input
                          className="field"
                          type={f.kind === 'date' ? 'date' : f.kind === 'number' ? 'number' : f.kind === 'email' ? 'email' : 'text'}
                          value={form[f.key] ?? ''}
                          onChange={(e) => set(f.key, e.target.value)}
                          required={f.required}
                        />
                      )}
                    </div>
                  ))}
                  {(section.title === 'record::Enrolment' || section.title === 'Desired programme') && (
                    <div className="sm:col-span-2">
                      <label className="label">{t('Program')}</label>
                      <select className="field" value={programId} onChange={(e) => setProgramId(e.target.value)}>
                        <option value="">{t('None')}</option>
                        {programs.map((p) => (<option key={p.id} value={p.id}>{p.code} — {p.name}</option>))}
                      </select>
                      {!preEnrollment && (
                        <p className="mt-1 text-xs text-surface-500">{t('The class is assigned afterwards, from “Class assignment” or the student’s record.')}</p>
                      )}
                    </div>
                  )}
                </div>
              </fieldset>
            ))}

            {/* No login for a pre-registration — the intro above says when it comes. */}
            {preEnrollment ? null : (
            <fieldset className="rounded-lg border border-surface-200 p-4 dark:border-surface-700">
              <legend className="px-1 text-xs font-semibold uppercase tracking-wide text-surface-500">{t('Student login')}</legend>
              {canCreateLogin ? (
                <>
                  <label className="flex items-center gap-2 text-sm">
                    <input type="checkbox" className="h-4 w-4 rounded border-surface-300 accent-brand-600" checked={createLogin} onChange={(e) => setCreateLogin(e.target.checked)} />
                    {t("Create the student's login and email it to them")}
                  </label>
                  {createLogin && (
                    <div className="mt-3">
                      <p className="mb-1.5 flex items-center gap-1.5 text-sm font-medium text-surface-700 dark:text-surface-300">
                        <KeyRound size={14} /> {t('Generated password')}
                      </p>
                      <div className="flex flex-wrap items-center gap-2">
                        <MaskedPassword value={password} />
                        <button type="button" className="btn-secondary" onClick={regenerate} title={t('Generate another')}>
                          <RefreshCw size={16} /> {t('New')}
                        </button>
                        <button type="button" className="btn-secondary" onClick={copy}>
                          {copied ? <Check size={16} /> : <Copy size={16} />} {copied ? t('Copied') : t('Copy')}
                        </button>
                      </div>
                      <p className="mt-1.5 text-xs text-surface-500">{t('Generated automatically — nothing to type. The student is asked to change it after signing in.')}</p>
                    </div>
                  )}
                </>
              ) : (
                <p className="text-sm text-surface-500">{t("Only an Admin can create a login. The record is saved now; an Admin can add the login later from the key icon on the student's row.")}</p>
              )}
            </fieldset>
            )}

            {error && <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-300">{error}</p>}

            <div className="flex justify-end gap-2 border-t border-surface-200 pt-4 dark:border-surface-800">
              <button type="button" className="rounded-lg px-4 py-2.5 text-sm font-semibold text-surface-600 hover:bg-surface-100 dark:hover:bg-surface-800" onClick={onClose}>
                {t('Cancel')}
              </button>
              <button type="submit" className="btn-primary" disabled={saving}>
                {saving ? <Loader2 size={16} className="animate-spin" /> : null} {saving ? t('Saving…') : preEnrollment ? t('Save the pre-registration') : t('Save student')}
              </button>
            </div>
          </form>
        )}
      </div>
    </Overlay>
  );
}

/**
 * The generated password, masked except its first characters (feedback #405)
 * so it is not readable over the admin's shoulder. The eye reveals it; Copy
 * (beside it) always copies the real value. No `select-all`: selecting the
 * masked text would copy the dots, not the password.
 */
const VISIBLE_PREFIX = 3;

function MaskedPassword({ value }: { value: string }) {
  const { t } = useI18n();
  const [reveal, setReveal] = useState(false);
  const shown = reveal ? value : value.slice(0, VISIBLE_PREFIX) + '•'.repeat(Math.max(0, value.length - VISIBLE_PREFIX));
  return (
    <div className="flex min-w-0 flex-1 items-center rounded-lg bg-surface-100 dark:bg-surface-800">
      <code className="min-w-0 flex-1 truncate px-3 py-2 font-mono text-sm" translate="no">
        {shown}
      </code>
      <button
        type="button"
        className="btn-icon mr-1 shrink-0"
        onClick={() => setReveal((r) => !r)}
        aria-label={reveal ? t('Hide the password') : t('Show the password')}
        title={reveal ? t('Hide the password') : t('Show the password')}
      >
        {reveal ? <EyeOff size={16} /> : <Eye size={16} />}
      </button>
    </div>
  );
}

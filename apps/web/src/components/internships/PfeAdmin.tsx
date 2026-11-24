import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowLeft, Loader2, Mail, Phone, Search, Trash2 } from 'lucide-react';
import {
  apiCompanySupervisors,
  apiCreateInternshipDocType,
  apiDeleteInternshipDocType,
  apiDecideSupervision,
  apiInternshipDocTypes,
  apiInternshipSettings,
  apiListInternships,
  apiListSupervisionRequests,
  apiProvisionCompanySupervisors,
  apiSetTeacherQuota,
  apiSupervisionCapacity,
  apiUpdateInternshipDocType,
  apiUpdateInternshipSettings,
  CompanySupervisorLine,
  Internship,
  InternshipDocType,
  InternshipPfeSettings,
  SupervisionRequest,
  TeacherCapacity,
  type PfeProgressFormula,
} from '../../api';
import { Badge } from '../ui/Badge';
import { ConfirmModal } from '../ui/Modal';
import { Pager, usePaged } from '../ui/Pager';
import { EmptyState, ErrorState, LoadingState } from '../ui/States';
import { useToast } from '../../toast';
import { useI18n } from '../../i18n';
import { matchesSearch, searchWords } from '../../utils/searchMatch';
import { documentKindText, explainInternshipError, STATUS_TONE, statusText } from './labels';
import { spacePath } from './spaces';
import { ImpersonateButton } from '../ImpersonateButton';
import { ReasonModal } from './PfePanel';

/**
 * Staff: the supervision requests waiting for a decision (both flows) and every
 * teacher's load against their quota. Validation is where the quota is enforced —
 * server-side, transactionally; a full teacher answers "no place left".
 */
export function SupervisionDesk({ isAdmin }: { isAdmin: boolean }) {
  const { t, formatDate } = useI18n();
  const toast = useToast();
  const [requests, setRequests] = useState<SupervisionRequest[] | null>(null);
  const [teachers, setTeachers] = useState<TeacherCapacity[]>([]);
  const [rejecting, setRejecting] = useState<SupervisionRequest | null>(null);
  // Both lists grow with the school (every teacher has a quota row): paged, 20 a page (feedback #506).
  // One search over the whole desk (feedback #521): requests, teachers and professional supervisors.
  const [q, setQ] = useState('');
  const words = searchWords(q);
  const shownRequests = (requests ?? []).filter((r) => matchesSearch(`${r.studentName ?? ''} ${r.teacherName ?? ''}`, words));
  const shownTeachers = teachers.filter((x) => matchesSearch(x.teacherName ?? String(x.teacherId), words));
  const requestsPaged = usePaged(shownRequests);
  const teachersPaged = usePaged(shownTeachers);

  const load = useCallback(async () => {
    try {
      setRequests(await apiListSupervisionRequests({ status: 'pending' }));
      setTeachers(await apiSupervisionCapacity());
    } catch (e) {
      toast(explainInternshipError(t, (e as Error).message), 'error');
      setRequests([]);
    }
  }, [t, toast]);
  useEffect(() => { void load(); }, [load]);

  const decide = async (r: SupervisionRequest, decision: 'validated' | 'rejected', reason?: string) => {
    try {
      await apiDecideSupervision(r.id, decision, reason);
      toast(decision === 'validated' ? t('Supervision validated') : t('Supervision refused'), 'success');
    } catch (e) {
      toast(explainInternshipError(t, (e as Error).message), 'error');
    }
    await load();
  };

  if (requests === null) return <LoadingState />;
  return (
    <div className="flex flex-col gap-6">
      <label className="relative block sm:max-w-sm">
        <span className="sr-only">{t('Search')}</span>
        <Search size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-surface-400" aria-hidden />
        <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('Search a student, teacher, supervisor or company…')}
          className="h-10 w-full rounded-xl border border-surface-200 bg-surface-50 pl-9 pr-3 text-sm outline-none focus:border-brand-500 dark:border-surface-700 dark:bg-surface-800" />
      </label>
      <section aria-label={t('Supervision requests')}>
        <h2 className="mb-2 text-sm font-semibold">{t('Supervision requests')}</h2>
        {requests.length === 0 ? <EmptyState title={t('No request waiting')} />
          : shownRequests.length === 0 ? <EmptyState title={t('No results')} /> : (
          <div className="overflow-hidden rounded-xl border border-surface-200 bg-white dark:border-surface-800 dark:bg-surface-900">
          <ul className="divide-y divide-surface-100 text-sm dark:divide-surface-800">
            {requestsPaged.rows.map((r) => (
              <li key={r.id} className="flex flex-wrap items-center gap-3 px-4 py-3">
                <span className="flex-1">
                  <span className="font-medium">{r.studentName ?? '—'}</span> → {r.teacherName ?? '—'}
                  <span className="block text-xs text-surface-500">{r.initiator === 'student' ? t('proposed by the student') : r.initiator === 'staff' ? t('proposed by the administration') : t('selected by the teacher')} · {formatDate(r.createdAt.slice(0, 10))}</span>
                </span>
                <button type="button" className="btn-primary px-2 py-1 text-xs" onClick={() => void decide(r, 'validated')}>{t('Validate')}</button>
                <button type="button" className="btn-danger px-2 py-1 text-xs" onClick={() => setRejecting(r)}>{t('Reject')}</button>
              </li>
            ))}
          </ul>
          <Pager paged={requestsPaged} />
          </div>
        )}
      </section>
      {rejecting && <ReasonModal title={t('Why is this supervision refused?')} onClose={() => setRejecting(null)} onSubmit={(reason) => { const r = rejecting; setRejecting(null); void decide(r, 'rejected', reason); }} />}
      <section aria-label={t('Teacher quotas')}>
        <h2 className="mb-2 text-sm font-semibold">{t('Teacher quotas')}</h2>
        {shownTeachers.length === 0 ? <EmptyState title={t('No results')} /> : (
        <div className="overflow-hidden rounded-xl border border-surface-200 bg-white dark:border-surface-800 dark:bg-surface-900">
        <table className="w-full text-sm">
          <thead><tr className="text-left text-xs uppercase text-surface-400"><th className="px-4 py-2">{t('Teacher')}</th><th className="px-4 py-2">{t('Supervised')}</th><th className="px-4 py-2">{t('Quota')}</th></tr></thead>
          <tbody className="divide-y divide-surface-100 dark:divide-surface-800">
            {teachersPaged.rows.map((x) => (
              <tr key={x.teacherId}>
                <td className="px-4 py-2">{x.teacherName ?? x.teacherId}</td>
                <td className="px-4 py-2">{x.active ?? 0} / {x.quota ?? 0} {x.remaining === 0 && <Badge tone="warning">{t('Full')}</Badge>}</td>
                <td className="px-4 py-2">
                  {isAdmin ? <QuotaInput value={x.overridden ? x.quota ?? null : null} placeholder={String(x.quota ?? '')} onSave={async (v) => {
                    try { await apiSetTeacherQuota(x.teacherId, v); await load(); } catch (e) { toast(explainInternshipError(t, (e as Error).message), 'error'); }
                  }} /> : (x.overridden ? x.quota : t('Default'))}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <Pager paged={teachersPaged} />
        </div>
        )}
      </section>
      <CompanySupervisors canCreate={isAdmin} words={words} />
    </div>
  );
}

/**
 * A supervisor's address in the app, for the profile page (feedback #522): their account id when
 * they have one, else their oldest file — never the e-mail, which would land in URLs and logs.
 */
const supervisorRef = (s: CompanySupervisorLine): string =>
  s.userId ? `u-${s.userId}` : `f-${[...s.internshipIds].sort((a, b) => Number(a) - Number(b))[0] ?? s.key}`;
const findSupervisor = (list: CompanySupervisorLine[], ref: string): CompanySupervisorLine | undefined =>
  ref.startsWith('u-') ? list.find((s) => s.userId === ref.slice(2))
    : ref.startsWith('f-') ? list.find((s) => s.internshipIds.includes(ref.slice(2))) : undefined;

function AccountBadge({ s }: { s: CompanySupervisorLine }) {
  const { t } = useI18n();
  return !s.email ? <Badge tone="danger">{t('No e-mail')}</Badge>
    : s.missingInternshipIds.length > 0 ? <Badge tone="warning">{s.userId ? t('Not linked to every file') : t('No account')}</Badge>
    : s.userId ? <Badge tone="success">{t('Account active')}</Badge>
    : <Badge>{t('Created on approval')}</Badge>;
}

/**
 * A professional supervisor's profile (feedback #522): what the students entered about them,
 * their account, and every internship file naming them — each opens the file.
 */
export function CompanySupervisorProfile({ refId, canCreate, onBack }: { refId: string; canCreate: boolean; onBack: () => void }) {
  const { t, formatDate, plural } = useI18n();
  const toast = useToast();
  const [data, setData] = useState<{ supervisors: CompanySupervisorLine[]; accountsEnabled: boolean } | null>(null);
  const [files, setFiles] = useState<Internship[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const [d, list] = await Promise.all([apiCompanySupervisors(), apiListInternships()]);
      setData(d); setFiles(list); setFailed(false);
    } catch { setFailed(true); }
  }, []);
  useEffect(() => { void load(); }, [load]);

  const s = data ? findSupervisor(data.supervisors, refId) : undefined;
  const mine = useMemo(() => {
    if (!s || !files) return [];
    const order = new Map(s.internshipIds.map((id, i) => [id, i]));
    return files.filter((f) => order.has(String(f.id))).sort((a, b) => order.get(String(a.id))! - order.get(String(b.id))!);
  }, [s, files]);

  const create = async () => {
    if (!s?.email) return;
    setBusy(true);
    try {
      const r = await apiProvisionCompanySupervisors(s.email);
      toast(t('{created} account(s) created, {linked} existing account(s) linked.', { created: r.created, linked: r.linked }), r.failed ? 'error' : 'success');
    } catch (e) {
      toast(explainInternshipError(t, (e as Error).message), 'error');
    } finally {
      setBusy(false); setConfirming(false);
      await load();
    }
  };

  const back = (
    <button type="button" onClick={onBack} className="inline-flex items-center gap-1.5 self-start rounded-lg px-2 py-1 text-sm font-semibold text-brand-700 hover:bg-brand-500/10 dark:text-brand-300">
      <ArrowLeft size={15} aria-hidden />{t('Professional supervisors')}
    </button>
  );
  if (failed) return <div className="flex flex-col gap-4">{back}<ErrorState title={t('Failed to load the professional supervisors')} /></div>;
  if (!data || !files) return <LoadingState />;
  if (!s) return <div className="flex flex-col gap-4">{back}<EmptyState title={t('This professional supervisor is no longer named on any file.')} /></div>;

  // Contact details are what the students typed on their files (the newest file wins).
  return (
    <div className="flex flex-col gap-5">
      {back}
      <section className="rounded-xl border border-surface-200 bg-white p-5 dark:border-surface-800 dark:bg-surface-900">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="text-xs font-semibold uppercase tracking-wide text-surface-500">{t('Professional supervisor')}</p>
            <h2 className="text-xl font-semibold">{s.name ?? s.email ?? '—'}</h2>
            <p className="text-sm text-surface-600 dark:text-surface-400">{[s.position, s.companies.join(', ')].filter(Boolean).join(' · ') || '—'}</p>
          </div>
          <span className="flex flex-wrap items-center gap-2">
            <AccountBadge s={s} />
            {/* Admins only (the button hides itself otherwise): see exactly what this supervisor sees (feedback #523). */}
            {s.userId && <ImpersonateButton email={s.email} userId={s.userId} className="btn-secondary inline-flex items-center px-2 py-1 text-xs" />}
            {canCreate && data.accountsEnabled && s.email && s.missingInternshipIds.length > 0 && (
              <button type="button" className="btn-secondary px-2 py-1 text-xs" disabled={busy} onClick={() => setConfirming(true)}>
                {s.userId ? t('Link') : t('Create the account')}
              </button>
            )}
          </span>
        </div>
        <dl className="mt-4 grid gap-3 text-sm sm:grid-cols-2">
          <div className="flex items-center gap-2"><Mail size={15} className="text-surface-400" aria-hidden /><dt className="sr-only">{t('Email')}</dt>
            <dd className="break-all">{s.email ? <a href={`mailto:${s.email}`} className="hover:underline">{s.email}</a> : <span className="text-surface-500">{t('No e-mail given')}</span>}</dd></div>
          <div className="flex items-center gap-2"><Phone size={15} className="text-surface-400" aria-hidden /><dt className="sr-only">{t('Phone')}</dt>
            <dd>{s.phone ? <a href={`tel:${s.phone.replace(/\s+/g, '')}`} className="hover:underline">{s.phone}</a> : <span className="text-surface-500">—</span>}</dd></div>
        </dl>
        <p className="mt-3 text-xs text-surface-500">{t('Entered by the students in their internship files. Each supervisor gets an account once a file naming them is approved.')}</p>
      </section>

      <section aria-label={t('Internship files')}>
        <h2 className="mb-2 text-sm font-semibold">{plural(mine.length, { one: '{count} internship file', other: '{count} internship files' })}</h2>
        {mine.length === 0 ? <EmptyState title={t('No file to show')} /> : (
          <div className="overflow-x-auto rounded-xl border border-surface-200 bg-white dark:border-surface-800 dark:bg-surface-900">
            <table className="w-full text-sm">
              <thead><tr className="text-left text-xs uppercase text-surface-400">
                <th className="px-4 py-2">{t('Student')}</th><th className="px-4 py-2">{t('Company')}</th><th className="px-4 py-2">{t('Period')}</th><th className="px-4 py-2">{t('Status')}</th>
              </tr></thead>
              <tbody className="divide-y divide-surface-100 dark:divide-surface-800">
                {mine.map((f) => (
                  <tr key={f.id}>
                    <td className="px-4 py-2">
                      <Link to={spacePath('validations', 'files', String(f.id))} className="font-medium text-brand-700 hover:underline dark:text-brand-300">{f.studentName ?? '—'}</Link>
                      <span className="block text-xs text-surface-500">{[f.typeLabel, f.subject].filter(Boolean).join(' · ')}</span>
                    </td>
                    <td className="px-4 py-2">{f.company || '—'}</td>
                    <td className="px-4 py-2 whitespace-nowrap">{formatDate(f.startDate)} – {formatDate(f.endDate)}</td>
                    <td className="px-4 py-2"><Badge tone={STATUS_TONE[f.status] ?? 'neutral'}>{statusText(t, f.status)}</Badge></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
      {confirming && (
        <ConfirmModal
          title={t('Create the account of {email}?', { email: s.email ?? '' })}
          description={plural(s.missingInternshipIds.length, {
            one: 'This concerns {count} approved file. A new supervisor receives an e-mail with a link to choose a password; a known e-mail is linked to the file and told about the intern.',
            other: 'This concerns {count} approved files. Each new supervisor receives an e-mail with a link to choose a password; a known e-mail is linked to the file and told about the intern.',
          })}
          confirmLabel={t('Create')} destructive={false} busy={busy}
          onConfirm={() => void create()} onClose={() => setConfirming(false)} />
      )}
    </div>
  );
}

/**
 * The professional (company) supervisors the students named on their files, with their
 * account (feedback #520). Every approved file gives its supervisor an account; files approved
 * before that — or while the mail could not go — are caught up with "Create the missing accounts".
 */
function CompanySupervisors({ canCreate, words }: { canCreate: boolean; words: string[] }) {
  const { t, plural } = useI18n();
  const toast = useToast();
  const [data, setData] = useState<{ supervisors: CompanySupervisorLine[]; accountsEnabled: boolean } | null>(null);
  const [failed, setFailed] = useState(false);
  const [confirm, setConfirm] = useState<{ email?: string; files: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const shown = (data?.supervisors ?? []).filter((s) => matchesSearch([s.name, s.email, s.phone, s.position, ...s.companies].filter(Boolean).join(' '), words));
  const paged = usePaged(shown);

  const load = useCallback(async () => {
    try { setData(await apiCompanySupervisors()); setFailed(false); } catch { setFailed(true); }
  }, []);
  useEffect(() => { void load(); }, [load]);

  const create = async (email?: string) => {
    setBusy(true);
    try {
      const r = await apiProvisionCompanySupervisors(email);
      toast(t('{created} account(s) created, {linked} existing account(s) linked.', { created: r.created, linked: r.linked }), r.failed ? 'error' : 'success');
    } catch (e) {
      toast(explainInternshipError(t, (e as Error).message), 'error');
    } finally {
      setBusy(false);
      setConfirm(null);
      await load();
    }
  };

  const missingFiles = (data?.supervisors ?? []).reduce((n, s) => n + s.missingInternshipIds.length, 0);
  return (
    <section aria-label={t('Professional supervisors')}>
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-sm font-semibold">{t('Professional supervisors')}</h2>
        {canCreate && data?.accountsEnabled && missingFiles > 0 && (
          <button type="button" className="btn-primary px-2 py-1 text-xs" disabled={busy} onClick={() => setConfirm({ files: missingFiles })}>
            {t('Create the missing accounts')}
          </button>
        )}
      </div>
      <p className="mb-2 text-xs text-surface-500">{t('Entered by the students in their internship files. Each supervisor gets an account once a file naming them is approved.')}</p>
      {failed ? <ErrorState title={t('Failed to load the professional supervisors')} action={<button type="button" className="btn-secondary px-2 py-1 text-xs" onClick={() => void load()}>{t('Retry')}</button>} />
        : data === null ? <LoadingState />
        : data.supervisors.length === 0 ? <EmptyState title={t('No professional supervisor yet')} />
        : shown.length === 0 ? <EmptyState title={t('No results')} /> : (
        <div className="overflow-x-auto rounded-xl border border-surface-200 bg-white dark:border-surface-800 dark:bg-surface-900">
          <table className="w-full text-sm">
            <thead><tr className="text-left text-xs uppercase text-surface-400">
              <th className="px-4 py-2">{t('stages::Supervisor')}</th><th className="px-4 py-2">{t('Company')}</th><th className="px-4 py-2">{t('Files')}</th><th className="px-4 py-2">{t('Account')}</th>
            </tr></thead>
            <tbody className="divide-y divide-surface-100 dark:divide-surface-800">
              {paged.rows.map((s) => (
                <tr key={s.key}>
                  <td className="px-4 py-2">
                    <Link to={spacePath('validations', 'supervision', supervisorRef(s))} className="font-medium text-brand-700 hover:underline dark:text-brand-300">{s.name ?? s.email ?? '—'}</Link>
                    {s.position && <span className="text-surface-500"> · {s.position}</span>}
                    <span className="block break-all text-xs text-surface-500">{[s.email, s.phone].filter(Boolean).join(' · ') || t('No e-mail given')}</span>
                  </td>
                  <td className="px-4 py-2">{s.companies.join(', ') || '—'}</td>
                  <td className="px-4 py-2 tabular-nums">{s.internships}</td>
                  <td className="px-4 py-2">
                    <span className="flex flex-wrap items-center gap-2">
                      <AccountBadge s={s} />
                      {canCreate && data.accountsEnabled && s.email && s.missingInternshipIds.length > 0 && (
                        <button type="button" className="btn-secondary px-2 py-1 text-xs" disabled={busy} onClick={() => setConfirm({ email: s.email!, files: s.missingInternshipIds.length })}>
                          {s.userId ? t('Link') : t('Create the account')}
                        </button>
                      )}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <Pager paged={paged} />
        </div>
      )}
      {data && !data.accountsEnabled && <p className="mt-2 text-xs text-surface-500">{t('Professional supervisor accounts are switched off in the PFE settings.')}</p>}
      {confirm && (
        <ConfirmModal
          title={confirm.email ? t('Create the account of {email}?', { email: confirm.email }) : t('Create the missing accounts?')}
          description={plural(confirm.files, {
            one: 'This concerns {count} approved file. A new supervisor receives an e-mail with a link to choose a password; a known e-mail is linked to the file and told about the intern.',
            other: 'This concerns {count} approved files. Each new supervisor receives an e-mail with a link to choose a password; a known e-mail is linked to the file and told about the intern.',
          })}
          confirmLabel={t('Create')}
          destructive={false}
          busy={busy}
          onConfirm={() => void create(confirm.email)}
          onClose={() => setConfirm(null)}
        />
      )}
    </section>
  );
}

function QuotaInput({ value, placeholder, onSave }: { value: number | null; placeholder: string; onSave: (v: number | null) => Promise<void> }) {
  const { t } = useI18n();
  const [v, setV] = useState(value === null ? '' : String(value));
  return (
    <input className="field w-24 py-1" type="number" min={0} max={500} value={v} placeholder={placeholder} aria-label={t('Quota')}
      onChange={(e) => setV(e.target.value)} onBlur={() => void onSave(v.trim() === '' ? null : Number(v))} />
  );
}

// Module-level on purpose: a component defined inside render remounts its inputs on every keystroke.
function Check({ checked, onChange, children }: { checked: boolean; onChange: (v: boolean) => void; children: React.ReactNode }) {
  return <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} /> {children}</label>;
}
function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <fieldset className="grid gap-3 border-t border-surface-100 pt-3 sm:col-span-2 sm:grid-cols-2 dark:border-surface-800">
      <legend className="pr-2 text-sm font-semibold">{title}</legend>
      {children}
    </fieldset>
  );
}

/** Admin: the tenant's PFE settings and its document types. Everything an institution may want different lives here. */
export function PfeSettingsAdmin() {
  const { t } = useI18n();
  const toast = useToast();
  const [s, setS] = useState<InternshipPfeSettings | null>(null);
  const [types, setTypes] = useState<InternshipDocType[]>([]);
  const [saving, setSaving] = useState(false);
  const [newType, setNewType] = useState({ code: '', label: '', maxMb: '' });
  const [deleting, setDeleting] = useState<InternshipDocType | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);
  // A failed first load must end the spinner: with `s` still null the tab
  // would otherwise show « Chargement… » forever (feedback #604).
  const [loadError, setLoadError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoadError(null);
    try {
      setS(await apiInternshipSettings());
      setTypes(await apiInternshipDocTypes());
    } catch (e) {
      const msg = explainInternshipError(t, (e as Error).message);
      setLoadError(msg);
      toast(msg, 'error');
    }
  }, [t, toast]);
  useEffect(() => { void load(); }, [load]);

  if (!s && loadError) {
    return (
      <ErrorState
        title={t('The PFE settings could not be loaded')}
        description={loadError}
        action={<button type="button" className="btn-secondary" onClick={() => void load()}>{t('Retry')}</button>}
      />
    );
  }
  if (!s) return <LoadingState />;
  // Same rules as the server (InternshipSettingsSchema), checked before sending.
  const problems: string[] = [];
  if (s.durationMonths.min > s.durationMonths.max) problems.push(t('The minimum length cannot exceed the maximum length.'));
  if (s.midTermThresholdPct < 0 || s.midTermThresholdPct > 100) problems.push(t('The threshold must be between 0 and 100 %.'));
  if (Math.abs(s.progress.tasksPct + s.progress.journalPct - 100) > 1e-9) problems.push(t('The two progress weights must total 100 %.'));
  if (s.pv.grid.filter((c) => c.technical).length !== 1) problems.push(t('Exactly one grid criterion must be the technical grade.'));
  if (new Set(s.pv.grid.map((c) => c.code)).size !== s.pv.grid.length || s.pv.grid.some((c) => !/^[a-z0-9][a-z0-9-]{0,39}$/.test(c.code))) problems.push(t('Each grid criterion needs a distinct code (a-z, 0-9, -).'));
  if (s.pv.minJurors < s.pv.requiredRoles.length) problems.push(t('The minimum number of jurors must cover the required roles.'));
  if (!s.journal.workingDays.length) problems.push(t('Choose at least one working day.'));
  if (!s.uploads.allowedFormats.length) problems.push(t('Choose at least one accepted format.'));
  const save = async () => {
    if (problems.length) return;
    setSaving(true);
    try {
      setS(await apiUpdateInternshipSettings({
        durationMonths: s.durationMonths, midTermThresholdPct: s.midTermThresholdPct, defaultTeacherQuota: s.defaultTeacherQuota,
        phases: s.phases, matching: s.matching, progress: s.progress, journal: s.journal, tasks: s.tasks,
        companyAuthorization: s.companyAuthorization, evaluationSheet: s.evaluationSheet, pv: s.pv, uploads: s.uploads,
        letter: s.letter, accountSetupLinkHours: s.accountSetupLinkHours, mail: { defaultLang: s.mail.defaultLang, timeZone: s.mail.timeZone },
      }));
      toast(t('Settings saved'), 'success');
    } catch (e) {
      toast(explainInternshipError(t, (e as Error).message), 'error');
    } finally {
      setSaving(false);
    }
  };
  const num = (v: string) => (v === '' ? 0 : Number(v));
  const phaseLabels: Array<[keyof InternshipPfeSettings['phases'], string]> = [
    ['documentReview', t('Staff validate each document')],
    ['assignmentLetter', t('Issue the assignment letter')],
    ['companyAccounts', t('Create the company supervisor’s account')],
    ['matching', t('Student / teacher supervision matching')],
    ['journal', t('Daily journal and progress')],
    ['midTermDefense', t('Optional follow-up defense')],
    ['pv', t('Jury report (PV)')],
  ];
  const DAYS: Array<[number, string]> = [[1, t('Mon')], [2, t('Tue')], [3, t('Wed')], [4, t('Thu')], [5, t('Fri')], [6, t('Sat')], [7, t('Sun')]];
  const FORMATS = ['pdf', 'jpg', 'png', 'docx', 'xlsx'] as const;
  const toggle = <T,>(arr: T[], v: T, on: boolean) => (on ? [...new Set([...arr, v])] : arr.filter((x) => x !== v));

  return (
    <div className="flex flex-col gap-6">
      <form className="grid gap-4 rounded-xl border border-surface-200 bg-white p-4 sm:grid-cols-2 dark:border-surface-800 dark:bg-surface-900" onSubmit={(e) => { e.preventDefault(); void save(); }} noValidate>
        <div className="sm:col-span-2">
          <h2 className="text-base font-semibold">{t('Internship configuration')}</h2>
          <p className="text-sm text-surface-600 dark:text-surface-300">{t('These rules apply to internship types that follow the PFE workflow (set on each type). Every value is this school’s own.')}</p>
        </div>

        <Section title={t('Duration and supervision')}>
          <label className="label">{t('Minimum length (months)')}<input className="field mt-1" type="number" min={0} max={36} value={s.durationMonths.min} onChange={(e) => setS({ ...s, durationMonths: { ...s.durationMonths, min: num(e.target.value) } })} /></label>
          <label className="label">{t('Maximum length (months)')}<input className="field mt-1" type="number" min={1} max={36} value={s.durationMonths.max} onChange={(e) => setS({ ...s, durationMonths: { ...s.durationMonths, max: num(e.target.value) } })} /></label>
          <label className="label">{t('Students per teacher (default quota)')}<input className="field mt-1" type="number" min={0} max={500} value={s.defaultTeacherQuota} onChange={(e) => setS({ ...s, defaultTeacherQuota: num(e.target.value) })} /><span className="text-xs font-normal text-surface-500">{t('Exceptions per teacher: Supervision tab.')}</span></label>
          <div className="grid gap-1">
            <Check checked={s.matching.studentToTeacher} onChange={(v) => setS({ ...s, matching: { ...s.matching, studentToTeacher: v } })}>{t('Students may propose a supervisor')}</Check>
            <Check checked={s.matching.teacherToStudent} onChange={(v) => setS({ ...s, matching: { ...s.matching, teacherToStudent: v } })}>{t('Teachers may select students')}</Check>
          </div>
        </Section>

        <Section title={t('Progress and follow-up defense')}>
          <label className="label sm:col-span-2">{t('How progress is computed')}
            <select className="field mt-1" value={s.progress.formula} onChange={(e) => setS({ ...s, progress: { ...s.progress, formula: e.target.value as PfeProgressFormula } })}>
              <option value="weighted">{t('Weighted: validated tasks and filled journal days')}</option>
              <option value="milestones_by_journal">{t('Specifications milestones covered by validated journal entries')}</option>
              <option value="journal_ai">{t('AI comparison of the validated journal with the specifications')}</option>
            </select>
            <span className="text-xs font-normal text-surface-500">
              {s.progress.formula === 'journal_ai'
                ? t('When a supervisor validates a journal entry, the AI compares its text with the tasks of the specifications and marks the ones it covers. Progress = covered tasks ÷ all tasks (by weight). The journal text is sent to the AI service and each comparison counts against the school’s AI budget.')
                : s.progress.formula === 'milestones_by_journal'
                ? t('A milestone counts once the supervisor has validated a journal entry linked to it. Progress = covered milestones ÷ all milestones (by weight).')
                : t('Progress = rate of validated tasks × their weight + rate of journal days filled × their weight.')}
            </span>
          </label>
          {s.progress.formula === 'weighted' && (<>
            <label className="label">{t('Weight of the tasks (%)')}<input className="field mt-1" type="number" min={0} max={100} value={s.progress.tasksPct} onChange={(e) => setS({ ...s, progress: { ...s.progress, tasksPct: num(e.target.value), journalPct: 100 - num(e.target.value) } })} /></label>
            <label className="label">{t('Weight of the journal (%)')}<input className="field mt-1" type="number" min={0} max={100} value={s.progress.journalPct} onChange={(e) => setS({ ...s, progress: { ...s.progress, journalPct: num(e.target.value) } })} /></label>
          </>)}
          <label className="label">{t('Follow-up defense: progress strictly above (%)')}<input className="field mt-1" type="number" min={0} max={100} value={s.midTermThresholdPct} onChange={(e) => setS({ ...s, midTermThresholdPct: num(e.target.value) })} /></label>
          <div className="grid gap-1">
            <Check checked={s.companyAuthorization.requiredForMidTerm} onChange={(v) => setS({ ...s, companyAuthorization: { ...s.companyAuthorization, requiredForMidTerm: v } })}>{t('The company’s authorization is required for the follow-up defense')}</Check>
            <Check checked={s.companyAuthorization.requiredForReport} onChange={(v) => setS({ ...s, companyAuthorization: { ...s.companyAuthorization, requiredForReport: v } })}>{t('The company’s authorization is required for the report')}</Check>
            <Check checked={s.tasks.academicMayValidate} onChange={(v) => setS({ ...s, tasks: { academicMayValidate: v } })}>{t('The academic supervisor may validate tasks too')}</Check>
          </div>
        </Section>

        <Section title={t('Daily journal')}>
          <label className="label">{t('An entry can be changed for (hours)')}<input className="field mt-1" type="number" min={0} max={720} value={s.journal.editWindowHours} onChange={(e) => setS({ ...s, journal: { ...s.journal, editWindowHours: num(e.target.value) } })} /></label>
          <label className="label">{t('Default hours per day')}<input className="field mt-1" type="number" min={0} max={24} value={s.journal.defaultDailyHours} onChange={(e) => setS({ ...s, journal: { ...s.journal, defaultDailyHours: num(e.target.value) } })} /></label>
          <fieldset className="sm:col-span-2"><legend className="label">{t('Working days')}</legend>
            <div className="flex flex-wrap gap-3">{DAYS.map(([d, label]) => <Check key={d} checked={s.journal.workingDays.includes(d)} onChange={(v) => setS({ ...s, journal: { ...s.journal, workingDays: toggle(s.journal.workingDays, d, v).sort() } })}>{label}</Check>)}</div>
          </fieldset>
          <Check checked={s.journal.dailyReminder} onChange={(v) => setS({ ...s, journal: { ...s.journal, dailyReminder: v } })}>{t('Daily reminder when an entry is missing')}</Check>
          <Check checked={s.journal.companyMayValidate} onChange={(v) => setS({ ...s, journal: { ...s.journal, companyMayValidate: v } })}>{t('The company supervisor may validate journal entries')}</Check>
        </Section>

        <Section title={t('Files')}>
          <label className="label">{t('Default upload limit (MB)')}<input className="field mt-1" type="number" min={1} max={25} value={s.uploads.defaultMaxMb} onChange={(e) => setS({ ...s, uploads: { ...s.uploads, defaultMaxMb: num(e.target.value) } })} /></label>
          <fieldset><legend className="label">{t('Accepted formats')}</legend>
            <div className="flex flex-wrap gap-3">{FORMATS.map((f) => <Check key={f} checked={s.uploads.allowedFormats.includes(f)} onChange={(v) => setS({ ...s, uploads: { ...s.uploads, allowedFormats: toggle(s.uploads.allowedFormats, f, v) } })}><span translate="no">{f.toUpperCase()}</span></Check>)}</div>
          </fieldset>
          <label className="label">{t('Signed evaluation sheet: accepted in the last (days)')}<input className="field mt-1" type="number" min={0} max={365} value={s.evaluationSheet.windowDays} onChange={(e) => setS({ ...s, evaluationSheet: { ...s.evaluationSheet, windowDays: num(e.target.value) } })} /><span className="text-xs font-normal text-surface-500">{t('0 = at any time')}</span></label>
          <label className="label">{t('Evaluation sheet document')}
            <select className="field mt-1" value={s.evaluationSheet.documentCode} onChange={(e) => setS({ ...s, evaluationSheet: { ...s.evaluationSheet, documentCode: e.target.value } })}>
              {types.filter((d) => !d.generated && d.isActive).map((d) => <option key={d.code} value={d.code}>{d.builtIn ? documentKindText(t, d.code) : d.label}</option>)}
            </select>
          </label>
        </Section>

        <Section title={t('Defense and jury report')}>
          <label className="label">{t('Minimum number of jurors')}<input className="field mt-1" type="number" min={1} max={7} value={s.pv.minJurors} onChange={(e) => setS({ ...s, pv: { ...s.pv, minJurors: num(e.target.value) } })} /></label>
          <label className="label">{t('Final grade')}
            <select className="field mt-1" value={s.pv.gradeMode} onChange={(e) => setS({ ...s, pv: { ...s.pv, gradeMode: e.target.value as 'mean' | 'median' } })}>
              <option value="mean">{t('Mean of the jurors’ grades')}</option>
              <option value="median">{t('Median of the jurors’ grades')}</option>
            </select>
          </label>
          <div className="sm:col-span-2">
            <p className="label">{t('Grading grid')}</p>
            <table className="w-full text-sm">
              <thead><tr className="text-left text-xs uppercase text-surface-500"><th>{t('Code')}</th><th>{t('Label')}</th><th>{t('Out of')}</th><th>{t('Weight')}</th><th>{t('Technical grade')}</th><th><span className="sr-only">{t('Remove')}</span></th></tr></thead>
              <tbody>
                {s.pv.grid.map((c, i) => {
                  const upd = (patch: Partial<typeof c>) => setS({ ...s, pv: { ...s.pv, grid: s.pv.grid.map((x, j) => (j === i ? { ...x, ...patch } : patch.technical ? { ...x, technical: false } : x)) } });
                  return (
                    <tr key={i}>
                      <td><input className="field w-28 py-1" value={c.code} aria-label={t('Code')} onChange={(e) => upd({ code: e.target.value.toLowerCase() })} /></td>
                      <td><input className="field py-1" value={c.label} aria-label={t('Label')} onChange={(e) => upd({ label: e.target.value })} maxLength={120} /></td>
                      <td><input className="field w-20 py-1" type="number" min={1} max={100} value={c.max} aria-label={t('Out of')} onChange={(e) => upd({ max: num(e.target.value) })} /></td>
                      <td><input className="field w-20 py-1" type="number" min={0.01} max={100} step={0.5} value={c.weight} aria-label={t('Weight')} onChange={(e) => upd({ weight: num(e.target.value) })} /></td>
                      <td><input type="radio" name="pv-technical" checked={c.technical} aria-label={t('Technical grade')} onChange={() => upd({ technical: true })} /></td>
                      <td>{s.pv.grid.length > 1 && <button type="button" className="text-xs text-surface-600 hover:text-red-700" onClick={() => setS({ ...s, pv: { ...s.pv, grid: s.pv.grid.filter((_, j) => j !== i) } })}>{t('Remove')}</button>}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            {s.pv.grid.length < 10 && <button type="button" className="mt-1 text-sm font-semibold text-brand-700 hover:underline dark:text-brand-300" onClick={() => setS({ ...s, pv: { ...s.pv, grid: [...s.pv.grid, { code: `critere-${s.pv.grid.length + 1}`, label: '', max: 20, weight: 1, technical: false }] } })}>{t('Add a criterion')}</button>}
          </div>
        </Section>

        <Section title={t('Assignment letter and e-mails')}>
          <label className="label">{t('Signatory name')}<input className="field mt-1" value={s.letter.signatoryName} onChange={(e) => setS({ ...s, letter: { ...s.letter, signatoryName: e.target.value } })} maxLength={120} placeholder={t('e.g. the head of internships')} /></label>
          <label className="label">{t('Signatory title')}<input className="field mt-1" value={s.letter.signatoryTitle} onChange={(e) => setS({ ...s, letter: { ...s.letter, signatoryTitle: e.target.value } })} maxLength={120} placeholder={t('The Management')} /></label>
          <label className="label">{t('E-mail language')}
            <select className="field mt-1" value={s.mail.defaultLang} onChange={(e) => setS({ ...s, mail: { ...s.mail, defaultLang: e.target.value as 'fr' | 'en' } })}>
              <option value="fr" translate="no">Français</option>
              <option value="en" translate="no">English</option>
            </select>
          </label>
          <label className="label">{t('Time zone of the e-mails')}<input className="field mt-1" value={s.mail.timeZone} onChange={(e) => setS({ ...s, mail: { ...s.mail, timeZone: e.target.value } })} maxLength={64} placeholder="Region/City" translate="no" /></label>
          <label className="label">{t('Set-password link valid for (hours)')}<input className="field mt-1" type="number" min={1} max={336} value={s.accountSetupLinkHours} onChange={(e) => setS({ ...s, accountSetupLinkHours: num(e.target.value) })} /></label>
        </Section>

        <fieldset className="border-t border-surface-100 pt-3 sm:col-span-2 dark:border-surface-800">
          <legend className="pr-2 text-sm font-semibold">{t('Phases')}</legend>
          <div className="grid gap-1 sm:grid-cols-2">
            {phaseLabels.map(([k, label]) => <Check key={k} checked={s.phases[k]} onChange={(v) => setS({ ...s, phases: { ...s.phases, [k]: v } })}>{label}</Check>)}
          </div>
        </fieldset>

        {problems.length > 0 && (
          <ul className="list-disc pl-5 text-sm text-red-700 sm:col-span-2 dark:text-red-300" role="alert">{problems.map((p) => <li key={p}>{p}</li>)}</ul>
        )}
        <div className="flex items-end justify-end sm:col-span-2">
          <button type="submit" className="btn-primary" disabled={saving || problems.length > 0}>{saving ? <Loader2 size={14} className="animate-spin" aria-label={t('Saving…')} /> : t('Save')}</button>
        </div>
      </form>

      <section aria-label={t('Document types')} className="rounded-xl border border-surface-200 bg-white p-4 dark:border-surface-800 dark:bg-surface-900">
        <h2 className="mb-2 text-sm font-semibold">{t('Document types')}</h2>
        <table className="w-full text-sm">
          <thead><tr className="text-left text-xs uppercase text-surface-400"><th className="py-1">{t('Document')}</th><th>{t('Formats')}</th><th>{t('Limit (MB)')}</th><th>{t('Active')}</th><th><span className="sr-only">{t('Actions')}</span></th></tr></thead>
          <tbody className="divide-y divide-surface-100 dark:divide-surface-800">
            {types.map((d) => (
              <tr key={d.code}>
                {/* Built-ins use the interface catalogue; a school's own type shows its own label. */}
                <td className="py-1.5">{d.builtIn ? documentKindText(t, d.code) : d.label} <span className="text-xs text-surface-400">{d.code}</span>{d.generated && <Badge tone="info">{t('Generated')}</Badge>}</td>
                <td className="text-xs">{d.formats.join(', ').toUpperCase()}</td>
                <td>{d.generated ? '—' : <input className="field w-20 py-1" type="number" min={1} max={25} defaultValue={d.maxMb ?? ''} placeholder={String(s.uploads.defaultMaxMb)} aria-label={t('Limit (MB)')}
                  onBlur={(e) => void apiUpdateInternshipDocType(d.code, { maxMb: e.target.value === '' ? null : Number(e.target.value) }).catch((err) => toast(explainInternshipError(t, (err as Error).message), 'error'))} />}</td>
                <td><input type="checkbox" checked={d.isActive} aria-label={t('Active')} onChange={(e) => void apiUpdateInternshipDocType(d.code, { isActive: e.target.checked }).then(load).catch((err) => toast(explainInternshipError(t, (err as Error).message), 'error'))} /></td>
                {/* A school's own type can be deleted (feedback #508); a built-in is switched off with « Active ». */}
                <td className="text-right">
                  {!d.builtIn && (
                    <button type="button" onClick={() => setDeleting(d)} title={t('Delete')} aria-label={t('Delete')}
                      className="rounded-lg p-1.5 text-surface-400 transition hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-500/10 dark:hover:text-red-400">
                      <Trash2 size={15} aria-hidden />
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="mt-2 text-xs text-surface-500">{t('Built-in document types cannot be deleted: untick « Active » to hide them. A type already used by an uploaded file or an internship type is switched off the same way.')}</p>
        {deleting && (
          <ConfirmModal
            title={t('Delete this document type?')}
            description={t('« {name} » will no longer be offered. This action cannot be undone.', { name: deleting.label })}
            busy={deleteBusy}
            onClose={() => setDeleting(null)}
            onConfirm={async () => {
              setDeleteBusy(true);
              try {
                await apiDeleteInternshipDocType(deleting.code);
                toast(t('Document type deleted'), 'success');
                setDeleting(null);
                await load();
              } catch (err) {
                toast(explainInternshipError(t, (err as Error).message), 'error');
              } finally {
                setDeleteBusy(false);
              }
            }}
          />
        )}
        <form className="mt-3 flex flex-wrap items-end gap-2" onSubmit={(e) => {
          e.preventDefault();
          apiCreateInternshipDocType({ code: newType.code.trim(), label: newType.label.trim(), formats: s.uploads.allowedFormats, maxMb: newType.maxMb ? Number(newType.maxMb) : null })
            .then(() => { setNewType({ code: '', label: '', maxMb: '' }); void load(); })
            .catch((err) => toast(explainInternshipError(t, (err as Error).message), 'error'));
        }}>
          <label className="label">{t('Code')}<input className="field mt-1 w-40" value={newType.code} onChange={(e) => setNewType({ ...newType, code: e.target.value })} required pattern="[a-z0-9][a-z0-9-]{1,39}" /></label>
          <label className="label flex-1">{t('Label')}<input className="field mt-1" value={newType.label} onChange={(e) => setNewType({ ...newType, label: e.target.value })} required maxLength={120} /></label>
          <label className="label">{t('Limit (MB)')}<input className="field mt-1 w-24" type="number" min={1} max={25} value={newType.maxMb} onChange={(e) => setNewType({ ...newType, maxMb: e.target.value })} /></label>
          <button type="submit" className="btn-secondary">{t('Add a document type')}</button>
        </form>
      </section>
    </div>
  );
}

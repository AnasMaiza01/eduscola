import { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { Link } from 'react-router-dom';
import { modalHost } from '../components/ui/Modal';
import { UserPlus, Loader2, Search, X, CheckCircle2, XCircle, FileCheck2, Trash2, ChevronLeft, ChevronRight, ExternalLink, GraduationCap, Copy, Check, Globe } from 'lucide-react';
import {
  apiListApplicants, apiApplicantStats, apiGetApplicant, apiUpdateApplicant, apiDeleteApplicant, apiVerifyDocument, apiConvertApplicant,
  apiListPrograms, tenantPublicUrl, tenantSlugFromCode,
  Applicant, ApplicantStats, ApplicantStatus, DocumentStatus, Program,
} from '../api';
import { msg, useI18n, type TranslationKey } from '../i18n';
import { useAuth } from '../auth';
import { useToast } from '../toast';

const PAGE_SIZE = 8;

/** Interface label of each applicant status; an unknown status shows as stored. */
const STATUS_LABELS: Record<string, TranslationKey> = {
  submitted: msg('Submitted'), under_review: msg('Under review'), accepted: msg('Accepted'), rejected: msg('Rejected'),
};
const NEXT: Record<ApplicantStatus, ApplicantStatus[]> = {
  submitted: ['under_review'], under_review: ['accepted', 'rejected'], accepted: ['rejected'], rejected: [],
};
const ACTION_LABELS: Record<ApplicantStatus, TranslationKey> = {
  submitted: msg('Start review'),
  under_review: msg('Start review'),
  accepted: msg('Accept applicant'),
  rejected: msg('Reject applicant'),
};

function StatusBadge({ status }: { status: ApplicantStatus }) {
  const { t } = useI18n();
  const cls: Record<ApplicantStatus, string> = {
    submitted: 'bg-navy-50 text-navy-700 dark:bg-navy-400/10 dark:text-navy-300',
    under_review: 'bg-amber-50 text-amber-700 dark:bg-amber-500/10 dark:text-amber-300',
    accepted: 'bg-emerald-50 text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-300',
    rejected: 'bg-red-50 text-red-700 dark:bg-red-500/10 dark:text-red-300',
  };
  return <span className={`inline-block rounded-md px-2 py-0.5 text-xs font-semibold ${cls[status]}`}>{STATUS_LABELS[status] ? t(STATUS_LABELS[status]) : status}</span>;
}

/**
 * Admissions — Admin applicant management. Stats cards, a searchable/filterable
 * paginated list, and a detail drawer where an admin can advance the status,
 * verify documents, convert an accepted applicant into a Student, or delete.
 */
export function ApplicantsPage() {
  const { t, plural } = useI18n();
  const [applicants, setApplicants] = useState<Applicant[]>([]);
  const [total, setTotal] = useState(0);
  const [stats, setStats] = useState<ApplicantStats | null>(null);
  const [programs, setPrograms] = useState<Program[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [page, setPage] = useState(1);

  const [search, setSearch] = useState('');
  const [filterProgram, setFilterProgram] = useState('');
  const [filterStatus, setFilterStatus] = useState<'' | ApplicantStatus>('');

  const [selected, setSelected] = useState<Applicant | null>(null);

  useEffect(() => {
    apiListPrograms().then(setPrograms).catch(() => setPrograms([]));
  }, []);

  async function reload() {
    setLoading(true);
    setError(null);
    try {
      const [list, s] = await Promise.all([
        apiListApplicants({ search: search.trim() || undefined, programId: filterProgram || undefined, status: filterStatus || undefined }),
        apiApplicantStats(),
      ]);
      setApplicants(list.applicants);
      setTotal(list.total);
      setStats(s);
      setPage(1);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    const t = setTimeout(reload, 200);
    return () => clearTimeout(t);
  }, [search, filterProgram, filterStatus]); // eslint-disable-line react-hooks/exhaustive-deps

  const pageCount = Math.max(1, Math.ceil(applicants.length / PAGE_SIZE));
  const current = useMemo(() => applicants.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE), [applicants, page]);

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">{t('Admissions')}</h1>
        <p className="mt-1 text-surface-500">{t('Review applications, verify documents, and convert accepted applicants into students.')}</p>
      </div>

      <PublicFormLink />

      {/* Stats */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
        <StatCard label={t('Total')} value={stats?.total ?? 0} tone="brand" />
        <StatCard label={t('Submitted')} value={stats?.byStatus.submitted ?? 0} tone="sky" />
        <StatCard label={t('Under review')} value={stats?.byStatus.underReview ?? 0} tone="amber" />
        <StatCard label={t('Accepted')} value={stats?.byStatus.accepted ?? 0} tone="green" />
        <StatCard label={t('Rejected')} value={stats?.byStatus.rejected ?? 0} tone="red" />
      </div>

      {/* Filters */}
      <div className="card flex flex-wrap items-end gap-4">
        <div className="min-w-[200px] flex-1">
          <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">{t('Search')}</label>
          <div className="relative">
            <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-surface-400" />
            <input className="field pl-9" value={search} onChange={(e) => setSearch(e.target.value)} placeholder={t('Name or email')} />
          </div>
        </div>
        <div className="min-w-[160px]">
          <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">{t('Program')}</label>
          <select className="field" value={filterProgram} onChange={(e) => setFilterProgram(e.target.value)}>
            <option value="">{t('All programs')}</option>
            {programs.map((p) => (<option key={p.id} value={p.id}>{p.name}</option>))}
          </select>
        </div>
        <div className="min-w-[150px]">
          <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">{t('Status')}</label>
          <select className="field" value={filterStatus} onChange={(e) => setFilterStatus(e.target.value as '' | ApplicantStatus)}>
            <option value="">{t('All statuses')}</option>
            <option value="submitted">{t('Submitted')}</option>
            <option value="under_review">{t('Under review')}</option>
            <option value="accepted">{t('Accepted')}</option>
            <option value="rejected">{t('Rejected')}</option>
          </select>
        </div>
      </div>

      {error && <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-300">{error}</p>}

      <div className="card p-0 overflow-hidden">
        {loading ? (
          <div className="flex items-center justify-center gap-2 py-12 text-surface-500"><Loader2 size={18} className="animate-spin" /> {t('Loading…')}</div>
        ) : applicants.length === 0 ? (
          <div className="flex flex-col items-center gap-2 py-12 text-center"><UserPlus size={26} className="text-surface-400" /><p className="text-sm text-surface-500">{t('No applicants.')}</p></div>
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-surface-200 text-left text-surface-500 dark:border-surface-800">
                    <th className="px-4 py-3 font-medium">{t('Applicant')}</th>
                    <th className="px-4 py-3 font-medium">{t('Program')}</th>
                    <th className="px-4 py-3 font-medium">{t('Status')}</th>
                    <th className="px-4 py-3 font-medium">{t('Submitted')}</th>
                    <th className="px-4 py-3 font-medium text-right">{t('Docs')}</th>
                  </tr>
                </thead>
                <tbody>
                  {current.map((a) => (
                    <tr key={a.id} className="cursor-pointer border-b border-surface-100 last:border-0 hover:bg-surface-50 dark:border-surface-800/60 dark:hover:bg-surface-800/40" onClick={() => setSelected(a)}>
                      <td className="px-4 py-3">
                        <div className="font-medium">{a.firstName} {a.lastName}</div>
                        <div className="text-xs text-surface-400">{a.email}</div>
                      </td>
                      <td className="px-4 py-3 text-surface-600 dark:text-surface-300">{a.programName ?? <span className="text-surface-400">#{a.programId}</span>}</td>
                      <td className="px-4 py-3">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <StatusBadge status={a.status} />
                          {a.studentId && <span className="rounded-md bg-emerald-50 px-2 py-0.5 text-xs font-medium text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-300">{t('Student record linked')}</span>}
                        </div>
                      </td>
                      <td className="px-4 py-3 text-surface-600 dark:text-surface-300">{a.createdAt.slice(0, 10)}</td>
                      <td className="px-4 py-3 text-right text-surface-500">{a.documents.length}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="flex items-center justify-between border-t border-surface-200 px-4 py-3 text-sm text-surface-500 dark:border-surface-800">
              <span>{plural(total, { one: '{count} applicant · page {page} of {pages}', other: '{count} applicants · page {page} of {pages}' }, { page, pages: pageCount })}</span>
              <div className="flex items-center gap-1">
                <button className="grid h-8 w-8 place-items-center rounded-lg hover:bg-surface-100 disabled:opacity-40 dark:hover:bg-surface-800" disabled={page <= 1} onClick={() => setPage((p) => Math.max(1, p - 1))}><ChevronLeft size={16} /></button>
                <button className="grid h-8 w-8 place-items-center rounded-lg hover:bg-surface-100 disabled:opacity-40 dark:hover:bg-surface-800" disabled={page >= pageCount} onClick={() => setPage((p) => Math.min(pageCount, p + 1))}><ChevronRight size={16} /></button>
              </div>
            </div>
          </>
        )}
      </div>

      {selected && (
        <ApplicantDrawer
          applicantId={selected.id}
          onClose={() => setSelected(null)}
          onChanged={reload}
        />
      )}
    </div>
  );
}

function StatCard({ label, value, tone }: { label: string; value: number; tone: 'brand' | 'sky' | 'amber' | 'green' | 'red' }) {
  const tones: Record<string, string> = {
    brand: 'text-brand-700 dark:text-brand-300',
    sky: 'text-navy-700 dark:text-navy-300',
    amber: 'text-amber-700 dark:text-amber-300',
    green: 'text-emerald-700 dark:text-emerald-300',
    red: 'text-red-700 dark:text-red-300',
  };
  return (
    <div className="card">
      <p className="text-sm text-surface-500">{label}</p>
      <p className={`mt-1 text-2xl font-bold ${tones[tone]}`}>{value}</p>
    </div>
  );
}

function ApplicantDrawer({ applicantId, onClose, onChanged }: { applicantId: string; onClose: () => void; onChanged: () => void | Promise<void> }) {
  const { t } = useI18n();
  const toast = useToast();
  const [applicant, setApplicant] = useState<Applicant | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function load() {
    try {
      const loaded = await apiGetApplicant(applicantId);
      setApplicant(loaded);
      // Opening an application IS reviewing it (feedback #41): a separate "Start review"
      // click before Accept/Reject made no sense. The lifecycle (submitted → under_review →
      // accepted/rejected) is kept, so the move is made here, once, on open.
      if (loaded.status === 'submitted') {
        try {
          setApplicant(await apiUpdateApplicant(applicantId, { status: 'under_review' }));
          await onChanged();
        } catch {
          /* a read-only viewer: the file still shows, as submitted */
        }
      }
    } catch (e) {
      setError((e as Error).message);
    }
  }
  useEffect(() => { load(); }, [applicantId]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prevOverflow;
    };
  }, []);

  async function run(fn: () => Promise<Applicant | void>) {
    setBusy(true);
    setError(null);
    try {
      const updated = await fn();
      if (updated) setApplicant(updated);
      else await load();
      await onChanged();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return createPortal(
    <div className="fixed inset-0 z-50 flex justify-end bg-black/60 backdrop-blur-sm" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="h-full w-full max-w-md overflow-auto bg-white p-6 shadow-xl dark:bg-surface-900">
        {!applicant ? (
          <div className="flex items-center gap-2 py-12 text-surface-500"><Loader2 size={18} className="animate-spin" /> {t('Loading…')}</div>
        ) : (
          <div className="space-y-5">
            <div className="flex items-start justify-between">
              <div>
                <h2 className="text-xl font-bold tracking-tight">{applicant.firstName} {applicant.lastName}</h2>
                <p className="text-sm text-surface-500">{applicant.email}{applicant.phone ? ` · ${applicant.phone}` : ''}</p>
                <div className="mt-2"><StatusBadge status={applicant.status} /></div>
              </div>
              <button onClick={onClose} className="text-surface-400 hover:text-surface-600" aria-label={t('Close')}><X size={18} /></button>
            </div>

            <dl className="grid grid-cols-2 gap-3 text-sm">
              <div><dt className="text-surface-500">{t('Program')}</dt><dd className="font-medium">{applicant.programName ?? `#${applicant.programId}`}</dd></div>
              <div><dt className="text-surface-500">{t('Preferred start')}</dt><dd className="font-medium">{applicant.preferredStartDate ?? '—'}</dd></div>
              <div><dt className="text-surface-500">{t('Submitted')}</dt><dd className="font-medium">{applicant.createdAt.slice(0, 10)}</dd></div>
            </dl>
            {applicant.studentId && (
              <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-sm dark:border-emerald-900 dark:bg-emerald-500/10">
                <p className="mb-1 font-medium text-emerald-800 dark:text-emerald-300">{t('Student record linked')}</p>
                <Link to={`/dashboard/students/${applicant.studentId}`} className="inline-flex items-center gap-1 font-medium text-emerald-700 hover:underline dark:text-emerald-300">
                  {t('View student record')} <ExternalLink size={13} />
                </Link>
              </div>
            )}
            {applicant.notes && <p className="rounded-lg bg-surface-50 p-3 text-sm text-surface-600 dark:bg-surface-800 dark:text-surface-300">{applicant.notes}</p>}

            {/* Documents */}
            <div>
              <h3 className="mb-2 text-sm font-semibold">{t('Documents')}</h3>
              {applicant.documents.length === 0 ? (
                <p className="text-sm text-surface-400">{t('No documents submitted.')}</p>
              ) : (
                <ul className="space-y-2">
                  {applicant.documents.map((d) => (
                    <li key={d.name} className="flex items-center justify-between rounded-lg border border-surface-200 px-3 py-2 dark:border-surface-700">
                      <div className="min-w-0">
                        <a href={d.url} target="_blank" rel="noreferrer" className="flex items-center gap-1 text-sm font-medium text-brand-700 hover:underline dark:text-brand-300">
                          {d.name} <ExternalLink size={12} />
                        </a>
                        <DocStatus status={d.status} />
                      </div>
                      <div className="flex items-center gap-1">
                        <button title={t('Verify')} className="grid h-8 w-8 place-items-center rounded-lg text-emerald-600 hover:bg-emerald-50 disabled:opacity-40 dark:hover:bg-emerald-500/10" disabled={busy} onClick={() => run(() => apiVerifyDocument(applicant.id, d.name, 'verified'))}><FileCheck2 size={15} /></button>
                        <button title={t('Reject')} className="grid h-8 w-8 place-items-center rounded-lg text-red-500 hover:bg-red-50 disabled:opacity-40 dark:hover:bg-red-500/10" disabled={busy} onClick={() => run(() => apiVerifyDocument(applicant.id, d.name, 'rejected'))}><XCircle size={15} /></button>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            {/* Status actions */}
            <div>
              <h3 className="mb-2 text-sm font-semibold">{t('Move status')}</h3>
              <div className="flex flex-wrap gap-2">
                {NEXT[applicant.status].length === 0 && <span className="text-sm text-surface-400">{t('No further transitions.')}</span>}
                {NEXT[applicant.status].map((s) => (
                  <button
                    key={s}
                    disabled={busy}
                    className={`rounded-lg px-3 py-1.5 text-sm font-semibold disabled:opacity-40 ${
                      s === 'accepted'
                        ? 'bg-emerald-600 text-white hover:bg-emerald-700'
                        : s === 'rejected'
                          ? 'border border-red-300 text-red-700 hover:bg-red-50 dark:border-red-900 dark:text-red-300 dark:hover:bg-red-500/10'
                          : 'border border-surface-300 hover:bg-surface-50 dark:border-surface-700 dark:hover:bg-surface-800'
                    }`}
                    onClick={() => run(() => apiUpdateApplicant(applicant.id, { status: s }))}
                  >
                    {s === 'accepted' ? <CheckCircle2 size={15} className="mr-1 inline" /> : s === 'rejected' ? <XCircle size={15} className="mr-1 inline" /> : null}
                    {t(ACTION_LABELS[s])}
                  </button>
                ))}
              </div>
            </div>

            {error && <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-300">{error}</p>}

            {/* Convert + delete */}
            <div className="flex items-center justify-between border-t border-surface-200 pt-4 dark:border-surface-800">
              {applicant.studentId ? (
                <span className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-50 px-3 py-2 text-sm font-semibold text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-300">
                  <CheckCircle2 size={16} /> {t('Student record linked')}
                </span>
              ) : (
                <button className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-2 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-50" disabled={busy || applicant.status !== 'accepted'} title={applicant.status !== 'accepted' ? t('Accept the applicant first') : t('Create a student')} onClick={() => run(async () => {
                  const done = await apiConvertApplicant(applicant.id);
                  toast(done.alreadyStudent ? t('This applicant already had a student record: the application is now linked to it.') : t('Student created from this application.'), 'success');
                  return done.applicant;
                })}>
                  <GraduationCap size={16} /> {t('Convert to student')}
                </button>
              )}
              <button className="inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-sm font-medium text-red-600 hover:bg-red-50 disabled:opacity-40 dark:hover:bg-red-500/10" disabled={busy} onClick={() => run(async () => { await apiDeleteApplicant(applicant.id); onClose(); })}>
                <Trash2 size={16} /> {t('Delete')}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>,
    modalHost(),
  );
}

function DocStatus({ status }: { status: DocumentStatus }) {
  const { t } = useI18n();
  const map: Record<DocumentStatus, { cls: string; label: string }> = {
    pending: { cls: 'text-amber-600 dark:text-amber-400', label: t('Pending') },
    verified: { cls: 'text-emerald-600 dark:text-emerald-400', label: t('Verified') },
    rejected: { cls: 'text-red-600 dark:text-red-400', label: t('Rejected') },
  };
  const m = map[status];
  return <span className={`flex items-center gap-1 text-xs ${m.cls}`}>{status === 'verified' ? <CheckCircle2 size={12} /> : status === 'rejected' ? <XCircle size={12} /> : null}{m.label}</span>;
}

/**
 * Where the school's PUBLIC application form lives (feedback #423): the
 * /apply page on the school's own subdomain — or, where subdomains are not
 * live (dev), the apex /apply?org=<code>, which the page resolves the same
 * way. Anyone with the link can apply; no account is needed.
 */
function PublicFormLink() {
  const { t } = useI18n();
  const { user } = useAuth();
  const [copied, setCopied] = useState(false);
  const code = user?.tenantId;
  if (!code) return null;
  const url = tenantPublicUrl(code, '/apply') ?? `${window.location.origin}/apply?org=${encodeURIComponent(tenantSlugFromCode(code))}`;

  async function copyLink() {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  }

  return (
    <div className="card flex flex-wrap items-center gap-3 border-brand-200 bg-brand-50/60 p-4 dark:border-brand-500/30 dark:bg-brand-500/10">
      <div className="grid h-10 w-10 shrink-0 place-items-center rounded-lg bg-brand-600 text-white">
        <Globe size={18} />
      </div>
      <div className="min-w-0 flex-1">
        <p className="text-sm font-semibold">{t('Public application form')}</p>
        <p className="text-xs text-surface-500">{t('Share this link on your website or social media — anyone can apply from it, no account needed. Applications land here.')}</p>
        <a href={url} target="_blank" rel="noreferrer" className="mt-1 block truncate text-sm font-medium text-brand-600 hover:underline dark:text-brand-300" translate="no">
          {url}
        </a>
      </div>
      <div className="flex shrink-0 items-center gap-2">
        <button type="button" className="btn-secondary" onClick={copyLink}>
          {copied ? <Check size={15} /> : <Copy size={15} />} {copied ? t('Copied') : t('Copy the link')}
        </button>
        <a href={url} target="_blank" rel="noreferrer" className="btn-secondary">
          <ExternalLink size={15} /> {t('Open the form')}
        </a>
      </div>
    </div>
  );
}

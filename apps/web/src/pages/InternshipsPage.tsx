import { useEffect, useMemo, useState, FormEvent } from 'react';
import { useAcademicYear } from '../academic-year';
import { createPortal } from 'react-dom';
import { modalHost } from '../components/ui/Modal';
import { StudentPicker } from '../components/StudentPicker';
import { EntityPicker } from '../components/EntityPicker';
import { TagInput } from '../components/ui/TagInput';
import { Award, BookOpen, Briefcase, CheckCircle2, Copy, Download, FileText, Link2, Loader2, PenLine, Pencil, Plus, Sparkles, Trash2, Upload, X } from 'lucide-react';
import {
  apiCreateInternship,
  apiCreateInternshipLogbookEntry,
  apiDeleteInternship,
  apiDeleteInternshipDocument,
  apiDownloadInternshipDocument,
  apiEvaluateInternship,
  apiGenerateInternshipMagicLink,
  apiHydrateInternshipConvention,
  apiInternshipStats,
  apiListInternshipDocuments,
  apiListInternshipLogbook,
  apiListInternships,
  apiListStudents,
  apiListTeachers,
  apiOpenInternshipDocument,
  apiReviewInternshipLogbookEntry,
  apiSignInternshipDocument,
  apiSubmitInternshipReport,
  apiUpdateInternship,
  apiUploadInternshipDocument,
  apiUploadInternshipReport,
  apiDownloadInternshipReport,
  INTERNSHIP_DOCUMENT_KINDS,
  INTERNSHIP_DOCUMENT_LABELS,
  Internship,
  InternshipDocument,
  InternshipDocumentKind,
  InternshipInput,
  InternshipLogbookEntry,
  InternshipStats,
  InternshipStatus,
  MagicLinkResult,
  ExternalTokenPurpose,
  Student,
  Teacher,
  loadUser,
} from '../api';
import { useSubscription } from '../subscription';
import { msg, useI18n, type TranslationKey } from '../i18n';
import { translate } from '../i18n/runtime';

/**
 * Internships administration (/dashboard/internships) — track student
 * internships/stages: company, subject, supervising teacher, period, status,
 * report submission and final evaluation (grade /20 + validation).
 *
 * `InternshipsList` is the actual content (stats, filters, table, modals).
 * Both this component and StagesPage (its Overview tab) render it — App.tsx's
 * `InternshipsRoute` picks which one to mount at /dashboard/internships based
 * on role (Admin/Manager → StagesPage; everyone else → this page, their own
 * scoped internships via ScopeService, unchanged) — one URL, no duplicated
 * code between the two.
 */

const STATUSES: InternshipStatus[] = ['planned', 'in-progress', 'completed', 'cancelled'];
const STATUS_CLS: Record<InternshipStatus, string> = {
  planned: 'bg-surface-100 text-surface-600 dark:bg-surface-800 dark:text-surface-300',
  'in-progress': 'bg-brand-100 text-brand-700 dark:bg-brand-500/10 dark:text-brand-300',
  completed: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-300',
  cancelled: 'bg-red-100 text-red-700 dark:bg-red-500/10 dark:text-red-300',
};
const STATUS_LABEL: Record<InternshipStatus, TranslationKey> = {
  planned: msg('internship::Planned'),
  'in-progress': msg('In progress'),
  completed: msg('internship::Completed'),
  cancelled: msg('internship::Cancelled'),
};

export function InternshipsPage() {
  return <InternshipsList />;
}

export function InternshipsList() {
  const { t, formatDate } = useI18n();
  const [internships, setInternships] = useState<Internship[]>([]);
  // Skills already listed on other internships, most used first — offered as suggestions in the form.
  const skillSuggestions = useMemo(() => {
    const counts = new Map<string, number>();
    for (const i of internships) for (const sk of i.skills ?? []) counts.set(sk, (counts.get(sk) ?? 0) + 1);
    return [...counts.entries()].sort((x, y) => y[1] - x[1] || x[0].localeCompare(y[0])).map(([sk]) => sk);
  }, [internships]);
  const [stats, setStats] = useState<InternshipStats | null>(null);
  const [filter, setFilter] = useState<InternshipStatus | 'all'>('all');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<Internship | null>(null);
  const [creating, setCreating] = useState(false);
  const [evaluating, setEvaluating] = useState<Internship | null>(null);
  const [documentsFor, setDocumentsFor] = useState<Internship | null>(null);
  const [reportFor, setReportFor] = useState<Internship | null>(null);
  const [logbookFor, setLogbookFor] = useState<Internship | null>(null);
  const [magicLinkFor, setMagicLinkFor] = useState<Internship | null>(null);
  const user = loadUser();
  const role = user?.role ?? null;
  const canManageMagic = role === 'Admin' || role === 'Manager' || role === 'Student';

  async function reload() {
    setLoading(true);
    setError(null);
    try {
      const [list, s] = await Promise.all([apiListInternships(filter === 'all' ? undefined : filter), apiInternshipStats()]);
      setInternships(list);
      setStats(s);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    reload();
  }, [filter]); // eslint-disable-line react-hooks/exhaustive-deps

  async function onDelete(i: Internship) {
    if (!window.confirm(t('Delete the internship of {student} at {company}?', { student: studentLabel(i), company: i.company }))) return;
    try {
      await apiDeleteInternship(i.id);
      reload();
    } catch (e) {
      setError((e as Error).message);
    }
  }

  async function onSubmitReport(i: Internship) {
    try {
      await apiSubmitInternshipReport(i.id);
      reload();
    } catch (e) {
      setError((e as Error).message);
    }
  }

  return (
    <div className="mx-auto flex max-w-6xl flex-col gap-4">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">{t('Internships')}</h1>
          <p className="text-sm text-surface-500">{t('Student internships: companies, supervisors, reports and evaluations.')}</p>
        </div>
        <button
          onClick={() => setCreating(true)}
          className="flex items-center gap-2 rounded-lg bg-brand-600 px-4 py-2 text-sm font-semibold text-white hover:bg-brand-700"
        >
          <Plus size={16} /> {t('New internship')}
        </button>
      </div>

      {stats && (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
          {[
            { label: msg('Total'), value: stats.total },
            { label: msg('internships::Planned'), value: stats.byStatus.planned },
            { label: msg('In progress'), value: stats.byStatus.inProgress },
            { label: msg('internships::Completed'), value: stats.byStatus.completed },
            { label: msg('internships::Validated'), value: stats.validated },
          ].map((c) => (
            <div key={c.label} className="rounded-xl border border-surface-200 bg-white p-4 dark:border-surface-800 dark:bg-surface-900">
              <p className="text-xs font-medium uppercase tracking-wide text-surface-400">{t(c.label)}</p>
              <p className="text-2xl font-bold">{c.value}</p>
            </div>
          ))}
        </div>
      )}

      <div className="flex gap-2">
        {(['all', ...STATUSES] as const).map((s) => (
          <button
            key={s}
            onClick={() => setFilter(s)}
            className={
              'rounded-full px-3 py-1 text-xs font-semibold transition ' +
              (filter === s
                ? 'bg-brand-600 text-white'
                : 'bg-surface-100 text-surface-600 hover:bg-surface-200 dark:bg-surface-800 dark:text-surface-300')
            }
          >
            {s === 'all' ? t('All') : t(STATUS_LABEL[s])}
          </button>
        ))}
      </div>

      {error && <p className="text-sm text-red-600">{error}</p>}

      <div className="overflow-x-auto rounded-xl border border-surface-200 bg-white dark:border-surface-800 dark:bg-surface-900">
        {loading ? (
          <div className="grid h-32 place-items-center text-surface-400"><Loader2 size={20} className="animate-spin" /></div>
        ) : internships.length === 0 ? (
          <div className="grid h-32 place-items-center text-sm text-surface-400">
            <span className="flex items-center gap-2"><Briefcase size={16} /> {t('No internships yet')}</span>
          </div>
        ) : (
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-surface-200 text-left text-xs uppercase tracking-wide text-surface-400 dark:border-surface-800">
                <th className="px-4 py-3">{t('Student')}</th>
                <th className="px-4 py-3">{t('Company / Subject')}</th>
                <th className="px-4 py-3">{t('internship::Supervisor')}</th>
                <th className="px-4 py-3">{t('Period')}</th>
                <th className="px-4 py-3">{t('Status')}</th>
                <th className="px-4 py-3">{t('Report')}</th>
                <th className="px-4 py-3">{t('Evaluation')}</th>
                <th className="px-4 py-3 text-right">{t('Actions')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-surface-100 dark:divide-surface-800">
              {internships.map((i) => (
                <tr key={i.id}>
                  <td className="px-4 py-3 font-medium">
                    {i.studentName ?? <span className="font-normal text-surface-400" title={t('No student matches this ID')}>{studentLabel(i)}</span>}
                  </td>
                  <td className="px-4 py-3">
                    <p className="font-medium">{i.company}</p>
                    <p className="text-xs text-surface-500">{i.subject}</p>
                    {(i.skills ?? []).length > 0 && (
                      <p className="mt-1 flex flex-wrap gap-1">
                        {(i.skills ?? []).map((s) => <span key={s} className="rounded-full bg-surface-100 px-2 py-0.5 text-[11px] font-medium text-surface-600 dark:bg-surface-800 dark:text-surface-300">{s}</span>)}
                      </p>
                    )}
                  </td>
                  <td className="px-4 py-3">{i.supervisorTeacherName ?? <span className="text-surface-400">—</span>}</td>
                  <td className="px-4 py-3 text-xs">{formatDate(i.startDate)} → {formatDate(i.endDate)}</td>
                  <td className="px-4 py-3">
                    <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${STATUS_CLS[i.status]}`}>{STATUS_LABEL[i.status] ? t(STATUS_LABEL[i.status]) : i.status}</span>
                  </td>
                  <td className="px-4 py-3">
                    {i.reportSubmitted ? (
                      <span className="flex items-center gap-1 text-xs font-medium text-emerald-600"><CheckCircle2 size={13} /> {t('report::Submitted')}</span>
                    ) : (
                      <button onClick={() => onSubmitReport(i)} className="text-xs font-medium text-brand-600 hover:underline">{t('Mark submitted')}</button>
                    )}
                  </td>
                  <td className="px-4 py-3">
                    {i.evaluationGrade !== null ? (
                      <span className="text-xs font-semibold">
                        {i.evaluationGrade}/20 {i.validated && <span className="text-emerald-600">✓</span>}
                      </span>
                    ) : (
                      <button onClick={() => setEvaluating(i)} className="flex items-center gap-1 text-xs font-medium text-brand-600 hover:underline">
                        <Award size={12} /> {t('Evaluate')}
                      </button>
                    )}
                  </td>
                  <td className="px-4 py-3">
                    <div className="flex justify-end gap-1">
                      <button onClick={() => setLogbookFor(i)} title={t('Weekly logbook')} className="rounded-lg p-1.5 text-surface-400 hover:bg-surface-100 dark:hover:bg-surface-800"><BookOpen size={14} /></button>
                      {canManageMagic && <button onClick={() => setMagicLinkFor(i)} title={t('External supervisor link')} className="rounded-lg p-1.5 text-surface-400 hover:bg-surface-100 dark:hover:bg-surface-800"><Link2 size={14} /></button>}
                      <button onClick={() => setDocumentsFor(i)} title={t('Internship paperwork (PDF)')} className="rounded-lg p-1.5 text-surface-400 hover:bg-surface-100 dark:hover:bg-surface-800"><FileText size={14} /></button>
                      <button onClick={() => setReportFor(i)} title={i.reportFilename ? t('Internship report') : t('Upload internship report')} className="rounded-lg p-1.5 text-surface-400 hover:bg-surface-100 dark:hover:bg-surface-800">{i.reportFilename ? <Download size={14} /> : <Upload size={14} />}</button>
                      <button onClick={() => setEditing(i)} className="rounded-lg p-1.5 text-surface-400 hover:bg-surface-100 dark:hover:bg-surface-800"><Pencil size={14} /></button>
                      <button onClick={() => onDelete(i)} className="rounded-lg p-1.5 text-surface-400 hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-500/10"><Trash2 size={14} /></button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {(creating || editing) && (
        <InternshipModal
          skillSuggestions={skillSuggestions}
          internship={editing}
          onClose={() => { setCreating(false); setEditing(null); }}
          onSaved={() => { setCreating(false); setEditing(null); reload(); }}
        />
      )}
      {evaluating && (
        <EvaluateModal
          internship={evaluating}
          onClose={() => setEvaluating(null)}
          onSaved={() => { setEvaluating(null); reload(); }}
        />
      )}
      {documentsFor && (
        <DocumentsModal
          internship={documentsFor}
          onClose={() => setDocumentsFor(null)}
          onError={setError}
        />
      )}
      {reportFor && (
        <ReportModal
          internship={reportFor}
          onClose={() => setReportFor(null)}
          onError={setError}
          onSaved={() => { setReportFor(null); reload(); }}
        />
      )}
      {logbookFor && (
        <LogbookModal internship={logbookFor} onClose={() => setLogbookFor(null)} onError={setError} />
      )}
      {magicLinkFor && (
        <MagicLinkModal internship={magicLinkFor} onClose={() => setMagicLinkFor(null)} onError={setError} />
      )}
    </div>
  );
}

function ReportModal({ internship, onClose, onError, onSaved }: { internship: Internship; onClose: () => void; onError: (m: string) => void; onSaved: () => void }) {
  const { t } = useI18n();
  const [uploading, setUploading] = useState(false);
  const [file, setFile] = useState<File | null>(null);

  useEffect(() => {
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prevOverflow;
    };
  }, []);

  async function onUpload() {
    if (!file) return;
    setUploading(true);
    try {
      const base64 = await readAsBase64(file);
      await apiUploadInternshipReport(internship.id, file.name, base64);
      onSaved();
    } catch (e) {
      onError((e as Error).message);
    } finally {
      setUploading(false);
    }
  }

  return createPortal(
    <div className="fixed inset-0 z-50 grid place-items-center overflow-auto bg-black/60 p-4 backdrop-blur-sm" onClick={onClose}>
      <div onClick={(e) => e.stopPropagation()} className="flex w-full max-w-md flex-col gap-3 rounded-xl bg-white p-6 shadow-xl dark:bg-surface-900">
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-bold">{t('Internship report')}</h2>
          <button onClick={onClose} className="rounded-lg p-1.5 text-surface-400 hover:bg-surface-100 dark:hover:bg-surface-800" aria-label={t('Close')}><X size={18} /></button>
        </div>
        <p className="text-sm text-surface-500">
          {studentLabel(internship)} · {internship.company} · {internship.subject}
        </p>
        {internship.reportFilename ? (
          <>
            <div className="flex items-center justify-between rounded-lg border border-surface-200 px-3 py-2 text-sm dark:border-surface-700">
              <span className="flex min-w-0 items-center gap-2 truncate">
                <FileText size={15} className="shrink-0 text-surface-400" />
                <span className="truncate" title={internship.reportFilename}>{internship.reportFilename}</span>
                {internship.reportFileSize !== null && <span className="shrink-0 text-xs text-surface-400">{t('({size} KB)', { size: (internship.reportFileSize / 1024).toFixed(1) })}</span>}
              </span>
              <CheckCircle2 size={15} className="shrink-0 text-emerald-500" />
            </div>
            <div className="flex gap-2">
              <button
                onClick={() => apiDownloadInternshipReport(internship.id, internship.reportFilename!)}
                className="flex flex-1 items-center justify-center gap-2 rounded-lg bg-brand-600 px-3 py-2 text-sm font-medium text-white hover:bg-brand-700"
              >
                <Download size={14} /> {t('Download report')}
              </button>
              <label className="inline-flex cursor-pointer items-center gap-2 rounded-lg border border-surface-200 px-3 py-2 text-sm font-medium hover:bg-surface-50 dark:border-surface-700 dark:hover:bg-surface-800">
                {uploading ? <Loader2 size={14} className="animate-spin" /> : <Upload size={14} />} {t('Replace')}
                <input type="file" className="hidden" onChange={(e) => { setFile(e.target.files?.[0] ?? null); e.target.value = ''; }} />
              </label>
            </div>
            {file && (
              <button
                onClick={onUpload}
                disabled={uploading}
                className="flex items-center justify-center gap-2 rounded-lg bg-brand-600 px-3 py-2 text-sm font-medium text-white hover:bg-brand-700 disabled:opacity-50"
              >
                {uploading ? <Loader2 size={14} className="animate-spin" /> : <Upload size={14} />} {t('Upload {name}', { name: file.name })}
              </button>
            )}
          </>
        ) : (
          <>
            <label className="flex cursor-pointer flex-col items-center justify-center gap-2 rounded-lg border-2 border-dashed border-surface-300 px-3 py-6 text-sm text-surface-500 hover:bg-surface-50 dark:border-surface-700 dark:hover:bg-surface-800">
              <Upload size={20} />
              {file ? file.name : t('Choose the written report file (PDF)')}
              <input type="file" className="hidden" onChange={(e) => { setFile(e.target.files?.[0] ?? null); e.target.value = ''; }} />
            </label>
            {file && (
              <button
                onClick={onUpload}
                disabled={uploading}
                className="flex items-center justify-center gap-2 rounded-lg bg-brand-600 px-3 py-2 text-sm font-medium text-white hover:bg-brand-700 disabled:opacity-50"
              >
                {uploading ? <Loader2 size={14} className="animate-spin" /> : <Upload size={14} />} {t('Upload report')}
              </button>
            )}
          </>
        )}
      </div>
    </div>,
    modalHost(),
  );
}

function DocumentsModal({ internship, onClose, onError }: { internship: Internship; onClose: () => void; onError: (m: string) => void }) {
  const mayWrite = useSubscription().canWrite('internships');
  const { t } = useI18n();
  const [generating, setGenerating] = useState<InternshipDocumentKind | null>(null);
  const [docs, setDocs] = useState<InternshipDocument[] | null>(null);
  const [uploadKind, setUploadKind] = useState<InternshipDocumentKind>('convention');
  const [uploading, setUploading] = useState(false);
  const [signingId, setSigningId] = useState<string | null>(null);

  const reloadDocs = () => apiListInternshipDocuments(internship.id).then(setDocs).catch(() => undefined);

  useEffect(() => {
    reloadDocs();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [internship.id]);

  useEffect(() => {
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prevOverflow;
    };
  }, []);

  async function open(kind: InternshipDocumentKind) {
    setGenerating(kind);
    try {
      await apiOpenInternshipDocument(internship.id, kind);
    } catch (e) {
      onError((e as Error).message);
    } finally {
      setGenerating(null);
    }
  }

  async function onPickFile(file: File | undefined) {
    if (!file) return;
    setUploading(true);
    try {
      const base64 = await readAsBase64(file);
      await apiUploadInternshipDocument(internship.id, uploadKind, file.name, base64);
      reloadDocs();
    } catch (e) {
      onError((e as Error).message);
    } finally {
      setUploading(false);
    }
  }

  async function onSign(doc: InternshipDocument) {
    setSigningId(doc.id);
    try {
      await apiSignInternshipDocument(internship.id, doc.id);
      reloadDocs();
    } catch (e) {
      onError((e as Error).message);
    } finally {
      setSigningId(null);
    }
  }

  async function onDelete(doc: InternshipDocument) {
    if (!window.confirm(t('Delete “{name}”?', { name: doc.filename }))) return;
    try {
      await apiDeleteInternshipDocument(internship.id, doc.id);
      reloadDocs();
    } catch (e) {
      onError((e as Error).message);
    }
  }

  return createPortal(
    <div className="fixed inset-0 z-50 grid place-items-center overflow-auto bg-black/60 p-4 backdrop-blur-sm" onClick={onClose}>
      <div onClick={(e) => e.stopPropagation()} className="flex max-h-[85vh] w-full max-w-xl flex-col gap-3 rounded-xl bg-white p-6 shadow-xl dark:bg-surface-900">
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-bold">{t('Internship paperwork')}</h2>
          <button onClick={onClose} className="rounded-lg p-1.5 text-surface-400 hover:bg-surface-100 dark:hover:bg-surface-800" aria-label={t('Close')}><X size={18} /></button>
        </div>
        <p className="text-sm text-surface-500">
          {studentLabel(internship)} · {internship.company} · {internship.subject}
        </p>
        <div className="flex flex-col gap-1.5 overflow-y-auto">
          <div className="text-xs font-semibold uppercase tracking-wide text-surface-400">{t('Generate a form')}</div>
          {INTERNSHIP_DOCUMENT_KINDS.map((kind) => (
            <button
              key={kind}
              onClick={() => open(kind)}
              disabled={generating === kind}
              className="flex items-center justify-between rounded-lg border border-surface-200 px-3 py-2 text-sm font-medium hover:bg-surface-50 disabled:opacity-50 dark:border-surface-700 dark:hover:bg-surface-800"
            >
              <span className="flex items-center gap-2"><FileText size={15} className="text-surface-400" /> {t(INTERNSHIP_DOCUMENT_LABELS[kind])}</span>
              {generating === kind && <Loader2 size={14} className="animate-spin text-surface-400" />}
            </button>
          ))}
          {mayWrite && (
            <>
              <div className="mt-2 flex items-center gap-2">
                <select
                  value={uploadKind}
                  onChange={(e) => setUploadKind(e.target.value as InternshipDocumentKind)}
                  className="flex-1 rounded-lg border border-surface-200 bg-white px-2 py-1.5 text-sm dark:border-surface-700 dark:bg-surface-800"
                >
                  {INTERNSHIP_DOCUMENT_KINDS.map((kind) => (
                    <option key={kind} value={kind}>{t(INTERNSHIP_DOCUMENT_LABELS[kind])}</option>
                  ))}
                </select>
                <label className="inline-flex cursor-pointer items-center gap-2 rounded-lg bg-brand-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-brand-700">
                  {uploading ? <Loader2 size={14} className="animate-spin" /> : <Upload size={14} />}
                  {t('Upload signed copy')}
                  <input type="file" className="hidden" onChange={(e) => { onPickFile(e.target.files?.[0]); e.target.value = ''; }} />
                </label>
              </div>
              <div className="text-xs text-surface-400">{t('A signed copy of the paperwork (convention, insurance, ...) is archived here and e-signed by the parent / student.')}</div>
            </>
          )}
          <div className="mt-2 text-xs font-semibold uppercase tracking-wide text-surface-400">{t('Uploaded files')}</div>
          {docs === null && <div className="flex items-center gap-2 py-2 text-sm text-surface-400"><Loader2 size={14} className="animate-spin" /> {t('Loading…')}</div>}
          {docs !== null && docs.length === 0 && <div className="py-2 text-sm text-surface-400">{t('No files uploaded yet.')}</div>}
          {docs?.map((doc) => (
            <div key={doc.id} className="flex items-center justify-between gap-2 rounded-lg border border-surface-200 px-3 py-2 dark:border-surface-700">
              <div className="flex min-w-0 flex-col">
                <span className="truncate text-sm font-medium" title={doc.filename}>{t('{label}: {file}', { label: t(INTERNSHIP_DOCUMENT_LABELS[doc.kind]), file: doc.filename })}</span>
                <span className="text-xs text-surface-500">
                  {doc.signedAt
                    ? <span className="flex items-center gap-1 text-emerald-600 dark:text-emerald-400"><CheckCircle2 size={12} /> {t('Signed by {name}', { name: doc.signedBy ?? '' })}</span>
                    : t('Awaiting signature')}
                </span>
              </div>
              <div className="flex shrink-0 items-center gap-1">
                <button onClick={() => apiDownloadInternshipDocument(doc)} title={t('Download')} className="rounded-lg p-1.5 text-surface-400 hover:bg-surface-100 dark:hover:bg-surface-800"><Download size={15} /></button>
                {mayWrite && !doc.signedAt && (
                  <button onClick={() => onSign(doc)} disabled={signingId === doc.id} title={t('E-sign')} className="rounded-lg p-1.5 text-brand-600 hover:bg-brand-50 dark:text-brand-400 dark:hover:bg-brand-500/10">
                    {signingId === doc.id ? <Loader2 size={15} className="animate-spin" /> : <PenLine size={15} />}
                  </button>
                )}
                {mayWrite && (
                  <button onClick={() => onDelete(doc)} title={t('Delete')} className="rounded-lg p-1.5 text-red-500 hover:bg-red-50 dark:hover:bg-red-500/10"><Trash2 size={15} /></button>
                )}
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>,
    modalHost(),
  );
}

function readAsBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result ?? '');
      resolve(result.includes(',') ? result.split(',')[1] : result);
    };
    reader.onerror = () => reject(new Error(translate('Failed to read file')));
    reader.readAsDataURL(file);
  });
}

/**
 * What the Student column shows. A bare number was printed when the internship's student could not
 * be found, and read as a name (feedback #512) — say what it is instead.
 */
const studentLabel = (i: { studentName: string | null; studentId: string }) => i.studentName ?? translate('Student not found (#{id})', { id: i.studentId });

function InternshipModal({ internship, skillSuggestions = [], onClose, onSaved }: { internship: Internship | null; skillSuggestions?: string[]; onClose: () => void; onSaved: () => void }) {
  const { t } = useI18n();
  const [students, setStudents] = useState<Student[]>([]);
  const [teachers, setTeachers] = useState<Teacher[]>([]);
  const [form, setForm] = useState<InternshipInput>({
    studentId: internship?.studentId ?? '',
    supervisorTeacherId: internship?.supervisorTeacherId ?? undefined,
    company: internship?.company ?? '',
    subject: internship?.subject ?? '',
    description: internship?.description ?? undefined,
    skills: internship?.skills ?? [],
    startDate: internship?.startDate ?? '',
    endDate: internship?.endDate ?? '',
    compensation: internship?.compensation ?? undefined,
    status: internship?.status ?? 'planned',
  });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const { academicYearId } = useAcademicYear();
  useEffect(() => {
    apiListStudents({ academicYearId }).then(setStudents).catch(() => undefined);
    apiListTeachers({ academicYearId }).then(setTeachers).catch(() => undefined);
  }, [academicYearId]);

  useEffect(() => {
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prevOverflow;
    };
  }, []);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      if (internship) {
        const { studentId: _ignored, ...patch } = form;
        await apiUpdateInternship(internship.id, { ...patch, supervisorTeacherId: form.supervisorTeacherId ?? null });
      } else {
        await apiCreateInternship(form);
      }
      onSaved();
    } catch (err) {
      setError((err as Error).message);
      setSaving(false);
    }
  }

  const teacherOptions = teachers.map((tc) => ({ id: String(tc.id), label: tc.name, hint: tc.email ?? null }));
  const input = 'mt-1 w-full rounded-lg border border-surface-200 px-3 py-2 text-sm dark:border-surface-700 dark:bg-surface-800';

  return createPortal(
    <div className="fixed inset-0 z-50 grid place-items-center overflow-auto bg-black/60 p-4 backdrop-blur-sm" onClick={onClose}>
      <form onSubmit={onSubmit} onClick={(e) => e.stopPropagation()} className="flex max-h-[90vh] w-full max-w-lg flex-col gap-3 overflow-y-auto rounded-xl bg-white p-6 shadow-xl dark:bg-surface-900">
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-bold">{internship ? t('Edit internship') : t('New internship')}</h2>
          <button type="button" onClick={onClose} className="rounded-lg p-1.5 text-surface-400 hover:bg-surface-100 dark:hover:bg-surface-800" aria-label={t('Close')}><X size={18} /></button>
        </div>

        {!internship && (
          <StudentPicker
            students={students}
            value={form.studentId}
            onChange={(id) => setForm({ ...form, studentId: id })}
            required
          />
        )}

        <EntityPicker
          label={t('Supervising teacher (optional)')}
          options={teacherOptions}
          value={form.supervisorTeacherId ?? ''}
          onChange={(id) => setForm({ ...form, supervisorTeacherId: id || undefined })}
          placeholder={t('Type a teacher’s name…')}
          emptyText={t('No teacher matches')}
        />

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <label className="text-sm font-medium">
            {t('Company')}
            <input value={form.company} onChange={(e) => setForm({ ...form, company: e.target.value })} required className={input} />
          </label>
          <label className="text-sm font-medium">
            {t('Subject')}
            <input value={form.subject} onChange={(e) => setForm({ ...form, subject: e.target.value })} required className={input} />
          </label>
        </div>

        <label className="text-sm font-medium">
          {t('Description')}
          <textarea value={form.description ?? ''} onChange={(e) => setForm({ ...form, description: e.target.value || undefined })} rows={2} className={input} />
        </label>

        {/* A list of skills is a list, not a paragraph (feedback #513). */}
        <TagInput
          label={t('Target skills')}
          value={form.skills ?? []}
          onChange={(skills) => setForm({ ...form, skills })}
          suggestions={skillSuggestions}
          placeholder={t('E.g. Java, React, SQL…')}
        />

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <label className="text-sm font-medium">
            {t('Start date')}
            <input type="date" value={form.startDate} onChange={(e) => setForm({ ...form, startDate: e.target.value })} required className={input} />
          </label>
          <label className="text-sm font-medium">
            {t('End date')}
            <input type="date" value={form.endDate} onChange={(e) => setForm({ ...form, endDate: e.target.value })} required className={input} />
          </label>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <label className="text-sm font-medium">
            {t('Compensation (optional)')}
            <input
              type="number"
              min={0}
              step="0.01"
              value={form.compensation ?? ''}
              onChange={(e) => setForm({ ...form, compensation: e.target.value === '' ? undefined : Number(e.target.value) })}
              className={input}
            />
          </label>
          <label className="text-sm font-medium">
            {t('Status')}
            <select value={form.status} onChange={(e) => setForm({ ...form, status: e.target.value as InternshipStatus })} className={input}>
              {STATUSES.map((s) => <option key={s} value={s}>{t(STATUS_LABEL[s])}</option>)}
            </select>
          </label>
        </div>

        {error && <p className="text-sm text-red-600">{error}</p>}

        <div className="flex justify-end gap-2 pt-1">
          <button type="button" onClick={onClose} className="rounded-lg px-4 py-2 text-sm font-medium text-surface-600 hover:bg-surface-100 dark:text-surface-300 dark:hover:bg-surface-800">{t('Cancel')}</button>
          <button type="submit" disabled={saving} className="flex items-center gap-2 rounded-lg bg-brand-600 px-4 py-2 text-sm font-semibold text-white hover:bg-brand-700 disabled:opacity-50">
            {saving && <Loader2 size={14} className="animate-spin" />} {t('Save')}
          </button>
        </div>
      </form>
    </div>,
    modalHost(),
  );
}

function EvaluateModal({ internship, onClose, onSaved }: { internship: Internship; onClose: () => void; onSaved: () => void }) {
  const { t } = useI18n();
  const [grade, setGrade] = useState('');
  const [validated, setValidated] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prevOverflow;
    };
  }, []);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      await apiEvaluateInternship(internship.id, Number(grade), validated);
      onSaved();
    } catch (err) {
      setError((err as Error).message);
      setSaving(false);
    }
  }

  return createPortal(
    <div className="fixed inset-0 z-50 grid place-items-center overflow-auto bg-black/60 p-4 backdrop-blur-sm" onClick={onClose}>
      <form onSubmit={onSubmit} onClick={(e) => e.stopPropagation()} className="flex w-full max-w-sm flex-col gap-3 rounded-xl bg-white p-6 shadow-xl dark:bg-surface-900">
        <h2 className="text-lg font-bold">{t('Evaluate internship')}</h2>
        <p className="text-sm text-surface-500">{studentLabel(internship)} · {internship.company}</p>
        <label className="text-sm font-medium">
          {t('Grade (/20)')}
          <input
            type="number"
            min={0}
            max={20}
            step="0.25"
            value={grade}
            onChange={(e) => setGrade(e.target.value)}
            required
            className="mt-1 w-full rounded-lg border border-surface-200 px-3 py-2 text-sm dark:border-surface-700 dark:bg-surface-800"
          />
        </label>
        <label className="flex items-center gap-2 text-sm font-medium">
          <input type="checkbox" checked={validated} onChange={(e) => setValidated(e.target.checked)} className="rounded" />
          {t('Internship validated')}
        </label>
        {error && <p className="text-sm text-red-600">{error}</p>}
        <div className="flex justify-end gap-2 pt-1">
          <button type="button" onClick={onClose} className="rounded-lg px-4 py-2 text-sm font-medium text-surface-600 hover:bg-surface-100 dark:text-surface-300 dark:hover:bg-surface-800">{t('Cancel')}</button>
          <button type="submit" disabled={saving} className="flex items-center gap-2 rounded-lg bg-brand-600 px-4 py-2 text-sm font-semibold text-white hover:bg-brand-700 disabled:opacity-50">
            {saving && <Loader2 size={14} className="animate-spin" />} {t('Save evaluation')}
          </button>
        </div>
      </form>
    </div>,
    modalHost(),
  );
}

function LogbookModal({ internship, onClose, onError }: { internship: Internship; onClose: () => void; onError: (m: string) => void }) {
  const { t, formatDate } = useI18n();
  const user = loadUser();
  const role = user?.role ?? null;
  const isStudent = role === 'Student';
  const canReview = role === 'Admin' || role === 'Manager' || role === 'Teacher';
  const [entries, setEntries] = useState<InternshipLogbookEntry[] | null>(null);
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState({ weekNumber: 1, startDate: '', endDate: '', tasksSummary: '', skillsUsed: '', hoursLogged: '' });

  async function reload() {
    try { setEntries(await apiListInternshipLogbook(internship.id)); } catch (e) { onError((e as Error).message); }
  }
  useEffect(() => { reload(); }, [internship.id]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { const p = document.body.style.overflow; document.body.style.overflow = 'hidden'; return () => { document.body.style.overflow = p; }; }, []);

  async function addEntry(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    try {
      await apiCreateInternshipLogbookEntry(internship.id, {
        studentId: internship.studentId,
        weekNumber: Number(form.weekNumber),
        startDate: form.startDate,
        endDate: form.endDate,
        tasksSummary: form.tasksSummary,
        skillsUsed: form.skillsUsed,
        hoursLogged: Number(form.hoursLogged),
      });
      setForm((f) => ({ ...f, weekNumber: f.weekNumber + 1, tasksSummary: '', skillsUsed: '', hoursLogged: '' }));
      await reload();
    } catch (err) { onError((err as Error).message); } finally { setSaving(false); }
  }

  async function review(entry: InternshipLogbookEntry, status: 'approved' | 'needs_revision') {
    const feedback = window.prompt(t('Supervisor feedback (optional)')) ?? '';
    try { await apiReviewInternshipLogbookEntry(internship.id, entry.id, { status, supervisorFeedback: feedback || null }); await reload(); }
    catch (err) { onError((err as Error).message); }
  }

  const badge = (s: InternshipLogbookEntry['status']) => s === 'approved' ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-300' : s === 'needs_revision' ? 'bg-amber-100 text-amber-700 dark:bg-amber-500/10 dark:text-amber-300' : 'bg-surface-100 text-surface-600 dark:bg-surface-800 dark:text-surface-300';
  const statusLabel = (s: InternshipLogbookEntry['status']) => s === 'approved' ? t('Approved') : s === 'needs_revision' ? t('Needs revision') : t('Submitted');

  return createPortal(
    <div className="fixed inset-0 z-50 grid place-items-center overflow-auto bg-black/60 p-4 backdrop-blur-sm" onClick={onClose}>
      <div onClick={(e) => e.stopPropagation()} className="flex max-h-[90vh] w-full max-w-3xl flex-col gap-4 rounded-xl bg-white p-6 shadow-xl dark:bg-surface-900">
        <div className="flex items-center justify-between">
          <div><h2 className="text-lg font-bold">{t('Weekly logbook')}</h2><p className="text-sm text-surface-500">{studentLabel(internship)} · {internship.company}</p></div>
          <button onClick={onClose} className="rounded-lg p-1.5 text-surface-400 hover:bg-surface-100 dark:hover:bg-surface-800" aria-label={t('Close')}><X size={18} /></button>
        </div>
        <div className="overflow-y-auto rounded-lg border border-surface-200 dark:border-surface-800">
          {entries === null ? <div className="grid h-24 place-items-center text-surface-400"><Loader2 size={18} className="animate-spin" /></div>
            : entries.length === 0 ? <div className="p-6 text-center text-sm text-surface-400">{t('No logbook entries yet.')}</div>
            : <table className="w-full text-sm"><thead><tr className="border-b border-surface-200 text-left text-xs uppercase tracking-wide text-surface-400 dark:border-surface-800"><th className="px-3 py-2">{t('Week')}</th><th className="px-3 py-2">{t('Period')}</th><th className="px-3 py-2">{t('Tasks')}</th><th className="px-3 py-2">{t('Skills')}</th><th className="px-3 py-2">{t('Hours')}</th><th className="px-3 py-2">{t('Status')}</th><th className="px-3 py-2 text-right">{t('Actions')}</th></tr></thead><tbody className="divide-y divide-surface-100 dark:divide-surface-800">
              {entries.map((e) => (
                <tr key={e.id}>
                  <td className="px-3 py-2 font-medium">#{e.weekNumber}</td>
                  <td className="px-3 py-2 text-xs text-surface-500">{formatDate(e.startDate)} → {formatDate(e.endDate)}</td>
                  <td className="px-3 py-2 max-w-xs"><p className="line-clamp-2">{e.tasksSummary}</p>{e.supervisorFeedback && <p className="mt-1 text-xs text-amber-700 dark:text-amber-300">{t('Supervisor feedback')}: {e.supervisorFeedback}</p>}</td>
                  <td className="px-3 py-2 text-xs text-surface-600 dark:text-surface-300">{e.skillsUsed}</td>
                  <td className="px-3 py-2">{e.hoursLogged}</td>
                  <td className="px-3 py-2"><span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${badge(e.status)}`}>{statusLabel(e.status)}</span></td>
                  <td className="px-3 py-2 text-right">{canReview && e.status !== 'approved' && <div className="flex justify-end gap-1"><button onClick={() => review(e, 'approved')} className="rounded-lg px-2 py-1 text-xs font-semibold text-emerald-700 hover:bg-emerald-50 dark:text-emerald-300 dark:hover:bg-emerald-500/10">{t('Approve')}</button><button onClick={() => review(e, 'needs_revision')} className="rounded-lg px-2 py-1 text-xs font-semibold text-amber-700 hover:bg-amber-50 dark:text-amber-300 dark:hover:bg-amber-500/10">{t('Revise')}</button></div>}</td>
                </tr>
              ))}
            </tbody></table>}
        </div>
        {isStudent && (
          <form onSubmit={addEntry} className="rounded-lg border border-surface-200 p-4 dark:border-surface-800">
            <h3 className="mb-3 text-sm font-semibold">{t('Add weekly entry')}</h3>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <label className="text-sm font-medium">{t('Week')}<input type="number" min={1} value={form.weekNumber} onChange={(e) => setForm({ ...form, weekNumber: Number(e.target.value) })} required className="mt-1 w-full rounded-lg border border-surface-200 px-2 py-1.5 text-sm dark:border-surface-700 dark:bg-surface-800" /></label>
              <label className="text-sm font-medium">{t('Hours')}<input type="number" min={0} step="0.5" value={form.hoursLogged} onChange={(e) => setForm({ ...form, hoursLogged: e.target.value })} required className="mt-1 w-full rounded-lg border border-surface-200 px-2 py-1.5 text-sm dark:border-surface-700 dark:bg-surface-800" /></label>
              <label className="text-sm font-medium">{t('Start date')}<input type="date" value={form.startDate} onChange={(e) => setForm({ ...form, startDate: e.target.value })} required className="mt-1 w-full rounded-lg border border-surface-200 px-2 py-1.5 text-sm dark:border-surface-700 dark:bg-surface-800" /></label>
              <label className="text-sm font-medium">{t('End date')}<input type="date" value={form.endDate} onChange={(e) => setForm({ ...form, endDate: e.target.value })} required className="mt-1 w-full rounded-lg border border-surface-200 px-2 py-1.5 text-sm dark:border-surface-700 dark:bg-surface-800" /></label>
            </div>
            <label className="mt-3 block text-sm font-medium">{t('Tasks summary')}<textarea value={form.tasksSummary} onChange={(e) => setForm({ ...form, tasksSummary: e.target.value })} required rows={2} className="mt-1 w-full rounded-lg border border-surface-200 px-3 py-2 text-sm dark:border-surface-700 dark:bg-surface-800" /></label>
            <label className="mt-3 block text-sm font-medium">{t('Skills used')}<input value={form.skillsUsed} onChange={(e) => setForm({ ...form, skillsUsed: e.target.value })} required className="mt-1 w-full rounded-lg border border-surface-200 px-3 py-2 text-sm dark:border-surface-700 dark:bg-surface-800" /></label>
            <div className="mt-3 flex justify-end"><button type="submit" disabled={saving} className="btn-primary">{saving && <Loader2 size={14} className="mr-1.5 animate-spin" />}{t('Submit entry')}</button></div>
          </form>
        )}
      </div>
    </div>,
    modalHost(),
  );
}

function MagicLinkModal({ internship, onClose, onError }: { internship: Internship; onClose: () => void; onError: (m: string) => void }) {
  const { t } = useI18n();
  const [email, setEmail] = useState(internship.professionalSupervisorEmail ?? '');
  const [purpose, setPurpose] = useState<ExternalTokenPurpose>('logbook_review');
  const [saving, setSaving] = useState(false);
  const [hydrating, setHydrating] = useState(false);
  const [result, setResult] = useState<MagicLinkResult | null>(null);

  useEffect(() => { const p = document.body.style.overflow; document.body.style.overflow = 'hidden'; return () => { document.body.style.overflow = p; }; }, []);

  async function generate(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    try { setResult(await apiGenerateInternshipMagicLink(internship.id, { email, purpose })); } catch (err) { onError((err as Error).message); } finally { setSaving(false); }
  }
  async function hydrate() {
    setHydrating(true);
    try { await apiHydrateInternshipConvention(internship.id); onError(t('Convention generated and attached.')); } catch (err) { onError((err as Error).message); } finally { setHydrating(false); }
  }
  const purposeLabel = (p: ExternalTokenPurpose) => p === 'convention_sign' ? t('Sign convention') : p === 'final_evaluation' ? t('Final evaluation') : t('Logbook review');

  return createPortal(
    <div className="fixed inset-0 z-50 grid place-items-center overflow-auto bg-black/60 p-4 backdrop-blur-sm" onClick={onClose}>
      <div onClick={(e) => e.stopPropagation()} className="w-full max-w-lg space-y-4 rounded-xl bg-white p-6 shadow-xl dark:bg-surface-900">
        <div className="flex items-center justify-between"><div><h2 className="text-lg font-bold">{t('External supervisor access')}</h2><p className="text-sm text-surface-500">{studentLabel(internship)} · {internship.company}</p></div><button onClick={onClose} className="rounded-lg p-1.5 text-surface-400 hover:bg-surface-100 dark:hover:bg-surface-800" aria-label={t('Close')}><X size={18} /></button></div>
        <form onSubmit={generate} className="space-y-3 rounded-lg border border-surface-200 p-4 dark:border-surface-800">
          <h3 className="text-sm font-semibold">{t('Generate magic link')}</h3>
          <label className="block text-sm font-medium">{t('Supervisor email')}<input type="email" value={email} onChange={(e) => setEmail(e.target.value)} required className="mt-1 w-full rounded-lg border border-surface-200 px-3 py-2 text-sm dark:border-surface-700 dark:bg-surface-800" /></label>
          <label className="block text-sm font-medium">{t('Purpose')}<select value={purpose} onChange={(e) => setPurpose(e.target.value as ExternalTokenPurpose)} className="mt-1 w-full rounded-lg border border-surface-200 px-3 py-2 text-sm dark:border-surface-700 dark:bg-surface-800"><option value="logbook_review">{t('Logbook review')}</option><option value="convention_sign">{t('Sign convention')}</option><option value="final_evaluation">{t('Final evaluation')}</option></select></label>
          <p className="text-xs text-surface-500">{t('The link expires in 14 days and can be used once.')}</p>
          <button type="submit" disabled={saving} className="btn-primary">{saving ? <Loader2 size={14} className="mr-1.5 animate-spin" /> : <Link2 size={14} className="mr-1.5" />}{t('Generate link')}</button>
        </form>
        {result && (
          <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-4 text-sm dark:border-emerald-500/20 dark:bg-emerald-500/10">
            <p className="font-semibold text-emerald-800 dark:text-emerald-300">{t('Magic link created')} · {purposeLabel(result.purpose)}</p>
            <div className="mt-2 flex items-center gap-2"><input readOnly value={result.token} className="flex-1 rounded-lg border border-emerald-200 bg-white px-2 py-1.5 font-mono text-xs dark:border-emerald-500/30 dark:bg-surface-900" /><button type="button" onClick={() => { navigator.clipboard.writeText(result.token); }} className="rounded-lg p-2 text-emerald-700 hover:bg-emerald-100 dark:text-emerald-300" title={t('Copy')}><Copy size={14} /></button></div>
            <p className="mt-2 text-xs text-emerald-700 dark:text-emerald-400">{t('Share this token with the external supervisor (expires {date}).', { date: new Date(result.expiresAt).toLocaleDateString() })}</p>
          </div>
        )}
        <div className="rounded-lg border border-surface-200 p-4 dark:border-surface-800">
          <h3 className="text-sm font-semibold">{t('Convention hydration')}</h3>
          <p className="mt-1 text-xs text-surface-500">{t('Generate a hydrated convention document with student, company, dates, compensation and supervisor placeholders filled in.')}</p>
          <button type="button" onClick={hydrate} disabled={hydrating} className="mt-3 inline-flex items-center gap-2 rounded-lg border border-surface-200 px-3 py-2 text-sm font-medium hover:bg-surface-50 dark:border-surface-700 dark:hover:bg-surface-800">{hydrating ? <Loader2 size={14} className="animate-spin" /> : <Sparkles size={14} />}{t('Generate hydrated convention')}</button>
        </div>
      </div>
    </div>,
    modalHost(),
  );
}

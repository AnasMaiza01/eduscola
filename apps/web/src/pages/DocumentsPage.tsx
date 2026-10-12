import { useEffect, useState, FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { createPortal } from 'react-dom';
import { modalHost, ConfirmModal } from '../components/ui/Modal';
import { Archive, Inbox, FileText, FileSignature, FileDown, Loader2, Pencil, Plus, RotateCcw, Trash2, Upload, X , Download, Eye } from 'lucide-react';
import { useI18n } from '../i18n';
import { useStaffWrite } from '../hooks/useStaffWrite';
import { downloadCsv } from '../utils/exportCsv';
import { useModuleLabel } from '../hooks/useModuleLabel';
import {
  apiArchiveDocumentRequest,
  apiCreateDocumentType,
  apiDeleteDocumentType,
  apiDeleteDocumentTypeTemplate,
  apiDownloadDocumentTypeTemplate,
  apiListArchivedDocumentRequests,
  apiListDocumentRequests,
  apiListDocumentTypes,
  apiListStudents,
  apiOpenDocumentPdf,
  apiPreviewDocumentTypeTemplate,
  apiRequestDocument,
  apiRestoreDocumentRequest,
  apiUpdateDocumentRequestStatus,
  apiUpdateDocumentType,
  apiUploadDocumentTypeTemplate,
  DOCUMENT_TEMPLATE_CATEGORIES,
  DocumentPdfKind,
  DocumentRequest,
  DocumentRequestStatus,
  DocumentTemplateCategory,
  DocumentType,
  Student,
} from '../api';
import { PageTabs } from '../components/ui/Tabs';

/** Reads a File as base64 (strips the data: URL prefix). */
function readAsBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result ?? '');
      resolve(result.includes(',') ? result.split(',')[1] : result);
    };
    reader.onerror = () => reject(new Error('Failed to read file'));
    reader.readAsDataURL(file);
  });
}

/**
 * Documents administration (/dashboard/documents) — two tabs:
 *  - Requests: student document requests moving through requested → ready →
 *    delivered (or rejected), with per-request PDF generation when the type
 *    maps to a server-rendered template, and the parent e-signature state.
 *  - Types: the document-type catalogue (name, signature requirement, PDF template).
 */

const PDF_KINDS: DocumentPdfKind[] = ['enrollment-certificate', 'success-attestation', 'transcript', 'payment-receipt', 'payment-certificate', 'invoice', 'teacher-payslip', 'attendance-report', 'student-card'];
const STATUS_CLS: Record<DocumentRequestStatus, string> = {
  requested: 'bg-amber-100 text-amber-700 dark:bg-amber-500/10 dark:text-amber-300',
  ready: 'bg-brand-100 text-brand-700 dark:bg-brand-500/10 dark:text-brand-300',
  delivered: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-300',
  rejected: 'bg-red-100 text-red-700 dark:bg-red-500/10 dark:text-red-300',
};
const NEXT_STATUS: Record<DocumentRequestStatus, DocumentRequestStatus[]> = {
  requested: ['ready', 'rejected'],
  ready: ['delivered', 'rejected'],
  delivered: [],
  rejected: [],
};

export function DocumentsPage() {
  // Role-aware heading: "Courses" for staff, "My Courses" for a teacher or
  // student, "My Children's Courses" for a parent — one route, one page.
  const moduleTitle = useModuleLabel('documents');
  const { t } = useI18n();
  const [tab, setTab] = useState<'requests' | 'types'>('requests');
  return (
    <div className="mx-auto flex max-w-6xl flex-col gap-4">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">{moduleTitle}</h1>
        <p className="text-sm text-surface-500">{t('Administrative documents — requests, delivery workflow, e-signatures and PDF generation.')}</p>
      </div>
      <PageTabs
        label="Document sections"
        value={tab}
        onChange={setTab}
        tabs={[
          { key: 'requests' as const, label: t('Requests'), icon: <Inbox size={16} /> },
          { key: 'types' as const, label: t('Document types'), icon: <FileText size={16} /> },
        ]}
      >
        {tab === 'requests' ? <RequestsTab /> : <TypesTab />}
      </PageTabs>
    </div>
  );
}

function RequestsTab() {
  const { t } = useI18n();
  const mayManage = useStaffWrite('documents');
  const [requests, setRequests] = useState<DocumentRequest[]>([]);
  const [filter, setFilter] = useState<DocumentRequestStatus | 'all'>('all');
  const [archived, setArchived] = useState<DocumentRequest[]>([]);
  const [showArchived, setShowArchived] = useState(false);
  const [archiving, setArchiving] = useState<DocumentRequest | null>(null);
  const [archiveBusy, setArchiveBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);

  async function reload() {
    setLoading(true);
    setError(null);
    try {
      setRequests(await apiListDocumentRequests(filter === 'all' ? undefined : { status: filter }));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }
  useEffect(() => {
    reload();
  }, [filter]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (mayManage) apiListArchivedDocumentRequests().then(setArchived).catch(() => setArchived([]));
  }, [mayManage, showArchived]);

  const exportCsv = () => downloadCsv('document-requests', requests, [
    { header: 'ID', value: (r) => r.id },
    { header: 'Student', value: (r) => r.studentName ?? r.studentId },
    { header: 'Document', value: (r) => r.typeName },
    { header: 'Status', value: (r) => r.status },
    { header: 'Requires signature', value: (r) => (r.requiresSignature ? 'yes' : 'no') },
    { header: 'Signed by', value: (r) => r.signedBy },
    { header: 'Signed at', value: (r) => r.signedAt },
    { header: 'Requested', value: (r) => r.createdAt },
    { header: 'Notes', value: (r) => r.notes },
  ]);

  async function setStatus(r: DocumentRequest, status: DocumentRequestStatus) {
    try {
      await apiUpdateDocumentRequestStatus(r.id, status);
      reload();
    } catch (e) {
      setError((e as Error).message);
    }
  }

  async function confirmArchive() {
    if (!archiving) return;
    setArchiveBusy(true);
    try {
      await apiArchiveDocumentRequest(archiving.id);
      setArchiving(null);
      reload();
    } catch (e) {
      setError((e as Error).message);
      setArchiving(null);
    } finally {
      setArchiveBusy(false);
    }
  }

  async function restore(r: DocumentRequest) {
    try {
      await apiRestoreDocumentRequest(r.id);
      const next = await apiListArchivedDocumentRequests().catch(() => [] as DocumentRequest[]);
      setArchived(next);
    } catch (e) {
      setError((e as Error).message);
    }
  }

  const rows = showArchived ? archived : requests;

  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center justify-between">
        <div className="flex gap-2">
          {(['all', 'requested', 'ready', 'delivered', 'rejected'] as const).map((s) => (
            <button
              key={s}
              onClick={() => { setShowArchived(false); setFilter(s); }}
              className={
                'rounded-full px-3 py-1 text-xs font-semibold transition ' +
                (filter === s ? 'bg-brand-600 text-white' : 'bg-surface-100 text-surface-600 hover:bg-surface-200 dark:bg-surface-800 dark:text-surface-300')
              }
            >
              {t(s)}
            </button>
          ))}
          {mayManage && (
            <button
              onClick={() => { setShowArchived((v) => !v); setFilter('all'); }}
              className={
                'flex items-center gap-1 rounded-full px-3 py-1 text-xs font-semibold transition ' +
                (showArchived ? 'bg-surface-800 text-white dark:bg-surface-100 dark:text-surface-900' : 'bg-surface-100 text-surface-600 hover:bg-surface-200 dark:bg-surface-800 dark:text-surface-300')
              }
            >
              <Archive size={13} /> {t('Archived')}
              {archived.length > 0 && <span className="rounded-full bg-brand-600 px-1.5 text-[10px] font-bold text-white">{archived.length}</span>}
            </button>
          )}
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={exportCsv} disabled={rows.length === 0}
            className="flex items-center gap-2 rounded-lg border border-surface-200 px-4 py-2 text-sm font-semibold hover:bg-surface-50 disabled:opacity-40 dark:border-surface-700 dark:hover:bg-surface-800"
            title="Download the current list as a CSV (opens in Excel)"
          >
            <Download size={16} /> {t('Export')}
          </button>
          <button onClick={() => setCreating(true)} className="flex items-center gap-2 rounded-lg bg-brand-600 px-4 py-2 text-sm font-semibold text-white hover:bg-brand-700">
            <Plus size={16} /> {t('New request')}
          </button>
        </div>
      </div>

      {error && <p className="text-sm text-red-600">{error}</p>}

      <div className="overflow-x-auto rounded-xl border border-surface-200 bg-white dark:border-surface-800 dark:bg-surface-900">
        {loading && !showArchived ? (
          <div className="grid h-32 place-items-center text-surface-400"><Loader2 size={20} className="animate-spin" /></div>
        ) : rows.length === 0 ? (
          <div className="grid h-32 place-items-center text-sm text-surface-400">
            <span className="flex items-center gap-2"><FileText size={16} /> {showArchived ? t('The archive is empty.') : t('No document requests')}</span>
          </div>
        ) : (
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-surface-200 text-left text-xs uppercase tracking-wide text-surface-400 dark:border-surface-800">
                <th className="px-4 py-3">{t('Student')}</th>
                <th className="px-4 py-3">{t('Document')}</th>
                <th className="px-4 py-3">{t('Status')}</th>
                <th className="px-4 py-3">{t('Signature')}</th>
                <th className="px-4 py-3">{t('Requested')}</th>
                <th className="px-4 py-3 text-right">{t('Actions')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-surface-100 dark:divide-surface-800">
              {rows.map((r) => (
                <tr key={r.id} className={showArchived ? 'text-surface-400' : ''}>
                  <td className="px-4 py-3 font-medium">{r.studentName ?? r.studentId}</td>
                  <td className="px-4 py-3">
                    <p>{r.typeName}</p>
                    {r.notes && <p className="text-xs text-surface-400">{r.notes}</p>}
                  </td>
                  <td className="px-4 py-3">
                    <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${STATUS_CLS[r.status]}`}>{r.status}</span>
                  </td>
                  <td className="px-4 py-3 text-xs">
                    {!r.requiresSignature ? (
                      <span className="text-surface-400">{t('not required')}</span>
                    ) : r.signedBy ? (
                      <span className="flex items-center gap-1 font-medium text-emerald-600"><FileSignature size={13} /> {r.signedBy}</span>
                    ) : (
                      <span className="font-medium text-amber-600">{t('awaiting parent signature')}</span>
                    )}
                  </td>
                  <td className="px-4 py-3 text-xs text-surface-400">{new Date(r.createdAt).toLocaleDateString()}</td>
                  <td className="px-4 py-3">
                    <div className="flex justify-end gap-1.5">
                      {r.pdfKind && (
                        <button
                          onClick={() => apiOpenDocumentPdf(r.pdfKind!, { studentId: r.studentId }).catch((e) => setError((e as Error).message))}
                          title={t('Generate PDF')}
                          className="flex items-center gap-1 rounded-lg border border-surface-200 px-2.5 py-1 text-xs font-medium hover:bg-surface-50 dark:border-surface-700 dark:hover:bg-surface-800"
                        >
                          <FileDown size={13} /> {t('PDF')}
                        </button>
                      )}
                      {showArchived && mayManage ? (
                        <button
                          onClick={() => restore(r)}
                          title={t('Restore to the active ledger')}
                          className="flex items-center gap-1 rounded-lg border border-surface-200 px-2.5 py-1 text-xs font-medium hover:bg-surface-50 dark:border-surface-700 dark:hover:bg-surface-800"
                        >
                          <RotateCcw size={13} /> {t('Restore')}
                        </button>
                      ) : (
                        <>
                          {/* Advancing a request through requested→ready→delivered/
                              rejected is registrar work: the backend enforces
                              @Roles('Admin','Manager') on PATCH requests/:id/status,
                              so these rendered for everyone and 403'd on click. */}
                          {(mayManage ? NEXT_STATUS[r.status] : []).map((s) => (
                            <button
                              key={s}
                              onClick={() => setStatus(r, s)}
                              className={
                                'rounded-lg px-2.5 py-1 text-xs font-semibold ' +
                                (s === 'rejected'
                                  ? 'text-red-600 hover:bg-red-50 dark:hover:bg-red-500/10'
                                  : 'bg-brand-600 text-white hover:bg-brand-700')
                              }
                            >
                              {s === 'ready' ? t('Mark ready') : s === 'delivered' ? t('Mark delivered') : t('Reject')}
                            </button>
                          ))}
                          {mayManage && (
                            <button
                              onClick={() => setArchiving(r)}
                              title={t('Archive')}
                              className="flex items-center gap-1 rounded-lg border border-surface-200 px-2.5 py-1 text-xs font-medium text-surface-600 hover:bg-surface-100 dark:border-surface-700 dark:text-surface-300 dark:hover:bg-surface-800"
                            >
                              <Archive size={13} /> {t('Archive')}
                            </button>
                          )}
                        </>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {creating && <NewRequestModal onClose={() => setCreating(false)} onSaved={() => { setCreating(false); reload(); }} />}
      {archiving && (
        <ConfirmModal
          title={t('Archive this request?')}
          description={`${archiving.typeName} — ${archiving.studentName ?? archiving.studentId}. ${t('It stays stored but leaves the active ledger.')}`}
          confirmLabel={t('Archive')}
          cancelLabel={t('Cancel')}
          destructive={false}
          busy={archiveBusy}
          onConfirm={() => void confirmArchive()}
          onClose={() => setArchiving(null)}
        />
      )}
    </div>
  );
}

function NewRequestModal({ onClose, onSaved }: { onClose: () => void; onSaved: () => void }) {
  const { t } = useI18n();
  // Staff request on a student's behalf and need the picker. Everyone else is
  // requesting for themselves (or, as a parent, for one of their children) —
  // `apiListStudents` is scope-filtered, so the options ARE the caller's own
  // reachable students. With a single option there is nothing to choose, so the
  // control is replaced by the name. The backend enforces this regardless
  // (documents.controller `assertStudent` on POST /documents/requests); this
  // just stops the UI implying a choice the caller does not have.
  const mayRequestForOthers = useStaffWrite('documents');
  const [students, setStudents] = useState<Student[]>([]);
  const [types, setTypes] = useState<DocumentType[]>([]);
  const [studentId, setStudentId] = useState('');
  const [typeId, setTypeId] = useState('');
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    apiListStudents().then((list) => {
      setStudents(list);
      // Exactly one reachable student (the caller themselves) → preselect it, so
      // a self-service request never depends on picking yourself from a list.
      if (list.length === 1) setStudentId(String(list[0].id));
    }).catch(() => undefined);
    apiListDocumentTypes().then(setTypes).catch(() => undefined);
  }, []);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      await apiRequestDocument({ studentId, typeId, notes: notes || undefined });
      onSaved();
    } catch (err) {
      setError((err as Error).message);
      setSaving(false);
    }
  }

  const input = 'mt-1 w-full rounded-lg border border-surface-200 px-3 py-2 text-sm dark:border-surface-700 dark:bg-surface-800';
  return createPortal(
    <div className="fixed inset-0 z-50 grid place-items-center overflow-auto bg-black/60 p-4 backdrop-blur-sm" onClick={onClose}>
      <form onSubmit={onSubmit} onClick={(e) => e.stopPropagation()} className="flex w-full max-w-md flex-col gap-3 rounded-xl bg-white p-6 shadow-xl dark:bg-surface-900">
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-bold">{t('New document request')}</h2>
          <button type="button" onClick={onClose} className="rounded-lg p-1.5 text-surface-400 hover:bg-surface-100 dark:hover:bg-surface-800" aria-label="Close"><X size={18} /></button>
        </div>
        <label className="text-sm font-medium">
          {t('Student')}
          {!mayRequestForOthers && students.length === 1 ? (
            // Self-service: no choice to make, so show who the request is for.
            <p className={input + ' bg-surface-50 text-surface-600 dark:bg-surface-800 dark:text-surface-300'}>
              {students[0].name}
            </p>
          ) : (
            <select value={studentId} onChange={(e) => setStudentId(e.target.value)} required className={input}>
              <option value="">{t('Select a student…')}</option>
              {students.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
          )}
        </label>
        <label className="text-sm font-medium">
          {t('Document type')}
          <select value={typeId} onChange={(e) => setTypeId(e.target.value)} required className={input}>
            <option value="">{t('Select a type…')}</option>
            {types.map((dt) => <option key={dt.id} value={dt.id}>{dt.name}</option>)}
          </select>
        </label>
        <label className="text-sm font-medium">
          {t('Notes')}
          <textarea value={notes} onChange={(e) => setNotes(e.target.value)} rows={2} className={input} />
        </label>
        {error && <p className="text-sm text-red-600">{error}</p>}
        <div className="flex justify-end gap-2 pt-1">
          <button type="button" onClick={onClose} className="rounded-lg px-4 py-2 text-sm font-medium text-surface-600 hover:bg-surface-100 dark:text-surface-300 dark:hover:bg-surface-800">{t('Cancel')}</button>
          <button type="submit" disabled={saving} className="flex items-center gap-2 rounded-lg bg-brand-600 px-4 py-2 text-sm font-semibold text-white hover:bg-brand-700 disabled:opacity-50">
            {saving && <Loader2 size={14} className="animate-spin" />} {t('Create')}
          </button>
        </div>
      </form>
    </div>,
    modalHost(),
  );
}

function TypesTab() {
  // The type catalogue is registrar configuration, not user data. Backend
  // enforces @Roles('Admin','Manager') on POST/PATCH/DELETE types.
  const mayManage = useStaffWrite('documents');
  const [types, setTypes] = useState<DocumentType[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<DocumentType | null>(null);
  const [creating, setCreating] = useState(false);
  // Destructive actions wait for a themed confirmation (not window.confirm).
  const [pending, setPending] = useState<{ kind: 'delete' | 'template'; type: DocumentType } | null>(null);
  const [pendingBusy, setPendingBusy] = useState(false);
  // Which type's template upload is in flight (disables that row's control only).
  const [uploadingId, setUploadingId] = useState<string | null>(null);

  async function reload() {
    setLoading(true);
    setError(null);
    try {
      setTypes(await apiListDocumentTypes());
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }
  useEffect(() => {
    reload();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  async function confirmPending() {
    if (!pending) return;
    setPendingBusy(true);
    try {
      if (pending.kind === 'delete') await apiDeleteDocumentType(pending.type.id);
      else await apiDeleteDocumentTypeTemplate(pending.type.id);
      setPending(null);
      reload();
    } catch (e) {
      setError((e as Error).message);
      setPending(null);
    } finally {
      setPendingBusy(false);
    }
  }

  async function onUploadTemplate(t: DocumentType, file: File | undefined) {
    if (!file) return;
    setUploadingId(t.id);
    setError(null);
    try {
      const dataBase64 = await readAsBase64(file);
      await apiUploadDocumentTypeTemplate(t.id, { originalName: file.name, mimeType: file.type || undefined, dataBase64 });
      await reload();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setUploadingId(null);
    }
  }

  return (
    <div className="flex flex-col gap-3">
      {/* This tab IS the template manager: uploading a file here is what makes PDF
          generation for a matching kind (receipt/certificate/…) use it instead of
          the built-in layout — but ONLY once it contains {{ }} merge markers.
          A file with none (e.g. a hand-typed dotted-blank form meant for pen-and-
          ink signing) is stored for reference/download only; generation keeps
          using the built-in layout for that kind, deliberately — filling a form
          that has no fill points would mean printing an unfilled copy. */}
      <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-800 dark:border-amber-500/20 dark:bg-amber-500/10 dark:text-amber-300">
        Uploading a template here only changes generated PDFs once it contains
        <code className="mx-1 rounded bg-white/60 px-1 font-mono dark:bg-black/20">{'{{ }}'}</code>
        merge fields (e.g. <code className="rounded bg-white/60 px-1 font-mono dark:bg-black/20">{'{{studentName}}'}</code>). A file with
        “no fillable fields” below is kept for reference only — that document kind keeps using the app’s built-in layout.
      </div>
      {mayManage && (
        <p className="text-xs text-surface-400">
          Whether the organization logo appears on generated PDFs is controlled from{' '}
          <Link to="/dashboard/settings" className="font-medium text-brand-600 hover:underline dark:text-brand-300">Settings</Link>
          {' '}(“Show logo on generated documents”, under the logo uploader).
        </p>
      )}
      {mayManage && (
        <div className="flex justify-end">
          <button onClick={() => setCreating(true)} className="flex items-center gap-2 rounded-lg bg-brand-600 px-4 py-2 text-sm font-semibold text-white hover:bg-brand-700">
            <Plus size={16} /> New type
          </button>
        </div>
      )}
      {error && <p className="text-sm text-red-600">{error}</p>}
      <div className="overflow-x-auto rounded-xl border border-surface-200 bg-white dark:border-surface-800 dark:bg-surface-900">
        {loading ? (
          <div className="grid h-32 place-items-center text-surface-400"><Loader2 size={20} className="animate-spin" /></div>
        ) : types.length === 0 ? (
          <div className="grid h-32 place-items-center text-sm text-surface-400">No document types yet — create one (e.g. “Certificat de scolarité”).</div>
        ) : (
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-surface-200 text-left text-xs uppercase tracking-wide text-surface-400 dark:border-surface-800">
                <th className="px-4 py-3">Name</th>
                <th className="px-4 py-3">Description</th>
                <th className="px-4 py-3">Category</th>
                <th className="px-4 py-3">Signature</th>
                <th className="px-4 py-3">PDF template</th>
                <th className="px-4 py-3">Custom template</th>
                <th className="px-4 py-3">Placeholders</th>
                <th className="px-4 py-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-surface-100 dark:divide-surface-800">
              {types.map((t) => (
                <tr key={t.id} className={t.isActive ? undefined : 'opacity-50'}>
                  <td className="px-4 py-3 font-medium">{t.name}{!t.isActive && <span className="ml-1.5 text-xs font-normal text-surface-400">(inactive)</span>}</td>
                  <td className="px-4 py-3 text-surface-500">{t.description ?? '—'}</td>
                  <td className="px-4 py-3 text-xs">{t.category ?? '—'}</td>
                  <td className="px-4 py-3 text-xs">{t.requiresSignature ? 'parent signature required' : '—'}</td>
                  <td className="px-4 py-3 text-xs">{t.pdfKind ?? 'manual'}</td>
                  <td className="px-4 py-3">
                    {t.templateFilename ? (
                      <div className="flex items-center gap-1">
                        <button
                          onClick={() => apiDownloadDocumentTypeTemplate(t.id).catch((e) => setError((e as Error).message))}
                          title={t.templateFilename}
                          className="flex max-w-[10rem] items-center gap-1 truncate text-xs font-medium text-brand-600 hover:underline"
                        >
                          <Download size={12} className="shrink-0" /> <span className="truncate">{t.templateFilename}</span>
                        </button>
                        {t.fileType && (
                          <button
                            onClick={() => apiPreviewDocumentTypeTemplate(t.id).catch((e) => setError((e as Error).message))}
                            title="Preview with sample data"
                            className="rounded-lg p-1 text-surface-400 hover:bg-surface-100 hover:text-brand-600 dark:hover:bg-surface-800"
                          >
                            <Eye size={12} />
                          </button>
                        )}
                        {mayManage && (
                          <button onClick={() => setPending({ kind: 'template', type: t })} title="Remove template" className="rounded-lg p-1 text-surface-400 hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-500/10">
                            <Trash2 size={12} />
                          </button>
                        )}
                      </div>
                    ) : mayManage ? (
                      <label className="inline-flex cursor-pointer items-center gap-1 text-xs font-medium text-brand-600 hover:underline">
                        {uploadingId === t.id ? <Loader2 size={12} className="animate-spin" /> : <Upload size={12} />} Upload
                        <input
                          type="file"
                          className="hidden"
                          disabled={uploadingId === t.id}
                          onChange={(e) => { onUploadTemplate(t, e.target.files?.[0]); e.target.value = ''; }}
                        />
                      </label>
                    ) : (
                      <span className="text-xs text-surface-400">—</span>
                    )}
                  </td>
                  <td className="max-w-[12rem] px-4 py-3 text-xs text-surface-500">
                    {t.templateFilename ? (
                      t.placeholders.length ? (
                        t.placeholders.join(', ')
                      ) : (
                        <span className="text-amber-600 dark:text-amber-400" title="No {{ }} merge fields found in this file — the built-in layout is used for generation instead.">
                          no fillable fields — built-in layout used
                        </span>
                      )
                    ) : (
                      '—'
                    )}
                  </td>
                  <td className="px-4 py-3">
                    <div className="flex justify-end gap-1">
                      {mayManage ? (<>
                        <button onClick={() => setEditing(t)} className="rounded-lg p-1.5 text-surface-400 hover:bg-surface-100 dark:hover:bg-surface-800"><Pencil size={14} /></button>
                        <button onClick={() => setPending({ kind: 'delete', type: t })} className="rounded-lg p-1.5 text-surface-400 hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-500/10"><Trash2 size={14} /></button>
                      </>) : <span className="text-xs text-surface-400">—</span>}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
      {(creating || editing) && (
        <TypeModal type={editing} onClose={() => { setCreating(false); setEditing(null); }} onSaved={() => { setCreating(false); setEditing(null); reload(); }} />
      )}
      {pending && (
        <ConfirmModal
          title={pending.kind === 'delete' ? 'Delete this document type?' : 'Remove the uploaded template?'}
          description={pending.kind === 'delete'
            ? `"${pending.type.name}" — its requests will be removed too.`
            : `"${pending.type.name}" — the built-in layout is used again.`}
          confirmLabel={pending.kind === 'delete' ? 'Delete' : 'Remove'}
          busy={pendingBusy}
          onConfirm={() => void confirmPending()}
          onClose={() => setPending(null)}
        />
      )}
    </div>
  );
}

function TypeModal({ type, onClose, onSaved }: { type: DocumentType | null; onClose: () => void; onSaved: () => void }) {
  const [name, setName] = useState(type?.name ?? '');
  const [description, setDescription] = useState(type?.description ?? '');
  const [requiresSignature, setRequiresSignature] = useState(type?.requiresSignature ?? false);
  const [pdfKind, setPdfKind] = useState<DocumentPdfKind | ''>(type?.pdfKind ?? '');
  const [category, setCategory] = useState<DocumentTemplateCategory | ''>(type?.category ?? '');
  const [isActive, setIsActive] = useState(type?.isActive ?? true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      if (type) {
        await apiUpdateDocumentType(type.id, { name, description: description || null, requiresSignature, pdfKind: pdfKind || null, category: category || null, isActive });
      } else {
        await apiCreateDocumentType({ name, description: description || undefined, requiresSignature, pdfKind: pdfKind || undefined, category: category || undefined, isActive });
      }
      onSaved();
    } catch (err) {
      setError((err as Error).message);
      setSaving(false);
    }
  }

  const input = 'mt-1 w-full rounded-lg border border-surface-200 px-3 py-2 text-sm dark:border-surface-700 dark:bg-surface-800';
  return createPortal(
    <div className="fixed inset-0 z-50 grid place-items-center overflow-auto bg-black/60 p-4 backdrop-blur-sm" onClick={onClose}>
      <form onSubmit={onSubmit} onClick={(e) => e.stopPropagation()} className="flex w-full max-w-md flex-col gap-3 rounded-xl bg-white p-6 shadow-xl dark:bg-surface-900">
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-bold">{type ? 'Edit document type' : 'New document type'}</h2>
          <button type="button" onClick={onClose} className="rounded-lg p-1.5 text-surface-400 hover:bg-surface-100 dark:hover:bg-surface-800" aria-label="Close"><X size={18} /></button>
        </div>
        <label className="text-sm font-medium">
          Name
          <input value={name} onChange={(e) => setName(e.target.value)} required placeholder="e.g. Certificat de scolarité" className={input} />
        </label>
        <label className="text-sm font-medium">
          Description
          <textarea value={description} onChange={(e) => setDescription(e.target.value)} rows={2} className={input} />
        </label>
        <label className="flex items-center gap-2 text-sm font-medium">
          <input type="checkbox" checked={requiresSignature} onChange={(e) => setRequiresSignature(e.target.checked)} className="rounded" />
          Requires parent e-signature
        </label>
        <label className="text-sm font-medium">
          PDF template (optional — enables one-click generation)
          <select value={pdfKind} onChange={(e) => setPdfKind(e.target.value as DocumentPdfKind | '')} className={input}>
            <option value="">manual document</option>
            {PDF_KINDS.map((k) => <option key={k} value={k}>{k}</option>)}
          </select>
        </label>
        <label className="text-sm font-medium">
          Category <span className="font-normal text-surface-400">(for organizing the catalogue only)</span>
          <select value={category} onChange={(e) => setCategory(e.target.value as DocumentTemplateCategory | '')} className={input}>
            <option value="">none</option>
            {DOCUMENT_TEMPLATE_CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}
          </select>
        </label>
        <label className="flex items-center gap-2 text-sm font-medium">
          <input type="checkbox" checked={isActive} onChange={(e) => setIsActive(e.target.checked)} className="rounded" />
          Active <span className="font-normal text-surface-400">(uncheck to stop this template's file from overriding the generated PDF, without deleting it)</span>
        </label>
        {error && <p className="text-sm text-red-600">{error}</p>}
        <div className="flex justify-end gap-2 pt-1">
          <button type="button" onClick={onClose} className="rounded-lg px-4 py-2 text-sm font-medium text-surface-600 hover:bg-surface-100 dark:text-surface-300 dark:hover:bg-surface-800">Cancel</button>
          <button type="submit" disabled={saving} className="flex items-center gap-2 rounded-lg bg-brand-600 px-4 py-2 text-sm font-semibold text-white hover:bg-brand-700 disabled:opacity-50">
            {saving && <Loader2 size={14} className="animate-spin" />} Save
          </button>
        </div>
      </form>
    </div>,
    modalHost(),
  );
}

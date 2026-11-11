import { useEffect, useRef, useState, FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { createPortal } from 'react-dom';
import { Document, HeadingLevel, Packer, Paragraph, TextRun } from 'docx';
import { useAuth } from '../auth';
import { modalHost, ConfirmModal, Modal } from '../components/ui/Modal';
import { Archive, Inbox, FileText, FileSignature, FileDown, Loader2, Pencil, Plus, RotateCcw, Trash2, Upload, X , Download, Eye } from 'lucide-react';
import { msg, useI18n, type TranslationKey } from '../i18n';
import { translate } from '../i18n/runtime';
import { useStaffWrite } from '../hooks/useStaffWrite';
import { downloadCsv } from '../utils/exportCsv';
import { useModuleLabel } from '../hooks/useModuleLabel';
import { Pager, usePaged } from '../components/ui/Pager';
import {
  apiArchiveDocumentRequest,
  apiCreateDocumentType,
  apiDownloadDocumentRequestPdf,
  apiDownloadEditedDocumentRequestPdf,
  apiDeleteDocumentType,
  apiDeleteDocumentTypeTemplate,
  apiDeleteGeneratedDocumentTemplate,
  apiDownloadDocumentTypeTemplate,
  apiDownloadGeneratedDocumentTemplate,
  apiGetDocumentEditorPlaceholders,
  apiListArchivedDocumentRequests,
  apiListDocumentRequests,
  apiListDocumentTypes,
  apiListGeneratedDocumentTemplates,
  apiListStudents,
  apiOpenDocumentPdf,
  apiPreviewDocumentTypeTemplate,
  apiRequestDocument,
  apiRestoreDocumentRequest,
  apiUpdateDocumentRequestStatus,
  apiUploadEditedDocumentRequestPdf,
  apiUpdateDocumentType,
  apiUploadDocumentTypeTemplate,
  apiUploadGeneratedDocumentTemplate,
  DOCUMENT_TEMPLATE_CATEGORIES,
  GENERATED_DOCUMENT_TEMPLATE_KINDS,
  DocumentPdfKind,
  DocumentRequest,
  DocumentRequestStatus,
  DocumentTemplateCategory,
  DocumentTemplateBlockType,
  DocumentTemplateContent,
  DocumentType,
  GeneratedDocumentTemplateCatalogEntry,
  GeneratedDocumentTemplateKind,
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
    reader.onerror = () => reject(new Error(translate('Failed to read file')));
    reader.readAsDataURL(file);
  });
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result ?? '');
      resolve(result.includes(',') ? result.split(',')[1] : result);
    };
    reader.onerror = () => reject(new Error(translate('Failed to read file')));
    reader.readAsDataURL(blob);
  });
}

async function buildDocxFromEditor(template: DocumentTemplateContent, title: string): Promise<Blob> {
  const children = template.blocks.map((block) => {
    const text = block.text ?? '';
    if (block.type === 'heading') {
      return new Paragraph({
        heading: HeadingLevel.HEADING_2,
        spacing: { after: 200, before: 120 },
        children: [new TextRun({ text, bold: true, size: 32 })],
      });
    }
    if (block.type === 'bullet') {
      return new Paragraph({
        bullet: { level: 0 },
        spacing: { after: 120 },
        children: [new TextRun({ text, size: 24 })],
      });
    }
    return new Paragraph({
      spacing: { after: 160 },
      children: [new TextRun({ text, size: 24 })],
    });
  });
  const doc = new Document({
    title: title || undefined,
    sections: [{ properties: {}, children: children.length ? children : [new Paragraph({ children: [new TextRun('')] })] }],
  });
  return Packer.toBlob(doc);
}

/**
 * Documents administration (/dashboard/documents) — two tabs:
 *  - Requests: student document requests moving through requested → ready →
 *    delivered (or rejected), with per-request PDF generation when the type
 *    maps to a server-rendered template, and the parent e-signature state.
 *  - Types: the document-type catalogue (name, signature requirement, PDF template).
 */

const PDF_KINDS: DocumentPdfKind[] = ['enrollment-certificate', 'success-attestation', 'transcript', 'payment-receipt', 'payment-certificate', 'invoice', 'teacher-payslip', 'attendance-report', 'student-card'];
const STUDENT_REQUEST_PDF_KINDS = new Set<DocumentPdfKind>([
  'enrollment-certificate',
  'success-attestation',
  'transcript',
  'payment-certificate',
  'attendance-report',
  'student-card',
]);
const STATUS_CLS: Record<DocumentRequestStatus, string> = {
  requested: 'bg-amber-100 text-amber-700 dark:bg-amber-500/10 dark:text-amber-300',
  ready: 'bg-brand-100 text-brand-700 dark:bg-brand-500/10 dark:text-brand-300',
  delivered: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-300',
  rejected: 'bg-red-100 text-red-700 dark:bg-red-500/10 dark:text-red-300',
};
const STATUS_LABEL: Record<DocumentRequestStatus | 'all', TranslationKey> = {
  all: msg('request::All'),
  requested: msg('request::Requested'),
  ready: msg('request::Ready'),
  delivered: msg('request::Delivered'),
  rejected: msg('request::Rejected'),
};
const PDF_KIND_LABEL: Record<DocumentPdfKind, TranslationKey> = {
  'enrollment-certificate': msg('Enrollment certificate'),
  'success-attestation': msg('Pass certificate'),
  transcript: msg('Transcript'),
  'payment-receipt': msg('Payment receipt'),
  'payment-certificate': msg('Payment certificate'),
  invoice: msg('Invoice'),
  'teacher-payslip': msg('Teacher payslip'),
  'attendance-report': msg('Attendance report'),
  'student-card': msg('Student card'),
};
const LEGACY_DOCUMENT_TYPE_LABEL: Record<string, TranslationKey> = {
  attestation_inscription: msg('Enrollment certificate'),
  attestation_presence: msg('Attendance certificate'),
};
const GENERATED_KIND_LABEL: Record<GeneratedDocumentTemplateKind, TranslationKey> = {
  'enrollment-certificate': msg('Enrollment certificate'),
  'success-attestation': msg('Pass certificate'),
  transcript: msg('Transcript'),
  'payment-receipt': msg('Payment receipt'),
  'payment-certificate': msg('Payment certificate'),
  invoice: msg('Invoice'),
  'teacher-payslip': msg('Teacher payslip'),
  'attendance-report': msg('Attendance report'),
  'student-card': msg('Student card'),
  'payment-sheet': msg('Payment sheet'),
  'student-invoice': msg('Student invoice'),
  'grade-report': msg('Grade report'),
  'class-grade-sheet': msg('Class grade sheet'),
  'exam-convocation': msg('Exam convocation'),
  'module-sheet': msg('Module sheet'),
  'course-sheet': msg('Course sheet'),
  'deliberation-pv': msg('Deliberation PV'),
  'deliberation-laureat': msg('Laureates list'),
  'deliberation-rattrapage': msg('Resit convocation'),
  'deliberation-emargement': msg('Attendance sheet'),
  timetable: msg('Timetable'),
  'internship-convention': msg('Internship agreement'),
  'internship-demande': msg('Internship request'),
  'internship-attestation-assurance': msg('Internship insurance certificate'),
  'internship-livret': msg('Internship logbook'),
  'internship-journal': msg('Internship journal'),
  'internship-fiche-evaluation': msg('Internship evaluation form'),
  'internship-autorisation-pfe': msg('Final-project authorization'),
  'internship-charte': msg('Internship charter'),
  'internship-cahier-charges': msg('Internship specifications'),
};
const CATEGORY_LABEL: Record<DocumentTemplateCategory, TranslationKey> = {
  payment: msg('Payment'),
  certificate: msg('Certificate'),
  internship: msg('Internship'),
  attendance: msg('Attendance'),
  enrollment: msg('Enrollment'),
};
const NEXT_STATUS: Record<DocumentRequestStatus, DocumentRequestStatus[]> = {
  requested: ['ready', 'rejected'],
  ready: ['delivered', 'rejected'],
  delivered: [],
  rejected: [],
};

export function DocumentsPage() {
  const { user } = useAuth();
  const isStaff = user?.role === 'Admin' || user?.role === 'Manager';
  // Role-aware heading: "Courses" for staff, "My Courses" for a teacher or
  // student, "My Children's Courses" for a parent — one route, one page.
  const moduleTitle = useModuleLabel('documents');
  const { t } = useI18n();
  const [tab, setTab] = useState<'requests' | 'types' | 'generated'>(() => isStaff ? 'generated' : 'requests');
  const activeTab = isStaff ? tab : 'requests';
  const tabs = [
    { key: 'requests' as const, label: t('Requests'), icon: <Inbox size={16} /> },
    ...(isStaff ? [
      { key: 'types' as const, label: t('Document types'), icon: <FileText size={16} /> },
      { key: 'generated' as const, label: t('Generated PDFs'), icon: <FileDown size={16} /> },
    ] : []),
  ];
  return (
    <div className="mx-auto flex max-w-6xl flex-col gap-4">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">{moduleTitle}</h1>
        <p className="text-sm text-surface-500">{t('Administrative documents — requests, delivery workflow, e-signatures and PDF generation.')}</p>
      </div>
      <PageTabs
        label={t('Document sections')}
        value={activeTab}
        onChange={setTab}
        tabs={tabs}
      >
        {activeTab === 'requests' ? <RequestsTab /> : activeTab === 'types' ? <TypesTab /> : <GeneratedTemplatesTab />}
      </PageTabs>
    </div>
  );
}

function GeneratedTemplatesTab() {
  const { t } = useI18n();
  const { user } = useAuth();
  const mayManage = user?.role === 'Admin';
  const [entries, setEntries] = useState<GeneratedDocumentTemplateCatalogEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [uploadingKind, setUploadingKind] = useState<GeneratedDocumentTemplateKind | null>(null);
  const [pendingKind, setPendingKind] = useState<GeneratedDocumentTemplateKind | null>(null);
  const [pendingBusy, setPendingBusy] = useState(false);

  async function reload() {
    setLoading(true);
    setError(null);
    try {
      setEntries(await apiListGeneratedDocumentTemplates());
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }
  useEffect(() => {
    void reload();
  }, []);

  async function onUpload(kind: GeneratedDocumentTemplateKind, file: File | undefined) {
    if (!file) return;
    setUploadingKind(kind);
    setError(null);
    try {
      const dataBase64 = await readAsBase64(file);
      await apiUploadGeneratedDocumentTemplate(kind, {
        originalName: file.name,
        mimeType: file.type || undefined,
        dataBase64,
      });
      await reload();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setUploadingKind(null);
    }
  }

  async function removeTemplate() {
    if (!pendingKind) return;
    setPendingBusy(true);
    try {
      await apiDeleteGeneratedDocumentTemplate(pendingKind);
      setPendingKind(null);
      await reload();
    } catch (e) {
      setError((e as Error).message);
      setPendingKind(null);
    } finally {
      setPendingBusy(false);
    }
  }

  const entryByKind = new Map(entries.map((entry) => [entry.kind, entry]));
  return (
    <div className="flex flex-col gap-3">
      <p className="text-sm text-surface-500">
        {t('Configure the PDF generated by each module. Templates are stored separately for each school.')}
      </p>
      <div className="rounded-xl border border-brand-200 bg-brand-50 px-4 py-3 text-xs text-brand-800 dark:border-brand-500/20 dark:bg-brand-500/10 dark:text-brand-200">
        {t('DOCX templates support repeating tables with {{#items}} and {{/items}}. PDFs must contain named form fields and support fixed fields only.')}
      </div>
      {error && <p className="text-sm text-red-600">{error}</p>}
      <div className="overflow-x-auto rounded-xl border border-surface-200 bg-white dark:border-surface-800 dark:bg-surface-900">
        {loading ? (
          <div className="grid h-32 place-items-center text-surface-400"><Loader2 size={20} className="animate-spin" /></div>
        ) : (
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-surface-200 text-left text-xs uppercase tracking-wide text-surface-400 dark:border-surface-800">
                <th className="px-4 py-3">{t('Generated document')}</th>
                <th className="px-4 py-3">{t('Current template')}</th>
                <th className="px-4 py-3">{t('Placeholders')}</th>
                {mayManage && <th className="px-4 py-3 text-right">{t('Actions')}</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-surface-100 dark:divide-surface-800">
              {GENERATED_DOCUMENT_TEMPLATE_KINDS.map((kind) => {
                const entry = entryByKind.get(kind);
                const template = entry?.template;
                const legacyType = entry?.legacyType;
                const placeholderText = template?.placeholders.length
                  ? template.placeholders.join(', ')
                  : legacyType?.placeholders.length
                    ? legacyType.placeholders.join(', ')
                    : '';
                return (
                  <tr key={kind}>
                    <td className="px-4 py-3 font-medium">{t(GENERATED_KIND_LABEL[kind])}</td>
                    <td className="px-4 py-3 text-xs">
                      {template ? (
                        <button
                          onClick={() => apiDownloadGeneratedDocumentTemplate(kind, template.filename).catch((e) => setError((e as Error).message))}
                          title={template.filename}
                          className="flex max-w-[16rem] items-center gap-1 truncate font-medium text-brand-600 hover:underline"
                        >
                          <Download size={12} className="shrink-0" />
                          <span className="truncate">{template.filename}</span>
                        </button>
                      ) : legacyType ? (
                        <span className="text-surface-500">{t('Document-type template: {name}', { name: legacyType.name })}</span>
                      ) : (
                        <span className="text-surface-400">{t('Built-in layout')}</span>
                      )}
                    </td>
                    <td className="max-w-[18rem] px-4 py-3 text-xs text-surface-500" title={placeholderText || undefined}>
                      {placeholderText ? <span className="block max-w-[18rem] truncate">{placeholderText}</span> : '—'}
                    </td>
                    {mayManage && (
                      <td className="px-4 py-3">
                        <div className="flex justify-end gap-2">
                          <label className="inline-flex cursor-pointer items-center gap-1 text-xs font-medium text-brand-600 hover:underline">
                            {uploadingKind === kind ? <Loader2 size={12} className="animate-spin" /> : <Upload size={12} />}
                            {template ? t('Replace') : t('Upload')}
                            <input
                              type="file"
                              accept=".docx,.pdf"
                              className="hidden"
                              disabled={uploadingKind === kind}
                              onChange={(event) => {
                                void onUpload(kind, event.target.files?.[0]);
                                event.target.value = '';
                              }}
                            />
                          </label>
                          {template && (
                            <button
                              onClick={() => setPendingKind(kind)}
                              title={t('Remove template')}
                              className="rounded-lg p-1 text-surface-400 hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-500/10"
                            >
                              <Trash2 size={12} />
                            </button>
                          )}
                        </div>
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>
      {pendingKind && (
        <ConfirmModal
          title={t('Remove the generated-document template?')}
          description={t('Generated PDFs will use the document-type template, if one is set, or the built-in layout.')}
          confirmLabel={t('Remove')}
          busy={pendingBusy}
          onConfirm={() => void removeTemplate()}
          onClose={() => setPendingKind(null)}
        />
      )}
    </div>
  );
}

function RequestsTab() {
  const { t, formatDate } = useI18n();
  const { user } = useAuth();
  const isStaff = user?.role === 'Admin' || user?.role === 'Manager';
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
  const [uploadingRequestId, setUploadingRequestId] = useState<string | null>(null);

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

  const documentTypeName = (name: string) => {
    const label = LEGACY_DOCUMENT_TYPE_LABEL[name];
    return label ? t(label) : name;
  };
  const exportCsv = () => downloadCsv('document-requests', requests, [
    { header: 'ID', value: (r) => r.id },
    { header: 'Student', value: (r) => r.studentName ?? r.studentId },
    { header: 'Document', value: (r) => documentTypeName(r.typeName) },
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

  async function uploadEditedPdf(request: DocumentRequest, file: File | undefined) {
    if (!file) return;
    setUploadingRequestId(request.id);
    setError(null);
    try {
      await apiUploadEditedDocumentRequestPdf(request.id, {
        filename: file.name,
        dataBase64: await readAsBase64(file),
      });
      await reload();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setUploadingRequestId(null);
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
  const paged = usePaged(rows);
  useEffect(() => {
    paged.setPage(1);
  }, [filter, showArchived, paged.setPage]);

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
              {t(STATUS_LABEL[s])}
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
              <Archive size={13} /> {t('requests::Archived')}
              {archived.length > 0 && <span className="rounded-full bg-brand-600 px-1.5 text-[10px] font-bold text-white">{archived.length}</span>}
            </button>
          )}
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={exportCsv} disabled={rows.length === 0}
            className="flex items-center gap-2 rounded-lg border border-surface-200 px-4 py-2 text-sm font-semibold hover:bg-surface-50 disabled:opacity-40 dark:border-surface-700 dark:hover:bg-surface-800"
            title={t('Download the current list as a CSV (opens in Excel)')}
          >
            <Download size={16} /> {t('Export')}
          </button>
          {user?.role !== 'Admin' && (
            <button onClick={() => setCreating(true)} className="flex items-center gap-2 rounded-lg bg-brand-600 px-4 py-2 text-sm font-semibold text-white hover:bg-brand-700">
              <Plus size={16} /> {t('New request')}
            </button>
          )}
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
              {paged.rows.map((r) => (
                <tr key={r.id} className={showArchived ? 'text-surface-400' : ''}>
                  <td className="px-4 py-3 font-medium">
                    {isStaff ? (
                      <Link to={`/dashboard/students/${r.studentId}`} className="text-brand-600 hover:underline dark:text-brand-400">
                        {r.studentName ?? r.studentId}
                      </Link>
                    ) : (
                      r.studentName ?? r.studentId
                    )}
                  </td>
                  <td className="px-4 py-3">
                    <p>{documentTypeName(r.typeName)}</p>
                    {r.notes && <p className="text-xs text-surface-400">{r.notes}</p>}
                  </td>
                  <td className="px-4 py-3">
                    <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${STATUS_CLS[r.status]}`}>{STATUS_LABEL[r.status] ? t(STATUS_LABEL[r.status]) : r.status}</span>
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
                  <td className="px-4 py-3 text-xs text-surface-400">{formatDate(r.createdAt)}</td>
                  <td className="px-4 py-3">
                    <div className="flex justify-end gap-1.5">
                      {mayManage && !showArchived && r.pdfKind && (
                        <button
                          onClick={() => apiOpenDocumentPdf(r.pdfKind!, { studentId: r.studentId }).catch((e) => setError((e as Error).message))}
                          title={t('Generate PDF')}
                          className="flex items-center gap-1 rounded-lg border border-surface-200 px-2.5 py-1 text-xs font-medium hover:bg-surface-50 dark:border-surface-700 dark:hover:bg-surface-800"
                        >
                          <FileDown size={13} /> {t('PDF')}
                        </button>
                      )}
                      {mayManage && !showArchived && r.editedDocumentFilename && (
                        <button
                          onClick={() => apiDownloadEditedDocumentRequestPdf(r.id).catch((e) => setError((e as Error).message))}
                          title={t('Download edited PDF')}
                          className="flex items-center gap-1 rounded-lg border border-surface-200 px-2.5 py-1 text-xs font-medium hover:bg-surface-50 dark:border-surface-700 dark:hover:bg-surface-800"
                        >
                          <FileDown size={13} /> {t('Edited PDF')}
                        </button>
                      )}
                      {mayManage && !showArchived && !['delivered', 'rejected'].includes(r.status) && (
                        <label
                          title={t('Generate or download the PDF, edit it in your document editor, then upload the corrected PDF before marking ready.')}
                          className="flex cursor-pointer items-center gap-1 rounded-lg border border-surface-200 px-2.5 py-1 text-xs font-medium hover:bg-surface-50 dark:border-surface-700 dark:hover:bg-surface-800"
                        >
                          {uploadingRequestId === r.id ? <Loader2 size={13} className="animate-spin" /> : <Upload size={13} />}
                          {uploadingRequestId === r.id
                            ? t('Uploading…')
                            : r.editedDocumentFilename
                              ? t('Replace edited PDF')
                              : t('Upload edited PDF')}
                          <input
                            type="file"
                            accept="application/pdf,.pdf"
                            className="hidden"
                            disabled={uploadingRequestId !== null}
                            onChange={(event) => {
                              void uploadEditedPdf(r, event.target.files?.[0]);
                              event.target.value = '';
                            }}
                          />
                        </label>
                      )}
                      {!mayManage && r.status === 'ready' && (r.editedDocumentFilename || (r.pdfKind && STUDENT_REQUEST_PDF_KINDS.has(r.pdfKind))) && (
                        <button
                          onClick={() => apiDownloadDocumentRequestPdf(r.id).catch((e) => setError((e as Error).message))}
                          title={t('Download PDF')}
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
        <Pager paged={paged} />
      </div>

      {creating && <NewRequestModal onClose={() => setCreating(false)} onSaved={() => { setCreating(false); reload(); }} />}
      {archiving && (
        <ConfirmModal
          title={t('Archive this request?')}
          description={t('{type} ({student}). It stays stored but leaves the active ledger.', { type: archiving.typeName, student: archiving.studentName ?? archiving.studentId })}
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
    apiListDocumentTypes().then((list) => setTypes(list.filter((type) => type.isActive))).catch(() => undefined);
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
          <button type="button" onClick={onClose} className="rounded-lg p-1.5 text-surface-400 hover:bg-surface-100 dark:hover:bg-surface-800" aria-label={t('Close')}><X size={18} /></button>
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
  const { t, rich } = useI18n();
  const [types, setTypes] = useState<DocumentType[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<DocumentType | null>(null);
  const [creating, setCreating] = useState(false);
  const [viewingPlaceholders, setViewingPlaceholders] = useState<DocumentType | null>(null);
  const [showInactive, setShowInactive] = useState(false);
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

  async function onUploadTemplate(type: DocumentType, file: File | undefined) {
    if (!file) return;
    setUploadingId(type.id);
    setError(null);
    try {
      const dataBase64 = await readAsBase64(file);
      await apiUploadDocumentTypeTemplate(type.id, { originalName: file.name, mimeType: file.type || undefined, dataBase64 });
      await reload();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setUploadingId(null);
    }
  }

  const visibleTypes = showInactive ? types : types.filter((type) => type.isActive);
  const inactiveCount = types.length - types.filter((type) => type.isActive).length;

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
        {rich('Uploading a template here only changes generated PDFs once it contains {markers} merge fields (e.g. {example}). A file with “no fillable fields” below is kept for reference only — that document kind keeps using the app’s built-in layout.', {
          markers: <code className="mx-1 rounded bg-white/60 px-1 font-mono dark:bg-black/20" translate="no">{'{{ }}'}</code>,
          example: <code className="rounded bg-white/60 px-1 font-mono dark:bg-black/20" translate="no">{'{{studentName}}'}</code>,
        })}
      </div>
      {mayManage && (
        <p className="text-xs text-surface-400">
          {rich('Whether the organization logo appears on generated PDFs is controlled from <link>Settings</link> (“Show logo on generated documents”, under the logo uploader).', {
            link: (c) => <Link to="/dashboard/settings" className="font-medium text-brand-600 hover:underline dark:text-brand-300">{c}</Link>,
          })}
        </p>
      )}
      {mayManage && (
        <div className="flex justify-between">
          {inactiveCount > 0 ? (
            <button
              type="button"
              aria-pressed={showInactive}
              onClick={() => setShowInactive((value) => !value)}
              className="rounded-lg border border-surface-200 px-3 py-2 text-sm font-medium hover:bg-surface-50 dark:border-surface-700 dark:hover:bg-surface-800"
            >
              {showInactive ? t('Hide inactive types') : t('Show inactive types')}
              <span className="ml-1.5 text-xs text-surface-500">({inactiveCount})</span>
            </button>
          ) : <span />}
          <button onClick={() => setCreating(true)} className="flex items-center gap-2 rounded-lg bg-brand-600 px-4 py-2 text-sm font-semibold text-white hover:bg-brand-700">
            <Plus size={16} /> {t('New type')}
          </button>
        </div>
      )}
      {error && <p className="text-sm text-red-600">{error}</p>}
      <div className="overflow-x-auto rounded-xl border border-surface-200 bg-white dark:border-surface-800 dark:bg-surface-900">
        {loading ? (
          <div className="grid h-32 place-items-center text-surface-400"><Loader2 size={20} className="animate-spin" /></div>
        ) : visibleTypes.length === 0 ? (
          <div className="grid h-32 place-items-center text-sm text-surface-400">
            {types.length === 0 ? t('No document types yet — create one (e.g. “Certificat de scolarité”).') : t('No active document types.')}
          </div>
        ) : (
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-surface-200 text-left text-xs uppercase tracking-wide text-surface-400 dark:border-surface-800">
                <th className="px-4 py-3">{t('Name')}</th>
                <th className="px-4 py-3">{t('Description')}</th>
                <th className="px-4 py-3">{t('Category')}</th>
                <th className="px-4 py-3">{t('Signature')}</th>
                <th className="px-4 py-3">{t('PDF template')}</th>
                <th className="px-4 py-3">{t('Custom template')}</th>
                <th className="px-4 py-3">{t('Placeholders')}</th>
                <th className="px-4 py-3 text-right">{t('Actions')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-surface-100 dark:divide-surface-800">
              {visibleTypes.map((dt) => (
                <tr key={dt.id} className={dt.isActive ? undefined : 'opacity-50'}>
                  <td className="px-4 py-3 font-medium">{dt.name}{!dt.isActive && <span className="ml-1.5 text-xs font-normal text-surface-400">{t('(inactive)')}</span>}</td>
                  <td className="px-4 py-3 text-surface-500">{dt.description ?? '—'}</td>
                  <td className="px-4 py-3 text-xs">{dt.category ? (CATEGORY_LABEL[dt.category] ? t(CATEGORY_LABEL[dt.category]) : dt.category) : '—'}</td>
                  <td className="px-4 py-3 text-xs">{dt.requiresSignature ? t('parent signature required') : '—'}</td>
                  <td className="px-4 py-3 text-xs">{dt.pdfKind ? (PDF_KIND_LABEL[dt.pdfKind] ? t(PDF_KIND_LABEL[dt.pdfKind]) : dt.pdfKind) : t('manual')}</td>
                  <td className="px-4 py-3">
                    {dt.templateFilename ? (
                      <div className="flex items-center gap-1">
                        <button
                          onClick={() => apiDownloadDocumentTypeTemplate(dt.id).catch((e) => setError((e as Error).message))}
                          title={dt.templateFilename}
                          className="flex max-w-[10rem] items-center gap-1 truncate text-xs font-medium text-brand-600 hover:underline"
                        >
                          <Download size={12} className="shrink-0" /> <span className="truncate">{dt.templateFilename}</span>
                        </button>
                        {dt.fileType && (
                          <button
                            onClick={() => apiPreviewDocumentTypeTemplate(dt.id).catch((e) => setError((e as Error).message))}
                            title={t('Preview with sample data')}
                            className="rounded-lg p-1 text-surface-400 hover:bg-surface-100 hover:text-brand-600 dark:hover:bg-surface-800"
                          >
                            <Eye size={12} />
                          </button>
                        )}
                        {mayManage && (
                          <button onClick={() => setPending({ kind: 'template', type: dt })} title={t('Remove template')} className="rounded-lg p-1 text-surface-400 hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-500/10">
                            <Trash2 size={12} />
                          </button>
                        )}
                      </div>
                    ) : (
                      <div className="flex items-center gap-2">
                        {dt.editorTemplate && <span className="text-xs text-surface-500">{t('In-app editor')}</span>}
                        {mayManage ? (
                          <label title={dt.editorTemplate ? t('Uploading a file replaces the in-app editor template.') : undefined} className="inline-flex cursor-pointer items-center gap-1 text-xs font-medium text-brand-600 hover:underline">
                            {uploadingId === dt.id ? <Loader2 size={12} className="animate-spin" /> : <Upload size={12} />} {t('Upload')}
                            <input
                              type="file"
                              className="hidden"
                              disabled={uploadingId === dt.id}
                              onChange={(e) => { onUploadTemplate(dt, e.target.files?.[0]); e.target.value = ''; }}
                            />
                          </label>
                        ) : !dt.editorTemplate && <span className="text-xs text-surface-400">—</span>}
                      </div>
                    )}
                  </td>
                  <td className="max-w-[12rem] px-4 py-3 text-xs text-surface-500">
                    {dt.templateFilename || dt.editorTemplate ? (
                      dt.placeholders.length ? (
                        <button
                          type="button"
                          onClick={() => setViewingPlaceholders(dt)}
                          title={t('Placeholders')}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-surface-200 px-2.5 py-1.5 font-medium text-brand-600 hover:bg-surface-50 dark:border-surface-700 dark:text-brand-400 dark:hover:bg-surface-800"
                        >
                          <Eye size={13} />
                          {t('Placeholders')} ({dt.placeholders.length})
                        </button>
                      ) : (
                        dt.editorTemplate ? <span>{t('No placeholders in this editor template.')}</span> : (
                          <span className="text-amber-600 dark:text-amber-400" title={t('No {{ }} merge fields found in this file — the built-in layout is used for generation instead.')}>
                            {t('no fillable fields — built-in layout used')}
                          </span>
                        )
                      )
                    ) : (
                      '—'
                    )}
                  </td>
                  <td className="px-4 py-3">
                    <div className="flex justify-end gap-1">
                      {mayManage ? (<>
                        <button onClick={() => setEditing(dt)} className="rounded-lg p-1.5 text-surface-400 hover:bg-surface-100 dark:hover:bg-surface-800"><Pencil size={14} /></button>
                        <button onClick={() => setPending({ kind: 'delete', type: dt })} className="rounded-lg p-1.5 text-surface-400 hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-500/10"><Trash2 size={14} /></button>
                      </>) : <span className="text-xs text-surface-400">—</span>}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
      {viewingPlaceholders && (
        <Modal
          onClose={() => setViewingPlaceholders(null)}
          title={viewingPlaceholders.name}
          description={t('Placeholders')}
          size="lg"
        >
          <ul className="grid gap-2 sm:grid-cols-2">
            {viewingPlaceholders.placeholders.map((placeholder) => (
              <li key={placeholder} className="min-w-0 rounded-lg bg-surface-50 px-3 py-2 dark:bg-surface-800">
                <code className="break-all text-xs text-surface-700 dark:text-surface-200">{placeholder}</code>
              </li>
            ))}
          </ul>
        </Modal>
      )}
      {(creating || editing) && (
        <TypeModal type={editing} onClose={() => { setCreating(false); setEditing(null); }} onSaved={() => { setCreating(false); setEditing(null); reload(); }} />
      )}
      {pending && (
        <ConfirmModal
          title={pending.kind === 'delete' ? t('Delete this document type?') : t('Remove the uploaded template?')}
          description={pending.kind === 'delete'
            ? t('“{name}”: its requests will be removed too.', { name: pending.type.name })
            : t('“{name}”: the built-in layout is used again.', { name: pending.type.name })}
          confirmLabel={pending.kind === 'delete' ? t('Delete') : t('Remove')}
          busy={pendingBusy}
          onConfirm={() => void confirmPending()}
          onClose={() => setPending(null)}
        />
      )}
    </div>
  );
}

function TypeModal({ type, onClose, onSaved }: { type: DocumentType | null; onClose: () => void; onSaved: () => void }) {
  const { t } = useI18n();
  const [name, setName] = useState(type?.name ?? '');
  const [description, setDescription] = useState(type?.description ?? '');
  const [requiresSignature, setRequiresSignature] = useState(type?.requiresSignature ?? false);
  const [pdfKind, setPdfKind] = useState<DocumentPdfKind | ''>(type?.pdfKind ?? '');
  const [category, setCategory] = useState<DocumentTemplateCategory | ''>(type?.category ?? '');
  const [isActive, setIsActive] = useState(type?.isActive ?? true);
  const [editorTemplate, setEditorTemplate] = useState<DocumentTemplateContent>(
    type?.editorTemplate ?? { version: 1, blocks: [{ type: 'paragraph', text: '' }] },
  );
  const [activeBlockIndex, setActiveBlockIndex] = useState(0);
  const [placeholderOptions, setPlaceholderOptions] = useState<string[]>([]);
  const [selectedPlaceholder, setSelectedPlaceholder] = useState('');
  const editorRefs = useRef<Array<HTMLElement | null>>([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [creationMode, setCreationMode] = useState<'choose' | 'scratch' | 'standard'>(
    type ? 'standard' : 'choose',
  );
  const scratchInit = useRef(false);

  useEffect(() => {
    if (creationMode === 'scratch' && !type && !scratchInit.current) {
      scratchInit.current = true;
      setEditorTemplate({ version: 1, blocks: [
        { type: 'heading', text: '' },
        { type: 'paragraph', text: '' },
        { type: 'paragraph', text: '' },
      ] });
      setActiveBlockIndex(0);
    }
  }, [creationMode, type]);

  useEffect(() => {
    if (!pdfKind) {
      setPlaceholderOptions([]);
      return;
    }
    let active = true;
    apiGetDocumentEditorPlaceholders(pdfKind)
      .then((placeholders) => { if (active) setPlaceholderOptions(placeholders); })
      .catch((err) => { if (active) setError((err as Error).message); });
    return () => { active = false; };
  }, [pdfKind]);

  function updateBlock(index: number, patch: { type?: DocumentTemplateBlockType; text?: string }) {
    setEditorTemplate((current) => ({
      ...current,
      blocks: current.blocks.map((block, i) => i === index ? { ...block, ...patch } : block),
    }));
  }

  function addBlock(blockType: DocumentTemplateBlockType) {
    const index = editorTemplate.blocks.length;
    setEditorTemplate((current) => ({ ...current, blocks: [...current.blocks, { type: blockType, text: '' }] }));
    setActiveBlockIndex(index);
  }

  function moveBlock(index: number, dir: -1 | 1) {
    setEditorTemplate((current) => {
      const next = [...current.blocks];
      const to = index + dir;
      if (to < 0 || to >= next.length) return current;
      const [item] = next.splice(index, 1);
      next.splice(to, 0, item);
      return { ...current, blocks: next };
    });
    setActiveBlockIndex((i) => {
      const to = index + dir;
      if (i === index) return to;
      if (i === to) return index;
      return i;
    });
  }

  function insertPlaceholder() {
    const block = editorTemplate.blocks[activeBlockIndex];
    if (!block || !selectedPlaceholder) return;
    const el = editorRefs.current[activeBlockIndex];
    const text = block.text;
    let start = text.length;
    let end = text.length;
    if (el && document.activeElement === el) {
      const sel = window.getSelection();
      if (sel && sel.rangeCount > 0) {
        const range = sel.getRangeAt(0);
        if (el.contains(range.startContainer)) {
          const pre = range.cloneRange();
          pre.selectNodeContents(el);
          pre.setEnd(range.startContainer, range.startOffset);
          start = pre.toString().length;
          const preEnd = range.cloneRange();
          preEnd.selectNodeContents(el);
          preEnd.setEnd(range.endContainer, range.endOffset);
          end = preEnd.toString().length;
        }
      }
    }
    const nextText = `${text.slice(0, start)}${selectedPlaceholder}${text.slice(end)}`;
    updateBlock(activeBlockIndex, { text: nextText });
    setSelectedPlaceholder('');
    window.requestAnimationFrame(() => {
      const current = editorRefs.current[activeBlockIndex];
      if (!current) return;
      current.focus();
      const pos = start + selectedPlaceholder.length;
      const walker = document.createTreeWalker(current, NodeFilter.SHOW_TEXT);
      let node: Node | null = walker.nextNode();
      let offset = pos;
      while (node && offset > (node.textContent?.length ?? 0)) {
        offset -= node.textContent?.length ?? 0;
        node = walker.nextNode();
      }
      if (node) {
        const r = document.createRange();
        r.setStart(node, Math.min(offset, node.textContent?.length ?? 0));
        r.collapse(true);
        const s = window.getSelection();
        s?.removeAllRanges();
        s?.addRange(r);
      }
    });
  }

  useEffect(() => {
    editorTemplate.blocks.forEach((b, i) => {
      const el = editorRefs.current[i];
      if (el && document.activeElement !== el && el.innerText !== b.text) el.innerText = b.text;
    });
  }, [editorTemplate.blocks]);

  const showEditor = creationMode === 'scratch'
    || (pdfKind && (!type || !type.templateFilename || type.editorTemplate));
  const hasEditorContent = editorTemplate.blocks.some((block) => block.text.trim());

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      const savedEditorTemplate = hasEditorContent ? editorTemplate : null;
      const shouldGenerateDocx = !!savedEditorTemplate && creationMode === 'scratch' && !type?.templateFilename;
      let saved = type;
      if (type) {
        saved = await apiUpdateDocumentType(type.id, {
          name,
          description: description || null,
          requiresSignature,
          pdfKind: pdfKind || null,
          category: category || null,
          isActive,
          editorTemplate: savedEditorTemplate,
        });
      } else {
        saved = await apiCreateDocumentType({
          name,
          description: description || undefined,
          requiresSignature,
          pdfKind: pdfKind || undefined,
          category: category || undefined,
          isActive,
          editorTemplate: savedEditorTemplate ?? undefined,
        });
      }
      if (shouldGenerateDocx && saved?.id) {
        try {
          const blob = await buildDocxFromEditor(savedEditorTemplate!, name || 'document');
          const dataBase64 = await blobToBase64(blob);
          const safeName = `${(name || 'document').trim().replace(/[^A-Za-z0-9._-]+/g, '_').replace(/^_+|_+$/g, '') || 'document'}.docx`;
          await apiUploadDocumentTypeTemplate(saved.id, {
            originalName: safeName,
            mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
            dataBase64,
          });
          // upload clears editor_template server-side; restore it so the in-app editor stays editable
          await apiUpdateDocumentType(saved.id, { editorTemplate: savedEditorTemplate });
        } catch (docxErr) {
          // type is saved; docx generation/upload is best-effort
          setError((docxErr as Error).message || t('Failed to generate the Word template'));
          setSaving(false);
          return;
        }
      }
      onSaved();
    } catch (err) {
      setError((err as Error).message);
      setSaving(false);
    }
  }

  async function downloadEditorDocx() {
    setError(null);
    try {
      const blob = await buildDocxFromEditor(editorTemplate, name || 'document');
      const safeName = `${(name || 'document').trim().replace(/[^A-Za-z0-9._-]+/g, '_').replace(/^_+|_+$/g, '') || 'document'}.docx`;
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = safeName;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
    } catch (err) {
      setError((err as Error).message);
    }
  }

  const input = 'mt-1 w-full rounded-lg border border-surface-200 px-3 py-2 text-sm dark:border-surface-700 dark:bg-surface-800';
  return createPortal(
    <div className="fixed inset-0 z-50 grid place-items-center overflow-auto bg-black/60 p-4 backdrop-blur-sm" onClick={onClose}>
      <form onSubmit={onSubmit} onClick={(e) => e.stopPropagation()} className="max-h-[92vh] w-full max-w-5xl overflow-y-auto rounded-xl bg-white p-6 shadow-xl dark:bg-surface-900">
        <div className="flex flex-col gap-4">
          <div className="flex items-center justify-between">
            <h2 className="text-lg font-bold">{type ? t('Edit document type') : t('New document type')}</h2>
            <button type="button" onClick={onClose} className="rounded-lg p-1.5 text-surface-400 hover:bg-surface-100 dark:hover:bg-surface-800" aria-label={t('Close')}><X size={18} /></button>
          </div>

          {creationMode === 'choose' && !type && (
            <section className="space-y-3">
              <p className="text-sm text-surface-500">{t('Choose how you want to create this document type.')}</p>
              <div className="grid gap-3 sm:grid-cols-2">
                <button
                  type="button"
                  onClick={() => setCreationMode('scratch')}
                  className="rounded-xl border-2 border-brand-200 bg-brand-50/40 p-4 text-left transition hover:border-brand-400 hover:bg-brand-50 dark:border-brand-500/30 dark:bg-brand-500/5 dark:hover:border-brand-400"
                >
                  <span className="flex items-center gap-2 text-base font-semibold text-brand-700 dark:text-brand-300"><FileText size={18} /> {t('Create from scratch')}</span>
                  <span className="mt-1 block text-sm text-surface-600 dark:text-surface-300">{t('Open a blank document editor to write your template now, then save it as a new document type.')}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setCreationMode('standard')}
                  className="rounded-xl border border-surface-200 p-4 text-left transition hover:border-surface-400 hover:bg-surface-50 dark:border-surface-700 dark:hover:bg-surface-800"
                >
                  <span className="flex items-center gap-2 text-base font-semibold"><Upload size={18} /> {t('Standard setup')}</span>
                  <span className="mt-1 block text-sm text-surface-500">{t('Configure the type now and upload a file template or use the editor later.')}</span>
                </button>
              </div>
            </section>
          )}

          {(creationMode !== 'choose' || !!type) && (
            <>
              <div className="grid gap-3 sm:grid-cols-2">
                <label className="text-sm font-medium sm:col-span-2">
                  {t('Name')}
                  <input value={name} onChange={(e) => setName(e.target.value)} required placeholder={t('e.g. Certificat de scolarité')} className={input} />
                </label>
                <label className="text-sm font-medium sm:col-span-2">
                  {t('Description')}
                  <textarea value={description} onChange={(e) => setDescription(e.target.value)} rows={2} className={input} />
                </label>
                <label className="text-sm font-medium">
                  {t('PDF template (optional — enables one-click generation)')}
                  <select value={pdfKind} onChange={(e) => setPdfKind(e.target.value as DocumentPdfKind | '')} className={input}>
                    <option value="">{t('manual document')}</option>
                    {PDF_KINDS.map((k) => <option key={k} value={k}>{t(PDF_KIND_LABEL[k])}</option>)}
                  </select>
                </label>
                <label className="text-sm font-medium">
                  {t('Category')} <span className="font-normal text-surface-400">{t('(for organizing the catalogue only)')}</span>
                  <select value={category} onChange={(e) => setCategory(e.target.value as DocumentTemplateCategory | '')} className={input}>
                    <option value="">{t('category::none')}</option>
                    {DOCUMENT_TEMPLATE_CATEGORIES.map((c) => <option key={c} value={c}>{t(CATEGORY_LABEL[c])}</option>)}
                  </select>
                </label>
              </div>
              <div className="flex flex-wrap gap-4">
                <label className="flex items-center gap-2 text-sm font-medium">
                  <input type="checkbox" checked={requiresSignature} onChange={(e) => setRequiresSignature(e.target.checked)} className="rounded" />
                  {t('Requires parent e-signature')}
                </label>
                <label className="flex items-center gap-2 text-sm font-medium">
                  <input type="checkbox" checked={isActive} onChange={(e) => setIsActive(e.target.checked)} className="rounded" />
                  {t('Active')} <span className="font-normal text-surface-400">{t('(uncheck to stop this template from overriding the generated PDF, without deleting it)')}</span>
                </label>
              </div>

              {showEditor && (
                <section className="rounded-xl border border-surface-200 p-4 dark:border-surface-700">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <h3 className="flex items-center gap-2 text-sm font-semibold"><FileText size={16} /> {t('Document editor')}</h3>
                      <p className="mt-1 text-xs text-surface-500">{t('Write your document like a page: add headings, paragraphs and bullet points. Save the type to keep this template.')}</p>
                    </div>
                    {creationMode === 'scratch' && <span className="rounded-full bg-brand-100 px-2.5 py-1 text-xs font-semibold text-brand-700 dark:bg-brand-500/10 dark:text-brand-300">{t('From scratch')}</span>}
                  </div>
                  <div className="mt-4 rounded-lg border border-surface-200 bg-surface-50/70 p-3 dark:border-surface-700 dark:bg-surface-950/30 sm:p-5">
                    <div className="mx-auto flex max-w-3xl flex-col gap-3 rounded-md border border-surface-200 bg-white p-4 shadow-sm dark:border-surface-700 dark:bg-surface-900 sm:p-6">
                      {editorTemplate.blocks.map((block, index) => (
                        <div key={index} className={`group rounded-lg border p-3 transition ${activeBlockIndex === index ? 'border-brand-300 bg-brand-50/30 dark:border-brand-500/40 dark:bg-brand-500/5' : 'border-transparent hover:border-surface-200 dark:hover:border-surface-700'}`}>
                          <div className="mb-2 flex flex-wrap items-center gap-2">
                            <select
                              aria-label={t('Editor block type')}
                              value={block.type}
                              onChange={(event) => updateBlock(index, { type: event.target.value as DocumentTemplateBlockType })}
                              className="rounded-md border border-surface-200 bg-white px-2 py-1 text-xs dark:border-surface-700 dark:bg-surface-900"
                            >
                              <option value="paragraph">{t('Paragraph')}</option>
                              <option value="heading">{t('Heading')}</option>
                              <option value="bullet">{t('Bullet')}</option>
                            </select>
                            <div className="ms-auto flex items-center gap-1">
                              <button type="button" disabled={index === 0} onClick={() => moveBlock(index, -1)} className="rounded-md px-2 py-1 text-xs text-surface-500 hover:bg-surface-100 disabled:opacity-40 dark:hover:bg-surface-800" title={t('Move up')}>↑</button>
                              <button type="button" disabled={index === editorTemplate.blocks.length - 1} onClick={() => moveBlock(index, 1)} className="rounded-md px-2 py-1 text-xs text-surface-500 hover:bg-surface-100 disabled:opacity-40 dark:hover:bg-surface-800" title={t('Move down')}>↓</button>
                              <button
                                type="button"
                                disabled={editorTemplate.blocks.length <= 1}
                                onClick={() => {
                                  setEditorTemplate((current) => ({
                                    ...current,
                                    blocks: current.blocks.filter((_, i) => i !== index),
                                  }));
                                  setActiveBlockIndex((current) => Math.min(current, editorTemplate.blocks.length - 2));
                                }}
                                className="rounded-md px-2 py-1 text-xs text-red-600 hover:bg-red-50 disabled:opacity-40 dark:hover:bg-red-500/10"
                              >
                                {t('Remove')}
                              </button>
                            </div>
                          </div>
                          <div className="flex items-start gap-2">
                            {block.type === 'bullet' && <span className="mt-1 select-none text-base leading-7 text-surface-500">•</span>}
                            <div
                              ref={(element) => { editorRefs.current[index] = element; }}
                              contentEditable
                              suppressContentEditableWarning
                              role="textbox"
                              aria-multiline="true"
                              data-placeholder={block.type === 'heading' ? t('Heading text…') : block.type === 'bullet' ? t('Bullet point…') : t('Write your document text here…')}
                              onFocus={() => setActiveBlockIndex(index)}
                              onInput={(e) => updateBlock(index, { text: (e.currentTarget.innerText ?? '').replace(/\n$/, '').slice(0, 8000) })}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') {
                                  e.preventDefault();
                                  const nextType: DocumentTemplateBlockType = block.type === 'heading' ? 'paragraph' : block.type;
                                  setEditorTemplate((current) => {
                                    const blocks = [...current.blocks];
                                    blocks.splice(index + 1, 0, { type: nextType, text: '' });
                                    return { ...current, blocks };
                                  });
                                  setActiveBlockIndex(index + 1);
                                  window.requestAnimationFrame(() => editorRefs.current[index + 1]?.focus());
                                } else if (e.key === 'Backspace' && (e.currentTarget.innerText ?? '').trim() === '' && editorTemplate.blocks.length > 1) {
                                  e.preventDefault();
                                  setEditorTemplate((current) => ({ ...current, blocks: current.blocks.filter((_, i) => i !== index) }));
                                  setActiveBlockIndex(Math.max(0, index - 1));
                                  window.requestAnimationFrame(() => editorRefs.current[Math.max(0, index - 1)]?.focus());
                                }
                              }}
                              className={`min-h-[1.75em] w-full whitespace-pre-wrap break-words bg-transparent px-1 py-1 outline-none empty:before:text-surface-400 empty:before:content-[attr(data-placeholder)] ${block.type === 'heading' ? 'text-xl font-semibold leading-snug' : 'text-sm leading-7'}`}
                            />
                          </div>
                        </div>
                      ))}
                      {!hasEditorContent && <p className="text-center text-xs text-surface-400">{t('Start typing to build your document. It will be saved when you create the document type.')}</p>}
                    </div>
                  </div>
                  <div className="mt-3 flex flex-wrap gap-2">
                    <button type="button" onClick={() => addBlock('paragraph')} disabled={editorTemplate.blocks.length >= 100} className="rounded-md border border-surface-200 px-3 py-1.5 text-xs font-medium hover:bg-surface-50 disabled:opacity-40 dark:border-surface-700 dark:hover:bg-surface-800">{t('Add paragraph')}</button>
                    <button type="button" onClick={() => addBlock('heading')} disabled={editorTemplate.blocks.length >= 100} className="rounded-md border border-surface-200 px-3 py-1.5 text-xs font-medium hover:bg-surface-50 disabled:opacity-40 dark:border-surface-700 dark:hover:bg-surface-800">{t('Add heading')}</button>
                    <button type="button" onClick={() => addBlock('bullet')} disabled={editorTemplate.blocks.length >= 100} className="rounded-md border border-surface-200 px-3 py-1.5 text-xs font-medium hover:bg-surface-50 disabled:opacity-40 dark:border-surface-700 dark:hover:bg-surface-800">{t('Add bullet')}</button>
                    <button type="button" onClick={() => void downloadEditorDocx()} disabled={!hasEditorContent} className="ms-auto inline-flex items-center gap-1.5 rounded-md border border-brand-200 px-3 py-1.5 text-xs font-medium text-brand-700 hover:bg-brand-50 disabled:opacity-40 dark:border-brand-500/30 dark:text-brand-300 dark:hover:bg-brand-500/10"><Download size={14} /> {t('Download .docx')}</button>
                  </div>
                  {pdfKind ? (
                    <div className="mt-4 border-t border-surface-200 pt-3 dark:border-surface-700">
                      <label className="text-xs font-medium">
                        {t('Insert placeholder')}
                        <span className="mt-1 flex gap-2">
                          <select value={selectedPlaceholder} onChange={(event) => setSelectedPlaceholder(event.target.value)} className="min-w-0 flex-1 rounded-md border border-surface-200 bg-white px-2 py-2 text-sm dark:border-surface-700 dark:bg-surface-900">
                            <option value="">{t('Choose a placeholder')}</option>
                            {placeholderOptions.map((placeholder) => <option key={placeholder} value={placeholder}>{placeholder}</option>)}
                          </select>
                          <button type="button" disabled={!selectedPlaceholder} onClick={insertPlaceholder} className="rounded-md bg-brand-600 px-3 py-2 text-xs font-semibold text-white disabled:opacity-40">{t('Insert')}</button>
                        </span>
                      </label>
                      <p className="mt-1 text-xs text-surface-500">{t('Select a text block, then insert a placeholder.')}</p>
                    </div>
                  ) : (
                    <p className="mt-4 border-t border-surface-200 pt-3 text-xs text-surface-500 dark:border-surface-700">{t('Choose a PDF template kind above to insert dynamic placeholders (student name, dates, etc.).')}</p>
                  )}
                </section>
              )}

              {creationMode === 'standard' && !pdfKind && !hasEditorContent && (
                <p className="text-xs text-surface-500">{t('Tip: choose a PDF template kind to use the in-app document editor, or upload a file template after saving.')}</p>
              )}

              {pdfKind && type && type.templateFilename && !type.editorTemplate && (
                <p className="text-xs text-surface-500">{t('Remove the uploaded template before switching to the in-app editor.')}</p>
              )}
            </>
          )}

          {error && <p className="text-sm text-red-600">{error}</p>}
          <div className="flex justify-end gap-2 pt-1">
            <button type="button" onClick={onClose} className="rounded-lg px-4 py-2 text-sm font-medium text-surface-600 hover:bg-surface-100 dark:text-surface-300 dark:hover:bg-surface-800">{t('Cancel')}</button>
            <button type="submit" disabled={saving || (creationMode === 'choose' && !type)} className="flex items-center gap-2 rounded-lg bg-brand-600 px-4 py-2 text-sm font-semibold text-white hover:bg-brand-700 disabled:opacity-50">
              {saving && <Loader2 size={14} className="animate-spin" />} {creationMode === 'scratch' ? t('Save document type') : t('Save')}
            </button>
          </div>
        </div>
      </form>
    </div>,
    modalHost(),
  );
}

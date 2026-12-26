import { useEffect, useRef, useState, FormEvent } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { createPortal } from 'react-dom';
import { Document, HeadingLevel, Packer, Paragraph, TextRun } from 'docx';
import { useAuth } from '../auth';
import { useAcademicYear } from '../academic-year';
import { useToast } from '../toast';
import { modalHost, ConfirmModal, Modal } from '../components/ui/Modal';
import { Archive, Inbox, FileText, FileSignature, FileDown, Loader2, Pencil, Plus, RotateCcw, Trash2, Upload, X , Download, Eye, Send, Sparkles, ListChecks, Copy, MoreHorizontal } from 'lucide-react';
import { msg, useI18n, type TranslationKey } from '../i18n';
import { translate } from '../i18n/runtime';
import { useStaffWrite } from '../hooks/useStaffWrite';
import { useSubscription } from '../subscription';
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
  apiCopyGeneratedDocumentTemplates,
  apiDeleteGeneratedDocumentTemplate,
  apiDownloadDocumentTypeTemplate,
  apiDownloadGeneratedDocumentTemplate,
  apiGenerateAndSendDocument,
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
  apiGetRequestFields,
  apiSetRequestField,
  apiDecideRequestField,
  apiSuggestRequestFields,
  apiPreviewDocumentRequest,
  apiGetAiFillSetting,
  apiParentSignDocument,
  apiSetAiFillSetting,
  AiFillSetting,
  DocumentTemplateSource,
  RequestField,
  RequestFields,
  DOCUMENT_TEMPLATE_CATEGORIES,
  DocumentPdfKind,
  DocumentRequest,
  DocumentRequestStatus,
  DocumentTemplateCategory,
  DocumentTemplateContent,
  DocumentType,
  GeneratedDocumentTemplateCatalogEntry,
  GeneratedDocumentTemplateKind,
  Student,
} from '../api';
import { PageTabs } from '../components/ui/Tabs';
import { StudentPicker } from '../components/StudentPicker';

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

function escapeHtmlText(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/*
 * Placeholder grammar — hand-mirrored from `packages/contracts/src/document-placeholders.ts`
 * (the SPA does not import contracts). Canonical: single braces `{studentName}`, dotted
 * `{student.firstName}`. Legacy `{{studentName}}` from templates saved before 2026-11-18
 * still renders server-side; the editor rewrites it to `{…}` on load, so re-saving migrates it.
 */
// Names are free text like docxtemplater reads them (`{Nom et Prénom}`, `{CIN/Pass}`), minus braces, < > and line breaks.
const PLACEHOLDER_NAME = '[^{}<>\\r\\n]*?[^{}<>\\s]';
/** What the custom-placeholder box accepts: an identifier or a dotted path. */
const TYPED_PLACEHOLDER = /^[A-Za-z_][A-Za-z0-9_]*(?:\.[A-Za-z_][A-Za-z0-9_]*)*$/;
const LEGACY_PLACEHOLDER_RE = new RegExp(`\\{\\{\\s*(${PLACEHOLDER_NAME})\\s*\\}\\}`, 'g');
const PLACEHOLDER_RE = new RegExp(`\\{\\s*(${PLACEHOLDER_NAME})\\s*\\}`, 'g');
const formatPlaceholder = (name: string) => `{${name}}`;
/** Rewrite legacy `{{name}}` placeholders to the canonical `{name}`. */
function canonicalPlaceholders(text: string): string {
  return text.replace(LEGACY_PLACEHOLDER_RE, (_m, name: string) => formatPlaceholder(name.trim()));
}

function v1ToHtml(template: DocumentTemplateContent): string {
  if ((template as any).version === 2) return canonicalPlaceholders(String((template as any).html ?? ''));
  const blocks = (template as any).blocks ?? [];
  return blocks.map((b: any) => {
    const text = canonicalPlaceholders(escapeHtmlText(String(b.text ?? ''))).replace(PLACEHOLDER_RE, (_m, name: string) => `<span class="placeholder-token">${formatPlaceholder(name.trim())}</span>`);
    if (b.type === 'heading') return `<h2>${text || '<br>'}</h2>`;
    if (b.type === 'bullet') return `<ul><li>${text || '<br>'}</li></ul>`;
    return `<p>${text || '<br>'}</p>`;
  }).join('');
}

function editorHtmlToPlain(html: string): string {
  const doc = new DOMParser().parseFromString(html || '', 'text/html');
  return (doc.body.textContent || '').replace(/\u00a0/g, ' ');
}

function countWords(text: string): number {
  const t = text.trim();
  return t ? t.split(/\s+/).length : 0;
}

function sanitizeEditorHtml(html: string): string {
  const allowed = new Set(['P','BR','H1','H2','H3','UL','OL','LI','B','STRONG','I','EM','U','S','STRIKE','TABLE','THEAD','TBODY','TR','TD','TH','IMG','SPAN','DIV','FIGURE']);
  const allowedAttrs: Record<string, Set<string>> = {
    IMG: new Set(['src', 'alt', 'width', 'height', 'style']),
    TD: new Set(['colspan', 'rowspan', 'style']),
    TH: new Set(['colspan', 'rowspan', 'style']),
    SPAN: new Set(['class']),
    P: new Set(['style']),
    H1: new Set(['style']),
    H2: new Set(['style']),
    H3: new Set(['style']),
    DIV: new Set(['style']),
    LI: new Set(['style']),
    FIGURE: new Set(['style']),
  };
  const safeStyle = (tag: string, value: string): boolean => {
    if (tag === 'IMG') return /^(?:\s*(?:width|max-width|height|margin|display)\s*:\s*[^;]+;?\s*)+$/i.test(value);
    return /^(?:\s*(?:text-align|margin|width|max-width)\s*:\s*[^;]+;?\s*)+$/i.test(value);
  };
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const walk = (node: Element) => {
    [...Array.from(node.children)].forEach((child) => {
      if (!allowed.has(child.tagName)) {
        const frag = document.createDocumentFragment();
        while (child.firstChild) frag.appendChild(child.firstChild);
        child.replaceWith(frag);
        return;
      }
      [...Array.from(child.attributes)].forEach((attr) => {
        const name = attr.name.toLowerCase();
        const ok = allowedAttrs[child.tagName]?.has(name);
        if (!ok || (name === 'style' && !safeStyle(child.tagName, attr.value))) child.removeAttribute(attr.name);
      });
      if (child.tagName === 'IMG') {
        const src = child.getAttribute('src') || '';
        if (!/^(https?:|data:image\/)/i.test(src)) {
          child.remove();
          return;
        }
      }
      if (child.tagName === 'SPAN') {
        const cls = child.getAttribute('class') || '';
        if (!/placeholder-token/.test(cls)) child.removeAttribute('class');
      }
      walk(child as Element);
    });
  };
  walk(doc.body);
  return doc.body.innerHTML;
}

function wrapPlaceholders(root: HTMLElement) {
  const re = new RegExp(`\\{\\{\\s*${PLACEHOLDER_NAME}\\s*\\}\\}|\\{\\s*${PLACEHOLDER_NAME}\\s*\\}`, 'g');
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const nodes: Text[] = [];
  while (walker.nextNode()) nodes.push(walker.currentNode as Text);
  nodes.forEach((node) => {
    if (node.parentElement?.closest('.placeholder-token')) return;
    const text = node.nodeValue || '';
    if (!re.test(text)) return;
    re.lastIndex = 0;
    const frag = document.createDocumentFragment();
    let last = 0;
    let m: RegExpExecArray | null;
    while ((m = re.exec(text))) {
      if (m.index > last) frag.appendChild(document.createTextNode(text.slice(last, m.index)));
      const span = document.createElement('span');
      span.className = 'placeholder-token';
      span.setAttribute('contenteditable', 'false');
      // A pasted legacy `{{name}}` is shown (and saved) in the canonical form.
      span.textContent = formatPlaceholder(m[0].replace(/^\{+|\}+$/g, '').trim());
      frag.appendChild(span);
      last = m.index + m[0].length;
    }
    if (last < text.length) frag.appendChild(document.createTextNode(text.slice(last)));
    node.replaceWith(frag);
  });
}

async function buildDocxFromEditor(template: DocumentTemplateContent, title: string): Promise<Blob> {
  if ((template as any).version === 2) {
    const plain = editorHtmlToPlain(String((template as any).html ?? ''));
    const lines = plain.split(/\n+/);
    const children = (lines.length ? lines : ['']).map((line) => new Paragraph({ children: [new TextRun({ text: line, size: 24 })], spacing: { after: 160 } }));
    const doc = new Document({ title: title || undefined, sections: [{ properties: {}, children }] });
    return Packer.toBlob(doc);
  }
  const blocks = (template as any).blocks ?? [];
  const children = blocks.map((block: any) => {
    const text = block.text ?? '';
    if (block.type === 'heading') return new Paragraph({ heading: HeadingLevel.HEADING_2, spacing: { after: 200, before: 120 }, children: [new TextRun({ text, bold: true, size: 32 })] });
    if (block.type === 'bullet') return new Paragraph({ bullet: { level: 0 }, spacing: { after: 120 }, children: [new TextRun({ text, size: 24 })] });
    return new Paragraph({ spacing: { after: 160 }, children: [new TextRun({ text, size: 24 })] });
  });
  const doc = new Document({ title: title || undefined, sections: [{ properties: {}, children: children.length ? children : [new Paragraph({ children: [new TextRun('')] })] }] });
  return Packer.toBlob(doc);
}

/**
 * Documents (/dashboard/documents).
 * People ask for a document, staff prepare it, then the person downloads it.
 * Staff also keep the catalogue (what can be asked for) and the print layouts
 * used by the other modules. `?tab=` still opens one of those sections.
 */
const PAGE_INTRO: Record<'staff' | 'student' | 'parent', TranslationKey> = {
  staff: msg('Students ask for a document here. You prepare the file, then mark it ready so they can download it.'),
  student: msg('Ask the school for a document. Download it here once the school marks it ready.'),
  parent: msg('Ask for a document for your child, and sign it when the school needs your signature.'),
};
/** One sentence under the status chip, for the person who asked. */
const LEARNER_STATUS_HINT: Record<DocumentRequestStatus, TranslationKey> = {
  requested: msg('The school is preparing this document.'),
  ready: msg('You can download it.'),
  delivered: msg('The school has handed this document over. You can still download it.'),
  rejected: msg('The school did not issue this document.'),
};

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
  'internship-fiche-evaluation': msg('Company evaluation form'),
  'internship-autorisation-pfe': msg('PFE report submission authorization'),
  'internship-charte': msg('Internship charter'),
  'internship-cahier-charges': msg('Internship specifications'),
};
/** Print layouts, grouped the way a registrar looks for them. Every kind is listed once. */
const GENERATED_GROUPS: { label: TranslationKey; kinds: GeneratedDocumentTemplateKind[] }[] = [
  { label: msg('Enrollment'), kinds: ['enrollment-certificate'] },
  { label: msg('Certificate'), kinds: ['success-attestation', 'attendance-report', 'student-card'] },
  { label: msg('Studies and jury'), kinds: ['transcript', 'grade-report', 'class-grade-sheet', 'exam-convocation', 'module-sheet', 'course-sheet', 'deliberation-pv', 'deliberation-laureat', 'deliberation-rattrapage', 'deliberation-emargement'] },
  { label: msg('Payment'), kinds: ['payment-receipt', 'payment-certificate', 'invoice', 'teacher-payslip', 'payment-sheet', 'student-invoice'] },
  { label: msg('Timetable'), kinds: ['timetable'] },
  { label: msg('Internship'), kinds: ['internship-convention', 'internship-demande', 'internship-attestation-assurance', 'internship-livret', 'internship-journal', 'internship-fiche-evaluation', 'internship-autorisation-pfe', 'internship-charte', 'internship-cahier-charges'] },
];
const CATEGORY_LABEL: Record<DocumentTemplateCategory, TranslationKey> = {
  payment: msg('Payment'),
  certificate: msg('Certificate'),
  internship: msg('Internship'),
  attendance: msg('Attendance'),
  enrollment: msg('Enrollment'),
};
/** Which template a request renders with — the `X-Document-Template` header / fields response. */
const TEMPLATE_SOURCE_LABEL: Record<DocumentTemplateSource, TranslationKey> = {
  'requested-type-editor': msg("This type's editor template"),
  'requested-type-file': msg("This type's uploaded file"),
  'generated-kind': msg('Generated PDFs template'),
  'kind-type-editor': msg('Default template of this kind (editor)'),
  'kind-type-file': msg('Default template of this kind (file)'),
  builtin: msg('Built-in layout'),
};
const FIELD_SOURCE_LABEL: Record<'manual' | 'ai' | 'auto', TranslationKey> = {
  manual: msg('placeholder::Manual'),
  ai: msg('placeholder::AI (accepted)'),
  auto: msg('placeholder::Automatic'),
};
const AI_STATUS_LABEL: Record<NonNullable<RequestField['ai']>['status'], TranslationKey> = {
  pending: msg('suggestion::Pending review'),
  accepted: msg('suggestion::Accepted'),
  edited: msg('suggestion::Edited'),
  rejected: msg('suggestion::Rejected'),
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
  const audience = user?.role === 'Parent' ? 'parent' : isStaff ? 'staff' : 'student';
  // Role-aware heading: "Documents" for staff, "My Documents" for a student,
  // "My Children's Documents" for a parent — one route, one page.
  const moduleTitle = useModuleLabel('documents');
  const { t } = useI18n();
  // ?tab= lets another page link straight to a section (Evaluations → Generated PDFs, feedback #640).
  // With no param, everyone lands on the requests: that is the job of this page.
  const [searchParams] = useSearchParams();
  const [tab, setTab] = useState<'requests' | 'types' | 'generated'>(() => {
    const wanted = searchParams.get('tab');
    if (wanted === 'requests' || wanted === 'types' || wanted === 'generated') return wanted;
    return 'requests';
  });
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
        <p className="mt-1 max-w-2xl text-sm text-surface-500">{t(PAGE_INTRO[audience])}</p>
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
  // Feedback #694: templates of the year browsed in the header (its own, else the school-wide
  // ones it falls back to), or the school-wide templates every year falls back to.
  const { selected: browsedYear, years } = useAcademicYear();
  const [allYears, setAllYears] = useState(false);
  const yearId = !allYears && browsedYear ? String(browsedYear.id) : undefined;
  const [copying, setCopying] = useState(false);
  const [find, setFind] = useState('');

  async function reload() {
    setLoading(true);
    setError(null);
    try {
      setEntries(await apiListGeneratedDocumentTemplates(yearId));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }
  useEffect(() => {
    void reload();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [yearId]);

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
      }, yearId);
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
      await apiDeleteGeneratedDocumentTemplate(pendingKind, yearId);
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
        {t('These are the documents the school prints from other pages (receipts, transcripts, jury sheets). Upload a Word file only when you want to replace the built-in layout.')}
      </p>
      <details className="rounded-xl border border-surface-200 px-4 py-3 text-xs text-surface-600 dark:border-surface-800 dark:text-surface-300">
        <summary className="cursor-pointer font-semibold">{t('How templates work')}</summary>
        <p className="mt-2">{t('Placeholders are written in single braces, e.g. {example}. DOCX templates support repeating tables with {open} and {close}. PDFs must contain named form fields and support fixed fields only.', { example: '{studentName}', open: '{#items}', close: '{/items}' })}</p>
      </details>
      <input
        value={find}
        onChange={(e) => setFind(e.target.value)}
        placeholder={t('Find a document')}
        aria-label={t('Find a document')}
        className="w-full rounded-lg border border-surface-200 bg-white px-3 py-2 text-sm dark:border-surface-700 dark:bg-surface-900"
      />
      {browsedYear && (
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-sm font-medium text-surface-600 dark:text-surface-300">{t('Templates for')}</span>
          <div className="inline-flex rounded-lg border border-surface-200 p-0.5 dark:border-surface-700" role="tablist" aria-label={t('Templates for')}>
            {[false, true].map((all) => (
              <button key={String(all)} type="button" role="tab" aria-selected={allYears === all} onClick={() => setAllYears(all)}
                className={'rounded-md px-3 py-1 text-sm font-semibold ' + (allYears === all ? 'bg-brand-600 text-white' : 'text-surface-600 hover:bg-surface-100 dark:text-surface-300 dark:hover:bg-surface-800')}>
                {all ? t('All years') : t('Year {name}', { name: browsedYear.name })}
              </button>
            ))}
          </div>
          {mayManage && yearId && years.length > 1 && (
            <button type="button" onClick={() => setCopying(true)} className="ml-auto inline-flex items-center gap-1.5 text-sm font-semibold text-brand-600 hover:underline">
              <Copy size={14} aria-hidden /> {t('Copy from another year…')}
            </button>
          )}
          <p className="basis-full text-xs text-surface-500">
            {yearId
              ? t('A template uploaded here is used for this year only. A year without its own template uses the « All years » one.')
              : t('These templates apply to every year that has no template of its own.')}
          </p>
        </div>
      )}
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
              {GENERATED_GROUPS.flatMap((group) => {
                const needle = find.trim().toLowerCase();
                const kinds = group.kinds.filter((kind) => !needle || t(GENERATED_KIND_LABEL[kind]).toLowerCase().includes(needle));
                if (kinds.length === 0) return [];
                return [
                  <tr key={group.label} className="bg-surface-50 dark:bg-surface-800/50">
                    <td colSpan={mayManage ? 4 : 3} className="px-4 py-2 text-xs font-semibold uppercase tracking-wide text-surface-500">{t(group.label)}</td>
                  </tr>,
                  ...kinds.map((kind) => {
                const entry = entryByKind.get(kind);
                const template = entry?.template;
                const legacyType = entry?.legacyType;
                // Browsing a year: a school-wide template shows as inherited; it is replaced or
                // removed from « All years », not from here.
                const inherited = !!yearId && template?.scope === 'school';
                const placeholderText = template?.placeholders.length
                  ? template.placeholders.map(formatPlaceholder).join(', ')
                  : legacyType?.placeholders.length
                    ? legacyType.placeholders.map(formatPlaceholder).join(', ')
                    : '';
                return (
                  <tr key={kind}>
                    <td className="px-4 py-3 font-medium">{t(GENERATED_KIND_LABEL[kind])}</td>
                    <td className="px-4 py-3 text-xs">
                      {template ? (
                        <button
                          onClick={() => apiDownloadGeneratedDocumentTemplate(kind, template.filename, yearId).catch((e) => setError((e as Error).message))}
                          title={template.filename}
                          className="flex max-w-[16rem] items-center gap-1 truncate font-medium text-brand-600 hover:underline"
                        >
                          <Download size={12} className="shrink-0" />
                          <span className="truncate">{template.filename}</span>
                          {yearId && (
                            <span className={'ml-1 shrink-0 rounded-full px-1.5 py-0.5 text-[10px] font-semibold ' + (inherited ? 'bg-surface-100 text-surface-500 dark:bg-surface-800' : 'bg-brand-100 text-brand-700 dark:bg-brand-500/15 dark:text-brand-300')}>
                              {inherited ? t('All years') : t('This year')}
                            </span>
                          )}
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
                            {template && !inherited ? t('Replace') : yearId ? t('Upload for this year') : t('Upload')}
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
                          {template && !inherited && (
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
                  }),
                ];
              })}
            </tbody>
          </table>
        )}
      </div>
      {pendingKind && (
        <ConfirmModal
          title={t('Remove the generated-document template?')}
          description={yearId
            ? t('This year will use the « All years » template again, or, without one, the document-type template or the built-in layout.')
            : t('Generated PDFs will use the document-type template, if one is set, or the built-in layout.')}
          confirmLabel={t('Remove')}
          busy={pendingBusy}
          onConfirm={() => void removeTemplate()}
          onClose={() => setPendingKind(null)}
        />
      )}
      {copying && yearId && browsedYear && (
        <CopyTemplatesModal toYearId={yearId} toYearName={browsedYear.name}
          years={years.filter((y) => String(y.id) !== yearId)}
          onClose={() => setCopying(false)} onCopied={() => { setCopying(false); void reload(); }} />
      )}
    </div>
  );
}

/** Copy another year's own templates into the browsed year (feedback #694). */
function CopyTemplatesModal({ toYearId, toYearName, years, onClose, onCopied }: {
  toYearId: string;
  toYearName: string;
  years: Array<{ id: string | number; name: string }>;
  onClose: () => void;
  onCopied: () => void;
}) {
  const { t, plural } = useI18n();
  const toast = useToast();
  const [fromYearId, setFromYearId] = useState('');
  const [overwrite, setOverwrite] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function copy() {
    if (!fromYearId) return;
    setBusy(true);
    setError(null);
    try {
      const r = await apiCopyGeneratedDocumentTemplates({ fromYearId, toYearId, overwrite });
      toast(r.copied
        ? plural(r.copied, { one: '{count} template copied.', other: '{count} templates copied.' })
        : t('No template copied: that year has none of its own, or this year already has them.'), r.copied ? 'success' : 'info');
      onCopied();
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  }
  return (
    <Modal onClose={onClose} title={t('Copy templates into {name}', { name: toYearName })} onSubmit={(e) => { e.preventDefault(); void copy(); }}
      footer={(
        <>
          <button type="button" onClick={onClose} className="rounded-lg px-4 py-2 text-sm font-medium text-surface-600 hover:bg-surface-100 dark:text-surface-300 dark:hover:bg-surface-800">{t('Cancel')}</button>
          <button type="submit" disabled={!fromYearId || busy} className="btn-primary inline-flex items-center gap-2">
            {busy ? <Loader2 size={14} className="animate-spin" /> : <Copy size={14} aria-hidden />} {t('Copy')}
          </button>
        </>
      )}>
      <div className="flex flex-col gap-3">
        <p className="text-sm text-surface-500">{t('Copies the templates uploaded for the chosen year only; the « All years » templates already apply everywhere.')}</p>
        <label className="text-sm font-medium">{t('From the year')}
          <select value={fromYearId} onChange={(e) => setFromYearId(e.target.value)} required
            className="mt-1 w-full rounded-lg border border-surface-300 bg-white px-3 py-2 text-sm dark:border-surface-700 dark:bg-surface-900">
            <option value="">—</option>
            {years.map((y) => <option key={String(y.id)} value={String(y.id)}>{y.name}</option>)}
          </select>
        </label>
        <label className="flex items-start gap-2 text-sm">
          <input type="checkbox" checked={overwrite} onChange={(e) => setOverwrite(e.target.checked)} className="mt-0.5" />
          <span>{t('Replace the templates this year already has')}</span>
        </label>
        {error && <p className="text-sm text-red-600">{error}</p>}
      </div>
    </Modal>
  );
}

function RequestsTab() {
  const { t, formatDate } = useI18n();
  const { user } = useAuth();
  const { canWrite, hasFeature, loading: subLoading } = useSubscription();
  const isStaff = user?.role === 'Admin' || user?.role === 'Manager';
  const learner = user?.role === 'Student' || user?.role === 'Parent';
  // Relevés de notes are issued on their own page; a learner looking for their
  // documents here gets a way there (feedback #639). Same keys as its route gate.
  const showTranscriptsLink = learner && hasFeature('transcripts') && hasFeature('students');
  const mayManage = useStaffWrite('documents');
  // POST /documents/requests passes FeatureGuard only for a role whose `write`
  // list holds `documents`; without this the button rendered and then 403'd
  // ("Your role has read-only access to this feature", feedback #601).
  // Asking is the student's or parent's act (feedback #782): the office answers
  // with "Generate & send", or files a request from the student's record.
  const mayRequest = learner && canWrite('documents');
  const canSign = user?.role === 'Parent' && hasFeature('portal.parent.documents');
  const [requests, setRequests] = useState<DocumentRequest[]>([]);
  const [filter, setFilter] = useState<DocumentRequestStatus | 'all'>('all');
  const [query, setQuery] = useState('');
  const [archived, setArchived] = useState<DocumentRequest[]>([]);
  const [showArchived, setShowArchived] = useState(false);
  const [archiving, setArchiving] = useState<DocumentRequest | null>(null);
  const [archiveBusy, setArchiveBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  // `?request=<pdfKind>` (the Transcripts page's "Request a transcript", feedback
  // #637) opens the form with that kind's document type preselected. The param is
  // dropped once read so a reload does not reopen the form.
  const [searchParams, setSearchParams] = useSearchParams();
  const [preferKind, setPreferKind] = useState<string | null>(null);
  const [preferTypeId, setPreferTypeId] = useState<string | null>(null);
  const [more, setMore] = useState<DocumentRequest | null>(null);
  const [signing, setSigning] = useState<DocumentRequest | null>(null);
  const [signBusy, setSignBusy] = useState(false);
  useEffect(() => {
    const kind = searchParams.get('request');
    if (!kind || subLoading) return;
    if (mayRequest) {
      setPreferKind(kind);
      setCreating(true);
    }
    setSearchParams((prev) => { prev.delete('request'); return prev; }, { replace: true });
  }, [searchParams, subLoading, mayRequest, setSearchParams]);
  const [sendingDoc, setSendingDoc] = useState(false);
  const [uploadingRequestId, setUploadingRequestId] = useState<string | null>(null);
  // Placeholder fill panel: the request, and (after a row's "Suggest with AI") the fresh suggestions.
  const [filling, setFilling] = useState<{ request: DocumentRequest; initial?: RequestFields } | null>(null);
  const [suggestingId, setSuggestingId] = useState<string | null>(null);
  const [aiFill, setAiFill] = useState<AiFillSetting | null>(null);
  const [types, setTypes] = useState<DocumentType[]>([]);

  useEffect(() => {
    if (mayManage) apiGetAiFillSetting().then(setAiFill).catch(() => setAiFill(null));
  }, [mayManage]);

  useEffect(() => {
    if (learner) apiListDocumentTypes().then((list) => setTypes(list.filter((type) => type.isActive))).catch(() => setTypes([]));
  }, [learner]);

  async function suggestFor(r: DocumentRequest) {
    setSuggestingId(r.id);
    setError(null);
    try {
      setFilling({ request: r, initial: await apiSuggestRequestFields(r.id) });
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSuggestingId(null);
    }
  }

  async function reload() {
    setLoading(true);
    setError(null);
    try {
      setRequests(await apiListDocumentRequests());
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }
  useEffect(() => {
    reload();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (mayManage) apiListArchivedDocumentRequests().then(setArchived).catch(() => setArchived([]));
  }, [mayManage, showArchived]);

  const documentTypeName = (name: string) => {
    const label = LEGACY_DOCUMENT_TYPE_LABEL[name];
    return label ? t(label) : name;
  };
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

  async function confirmSign() {
    if (!signing) return;
    setSignBusy(true);
    try {
      await apiParentSignDocument(signing.id);
      setSigning(null);
      await reload();
    } catch (e) {
      setError((e as Error).message);
      setSigning(null);
    } finally {
      setSignBusy(false);
    }
  }

  function askFor(typeId: string) {
    setPreferKind(null);
    setPreferTypeId(typeId);
    setCreating(true);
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
  const needle = query.trim().toLowerCase();
  const matchesSearch = (r: DocumentRequest) => {
    if (!needle) return true;
    const hay = [r.studentName, r.studentId, r.typeName, documentTypeName(r.typeName), r.notes]
      .filter((part): part is string => !!part)
      .join(' ')
      .toLowerCase();
    return hay.includes(needle);
  };
  const filtered = rows.filter((r) => (showArchived || filter === 'all' || r.status === filter) && matchesSearch(r));
  const paged = usePaged(filtered);
  // Each chip counts what clicking it would list: the caller's own requests (the server
  // scopes them) that match the search.
  const found = requests.filter(matchesSearch);
  const statusCount = (status: DocumentRequestStatus | 'all') => (status === 'all' ? found.length : found.filter((r) => r.status === status).length);
  const archivedCount = archived.filter(matchesSearch).length;
  const exportCsv = () => downloadCsv('document-requests', filtered, [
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
  useEffect(() => {
    paged.setPage(1);
  }, [filter, showArchived, query, paged.setPage]);

  return (
    <div className="flex flex-col gap-3">
      {/* Wraps: on a phone the status chips alone fill the width and used to push
          "New request" off-screen, so a student saw no way to ask for a document. */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap gap-2">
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
              {!showArchived && statusCount(s) > 0 && (
                <span className={'ml-1.5 rounded-full px-1.5 text-[10px] font-bold ' + (filter === s ? 'bg-white/20' : 'bg-surface-200 text-surface-600 dark:bg-surface-700 dark:text-surface-300')}>{statusCount(s)}</span>
              )}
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
              {archivedCount > 0 && <span className="rounded-full bg-brand-600 px-1.5 text-[10px] font-bold text-white">{archivedCount}</span>}
            </button>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {showTranscriptsLink && (
            <Link to="/dashboard/transcripts" className="flex items-center gap-2 rounded-lg border border-surface-200 px-4 py-2 text-sm font-semibold hover:bg-surface-50 dark:border-surface-700 dark:hover:bg-surface-800">
              <FileText size={16} /> {t(user?.role === 'Parent' ? "My Children's Transcripts" : 'My transcripts')}
            </Link>
          )}
          <button
            onClick={exportCsv} disabled={rows.length === 0}
            className="flex items-center gap-2 rounded-lg border border-surface-200 px-4 py-2 text-sm font-semibold hover:bg-surface-50 disabled:opacity-40 dark:border-surface-700 dark:hover:bg-surface-800"
            title={t('Download the current list as a CSV (opens in Excel)')}
          >
            <Download size={16} /> {t('Export')}
          </button>
          {mayManage && (
            <button onClick={() => setSendingDoc(true)} className="flex items-center gap-2 rounded-lg border border-brand-200 bg-brand-50 px-4 py-2 text-sm font-semibold text-brand-700 hover:bg-brand-100 dark:border-brand-500/30 dark:bg-brand-500/10 dark:text-brand-300">
              <Send size={16} /> {t('Generate & send')}
            </button>
          )}
          {mayRequest && (
            <button onClick={() => setCreating(true)} className="flex items-center gap-2 rounded-lg bg-brand-600 px-4 py-2 text-sm font-semibold text-white hover:bg-brand-700">
              <Plus size={16} /> {t('New request')}
            </button>
          )}
        </div>
      </div>

      <input
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        placeholder={t('Search by name or document')}
        aria-label={t('Search by name or document')}
        className="w-full rounded-lg border border-surface-200 bg-white px-3 py-2 text-sm dark:border-surface-700 dark:bg-surface-900"
      />

      {error && <p className="text-sm text-red-600">{error}</p>}

      {learner && types.length > 0 && (
        <section className="rounded-xl border border-surface-200 bg-white p-4 dark:border-surface-800 dark:bg-surface-900" aria-label={t('What would you like?')}>
          <h2 className="text-base font-semibold">{t('What would you like?')}</h2>
          <p className="mt-1 text-xs text-surface-500">{t('Pick a document. The school fills it in and tells you when it is ready.')}</p>
          <div className="mt-3 grid gap-2 sm:grid-cols-2">
            {types.map((type) => (
              <article key={type.id} className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg border border-surface-200 px-3 py-2.5 dark:border-surface-800">
                <FileText size={18} className="shrink-0 text-brand-600" />
                {/* A basis, so that the buttons move under the name instead of squeezing it away (feedback #750). */}
                <div className="min-w-0 flex-1 basis-40">
                  <p className="break-words text-sm font-medium">{documentTypeName(type.name)}</p>
                  {type.description && <p className="break-words text-xs text-surface-500">{type.description}</p>}
                </div>
                <div className="ml-auto flex flex-wrap justify-end gap-2">
                  {mayRequest && (
                    <button type="button" onClick={() => askFor(type.id)} className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-brand-600 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-brand-700">
                      <Plus size={14} /> {t('Ask for this')}
                    </button>
                  )}
                  {type.templateFilename && (
                    <button type="button"
                      onClick={() => apiDownloadDocumentTypeTemplate(type.id).catch((e) => setError((e as Error).message))}
                      title={t('Download the empty form')}
                      className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-surface-200 px-2.5 py-1.5 text-xs font-semibold hover:bg-surface-50 dark:border-surface-700 dark:hover:bg-surface-800">
                      <Download size={14} /> {t('Empty form')}
                    </button>
                  )}
                </div>
              </article>
            ))}
          </div>
        </section>
      )}

      <div className="overflow-x-auto rounded-xl border border-surface-200 bg-white dark:border-surface-800 dark:bg-surface-900">
        {loading && !showArchived ? (
          <div className="grid h-32 place-items-center text-surface-400"><Loader2 size={20} className="animate-spin" /></div>
        ) : filtered.length === 0 ? (
          <div className="grid h-32 place-items-center text-sm text-surface-400">
            <span className="flex items-center gap-2"><FileText size={16} /> {rows.length === 0 ? (showArchived ? t('The archive is empty.') : t('No document requests')) : t('No document matches.')}</span>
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
                    {learner && !showArchived && (
                      <p className="mt-1 max-w-[16rem] text-xs text-surface-500">{t(LEARNER_STATUS_HINT[r.status])}</p>
                    )}
                    {learner && !showArchived && (r.status === 'ready' || r.status === 'delivered') && !(r.editedDocumentFilename || (r.pdfKind && STUDENT_REQUEST_PDF_KINDS.has(r.pdfKind))) && (
                      <p className="mt-1 max-w-[16rem] text-xs text-surface-500">{t('This document is ready at the school office. It cannot be downloaded.')}</p>
                    )}
                  </td>
                  <td className="px-4 py-3 text-xs">
                    {!r.requiresSignature ? (
                      <span className="text-surface-400">{t('not required')}</span>
                    ) : r.signedBy ? (
                      <span className="flex items-center gap-1 font-medium text-emerald-600"><FileSignature size={13} /> {r.signedBy}</span>
                    ) : (
                      <span className="flex flex-col items-start gap-1">
                        <span className="font-medium text-amber-600">{t('awaiting parent signature')}</span>
                        {canSign && !showArchived && r.status !== 'rejected' && (
                          <button type="button" onClick={() => setSigning(r)} className="rounded-lg bg-brand-600 px-2.5 py-1 text-xs font-semibold text-white hover:bg-brand-700">
                            {t('Sign')}
                          </button>
                        )}
                      </span>
                    )}
                  </td>
                  <td className="px-4 py-3 text-xs text-surface-400">
                    {formatDate(r.createdAt)}
                    {/* Not asked for by the student: the school generated and sent it (feedback #639). */}
                    {r.sentBySchool && <p className="mt-0.5 flex items-center gap-1 font-medium text-brand-600 dark:text-brand-400"><Send size={12} /> {t('Sent by the school')}</p>}
                  </td>
                  <td className="px-4 py-3">
                    <div className="flex justify-end gap-1.5">
                      {mayManage && !showArchived && r.pdfKind && (
                        <button
                          onClick={() => (STUDENT_REQUEST_PDF_KINDS.has(r.pdfKind!)
                            // The request's own type and values (falls back to the kind's PDF only for non-request kinds).
                            ? apiPreviewDocumentRequest(r.id).then(() => undefined)
                            : apiOpenDocumentPdf(r.pdfKind!, { studentId: r.studentId })
                          ).catch((e) => setError((e as Error).message))}
                          title={t('Generate PDF')}
                          className="flex items-center gap-1 rounded-lg border border-surface-200 px-2.5 py-1 text-xs font-medium hover:bg-surface-50 dark:border-surface-700 dark:hover:bg-surface-800"
                        >
                          <FileDown size={13} /> {t('PDF')}
                        </button>
                      )}
                      {/* Delivered too (feedback #503): handing the document over must not take it away — the download route serves ready AND delivered. */}
                      {!mayManage && !showArchived && (r.status === 'ready' || r.status === 'delivered') && (r.editedDocumentFilename || (r.pdfKind && STUDENT_REQUEST_PDF_KINDS.has(r.pdfKind))) && (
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
                          {(mayManage ? NEXT_STATUS[r.status] : []).filter((s) => s !== 'rejected').map((s) => (
                            <button
                              key={s}
                              onClick={() => setStatus(r, s)}
                              className="rounded-lg bg-brand-600 px-2.5 py-1 text-xs font-semibold text-white hover:bg-brand-700"
                            >
                              {s === 'ready' ? t('Mark ready') : t('Mark delivered')}
                            </button>
                          ))}
                          {mayManage && (
                            <button
                              type="button"
                              onClick={() => setMore(r)}
                              className="flex items-center gap-1 rounded-lg border border-surface-200 px-2.5 py-1 text-xs font-medium text-surface-600 hover:bg-surface-100 dark:border-surface-700 dark:text-surface-300 dark:hover:bg-surface-800"
                            >
                              <MoreHorizontal size={13} /> {t('More actions')}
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

      {creating && <NewRequestModal preferKind={preferKind} initialTypeId={preferTypeId} onClose={() => { setCreating(false); setPreferKind(null); setPreferTypeId(null); }} onSaved={() => { setCreating(false); setPreferKind(null); setPreferTypeId(null); reload(); }} />}
      {sendingDoc && <GenerateSendModal onClose={() => setSendingDoc(false)} onSent={() => { setSendingDoc(false); reload(); }} />}
      {filling && (
        <FillPlaceholdersModal
          request={filling.request}
          initial={filling.initial}
          aiEnabled={!!aiFill?.enabled && !!aiFill.available}
          onClose={() => setFilling(null)}
        />
      )}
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
      {signing && (
        <ConfirmModal
          title={t('Sign « {document} »?', { document: documentTypeName(signing.typeName) })}
          description={t('This records your name and the time. The school can then issue the document.')}
          confirmLabel={t('Sign')}
          cancelLabel={t('Cancel')}
          destructive={false}
          busy={signBusy}
          onConfirm={() => void confirmSign()}
          onClose={() => setSigning(null)}
        />
      )}
      {more && (
        <Modal
          onClose={() => setMore(null)}
          title={documentTypeName(more.typeName)}
          description={more.studentName ?? more.studentId}
          size="sm"
        >
          <div className="flex flex-col gap-2">
            {more.pdfKind && STUDENT_REQUEST_PDF_KINDS.has(more.pdfKind) && !['delivered', 'rejected'].includes(more.status) && (
              <button type="button" onClick={() => { setFilling({ request: more }); setMore(null); }} className="flex items-center gap-2 rounded-lg border border-surface-200 px-3 py-2 text-sm font-medium hover:bg-surface-50 dark:border-surface-700 dark:hover:bg-surface-800">
                <ListChecks size={16} /> {t('Fill in the blank fields')}
              </button>
            )}
            {aiFill?.enabled && aiFill.available && more.pdfKind && STUDENT_REQUEST_PDF_KINDS.has(more.pdfKind) && !['delivered', 'rejected'].includes(more.status) && (
              <button type="button" disabled={suggestingId !== null} onClick={() => { const target = more; setMore(null); void suggestFor(target); }} className="flex items-center gap-2 rounded-lg border border-surface-200 px-3 py-2 text-sm font-medium hover:bg-surface-50 disabled:opacity-50 dark:border-surface-700 dark:hover:bg-surface-800">
                {suggestingId === more.id ? <Loader2 size={16} className="animate-spin" /> : <Sparkles size={16} />} {t('Suggest the blank fields')}
              </button>
            )}
            {more.editedDocumentFilename && (
              <button type="button" onClick={() => apiDownloadEditedDocumentRequestPdf(more.id).catch((e) => setError((e as Error).message))} className="flex items-center gap-2 rounded-lg border border-surface-200 px-3 py-2 text-sm font-medium hover:bg-surface-50 dark:border-surface-700 dark:hover:bg-surface-800">
                <FileDown size={16} /> {t('Edited PDF')}
              </button>
            )}
            {!['delivered', 'rejected'].includes(more.status) && (
              <label className="flex cursor-pointer items-center gap-2 rounded-lg border border-surface-200 px-3 py-2 text-sm font-medium hover:bg-surface-50 dark:border-surface-700 dark:hover:bg-surface-800">
                {uploadingRequestId === more.id ? <Loader2 size={16} className="animate-spin" /> : <Upload size={16} />}
                {uploadingRequestId === more.id ? t('Uploading…') : more.editedDocumentFilename ? t('Replace edited PDF') : t('Upload a corrected PDF')}
                <input type="file" accept="application/pdf,.pdf" className="hidden" disabled={uploadingRequestId !== null}
                  onChange={(event) => { const target = more; setMore(null); void uploadEditedPdf(target, event.target.files?.[0]); event.target.value = ''; }} />
              </label>
            )}
            {NEXT_STATUS[more.status].includes('rejected') && (
              <button type="button" onClick={() => { void setStatus(more, 'rejected'); setMore(null); }} className="flex items-center gap-2 rounded-lg px-3 py-2 text-sm font-semibold text-red-600 hover:bg-red-50 dark:hover:bg-red-500/10">
                {t('Reject')}
              </button>
            )}
            <button type="button" onClick={() => { setArchiving(more); setMore(null); }} className="flex items-center gap-2 rounded-lg border border-surface-200 px-3 py-2 text-sm font-medium text-surface-600 hover:bg-surface-100 dark:border-surface-700 dark:text-surface-300 dark:hover:bg-surface-800">
              <Archive size={16} /> {t('Archive')}
            </button>
            <p className="text-xs text-surface-500">{t('To correct a file: download the PDF, edit it, then upload it here before you mark the request ready.')}</p>
          </div>
        </Modal>
      )}
    </div>
  );
}

/**
 * "Fill placeholders" panel for one request (staff). Lists the placeholders of
 * the template the request renders with, each with the platform value, a
 * manual value and the AI suggestion under review. Precedence (server-side):
 * manual > accepted AI > platform; an unaccepted suggestion never prints.
 */
function FillPlaceholdersModal({
  request,
  initial,
  aiEnabled,
  onClose,
}: {
  request: DocumentRequest;
  initial?: RequestFields;
  aiEnabled: boolean;
  onClose: () => void;
}) {
  const { t, formatDate } = useI18n();
  const [data, setData] = useState<RequestFields | null>(initial ?? null);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  // Placeholders whose draft came from "Edit" on a suggestion: saving records an `edit` decision.
  const [editingAi, setEditingAi] = useState<Record<string, boolean>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [lastSource, setLastSource] = useState<DocumentTemplateSource | null>(null);

  useEffect(() => {
    if (initial) return;
    apiGetRequestFields(request.id).then(setData).catch((e) => setError((e as Error).message));
  }, [request.id, initial]);

  async function run(key: string, fn: () => Promise<RequestFields>) {
    setBusy(key);
    setError(null);
    try {
      setData(await fn());
      return true;
    } catch (e) {
      setError((e as Error).message);
      return false;
    } finally {
      setBusy(null);
    }
  }
  async function save(f: RequestField) {
    const value = drafts[f.placeholder] ?? '';
    const ok = await run(`save:${f.placeholder}`, () =>
      editingAi[f.placeholder]
        ? apiDecideRequestField(request.id, f.placeholder, 'edit', value)
        : apiSetRequestField(request.id, f.placeholder, value),
    );
    if (ok) {
      setDrafts(({ [f.placeholder]: _drop, ...rest }) => rest);
      setEditingAi(({ [f.placeholder]: _dropped, ...rest }) => rest);
    }
  }
  async function preview(allowBlank: boolean) {
    setBusy(allowBlank ? 'preview-blank' : 'preview');
    setError(null);
    try {
      setLastSource(await apiPreviewDocumentRequest(request.id, allowBlank));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  const unresolved = (data?.fields ?? []).filter((f) => !f.resolved).length;
  const editable = !!data?.editable;
  const input = 'w-full rounded-lg border border-surface-200 px-2.5 py-1.5 text-sm dark:border-surface-700 dark:bg-surface-800';
  const smallBtn = 'rounded-lg border border-surface-200 px-2 py-1 text-xs font-medium hover:bg-surface-50 disabled:opacity-40 dark:border-surface-700 dark:hover:bg-surface-800';
  const source = lastSource ?? data?.template.source ?? null;

  return (
    <Modal
      onClose={onClose}
      size="xl"
      title={t('Fill placeholders')}
      description={`${request.typeName} — ${request.studentName ?? request.studentId}`}
      footer={
        <div className="flex flex-wrap items-center justify-end gap-2">
          {aiEnabled && editable && (
            <button
              type="button"
              disabled={busy !== null}
              onClick={() => void run('suggest', () => apiSuggestRequestFields(request.id))}
              className="inline-flex items-center gap-1.5 rounded-lg border border-brand-200 bg-brand-50 px-3 py-2 text-sm font-semibold text-brand-700 disabled:opacity-50 dark:border-brand-500/30 dark:bg-brand-500/10 dark:text-brand-300"
            >
              {busy === 'suggest' ? <Loader2 size={14} className="animate-spin" /> : <Sparkles size={14} />} {t('Suggest with AI')}
            </button>
          )}
          {unresolved > 0 && (
            <button type="button" disabled={busy !== null} onClick={() => void preview(true)} className="rounded-lg border border-surface-200 px-3 py-2 text-sm font-medium disabled:opacity-50 dark:border-surface-700">
              {busy === 'preview-blank' && <Loader2 size={14} className="mr-1 inline animate-spin" />}{t('Preview with blanks')}
            </button>
          )}
          <button type="button" disabled={busy !== null || unresolved > 0} onClick={() => void preview(false)} className="inline-flex items-center gap-1.5 rounded-lg bg-brand-600 px-3 py-2 text-sm font-semibold text-white disabled:opacity-50">
            {busy === 'preview' ? <Loader2 size={14} className="animate-spin" /> : <Eye size={14} />} {t('Preview')}
          </button>
        </div>
      }
    >
      {!data && !error && <div className="grid h-24 place-items-center text-surface-400"><Loader2 size={18} className="animate-spin" /></div>}
      {error && <p role="alert" className="mb-3 text-sm text-red-600">{error}</p>}
      {data && (
        <div className="flex flex-col gap-3">
          <p className="text-xs text-surface-500">
            {t('Template used')}: <span className="font-medium text-surface-700 dark:text-surface-200">{source ? t(TEMPLATE_SOURCE_LABEL[source]) : '—'}</span>
            {(data.template.filename || data.template.name) && <span translate="no"> — {data.template.filename ?? data.template.name}</span>}
          </p>
          {data.fields.length === 0 ? (
            <p className="text-sm text-surface-500">{t('This document has no placeholders to fill.')}</p>
          ) : (
            <>
              <p className="text-xs text-surface-500">
                {t('A value you enter wins over an accepted AI suggestion, which wins over the value the platform fills. A suggestion prints only once accepted.')}
              </p>
              {!editable && <p className="text-xs text-amber-600">{t('This request is closed: its values can no longer change.')}</p>}
              {unresolved > 0 && <p className="text-xs font-medium text-amber-600">{t('{count} placeholder(s) have no value yet: the document cannot be issued until they do.', { count: unresolved })}</p>}
              <ul className="divide-y divide-surface-100 rounded-xl border border-surface-200 dark:divide-surface-800 dark:border-surface-800">
                {data.fields.map((f) => {
                  const draft = drafts[f.placeholder];
                  return (
                    <li key={f.placeholder} className="flex flex-col gap-2 p-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <code className="break-all text-xs font-semibold text-surface-700 dark:text-surface-200" translate="no">{formatPlaceholder(f.placeholder)}</code>
                        <span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${f.resolved ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-300' : 'bg-amber-100 text-amber-700 dark:bg-amber-500/10 dark:text-amber-300'}`}>
                          {f.source ? t(FIELD_SOURCE_LABEL[f.source]) : t('No value')}
                        </span>
                      </div>
                      <p className="text-xs text-surface-500">
                        {t('Platform value')}: {f.autoValue === null ? <em>{t('none')}</em> : <span translate="no">{f.autoValue || '—'}</span>}
                        {f.effective !== null && f.source !== 'auto' && <> · {t('Printed')}: <span className="font-medium text-surface-700 dark:text-surface-200" translate="no">{f.effective || '—'}</span></>}
                      </p>
                      {f.ai && (
                        <div className="rounded-lg bg-surface-50 p-2 text-xs dark:bg-surface-800/60">
                          <p>
                            <Sparkles size={12} className="mr-1 inline text-brand-600" />
                            <span className="font-medium" translate="no">{f.ai.value}</span>
                            {f.ai.confidence !== null && <span className="text-surface-500"> · {t('confidence {pct}%', { pct: Math.round(f.ai.confidence * 100) })}</span>}
                            <span className="text-surface-500"> · {t(AI_STATUS_LABEL[f.ai.status])}</span>
                          </p>
                          {f.ai.reason && <p className="mt-0.5 text-surface-500" translate="no">{f.ai.reason}</p>}
                          {f.ai.decidedBy && <p className="mt-0.5 text-surface-400">{t('Decided by {who} on {date}', { who: f.ai.decidedBy, date: f.ai.decidedAt ? formatDate(f.ai.decidedAt) : '—' })}</p>}
                          {editable && (f.ai.status === 'pending' || f.ai.status === 'accepted') && (
                            <div className="mt-1.5 flex gap-1.5">
                              {f.ai.status === 'pending' && (
                                <button type="button" disabled={busy !== null} className={smallBtn} onClick={() => void run(`accept:${f.placeholder}`, () => apiDecideRequestField(request.id, f.placeholder, 'accept'))}>{t('Accept')}</button>
                              )}
                              <button type="button" disabled={busy !== null} className={smallBtn} onClick={() => { setDrafts((d) => ({ ...d, [f.placeholder]: f.ai!.value })); setEditingAi((e) => ({ ...e, [f.placeholder]: true })); }}>{t('Edit')}</button>
                              <button type="button" disabled={busy !== null} className={`${smallBtn} text-red-600`} onClick={() => void run(`reject:${f.placeholder}`, () => apiDecideRequestField(request.id, f.placeholder, 'reject'))}>{t('Reject')}</button>
                            </div>
                          )}
                        </div>
                      )}
                      {editable && (
                        <div className="flex flex-wrap items-center gap-2">
                          <input
                            aria-label={t('Value for {name}', { name: f.placeholder })}
                            value={draft ?? f.manual?.value ?? ''}
                            onChange={(e) => setDrafts((d) => ({ ...d, [f.placeholder]: e.target.value }))}
                            maxLength={500}
                            placeholder={t('Enter a value')}
                            className={`${input} min-w-[12rem] flex-1`}
                          />
                          <button type="button" disabled={busy !== null || draft === undefined} className={smallBtn} onClick={() => void save(f)}>
                            {busy === `save:${f.placeholder}` ? <Loader2 size={12} className="inline animate-spin" /> : t('Save')}
                          </button>
                          {f.manual && (
                            <button type="button" disabled={busy !== null} className={smallBtn} onClick={() => void run(`clear:${f.placeholder}`, () => apiSetRequestField(request.id, f.placeholder, null))}>{t('Clear')}</button>
                          )}
                        </div>
                      )}
                      {f.manual?.by && <p className="text-[11px] text-surface-400">{t('Set by {who} on {date}', { who: f.manual.by, date: f.manual.at ? formatDate(f.manual.at) : '—' })}</p>}
                    </li>
                  );
                })}
              </ul>
            </>
          )}
        </div>
      )}
    </Modal>
  );
}

function NewRequestModal({ preferKind, initialTypeId, onClose, onSaved }: { preferKind?: string | null; initialTypeId?: string | null; onClose: () => void; onSaved: () => void }) {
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
    apiListDocumentTypes().then((list) => {
      const active = list.filter((type) => type.isActive);
      setTypes(active);
      // Only a single matching type is preselected; with none (the school has not
      // set one up) or several, the student picks from the list as usual.
      const chosen = initialTypeId ? active.find((type) => type.id === initialTypeId) : undefined;
      const matching = preferKind ? active.filter((type) => type.pdfKind === preferKind) : [];
      if (chosen) setTypeId(chosen.id);
      else if (matching.length === 1) setTypeId(matching[0].id);
    }).catch(() => undefined);
  }, [preferKind, initialTypeId]);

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
        {!mayRequestForOthers && students.length === 1 ? (
          <label className="text-sm font-medium">
            {t('Student')}
            {/* Self-service: no choice to make, so show who the request is for. */}
            <p className={input + ' bg-surface-50 text-surface-600 dark:bg-surface-800 dark:text-surface-300'}>
              {students[0].name}
            </p>
          </label>
        ) : (
          // Searchable: on iteam_university the scope-filtered list is ~2 000 students (feedback #500).
          <StudentPicker students={students} value={studentId} onChange={setStudentId} label={t('Student')} placeholder={t('Name, e-mail or code…')} required />
        )}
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

function GenerateSendModal({ onClose, onSent }: { onClose: () => void; onSent: () => void }) {
  const { t } = useI18n();
  const [students, setStudents] = useState<Student[]>([]);
  const [types, setTypes] = useState<DocumentType[]>([]);
  const [studentId, setStudentId] = useState('');
  const [typeId, setTypeId] = useState('');
  const [subject, setSubject] = useState('');
  const [message, setMessage] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const SENDABLE = new Set(['enrollment-certificate','success-attestation','transcript','payment-certificate','attendance-report','student-card']);

  useEffect(() => {
    apiListStudents().then(setStudents).catch(() => undefined);
    apiListDocumentTypes().then((list) => setTypes(list.filter((dt) => dt.isActive && dt.pdfKind && SENDABLE.has(dt.pdfKind)))).catch(() => undefined);
  }, []);

  useEffect(() => {
    const dt = types.find((x) => String(x.id) === typeId);
    if (dt && !subject) setSubject(dt.name);
  }, [typeId, types]);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setSending(true);
    setError(null);
    try {
      await apiGenerateAndSendDocument({
        studentId,
        typeId,
        sendMessage: true,
        subject: subject || undefined,
        message: message || undefined,
      });
      onSent();
    } catch (err) {
      setError((err as Error).message);
      setSending(false);
    }
  }

  const input = 'mt-1 w-full rounded-lg border border-surface-200 px-3 py-2 text-sm dark:border-surface-700 dark:bg-surface-800';
  return createPortal(
    <div className="fixed inset-0 z-50 grid place-items-center overflow-auto bg-black/60 p-4 backdrop-blur-sm" onClick={onClose}>
      <form onSubmit={onSubmit} onClick={(e) => e.stopPropagation()} className="flex w-full max-w-lg flex-col gap-3 rounded-xl bg-white p-6 shadow-xl dark:bg-surface-900">
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-bold">{t('Generate & send to student')}</h2>
          <button type="button" onClick={onClose} className="rounded-lg p-1.5 text-surface-400 hover:bg-surface-100 dark:hover:bg-surface-800" aria-label={t('Close')}><X size={18} /></button>
        </div>
        <p className="text-sm text-surface-500">{t('The student will receive a message with this document attached.')}</p>
        <StudentPicker students={students} value={studentId} onChange={setStudentId} label={t('Student')} placeholder={t('Name, e-mail or code…')} required />
        <label className="text-sm font-medium">
          {t('Document type')}
          <select value={typeId} onChange={(e) => setTypeId(e.target.value)} required className={input}>
            <option value="">{t('Select a type…')}</option>
            {types.map((dt) => <option key={dt.id} value={dt.id}>{dt.name}</option>)}
          </select>
        </label>
        <label className="text-sm font-medium">
          {t('Message subject')}
          <input value={subject} onChange={(e) => setSubject(e.target.value)} className={input} />
        </label>
        <label className="text-sm font-medium">
          {t('Message text')}
          <textarea value={message} onChange={(e) => setMessage(e.target.value)} rows={3} placeholder={t('A document is available for you.')} className={input} />
        </label>
        {error && <p className="text-sm text-red-600">{error}</p>}
        <div className="flex justify-end gap-2 pt-1">
          <button type="button" onClick={onClose} className="rounded-lg px-4 py-2 text-sm font-medium text-surface-600 hover:bg-surface-100 dark:text-surface-300 dark:hover:bg-surface-800">{t('Cancel')}</button>
          <button type="submit" disabled={sending} className="flex items-center gap-2 rounded-lg bg-brand-600 px-4 py-2 text-sm font-semibold text-white hover:bg-brand-700 disabled:opacity-50">
            {sending && <Loader2 size={14} className="animate-spin" />} <Send size={14} /> {t('Send')}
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
          the built-in layout — but ONLY once it contains { } merge markers.
          A file with none (e.g. a hand-typed dotted-blank form meant for pen-and-
          ink signing) is stored for reference/download only; generation keeps
          using the built-in layout for that kind, deliberately — filling a form
          that has no fill points would mean printing an unfilled copy. */}
      <p className="text-sm text-surface-500">{t('These are the documents people can ask for. Use a name they will recognise.')}</p>
      <details className="rounded-xl border border-surface-200 px-4 py-3 text-xs text-surface-600 dark:border-surface-800 dark:text-surface-300">
        <summary className="cursor-pointer font-semibold">{t('How templates work')}</summary>
        <p className="mt-2">
          {rich('Uploading a template here only changes generated PDFs once it contains {markers} merge fields (e.g. {example}). A file with “no fillable fields” below is kept for reference only — that document kind keeps using the app’s built-in layout.', {
            markers: <code className="mx-1 rounded bg-surface-100 px-1 font-mono dark:bg-surface-800" translate="no">{'{ }'}</code>,
            example: <code className="rounded bg-surface-100 px-1 font-mono dark:bg-surface-800" translate="no">{'{studentName}'}</code>,
          })}
        </p>
      </details>
      {mayManage && (
        <p className="text-xs text-surface-400">
          {rich('Whether the organization logo appears on generated PDFs is controlled from <link>Settings</link> (“Show logo on generated documents”, under the logo uploader).', {
            link: (c) => <Link to="/dashboard/settings" className="font-medium text-brand-600 hover:underline dark:text-brand-300">{c}</Link>,
          })}
        </p>
      )}
      {mayManage && <AiFillToggle />}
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
                  <td className="px-4 py-3 text-xs">
                    {dt.pdfKind ? (PDF_KIND_LABEL[dt.pdfKind] ? t(PDF_KIND_LABEL[dt.pdfKind]) : dt.pdfKind) : t('manual')}
                    {dt.requestTemplate && (
                      <span className="mt-0.5 block text-[11px] text-surface-500" title={dt.requestTemplate.name ?? undefined}>
                        {t('Requests use')}: {t(TEMPLATE_SOURCE_LABEL[dt.requestTemplate.source])}
                      </span>
                    )}
                  </td>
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
                          <span className="text-amber-600 dark:text-amber-400" title={t('No {markers} merge fields found in this file — the built-in layout is used for generation instead.', { markers: '{ }' })}>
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
                <code className="break-all text-xs text-surface-700 dark:text-surface-200" translate="no">{formatPlaceholder(placeholder)}</code>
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

/** The school's AI fill switch (off by default). Only an Admin may change it; a Manager sees its state. */
function AiFillToggle() {
  const { t } = useI18n();
  const { user } = useAuth();
  const isAdmin = user?.role === 'Admin';
  const [setting, setSetting] = useState<AiFillSetting | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    apiGetAiFillSetting().then(setSetting).catch(() => setSetting(null));
  }, []);
  if (!setting) return null;
  async function toggle(enabled: boolean) {
    setBusy(true);
    setError(null);
    try {
      setSetting(await apiSetAiFillSetting(enabled));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="rounded-xl border border-surface-200 px-4 py-3 text-sm dark:border-surface-800">
      <label className="flex items-center gap-2 font-medium">
        <input
          type="checkbox"
          className="rounded"
          checked={setting.enabled}
          disabled={!isAdmin || busy || (!setting.available && !setting.enabled)}
          onChange={(e) => void toggle(e.target.checked)}
        />
        <Sparkles size={14} className="text-brand-600" /> {t('Allow AI suggestions for document placeholders')}
      </label>
      <p className="mt-1 text-xs text-surface-500">
        {t("When on, staff can ask the AI to suggest values for a request's empty placeholders; the student's record is sent to the AI provider. Every suggestion must be accepted before it is printed.")}
        {!setting.available && <> {t('AI is not available for this school.')}</>}
      </p>
      {error && <p className="mt-1 text-xs text-red-600">{error}</p>}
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
  const initialHtml = type?.editorTemplate ? v1ToHtml(type.editorTemplate) : '<p><br></p>';
  const [editorHtml, setEditorHtml] = useState<string>(initialHtml);
  const [placeholderOptions, setPlaceholderOptions] = useState<string[]>([]);
  const [selectedPlaceholder, setSelectedPlaceholder] = useState('');
  const [customPlaceholder, setCustomPlaceholder] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [creationMode, setCreationMode] = useState<'choose' | 'scratch' | 'standard'>(type ? 'standard' : 'choose');
  const [previewMode, setPreviewMode] = useState(false);
  // An uploaded file template and the in-app editor are mutually exclusive on the
  // backend (uploading clears the editor template). A type that holds a file used
  // to open with no editor and no explanation (feedback #602); the admin now opts
  // in to replacing the file, and it is only deleted when the form is saved.
  const [replaceFile, setReplaceFile] = useState(false);
  const editorRef = useRef<HTMLDivElement | null>(null);
  const savedRange = useRef<Range | null>(null);
  const imageInputRef = useRef<HTMLInputElement | null>(null);
  const scratchInit = useRef(false);

  // Only tokens EVERY student document fills: `className` used to be offered
  // here although no generator provides it, so it always printed empty.
  const COMMON_PLACEHOLDERS = ['studentName', 'firstName', 'lastName', 'schoolName', 'printDate', 'academicYear'].map(formatPlaceholder);

  useEffect(() => {
    if (creationMode === 'scratch' && !type && !scratchInit.current) {
      scratchInit.current = true;
      setEditorHtml('<h2><br></h2><p><br></p><p><br></p>');
    }
  }, [creationMode, type]);

  useEffect(() => {
    if (!pdfKind) { setPlaceholderOptions([]); return; }
    let active = true;
    apiGetDocumentEditorPlaceholders(pdfKind)
      .then((placeholders) => { if (active) setPlaceholderOptions(placeholders); })
      .catch((err) => { if (active) setError((err as Error).message); });
    return () => { active = false; };
  }, [pdfKind]);

  useEffect(() => {
    const el = editorRef.current;
    if (!el || previewMode) return;
    if (el.innerHTML !== editorHtml) el.innerHTML = editorHtml || '<p><br></p>';
    wrapPlaceholders(el);
  }, [editorHtml, previewMode, creationMode]);

  function saveSelection() {
    const sel = window.getSelection();
    if (sel && sel.rangeCount > 0) {
      const r = sel.getRangeAt(0);
      if (editorRef.current && editorRef.current.contains(r.commonAncestorContainer)) savedRange.current = r.cloneRange();
    }
  }

  function restoreSelection() {
    const r = savedRange.current;
    if (!r) return;
    const sel = window.getSelection();
    sel?.removeAllRanges();
    sel?.addRange(r);
  }

  function syncHtml() {
    const el = editorRef.current;
    if (!el) return;
    wrapPlaceholders(el);
    setEditorHtml(el.innerHTML);
  }

  function exec(cmd: string, value?: string) {
    editorRef.current?.focus();
    restoreSelection();
    document.execCommand(cmd, false, value);
    syncHtml();
  }

  function applyBlock(tag: string) {
    editorRef.current?.focus();
    restoreSelection();
    document.execCommand('formatBlock', false, tag);
    syncHtml();
  }

  function insertHtmlAtCursor(html: string) {
    editorRef.current?.focus();
    restoreSelection();
    const sel = window.getSelection();
    if (sel && sel.rangeCount > 0) {
      const range = sel.getRangeAt(0);
      range.deleteContents();
      const frag = range.createContextualFragment(html);
      const last = frag.lastChild;
      range.insertNode(frag);
      if (last) {
        range.setStartAfter(last);
        range.collapse(true);
        sel.removeAllRanges();
        sel.addRange(range);
      }
    } else if (editorRef.current) {
      editorRef.current.insertAdjacentHTML('beforeend', html);
    }
    syncHtml();
  }

  function normalizePlaceholderToken(raw: string): string | null {
    const trimmed = raw.trim().replace(/^\{+\s*/, '').replace(/\s*\}+$/, '');
    if (!TYPED_PLACEHOLDER.test(trimmed)) return null;
    return formatPlaceholder(trimmed);
  }

  function insertPlaceholder(token?: string) {
    const resolved = token ?? (selectedPlaceholder || normalizePlaceholderToken(customPlaceholder));
    if (!resolved) return;
    insertHtmlAtCursor(`<span class="placeholder-token" contenteditable="false">${resolved}</span>&nbsp;`);
    setSelectedPlaceholder('');
    setCustomPlaceholder('');
  }

  function insertTable() {
    const rows = Math.max(1, Math.min(20, Number(window.prompt(t('Rows'), '2') || 0)));
    const cols = Math.max(1, Math.min(10, Number(window.prompt(t('Columns'), '2') || 0)));
    if (!rows || !cols) return;
    let html = '<table style="width:100%;border-collapse:collapse;margin:8px 0"><tbody>';
    for (let r = 0; r < rows; r++) {
      html += '<tr>';
      for (let c = 0; c < cols; c++) html += '<td style="border:1px solid #94a3b8;padding:6px;min-width:40px">&nbsp;</td>';
      html += '</tr>';
    }
    html += '</tbody></table><p><br></p>';
    insertHtmlAtCursor(html);
  }

  function insertImageHtml(src: string) {
    insertHtmlAtCursor(`<img src="${src}" alt="" style="max-width:40%;height:auto;margin:6px 0;display:inline-block" /><p><br></p>`);
  }

  async function onImageFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const data = await readAsBase64(file);
    const src = `data:${file.type || 'image/png'};base64,${data}`;
    insertImageHtml(src);
  }

  function insertImage() {
    const choice = window.confirm(t('Upload an image? (Cancel to insert from URL)'));
    if (choice) { imageInputRef.current?.click(); return; }
    const url = window.prompt(t('Image URL'));
    if (url) insertImageHtml(url);
  }

  function onEditorClick(e: React.MouseEvent<HTMLDivElement>) {
    const target = e.target as HTMLElement | null;
    if (!target || target.tagName !== 'IMG' || previewMode) return;
    e.preventDefault();
    const img = target as HTMLImageElement;
    const current = img.style.maxWidth || img.style.width || '40%';
    const next = window.prompt(t('Image width (e.g. 25%, 120px). Leave empty to remove the image.'), current);
    if (next === null) return;
    if (!next.trim()) {
      img.remove();
      syncHtml();
      return;
    }
    const value = next.trim();
    if (/^\d{1,3}%$/.test(value) || /^\d{1,4}px$/.test(value)) {
      img.style.maxWidth = value;
      img.style.width = value;
      img.style.height = 'auto';
      syncHtml();
    }
  }

  const plainText = editorHtmlToPlain(editorHtml);
  const hasEditorContent = plainText.replace(/\s+/g, '').length > 0;
  const hasFileTemplate = !!type?.templateFilename && !type.editorTemplate;
  const showEditor = creationMode === 'scratch' || (pdfKind && (!type || !type.templateFilename || replaceFile || (type.editorTemplate as any)?.version === 2 || (type.editorTemplate as any)?.version === 1));

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      const clean = sanitizeEditorHtml(editorRef.current?.innerHTML ?? editorHtml);
      const savedEditorTemplate = hasEditorContent ? ({ version: 2 as const, html: clean }) : null;
      const shouldGenerateDocx = !!savedEditorTemplate && creationMode === 'scratch' && !type?.templateFilename;
      let saved = type;
      if (type) {
        if (replaceFile && type.templateFilename) await apiDeleteDocumentTypeTemplate(type.id);
        saved = await apiUpdateDocumentType(type.id, {
          name, description: description || null, requiresSignature,
          pdfKind: pdfKind || null, category: category || null, isActive,
          editorTemplate: savedEditorTemplate,
        });
      } else {
        saved = await apiCreateDocumentType({
          name, description: description || undefined, requiresSignature,
          pdfKind: pdfKind || undefined, category: category || undefined, isActive,
          editorTemplate: savedEditorTemplate ?? undefined,
        });
      }
      if (shouldGenerateDocx && saved?.id) {
        try {
          const blob = await buildDocxFromEditor(savedEditorTemplate!, name || 'document');
          const dataBase64 = await blobToBase64(blob);
          const safeName = `${(name || 'document').trim().replace(/[^A-Za-z0-9._-]+/g, '_').replace(/^_+|_+$/g, '') || 'document'}.docx`;
          await apiUploadDocumentTypeTemplate(saved.id, { originalName: safeName, mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', dataBase64 });
          await apiUpdateDocumentType(saved.id, { editorTemplate: savedEditorTemplate });
        } catch (docxErr) {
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
      const clean = sanitizeEditorHtml(editorRef.current?.innerHTML ?? editorHtml);
      const blob = await buildDocxFromEditor({ version: 2, html: clean }, name || 'document');
      const safeName = `${(name || 'document').trim().replace(/[^A-Za-z0-9._-]+/g, '_').replace(/^_+|_+$/g, '') || 'document'}.docx`;
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a'); a.href = url; a.download = safeName; a.click();
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
    } catch (err) { setError((err as Error).message); }
  }

  const input = 'mt-1 w-full rounded-lg border border-surface-200 px-3 py-2 text-sm dark:border-surface-700 dark:bg-surface-800';
  const toolBtn = 'rounded-md border border-surface-200 bg-white px-2 py-1 text-xs font-medium hover:bg-surface-50 dark:border-surface-700 dark:bg-surface-800 dark:hover:bg-surface-700';
  return createPortal(
    // No backdrop dismiss: a click beside this editor used to throw the draft away.
    <div className="fixed inset-0 z-50 grid place-items-center overflow-auto bg-black/60 p-4 backdrop-blur-sm">
      <form onSubmit={onSubmit} className="max-h-[95vh] w-full max-w-6xl overflow-y-auto rounded-xl bg-white shadow-xl dark:bg-surface-900">
        <div className="sticky top-0 z-10 flex items-center justify-between border-b border-surface-200 bg-white px-6 py-4 dark:border-surface-800 dark:bg-surface-900">
          <div className="flex flex-wrap items-center gap-3">
            <h2 className="text-lg font-bold">{type ? t('Edit document type') : t('New document type')}</h2>
            <span className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${isActive ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-300' : 'bg-surface-200 text-surface-600 dark:bg-surface-700 dark:text-surface-300'}`}>{isActive ? t('Active') : t('Inactive')}</span>
          </div>
          <button type="button" onClick={onClose} className="rounded-lg p-1.5 text-surface-400 hover:bg-surface-100 dark:hover:bg-surface-800" aria-label={t('Close')}><X size={18} /></button>
        </div>
        <div className="flex flex-col gap-4 p-6">
          {creationMode === 'choose' && !type && (
            <section className="space-y-3">
              <p className="text-sm text-surface-500">{t('How do you want to add this document?')}</p>
              <div className="grid gap-3 sm:grid-cols-2">
                <button type="button" onClick={() => setCreationMode('scratch')} className="rounded-xl border-2 border-brand-200 bg-brand-50/40 p-4 text-left transition hover:border-brand-400 hover:bg-brand-50 dark:border-brand-500/30 dark:bg-brand-500/5 dark:hover:border-brand-400">
                  <span className="flex items-center gap-2 text-base font-semibold text-brand-700 dark:text-brand-300"><FileText size={18} /> {t('Write it here')}</span>
                  <span className="mt-1 block text-sm text-surface-600 dark:text-surface-300">{t('Start from a blank page. You can insert the student’s name and the date where they should appear.')}</span>
                </button>
                <button type="button" onClick={() => setCreationMode('standard')} className="rounded-xl border border-surface-200 p-4 text-left transition hover:border-surface-400 hover:bg-surface-50 dark:border-surface-700 dark:hover:bg-surface-800">
                  <span className="flex items-center gap-2 text-base font-semibold"><Upload size={18} /> {t('I already have the file')}</span>
                  <span className="mt-1 block text-sm text-surface-500">{t('Name the document now. You will upload your Word file on the list afterwards.')}</span>
                </button>
              </div>
            </section>
          )}

          {(creationMode !== 'choose' || !!type) && (
            <>
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                <label className="text-sm font-medium sm:col-span-2">{t('Name')}<input value={name} onChange={(e) => setName(e.target.value)} required placeholder={t('e.g. Certificat de scolarité')} className={input} /></label>
                <label className="text-sm font-medium">{t('What should the school print?')}
                  <select value={pdfKind} onChange={(e) => setPdfKind(e.target.value as DocumentPdfKind | '')} className={input}>
                    <option value="">{t('Filled in by hand')}</option>
                    {PDF_KINDS.map((k) => <option key={k} value={k}>{t(PDF_KIND_LABEL[k])}</option>)}
                  </select>
                </label>
                <label className="text-sm font-medium">{t('Category')} <span className="font-normal text-surface-400">{t('(for organizing the catalogue only)')}</span>
                  <select value={category} onChange={(e) => setCategory(e.target.value as DocumentTemplateCategory | '')} className={input}>
                    <option value="">{t('category::none')}</option>
                    {DOCUMENT_TEMPLATE_CATEGORIES.map((c) => <option key={c} value={c}>{t(CATEGORY_LABEL[c])}</option>)}
                  </select>
                </label>
                <label className="text-sm font-medium sm:col-span-2 lg:col-span-4">{t('Description')}<textarea value={description} onChange={(e) => setDescription(e.target.value)} rows={2} className={input} /></label>
              </div>
              <div className="flex flex-wrap gap-4">
                <label className="flex items-center gap-2 text-sm font-medium"><input type="checkbox" checked={requiresSignature} onChange={(e) => setRequiresSignature(e.target.checked)} className="rounded" />{t('Requires parent e-signature')}</label>
                <label className="flex items-center gap-2 text-sm font-medium"><input type="checkbox" checked={isActive} onChange={(e) => setIsActive(e.target.checked)} className="rounded" />{t('Active')}</label>
              </div>

              {hasFileTemplate && !replaceFile && (
                <section className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm dark:border-amber-500/30 dark:bg-amber-500/10">
                  <p className="min-w-0 flex-1 text-amber-900 dark:text-amber-200">
                    {t('This type uses an uploaded file template ({file}), so there is no editor. Download it to edit it in your word processor and upload it again, or replace it with the in-app editor.', { file: type?.templateFilename ?? '' })}
                    {!pdfKind && <> {t('Choose a PDF template above to enable the editor.')}</>}
                  </p>
                  {pdfKind && (
                    <button type="button" onClick={() => setReplaceFile(true)} className="rounded-lg border border-amber-300 bg-white px-3 py-1.5 text-xs font-semibold text-amber-800 hover:bg-amber-100 dark:border-amber-500/40 dark:bg-transparent dark:text-amber-200">
                      {t('Replace with the in-app editor')}
                    </button>
                  )}
                </section>
              )}
              {replaceFile && (
                <p className="rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-900 dark:bg-amber-500/10 dark:text-amber-200">
                  {t('The uploaded file will be removed when you save, and replaced by the content of the editor below.')}
                </p>
              )}

              {showEditor && (
                <section className="overflow-hidden rounded-xl border border-surface-200 dark:border-surface-700">
                  {!previewMode && (
                    <div className="flex flex-wrap items-center gap-2 border-b border-surface-200 bg-white p-2 dark:border-surface-700 dark:bg-surface-900">
                      <select className={toolBtn} defaultValue="p" onChange={(e) => applyBlock(e.target.value)} aria-label={t('Text style')}>
                        <option value="p">{t('Paragraph')}</option>
                        <option value="h1">{t('Heading 1')}</option>
                        <option value="h2">{t('Heading 2')}</option>
                        <option value="h3">{t('Heading 3')}</option>
                      </select>
                      <div className="mx-1 h-5 w-px bg-surface-200 dark:bg-surface-700" />
                      <button type="button" className={toolBtn} onMouseDown={(e)=>e.preventDefault()} onClick={() => exec('bold')} title={t('Bold')}><b>B</b></button>
                      <button type="button" className={toolBtn} onMouseDown={(e)=>e.preventDefault()} onClick={() => exec('italic')} title={t('Italic')}><i>I</i></button>
                      <button type="button" className={toolBtn} onMouseDown={(e)=>e.preventDefault()} onClick={() => exec('underline')} title={t('Underline')}><u>U</u></button>
                      <button type="button" className={toolBtn} onMouseDown={(e)=>e.preventDefault()} onClick={() => exec('strikeThrough')} title={t('Strikethrough')}><s>S</s></button>
                      <div className="mx-1 h-5 w-px bg-surface-200 dark:bg-surface-700" />
                      <button type="button" className={toolBtn} onMouseDown={(e)=>e.preventDefault()} onClick={() => exec('justifyLeft')} title={t('Align left')}>⟸</button>
                      <button type="button" className={toolBtn} onMouseDown={(e)=>e.preventDefault()} onClick={() => exec('justifyCenter')} title={t('Align center')}>≡</button>
                      <button type="button" className={toolBtn} onMouseDown={(e)=>e.preventDefault()} onClick={() => exec('justifyRight')} title={t('Align right')}>⟹</button>
                      <button type="button" className={toolBtn} onMouseDown={(e)=>e.preventDefault()} onClick={() => exec('justifyFull')} title={t('Justify')}>☰</button>
                      <div className="mx-1 h-5 w-px bg-surface-200 dark:bg-surface-700" />
                      <button type="button" className={toolBtn} onMouseDown={(e)=>e.preventDefault()} onClick={() => exec('insertUnorderedList')} title={t('Bulleted list')}>• {t('List')}</button>
                      <button type="button" className={toolBtn} onMouseDown={(e)=>e.preventDefault()} onClick={() => exec('insertOrderedList')} title={t('Numbered list')}>1. {t('List')}</button>
                      <div className="mx-1 h-5 w-px bg-surface-200 dark:bg-surface-700" />
                      <button type="button" className={toolBtn} onMouseDown={(e)=>e.preventDefault()} onClick={insertTable}>{t('Insert table')}</button>
                      <button type="button" className={toolBtn} onMouseDown={(e)=>e.preventDefault()} onClick={insertImage}>{t('Insert image')}</button>
                      <input ref={imageInputRef} type="file" accept="image/*" className="hidden" onChange={onImageFile} />
                      <div className="ms-auto flex items-center gap-2">
                        <button type="button" className={toolBtn} onClick={() => setPreviewMode(true)}>{t('Preview')}</button>
                      </div>
                    </div>
                  )}
                  {previewMode && (
                    <div className="flex items-center justify-between border-b border-surface-200 bg-surface-50 px-3 py-2 dark:border-surface-700 dark:bg-surface-800">
                      <span className="text-sm font-medium">{t('Preview')}</span>
                      <button type="button" className={toolBtn} onClick={() => setPreviewMode(false)}>{t('Back to editor')}</button>
                    </div>
                  )}
                  <div className="bg-slate-100 p-4 dark:bg-slate-900 sm:p-8">
                    <div
                      ref={editorRef}
                      contentEditable={!previewMode}
                      suppressContentEditableWarning
                      onInput={syncHtml}
                      onKeyUp={saveSelection}
                      onMouseUp={saveSelection}
                      onBlur={saveSelection}
                      onClick={onEditorClick}
                      className="mx-auto min-h-[1123px] w-full max-w-[794px] rounded-sm border border-surface-200 bg-white p-[20mm] text-[12pt] leading-[1.6] text-slate-900 shadow-lg outline-none dark:border-surface-700 [&_h1]:mb-2 [&_h1]:text-[20pt] [&_h1]:font-bold [&_h2]:mb-2 [&_h2]:text-[16pt] [&_h2]:font-semibold [&_h3]:mb-1 [&_h3]:text-[13pt] [&_h3]:font-semibold [&_p]:mb-2 [&_ul]:mb-2 [&_ul]:list-disc [&_ul]:pl-6 [&_ol]:mb-2 [&_ol]:list-decimal [&_ol]:pl-6 [&_table]:my-2 [&_table]:w-full [&_td]:border [&_td]:border-slate-400 [&_td]:p-2 [&_th]:border [&_th]:border-slate-400 [&_th]:p-2 [&_img]:cursor-pointer [&_img]:max-w-full [&_.placeholder-token]:rounded [&_.placeholder-token]:bg-navy-100 [&_.placeholder-token]:px-1 [&_.placeholder-token]:font-mono [&_.placeholder-token]:text-[0.95em] [&_.placeholder-token]:text-navy-700"
                      style={{ fontFamily: 'Arial, Helvetica, sans-serif' }}
                    />
                  </div>
                  {!previewMode && (
                    <div className="flex flex-col gap-2 border-t border-surface-200 bg-white p-2 dark:border-surface-700 dark:bg-surface-900">
                      <div className="flex flex-wrap items-center gap-2">
                        <select value={selectedPlaceholder} onChange={(e) => { setSelectedPlaceholder(e.target.value); if (e.target.value) insertPlaceholder(e.target.value); }} className="min-w-[12rem] flex-1 rounded-md border border-surface-200 bg-white px-2 py-1.5 text-sm dark:border-surface-700 dark:bg-surface-800">
                          <option value="">{pdfKind ? t('Insert placeholder') : t('Common placeholders')}</option>
                          {(pdfKind ? placeholderOptions : COMMON_PLACEHOLDERS).map((ph) => <option key={ph} value={ph}>{ph}</option>)}
                        </select>
                        <input value={customPlaceholder} onChange={(e) => setCustomPlaceholder(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); insertPlaceholder(); } }} placeholder={t('Custom placeholder (e.g. studentName)')} className="min-w-[12rem] flex-1 rounded-md border border-surface-200 bg-white px-2 py-1.5 text-sm dark:border-surface-700 dark:bg-surface-800" />
                        <button type="button" disabled={!normalizePlaceholderToken(customPlaceholder)} onMouseDown={(e)=>e.preventDefault()} onClick={() => insertPlaceholder()} className="rounded-md bg-brand-600 px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-40">{t('Insert')}</button>
                        <span className="ms-auto text-xs text-surface-500">{countWords(plainText)} {t('words')} · {plainText.length} {t('characters')}</span>
                      </div>
                      {!pdfKind && <p className="text-xs text-surface-500">{t('Type {example} or use Insert; select a PDF template kind for data-bound placeholders.', { example: '{token}' })}</p>}
                    </div>
                  )}
                </section>
              )}

              {creationMode === 'standard' && !pdfKind && !hasEditorContent && (
                <p className="text-xs text-surface-500">{t('Tip: choose a PDF template kind to use the in-app document editor, or upload a file template after saving.')}</p>
              )}
            </>
          )}

          {error && <p className="text-sm text-red-600">{error}</p>}
          <div className="flex flex-wrap justify-end gap-2 border-t border-surface-200 pt-4 dark:border-surface-800">
            <button type="button" onClick={onClose} className="rounded-lg px-4 py-2 text-sm font-medium text-surface-600 hover:bg-surface-100 dark:text-surface-300 dark:hover:bg-surface-800">{t('Cancel')}</button>
            {showEditor && <button type="button" onClick={() => void downloadEditorDocx()} disabled={!hasEditorContent} className="inline-flex items-center gap-2 rounded-lg border border-surface-200 px-4 py-2 text-sm font-semibold hover:bg-surface-50 disabled:opacity-40 dark:border-surface-700 dark:hover:bg-surface-800"><Download size={16} /> {t('Export .docx')}</button>}
            <button type="submit" disabled={saving || (creationMode === 'choose' && !type)} className="flex items-center gap-2 rounded-lg bg-brand-600 px-4 py-2 text-sm font-semibold text-white hover:bg-brand-700 disabled:opacity-50">
              {saving && <Loader2 size={14} className="animate-spin" />} {t('Save')}
            </button>
          </div>
        </div>
      </form>
    </div>,
    modalHost(),
  );
}


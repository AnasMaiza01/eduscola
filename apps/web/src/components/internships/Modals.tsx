import { useEffect, useState, FormEvent } from 'react';
import { useStagesAccess } from './stages-access';
import { createPortal } from 'react-dom';
import { useAcademicYear } from '../../academic-year';
import { modalHost } from '../ui/Modal';
import { StudentPicker } from '../StudentPicker';
import { EntityPicker } from '../EntityPicker';
import { CheckCircle2, Copy, Download, FileText, Link2, Loader2, PenLine, Sparkles, Trash2, Upload, X } from 'lucide-react';
import {
  apiCreateInternship,
  apiCreateInternshipLogbookEntry,
  apiDeleteInternshipDocument,
  apiDownloadInternshipDocument,
  apiEvaluateInternship,
  apiGenerateInternshipMagicLink,
  apiHydrateInternshipConvention,
  apiListInternshipDocuments,
  apiListInternshipLogbook,
  apiListStudents,
  apiListTeachers,
  apiOpenInternshipDocument,
  apiReviewInternshipLogbookEntry,
  apiSignInternshipDocument,
  apiUpdateInternship,
  apiUpdateInternshipLogbookEntry,
  apiListInternshipTypes,
  apiUploadInternshipDocument,
  apiUploadInternshipReport,
  apiDownloadInternshipReport,
  INTERNSHIP_DOCUMENT_KINDS,
  INTERNSHIP_DOCUMENT_LABELS,
  INTERNSHIP_UPLOAD_ONLY_KINDS,
  InternshipType,
  InternshipUploadOnlyKind,
  Internship,
  InternshipDocument,
  InternshipDocumentKind,
  InternshipInput,
  InternshipPatch,
  InternshipLogbookEntry,
  MagicLinkResult,
  ExternalTokenPurpose,
  Student,
  Teacher,
} from '../../api';
import { useSubscription } from '../../subscription';
import { useI18n } from '../../i18n';
import { translate } from '../../i18n/runtime';
import { documentKindText, explainInternshipError } from './labels';

/**
 * The internship dialogs shared by the staff manager, the student home and the
 * supervisor home: create / edit, evaluate, logbook, paperwork, report, external
 * supervisor access. (Moved out of InternshipsPage so the three role views can use
 * them without importing each other.)
 */

export function ReportModal({ internship, onClose, onError, onSaved }: { internship: Internship; onClose: () => void; onError: (m: string) => void; onSaved: () => void }) {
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
      onError(explainInternshipError(t, (e as Error).message));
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
              {file ? file.name : t('Choose the written report file (PDF or DOCX)')}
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

export function DocumentsModal({ internship, onClose, onError, student = false, withSpecs = false, reviewOnly = false }: { internship: Internship; onClose: () => void; onError: (m: string) => void; student?: boolean; withSpecs?: boolean; reviewOnly?: boolean }) {
  const mayWrite = useSubscription().canWrite('internships');
  // Staff on a request under validation review the files; only the student adds or removes them (feedback #644).
  const mayChangeFiles = mayWrite && !reviewOnly;
  const { t } = useI18n();
  const [generating, setGenerating] = useState<InternshipDocumentKind | null>(null);
  const [docs, setDocs] = useState<InternshipDocument[] | null>(null);
  const [uploadKind, setUploadKind] = useState<InternshipDocumentKind | InternshipUploadOnlyKind>('convention');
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

  // A validated document is never replaced silently: it goes back to review (QA M7).
  const [pendingReplace, setPendingReplace] = useState<File | null>(null);
  async function onPickFile(file: File | undefined, confirmed = false) {
    if (!file) return;
    const current = docs?.filter((d) => d.kind === uploadKind && !d.supersededAt).sort((a, b) => Number(b.id) - Number(a.id))[0];
    if (!confirmed && current?.reviewStatus === 'validated') { setPendingReplace(file); return; }
    setPendingReplace(null);
    setUploading(true);
    try {
      const base64 = await readAsBase64(file);
      await apiUploadInternshipDocument(internship.id, uploadKind, file.name, base64);
      reloadDocs();
    } catch (e) {
      onError(explainInternshipError(t, (e as Error).message));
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
        {student && (
          <div role="note" className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:border-amber-500/40 dark:bg-amber-500/10 dark:text-amber-100">
            <p className="font-semibold">{t('Important')}</p>
            <p>{withSpecs
              ? t('To have your internship approved and start it, you must upload your internship agreement (convention de stage), your internship request (demande de stage) and your specifications (cahier des charges).')
              : t('To have your internship approved and start it, you must upload your internship agreement (convention de stage) and your internship request (demande de stage).')}</p>
          </div>
        )}
        <div className="flex flex-col gap-1.5 overflow-y-auto">
          <div className="text-xs font-semibold uppercase tracking-wide text-surface-400">{t('Generate a form')}</div>
          {INTERNSHIP_DOCUMENT_KINDS.map((kind) => {
            // Feedback #629: a form already uploaded turns green and shows how many files are on record.
            const uploaded = docs?.filter((d) => d.kind === kind).length ?? 0;
            return (
              <button
                key={kind}
                onClick={() => open(kind)}
                disabled={generating === kind}
                className={`flex items-center justify-between rounded-lg border px-3 py-2 text-sm font-medium disabled:opacity-50 ${uploaded > 0
                  ? 'border-emerald-300 bg-emerald-50 text-emerald-900 hover:bg-emerald-100 dark:border-emerald-500/40 dark:bg-emerald-500/10 dark:text-emerald-100 dark:hover:bg-emerald-500/20'
                  : 'border-surface-200 hover:bg-surface-50 dark:border-surface-700 dark:hover:bg-surface-800'}`}
              >
                <span className="flex items-center gap-2"><FileText size={15} className={uploaded > 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-surface-400'} /> {t(INTERNSHIP_DOCUMENT_LABELS[kind])}</span>
                {generating === kind && <Loader2 size={14} className="animate-spin text-surface-400" />}
                {generating !== kind && uploaded > 0 && (
                  <span className="rounded-full bg-emerald-600 px-2 py-0.5 text-xs font-semibold text-white" title={t('Uploaded files')} aria-label={t('Uploaded files')}>{uploaded}</span>
                )}
              </button>
            );
          })}
          {reviewOnly && (
            <p role="note" className="mt-2 rounded-lg border border-surface-200 bg-surface-50 px-3 py-2 text-xs text-surface-600 dark:border-surface-700 dark:bg-surface-800 dark:text-surface-300">{t('This request is awaiting validation: review the files below. Only the student uploads or removes them — send the request back for changes if one is wrong.')}</p>
          )}
          {mayChangeFiles && (
            <>
              <div className="mt-2 flex items-center gap-2">
                <select
                  value={uploadKind}
                  onChange={(e) => setUploadKind(e.target.value as InternshipDocumentKind | InternshipUploadOnlyKind)}
                  className="flex-1 rounded-lg border border-surface-200 bg-white px-2 py-1.5 text-sm dark:border-surface-700 dark:bg-surface-800"
                >
                  {[...INTERNSHIP_DOCUMENT_KINDS, ...INTERNSHIP_UPLOAD_ONLY_KINDS].map((kind) => (
                    <option key={kind} value={kind}>{documentKindText(t, kind)}</option>
                  ))}
                </select>
                <label className="inline-flex cursor-pointer items-center gap-2 rounded-lg bg-brand-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-brand-700">
                  {uploading ? <Loader2 size={14} className="animate-spin" /> : <Upload size={14} />}
                  {t('Upload signed copy')}
                  <input type="file" className="hidden" onChange={(e) => { onPickFile(e.target.files?.[0]); e.target.value = ''; }} />
                </label>
              </div>
              {pendingReplace && (
                <div role="alertdialog" aria-label={t('Replace')} className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-100">
                  <p>{t('This document is already validated. Replacing it sends it back for review and the assignment letter will be regenerated.')}</p>
                  <div className="mt-2 flex gap-2">
                    <button type="button" className="btn-secondary px-2 py-1 text-xs" onClick={() => setPendingReplace(null)}>{t('Cancel')}</button>
                    <button type="button" className="btn-primary px-2 py-1 text-xs" onClick={() => void onPickFile(pendingReplace, true)}>{t('Replace')}</button>
                  </div>
                </div>
              )}
              {uploadKind === 'attestation-stage' && (
                <p role="note" className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200">{t('The internship certificate you upload must be a true copy (copie conforme) of the original document.')}</p>
              )}
              <div className="text-xs text-surface-400">{t('A signed copy of the paperwork (convention, insurance, ...) is archived here and e-signed by the parent / student.')}</div>
            </>
          )}
          <div className="mt-2 text-xs font-semibold uppercase tracking-wide text-surface-400">{t('Uploaded files')}</div>
          {docs === null && <div className="flex items-center gap-2 py-2 text-sm text-surface-400"><Loader2 size={14} className="animate-spin" /> {t('Loading…')}</div>}
          {docs !== null && docs.length === 0 && <div className="py-2 text-sm text-surface-400">{t('No files uploaded yet.')}</div>}
          {docs?.map((doc) => (
            <div key={doc.id} className="flex items-center justify-between gap-2 rounded-lg border border-surface-200 px-3 py-2 dark:border-surface-700">
              <div className="flex min-w-0 flex-col">
                <span className="truncate text-sm font-medium" title={doc.filename}>{t('{label}: {file}', { label: documentKindText(t, doc.kind), file: doc.filename })}</span>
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
                {mayChangeFiles && (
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

export function readAsBase64(file: File): Promise<string> {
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
export const studentLabel = (i: { studentName: string | null; studentId: string }) => i.studentName ?? translate('Student not found (#{id})', { id: i.studentId });

export function InternshipModal({ internship, reviewOnly = false, onClose, onSaved }: { internship: Internship | null; reviewOnly?: boolean; onClose: () => void; onSaved: () => void }) {
  const { t } = useI18n();
  const [students, setStudents] = useState<Student[]>([]);
  const [teachers, setTeachers] = useState<Teacher[]>([]);
  const [form, setForm] = useState<InternshipInput>({
    studentId: internship?.studentId ?? '',
    typeId: internship?.typeId ?? undefined,
    supervisorTeacherId: internship?.supervisorTeacherId ?? undefined,
    professionalSupervisorName: internship?.professionalSupervisorName ?? undefined,
    professionalSupervisorEmail: internship?.professionalSupervisorEmail ?? undefined,
    professionalSupervisorPhone: internship?.professionalSupervisorPhone ?? undefined,
    company: internship?.company ?? '',
    subject: internship?.subject ?? '',
    description: internship?.description ?? undefined,
    skills: internship?.skills ?? [],
    startDate: internship?.startDate ?? '',
    endDate: internship?.endDate ?? '',
    compensation: internship?.compensation ?? undefined,
  });
  const [types, setTypes] = useState<InternshipType[]>([]);
  // datetime-local wants "YYYY-MM-DDTHH:mm" in LOCAL time; the API stores/returns UTC ISO.
  const toLocalInput = (iso: string | null) => (iso ? new Date(new Date(iso).getTime() - new Date(iso).getTimezoneOffset() * 60000).toISOString().slice(0, 16) : '');
  const [defense, setDefense] = useState({
    date: toLocalInput(internship?.defenseDate ?? null),
    location: internship?.defenseLocation ?? '',
    jury: internship?.defenseJury ?? '',
  });
  const [reason, setReason] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // QA L2/L3/L22: a date rule refused the dates; whoever holds the validation power may keep them, in writing.
  const mayKeepDates = useStagesAccess().has('stages.documents.validate');
  const [calendarRefused, setCalendarRefused] = useState(false);
  const [overrideReason, setOverrideReason] = useState('');
  // Once a stage runs, moving its dates / supervisors is an extension or a replacement: say why (it goes in the history).
  const STARTED = ['in-progress', 'suspended', 'completed', 'evaluated'];
  const started = !!internship && STARTED.includes(internship.status);
  const datesChanged = !!internship && (form.startDate !== internship.startDate || form.endDate !== internship.endDate);
  const chosenType = types.find((ty) => ty.id === form.typeId) ?? null;

  const { academicYearId } = useAcademicYear();
  useEffect(() => {
    apiListStudents({ academicYearId }).then(setStudents).catch(() => undefined);
    apiListTeachers({ academicYearId }).then(setTeachers).catch(() => undefined);
  }, [academicYearId]);
  useEffect(() => {
    // Active types, plus the one this stage already has (it may have been deactivated since).
    apiListInternshipTypes(false).then((all) => setTypes(all.filter((ty) => ty.isActive || ty.id === internship?.typeId))).catch(() => undefined);
  }, [internship?.typeId]);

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
      const blank = (v: string | null | undefined) => (v && v.trim() ? v.trim() : null);
      if (internship) {
        const { studentId: _ignored, typeId: _t, professionalSupervisorName: _n, professionalSupervisorEmail: _e, professionalSupervisorPhone: _p, ...rest } = form;
        // Under validation staff only name the academic supervisor (and the defense): the rest is the student's (feedback #644).
        const patch: InternshipPatch = reviewOnly ? { supervisorTeacherId: form.supervisorTeacherId ?? null } : { ...rest, supervisorTeacherId: form.supervisorTeacherId ?? null };
        // Only what actually changed: an unchanged type / supervisor / defense must not write a history line.
        if (!reviewOnly && (form.typeId ?? null) !== internship.typeId) patch.typeId = form.typeId ?? null;
        if (!reviewOnly && blank(form.professionalSupervisorName) !== internship.professionalSupervisorName) patch.professionalSupervisorName = blank(form.professionalSupervisorName);
        if (!reviewOnly && blank(form.professionalSupervisorEmail) !== internship.professionalSupervisorEmail) patch.professionalSupervisorEmail = blank(form.professionalSupervisorEmail);
        if (!reviewOnly && blank(form.professionalSupervisorPhone) !== internship.professionalSupervisorPhone) patch.professionalSupervisorPhone = blank(form.professionalSupervisorPhone);
        const newDefense = defense.date ? new Date(defense.date).toISOString() : null;
        if (newDefense !== (internship.defenseDate ? new Date(internship.defenseDate).toISOString() : null)) patch.defenseDate = newDefense;
        if (blank(defense.location) !== internship.defenseLocation) patch.defenseLocation = blank(defense.location);
        if (blank(defense.jury) !== internship.defenseJury) patch.defenseJury = blank(defense.jury);
        if (reason.trim()) patch.reason = reason.trim();
        if (calendarRefused && overrideReason.trim()) Object.assign(patch, { override: true, overrideReason: overrideReason.trim() });
        await apiUpdateInternship(internship.id, patch);
      } else {
        // QA L6: a type is required when the school has one; the server says so too.
        if (types.length > 0 && !form.typeId) {
          setError(t('Choose an internship type.'));
          setSaving(false);
          return;
        }
        await apiCreateInternship({
          ...form,
          professionalSupervisorName: blank(form.professionalSupervisorName) ?? undefined,
          professionalSupervisorEmail: blank(form.professionalSupervisorEmail) ?? undefined,
          professionalSupervisorPhone: blank(form.professionalSupervisorPhone) ?? undefined,
          ...(calendarRefused && overrideReason.trim() ? { override: true, overrideReason: overrideReason.trim() } : {}),
        });
      }
      onSaved();
    } catch (err) {
      const raw = (err as Error).message;
      if (mayKeepDates && /cannot start before|cannot end after|overlaps internship #/.test(raw)) setCalendarRefused(true);
      setError(explainInternshipError(t, raw));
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

        {reviewOnly && (
          <p role="note" className="rounded-lg border border-surface-200 bg-surface-50 px-3 py-2 text-xs text-surface-600 dark:border-surface-700 dark:bg-surface-800 dark:text-surface-300">{t('This request is awaiting validation: you can name the academic supervisor here. Everything else is corrected by the student — send the request back for changes.')}</p>
        )}

        {!reviewOnly && (
        <label className="text-sm font-medium">
          {t('Internship type')}
          <select value={form.typeId ?? ''} required={types.length > 0} onChange={(e) => setForm({ ...form, typeId: e.target.value || undefined })} className={input}>
            {/* QA L6: « no type » only for a school without types, or a legacy file that has none. */}
            {types.length === 0 || (internship && !internship.typeId)
              ? <option value="">{t('No type (no requirements)')}</option>
              : <option value="" disabled>{t('Choose an internship type')}</option>}
            {types.map((ty) => <option key={ty.id} value={ty.id}>{ty.label}{ty.isActive ? '' : ` (${t('inactive')})`}</option>)}
          </select>
          {chosenType && <span className="mt-1 block text-xs font-normal text-surface-500">{t('This type decides which documents and conditions the internship needs.')}</span>}
        </label>

        )}

        <EntityPicker
          label={t('Supervising teacher (optional)')}
          options={teacherOptions}
          value={form.supervisorTeacherId ?? ''}
          onChange={(id) => setForm({ ...form, supervisorTeacherId: id || undefined })}
          placeholder={t('Type a teacher’s name…')}
          emptyText={t('No teacher matches')}
        />

        {!reviewOnly && (
          <>
        <fieldset className="rounded-lg border border-surface-200 p-3 dark:border-surface-700">
          <legend className="px-1 text-xs font-semibold uppercase tracking-wide text-surface-400">{t('Company supervisor')}</legend>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <label className="text-sm font-medium">{t('Name')}<input value={form.professionalSupervisorName ?? ''} onChange={(e) => setForm({ ...form, professionalSupervisorName: e.target.value })} className={input} /></label>
            <label className="text-sm font-medium">{t('Email')}<input type="email" value={form.professionalSupervisorEmail ?? ''} onChange={(e) => setForm({ ...form, professionalSupervisorEmail: e.target.value })} className={input} /></label>
            <label className="text-sm font-medium">{t('Phone')}<input type="tel" inputMode="tel" placeholder="+216 …" value={form.professionalSupervisorPhone ?? ''} onChange={(e) => setForm({ ...form, professionalSupervisorPhone: e.target.value })} className={input} /></label>
          </div>
        </fieldset>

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
          <p className="self-end pb-2 text-xs text-surface-500">{t('The status changes through the actions of the internship sheet, not here.')}</p>
        </div>
          </>
        )}

        {internship && (chosenType?.requiresDefense || internship.defenseDate) && (
          <fieldset className="rounded-lg border border-surface-200 p-3 dark:border-surface-700">
            <legend className="px-1 text-xs font-semibold uppercase tracking-wide text-surface-400">{t('Defense')}</legend>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <label className="text-sm font-medium">{t('Date and time')}<input type="datetime-local" value={defense.date} onChange={(e) => setDefense({ ...defense, date: e.target.value })} className={input} /></label>
              <label className="text-sm font-medium">{t('Room')}<input value={defense.location} onChange={(e) => setDefense({ ...defense, location: e.target.value })} className={input} /></label>
              <label className="text-sm font-medium">{t('Jury')}<input value={defense.jury} onChange={(e) => setDefense({ ...defense, jury: e.target.value })} className={input} /></label>
            </div>
          </fieldset>
        )}

        {started && (
          <label className="text-sm font-medium">
            {t('Reason for the change')} {datesChanged && <span className="text-red-600">*</span>}
            <input value={reason} onChange={(e) => setReason(e.target.value)} required={datesChanged} placeholder={t('E.g. extension agreed with the company')} className={input} />
          </label>
        )}

        {!internship && <p className="text-xs text-surface-500">{t('The file is created as a request: it then goes through validation, like a student’s request.')}</p>}
        {calendarRefused && (
          <label className="block text-sm font-medium">
            {t('Keep these dates anyway — reason (recorded in the history)')}
            <textarea value={overrideReason} onChange={(e) => setOverrideReason(e.target.value)} rows={2} maxLength={500} className={input} />
          </label>
        )}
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

export function EvaluateModal({ internship, onClose, onSaved }: { internship: Internship; onClose: () => void; onSaved: () => void }) {
  const { t } = useI18n();
  const [grade, setGrade] = useState('');
  const [validated, setValidated] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // The type's report / defense conditions are unmet: an Admin/Manager may record the grade anyway, in writing.
  const [needsOverride, setNeedsOverride] = useState(false);
  const [overrideReason, setOverrideReason] = useState('');
  const mayOverride = useStagesAccess().has('stages.pv.validate');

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
      await apiEvaluateInternship(internship.id, Number(grade), validated, needsOverride ? { reason: overrideReason } : undefined);
      onSaved();
    } catch (err) {
      const raw = (err as Error).message;
      if (mayOverride && /requirements not met/.test(raw)) setNeedsOverride(true);
      setError(explainInternshipError(t, raw));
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
        {needsOverride && (
          <label className="text-sm font-medium">
            {t('Reason to record the grade anyway')}
            <input value={overrideReason} onChange={(e) => setOverrideReason(e.target.value)} required minLength={5} className="mt-1 w-full rounded-lg border border-surface-200 px-3 py-2 text-sm dark:border-surface-700 dark:bg-surface-800" />
            <span className="mt-1 block text-xs font-normal text-surface-500">{t('This is recorded in the internship history.')}</span>
          </label>
        )}
        <div className="flex justify-end gap-2 pt-1">
          <button type="button" onClick={onClose} className="rounded-lg px-4 py-2 text-sm font-medium text-surface-600 hover:bg-surface-100 dark:text-surface-300 dark:hover:bg-surface-800">{t('Cancel')}</button>
          <button type="submit" disabled={saving} className="flex items-center gap-2 rounded-lg bg-brand-600 px-4 py-2 text-sm font-semibold text-white hover:bg-brand-700 disabled:opacity-50">
            {saving && <Loader2 size={14} className="animate-spin" />} {needsOverride ? t('Record anyway') : t('Save evaluation')}
          </button>
        </div>
      </form>
    </div>,
    modalHost(),
  );
}

export function LogbookModal({ internship, onClose, onError }: { internship: Internship; onClose: () => void; onError: (m: string) => void }) {
  const { t, formatDate } = useI18n();
  const { has } = useStagesAccess();
  const isStudent = has('stages.journal.write');
  const canReview = has(['stages.journal.validate', 'stages.documents.validate']);
  const [entries, setEntries] = useState<InternshipLogbookEntry[] | null>(null);
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState({ weekNumber: 1, startDate: '', endDate: '', tasksSummary: '', skillsUsed: '', hoursLogged: '' });
  // The entry being corrected (sent back by the supervisor); null = adding a new week.
  const [editingId, setEditingId] = useState<string | null>(null);
  const EMPTY = { weekNumber: 1, startDate: '', endDate: '', tasksSummary: '', skillsUsed: '', hoursLogged: '' };

  function startEditing(e: InternshipLogbookEntry) {
    setEditingId(e.id);
    setForm({ weekNumber: e.weekNumber, startDate: e.startDate, endDate: e.endDate, tasksSummary: e.tasksSummary, skillsUsed: e.skillsUsed, hoursLogged: String(e.hoursLogged) });
  }

  async function reload() {
    try { setEntries(await apiListInternshipLogbook(internship.id)); } catch (e) { onError((e as Error).message); }
  }
  useEffect(() => { reload(); }, [internship.id]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { const p = document.body.style.overflow; document.body.style.overflow = 'hidden'; return () => { document.body.style.overflow = p; }; }, []);

  async function addEntry(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    try {
      if (editingId) {
        await apiUpdateInternshipLogbookEntry(internship.id, editingId, {
          weekNumber: Number(form.weekNumber),
          startDate: form.startDate,
          endDate: form.endDate,
          tasksSummary: form.tasksSummary,
          skillsUsed: form.skillsUsed,
          hoursLogged: Number(form.hoursLogged),
        });
        setEditingId(null);
        setForm(EMPTY);
      } else {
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
      }
      await reload();
    } catch (err) { onError(explainInternshipError(t, (err as Error).message)); } finally { setSaving(false); }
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
                  <td className="px-3 py-2 text-right">{isStudent && e.status === 'needs_revision' && <button onClick={() => startEditing(e)} className="rounded-lg px-2 py-1 text-xs font-semibold text-brand-700 hover:bg-brand-50 dark:text-brand-300 dark:hover:bg-brand-500/10">{t('Edit')}</button>}{canReview && e.status !== 'approved' && <div className="flex justify-end gap-1"><button onClick={() => review(e, 'approved')} className="rounded-lg px-2 py-1 text-xs font-semibold text-emerald-700 hover:bg-emerald-50 dark:text-emerald-300 dark:hover:bg-emerald-500/10">{t('Approve')}</button><button onClick={() => review(e, 'needs_revision')} className="rounded-lg px-2 py-1 text-xs font-semibold text-amber-700 hover:bg-amber-50 dark:text-amber-300 dark:hover:bg-amber-500/10">{t('Revise')}</button></div>}</td>
                </tr>
              ))}
            </tbody></table>}
        </div>
        {isStudent && (
          <form onSubmit={addEntry} className="rounded-lg border border-surface-200 p-4 dark:border-surface-800">
            <h3 className="mb-3 text-sm font-semibold">{editingId ? t('Correct this entry') : t('Add weekly entry')}</h3>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <label className="text-sm font-medium">{t('Week')}<input type="number" min={1} value={form.weekNumber} onChange={(e) => setForm({ ...form, weekNumber: Number(e.target.value) })} required className="mt-1 w-full rounded-lg border border-surface-200 px-2 py-1.5 text-sm dark:border-surface-700 dark:bg-surface-800" /></label>
              <label className="text-sm font-medium">{t('Hours')}<input type="number" min={0} max={168} step="0.5" value={form.hoursLogged} onChange={(e) => setForm({ ...form, hoursLogged: e.target.value })} required className="mt-1 w-full rounded-lg border border-surface-200 px-2 py-1.5 text-sm dark:border-surface-700 dark:bg-surface-800" /></label>
              <label className="text-sm font-medium">{t('Start date')}<input type="date" value={form.startDate} onChange={(e) => setForm({ ...form, startDate: e.target.value })} required className="mt-1 w-full rounded-lg border border-surface-200 px-2 py-1.5 text-sm dark:border-surface-700 dark:bg-surface-800" /></label>
              <label className="text-sm font-medium">{t('End date')}<input type="date" value={form.endDate} onChange={(e) => setForm({ ...form, endDate: e.target.value })} required className="mt-1 w-full rounded-lg border border-surface-200 px-2 py-1.5 text-sm dark:border-surface-700 dark:bg-surface-800" /></label>
            </div>
            <label className="mt-3 block text-sm font-medium">{t('Tasks summary')}<textarea value={form.tasksSummary} onChange={(e) => setForm({ ...form, tasksSummary: e.target.value })} required rows={2} className="mt-1 w-full rounded-lg border border-surface-200 px-3 py-2 text-sm dark:border-surface-700 dark:bg-surface-800" /></label>
            <label className="mt-3 block text-sm font-medium">{t('Skills used')}<input value={form.skillsUsed} onChange={(e) => setForm({ ...form, skillsUsed: e.target.value })} required className="mt-1 w-full rounded-lg border border-surface-200 px-3 py-2 text-sm dark:border-surface-700 dark:bg-surface-800" /></label>
            <div className="mt-3 flex justify-end gap-2">{editingId && <button type="button" onClick={() => { setEditingId(null); setForm(EMPTY); }} className="rounded-lg px-4 py-2 text-sm font-medium text-surface-600 hover:bg-surface-100 dark:text-surface-300 dark:hover:bg-surface-800">{t('Cancel')}</button>}<button type="submit" disabled={saving} className="btn-primary">{saving && <Loader2 size={14} className="mr-1.5 animate-spin" />}{editingId ? t('Resubmit entry') : t('Submit entry')}</button></div>
          </form>
        )}
      </div>
    </div>,
    modalHost(),
  );
}

export function MagicLinkModal({ internship, onClose, onError }: { internship: Internship; onClose: () => void; onError: (m: string) => void }) {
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
            <div className="mt-2 flex items-center gap-2"><input readOnly value={`${window.location.origin}/stage/external/${result.token}`} className="flex-1 rounded-lg border border-emerald-200 bg-white px-2 py-1.5 font-mono text-xs dark:border-emerald-500/30 dark:bg-surface-900" /><button type="button" onClick={() => { navigator.clipboard.writeText(`${window.location.origin}/stage/external/${result.token}`); }} className="rounded-lg p-2 text-emerald-700 hover:bg-emerald-100 dark:text-emerald-300" title={t('Copy')}><Copy size={14} /></button></div>
            <p className="mt-2 text-xs text-emerald-700 dark:text-emerald-400">{t('Send this link to the external supervisor (expires {date}). It works once.', { date: new Date(result.expiresAt).toLocaleDateString() })}</p>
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

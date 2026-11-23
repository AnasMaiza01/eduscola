import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { CheckCircle2, Download, FileUp, Search, ShieldAlert } from 'lucide-react';
import {
  apiDownloadHealthFileDocument,
  apiGetHealthFile,
  apiListHealthFiles,
  apiListStudents,
  apiReviewHealthFile,
  apiSaveHealthFile,
  apiSubmitHealthFile,
  apiUploadHealthFileDocument,
  HealthClearanceDocumentKind,
  HealthClearanceFile,
  Student,
} from '../../api';
import { Modal } from '../../components/ui/Modal';
import { Pager, usePaged } from '../../components/ui/Pager';
import { StudentPicker } from '../../components/StudentPicker';
import { useI18n } from '../../i18n';
import { useToast } from '../../toast';
import { HealthPluginLayout } from './HealthPluginLayout';
import {
  CLEARANCE_DOCUMENT_LABEL,
  CLEARANCE_MISSING_LABEL,
  ClearanceStatusPill,
  EmptyCard,
  ErrorNote,
  HEALTH_DOCUMENT_ACCEPT,
  HEALTH_DOCUMENT_MAX_BYTES,
  LoadingCard,
  readFileInput,
  useIsHealthStaff,
} from './healthShared';

const KINDS: HealthClearanceDocumentKind[] = ['rc_insurance', 'vaccination', 'medical_fitness'];

export function HealthFilePage() {
  const staff = useIsHealthStaff();
  return <HealthPluginLayout>{staff ? <StaffFiles /> : <MyFile />}</HealthPluginLayout>;
}

/**
 * The file itself: policy number, expiry and the three proofs. `studentId`
 * undefined = the signed-in student edits their own file; set = staff files a
 * paper dossier on the student's behalf.
 */
function FileEditor({
  file,
  studentId,
  onChange,
}: {
  file: HealthClearanceFile;
  studentId?: string;
  onChange: (file: HealthClearanceFile) => void;
}) {
  const { t, formatDate } = useI18n();
  const toast = useToast();
  const [policy, setPolicy] = useState(file.rcPolicyNumber ?? '');
  const [expiry, setExpiry] = useState(file.rcExpiresAt?.slice(0, 10) ?? '');
  const [busy, setBusy] = useState<string | null>(null);
  const inputs = useRef<Partial<Record<HealthClearanceDocumentKind, HTMLInputElement | null>>>({});
  const dirty = policy !== (file.rcPolicyNumber ?? '') || expiry !== (file.rcExpiresAt?.slice(0, 10) ?? '');

  async function run(key: string, action: () => Promise<HealthClearanceFile>, done: string) {
    setBusy(key);
    try {
      onChange(await action());
      toast(done, 'success');
    } catch (e) {
      toast((e as Error).message, 'error');
    } finally {
      setBusy(null);
    }
  }

  async function upload(kind: HealthClearanceDocumentKind, picked: File | undefined) {
    if (!picked) return;
    if (picked.size > HEALTH_DOCUMENT_MAX_BYTES) {
      toast(t('This file is larger than 3 MB.'), 'error');
      return;
    }
    await run(kind, async () => apiUploadHealthFileDocument(kind, await readFileInput(picked), studentId), t('Document uploaded'));
  }

  return (
    <div className="space-y-5">
      {file.status === 'verified' && (
        <p className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800 dark:bg-amber-500/10 dark:text-amber-300">
          {t('This file is verified. Changing anything in it sends it back for a new verification.')}
        </p>
      )}
      <form
        className="grid gap-3 sm:grid-cols-[1fr_1fr_auto] sm:items-end"
        onSubmit={(e) => {
          e.preventDefault();
          void run('save', () => apiSaveHealthFile({ rcPolicyNumber: policy.trim() || null, rcExpiresAt: expiry || null }, studentId), t('Saved'));
        }}
      >
        <div>
          <label className="label" htmlFor="health-file-policy">{t('Civil liability insurance — policy number')}</label>
          <input id="health-file-policy" className="field" maxLength={120} value={policy} onChange={(e) => setPolicy(e.target.value)} />
        </div>
        <div>
          <label className="label" htmlFor="health-file-expiry">{t('Insurance valid until')}</label>
          <input id="health-file-expiry" type="date" className="field" value={expiry} onChange={(e) => setExpiry(e.target.value)} />
        </div>
        <button type="submit" className="btn-secondary" disabled={!dirty || busy !== null}>{t('Save')}</button>
      </form>

      <ul className="divide-y divide-surface-100 rounded-lg border border-surface-200 dark:divide-surface-800 dark:border-surface-800">
        {KINDS.map((kind) => {
          const doc = file.documents.find((item) => item.kind === kind);
          return (
            <li key={kind} className="flex flex-wrap items-center justify-between gap-3 p-3">
              <div className="min-w-0">
                <p className="font-medium">{t(CLEARANCE_DOCUMENT_LABEL[kind])}</p>
                <p className="truncate text-sm text-surface-500">
                  {doc ? `${doc.filename} · ${formatDate(doc.uploadedAt)}` : t('No file yet')}
                </p>
              </div>
              <div className="flex gap-2">
                {doc && (
                  <button
                    type="button"
                    className="btn-secondary"
                    onClick={() => void apiDownloadHealthFileDocument(kind, doc.filename, studentId).catch((e) => toast((e as Error).message, 'error'))}
                  >
                    <Download size={15} /> {t('Download')}
                  </button>
                )}
                <input
                  ref={(el) => { inputs.current[kind] = el; }}
                  type="file"
                  accept={HEALTH_DOCUMENT_ACCEPT}
                  className="hidden"
                  onChange={(e) => { void upload(kind, e.target.files?.[0]); e.target.value = ''; }}
                />
                <button type="button" className="btn-secondary" disabled={busy !== null} onClick={() => inputs.current[kind]?.click()}>
                  <FileUp size={15} /> {doc ? t('Replace') : t('Upload')}
                </button>
              </div>
            </li>
          );
        })}
      </ul>
      <p className="text-xs text-surface-500">{t('PDF, image or text document, 3 MB at most per file.')}</p>

      {file.missing.length > 0 && (
        <div className="rounded-lg bg-surface-50 p-3 text-sm dark:bg-surface-800">
          <p className="flex items-center gap-1 font-medium"><ShieldAlert size={15} /> {t('Still missing')}</p>
          <ul className="mt-1 list-disc pl-5 text-surface-600 dark:text-surface-300">
            {file.missing.map((item) => <li key={item}>{t(CLEARANCE_MISSING_LABEL[item])}</li>)}
          </ul>
        </div>
      )}
    </div>
  );
}

function MyFile() {
  const { t } = useI18n();
  const toast = useToast();
  const [file, setFile] = useState<HealthClearanceFile | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);

  useEffect(() => {
    apiGetHealthFile().then(setFile).catch((e) => setError((e as Error).message));
  }, []);

  async function submit() {
    setSending(true);
    try {
      setFile(await apiSubmitHealthFile());
      toast(t('Health file sent for verification'), 'success');
    } catch (e) {
      toast((e as Error).message, 'error');
    } finally {
      setSending(false);
    }
  }

  if (error) return <ErrorNote>{error}</ErrorNote>;
  if (!file) return <LoadingCard />;
  return (
    <section className="card space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold">{t('My health file')}</h2>
          <p className="mt-1 text-sm text-surface-500">{t('The school must verify this file before you can apply for a hospital placement.')}</p>
        </div>
        <ClearanceStatusPill status={file.status} />
      </div>
      {file.status === 'rejected' && file.reviewNote && (
        <ErrorNote>{t('Sent back by the school: {reason}', { reason: file.reviewNote })}</ErrorNote>
      )}
      {file.status === 'verified' && (
        <p className="flex items-center gap-1 text-sm text-emerald-700 dark:text-emerald-300"><CheckCircle2 size={15} /> {t('Your health file is verified.')}</p>
      )}
      <FileEditor file={file} onChange={setFile} />
      {(file.status === 'draft' || file.status === 'rejected') && (
        <div className="flex flex-wrap items-center gap-3 border-t border-surface-100 pt-4 dark:border-surface-800">
          <button type="button" className="btn-primary" disabled={file.missing.length > 0 || sending} onClick={() => void submit()}>
            {t('Send for verification')}
          </button>
          {file.missing.length > 0 && <span className="text-sm text-surface-500">{t('Complete the file to send it.')}</span>}
        </div>
      )}
      {file.status === 'submitted' && <p className="text-sm text-surface-500">{t('Your file is with the school for verification.')}</p>}
    </section>
  );
}

function StaffFiles() {
  const { t, formatDate } = useI18n();
  const [files, setFiles] = useState<HealthClearanceFile[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  const [picking, setPicking] = useState(false);

  const load = useCallback(async () => {
    try {
      setFiles(await apiListHealthFiles());
      setError(null);
    } catch (e) {
      setError((e as Error).message);
    }
  }, []);
  useEffect(() => { void load(); }, [load]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (files ?? []).filter((file) => !q || (file.studentName ?? '').toLowerCase().includes(q));
  }, [files, search]);
  const paged = usePaged(filtered, 20);
  const waiting = (files ?? []).filter((file) => file.status === 'submitted').length;

  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold">{t('Student health files')}</h2>
          <p className="mt-1 text-sm text-surface-500">
            {waiting > 0 ? t('{count} awaiting verification', { count: waiting }) : t('No file is awaiting verification.')}
          </p>
        </div>
        <button type="button" className="btn-secondary" onClick={() => setPicking(true)}>{t('Open a student’s file')}</button>
      </div>
      {error && <ErrorNote>{error}</ErrorNote>}
      {files && files.length > 0 && (
        <div className="relative max-w-md">
          <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-surface-400" />
          <input className="field pl-9" value={search} onChange={(e) => setSearch(e.target.value)} placeholder={t('Search students by name…')} aria-label={t('Search students by name…')} />
        </div>
      )}
      {!files && !error ? <LoadingCard /> : filtered.length === 0 ? (
        <EmptyCard>{t('No health file has been started yet.')}</EmptyCard>
      ) : (
        <div className="card overflow-x-auto p-0">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-surface-200 text-xs uppercase tracking-wide text-surface-500 dark:border-surface-800">
              <tr>
                <th className="px-4 py-3">{t('Student')}</th>
                <th className="px-4 py-3">{t('Status')}</th>
                <th className="px-4 py-3">{t('Insurance valid until')}</th>
                <th className="px-4 py-3">{t('Documents')}</th>
                <th className="px-4 py-3" />
              </tr>
            </thead>
            <tbody className="divide-y divide-surface-100 dark:divide-surface-800">
              {paged.rows.map((file) => (
                <tr key={file.studentId}>
                  <td className="px-4 py-3 font-medium">{file.studentName ?? t('Student #{id}', { id: file.studentId })}</td>
                  <td className="px-4 py-3"><ClearanceStatusPill status={file.status} /></td>
                  <td className="px-4 py-3">{file.rcExpiresAt ? formatDate(file.rcExpiresAt) : '—'}</td>
                  <td className="px-4 py-3">{file.documents.length} / {KINDS.length}</td>
                  <td className="px-4 py-3 text-right">
                    <button type="button" className="btn-secondary" onClick={() => setOpen(file.studentId)}>{file.status === 'submitted' ? t('Review') : t('View')}</button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {filtered.length > 0 && <Pager paged={paged} />}
      {picking && <StudentChooser onClose={() => setPicking(false)} onPick={(id) => { setPicking(false); setOpen(id); }} />}
      {open && <ReviewModal studentId={open} onClose={() => { setOpen(null); void load(); }} />}
    </section>
  );
}

function StudentChooser({ onClose, onPick }: { onClose: () => void; onPick: (studentId: string) => void }) {
  const { t } = useI18n();
  const [students, setStudents] = useState<Student[]>([]);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    apiListStudents().then(setStudents).catch((e) => setError((e as Error).message));
  }, []);
  return (
    <Modal onClose={onClose} title={t('Open a student’s file')} description={t('To file a paper dossier on a student’s behalf.')}>
      {error && <ErrorNote>{error}</ErrorNote>}
      <StudentPicker students={students} value="" onChange={(id) => { if (id) onPick(id); }} label={t('Student')} placeholder={t('Search students by name…')} autoFocus />
    </Modal>
  );
}

function ReviewModal({ studentId, onClose }: { studentId: string; onClose: () => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const [file, setFile] = useState<HealthClearanceFile | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState('');
  const [rejecting, setRejecting] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    apiGetHealthFile(studentId).then(setFile).catch((e) => setError((e as Error).message));
  }, [studentId]);

  async function review(decision: 'verify' | 'reject') {
    setBusy(true);
    setError(null);
    try {
      await apiReviewHealthFile(studentId, { decision, note: decision === 'reject' ? note.trim() : null });
      toast(decision === 'verify' ? t('Health file verified') : t('Health file sent back to the student'), 'success');
      onClose();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      onClose={onClose}
      size="lg"
      title={file?.studentName ?? t('Health file')}
      description={file ? <ClearanceStatusPill status={file.status} /> : undefined}
      footer={file && !rejecting ? (
        <>
          <button type="button" className="btn-secondary" onClick={onClose}>{t('Close')}</button>
          {file.status !== 'draft' && file.status !== 'rejected' && (
            <button type="button" className="btn-secondary" disabled={busy} onClick={() => setRejecting(true)}>{t('Send back to the student')}</button>
          )}
          {file.status !== 'verified' && (
            <button type="button" className="btn-primary" disabled={busy || file.missing.length > 0} onClick={() => void review('verify')}>{t('Verify the file')}</button>
          )}
        </>
      ) : undefined}
    >
      {error && <ErrorNote>{error}</ErrorNote>}
      {!file && !error && <LoadingCard />}
      {file && !rejecting && (
        <div className="space-y-4">
          {file.status === 'rejected' && file.reviewNote && <ErrorNote>{t('Sent back by the school: {reason}', { reason: file.reviewNote })}</ErrorNote>}
          <FileEditor file={file} studentId={studentId} onChange={setFile} />
        </div>
      )}
      {file && rejecting && (
        <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); void review('reject'); }}>
          <label className="label" htmlFor="health-file-reject-note">{t('Reason given to the student')}</label>
          <textarea id="health-file-reject-note" className="field" rows={3} maxLength={1000} required value={note} onChange={(e) => setNote(e.target.value)} />
          <div className="flex justify-end gap-2">
            <button type="button" className="btn-secondary" onClick={() => setRejecting(false)}>{t('Cancel')}</button>
            <button type="submit" className="btn-primary" disabled={busy || !note.trim()}>{t('Send back to the student')}</button>
          </div>
        </form>
      )}
    </Modal>
  );
}

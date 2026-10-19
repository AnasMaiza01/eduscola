import { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { modalHost, ConfirmModal } from '../components/ui/Modal';
import { StudentPicker } from '../components/StudentPicker';
import { FileText, Loader2, FilePlus2, Eye, Trash2, X, Printer } from 'lucide-react';
import {
  apiListStudents,
  apiListTranscripts,
  apiTranscriptsByStudent,
  apiGenerateTranscript,
  apiDeleteTranscript,
  Student,
  Transcript,
} from '../api';
import { useStaffWrite } from '../hooks/useStaffWrite';
import { useAuth } from '../auth';
import { useI18n } from '../i18n';
import { useBranding } from '../branding';

const fmt = (n: number | null | undefined) => (n === null || n === undefined ? '—' : n.toFixed(2));
const when = (iso: string) => iso.replace('T', ' ').slice(0, 16);

/**
 * Transcripts workspace. Pick a student to generate + view their report cards,
 * or leave "All students" selected for the admin list. Each transcript opens in
 * a clean, printable layout (print → save-as-PDF via the browser).
 */
export function TranscriptsPage() {
  /**
   * Generating and deleting report cards is staff work. A scoped role reaching
   * this page (its route carries no AdminOnly wrapper) should see its own
   * transcripts read-only, never the Generate button or a Delete icon — both
   * previously rendered for every caller.
   */
  const mayWrite = useStaffWrite('transcripts');
  // A Student/Parent sees ONLY their own report cards (feedback #450): the list
  // is already filtered server-side (TranscriptsController → filterByStudent),
  // so the student picker — "All students (admin)" — is staff furniture and is
  // not rendered for them, nor is the student list fetched.
  const { user } = useAuth();
  const learner = user?.role === 'Student' || user?.role === 'Parent';
  const { t } = useI18n();
  const [students, setStudents] = useState<Student[]>([]);
  const [studentId, setStudentId] = useState('');
  const [transcripts, setTranscripts] = useState<Transcript[]>([]);
  const [loading, setLoading] = useState(true);
  const [generating, setGenerating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [viewing, setViewing] = useState<Transcript | null>(null);

  useEffect(() => {
    if (learner) return;
    apiListStudents().then(setStudents).catch(() => setStudents([]));
  }, [learner]);

  async function reload() {
    setLoading(true);
    setError(null);
    try {
      setTranscripts(studentId ? await apiTranscriptsByStudent(studentId) : await apiListTranscripts());
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    reload();
  }, [studentId]); // eslint-disable-line react-hooks/exhaustive-deps

  async function generate() {
    if (!studentId) return;
    setGenerating(true);
    setError(null);
    try {
      const t = await apiGenerateTranscript({ studentId });
      await reload();
      setViewing(t);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setGenerating(false);
    }
  }

  // Deleting a generated transcript waits for a confirmation dialog (feedback #477).
  const [deleting, setDeleting] = useState<Transcript | null>(null);
  const [deletingBusy, setDeletingBusy] = useState(false);

  async function confirmRemove() {
    if (!deleting) return;
    setDeletingBusy(true);
    try {
      await apiDeleteTranscript(deleting.id);
      setDeleting(null);
      await reload();
    } catch (e) {
      setError((e as Error).message);
      setDeleting(null);
    } finally {
      setDeletingBusy(false);
    }
  }

  const studentName = useMemo(() => students.find((s) => String(s.id) === studentId)?.name, [students, studentId]);

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">{learner ? t(user?.role === 'Parent' ? "My Children's Transcripts" : 'My transcripts') : 'Transcripts'}</h1>
        <p className="mt-1 text-surface-500">{learner ? t('Your report cards, as issued by the school.') : 'Generate and view student report cards.'}</p>
      </div>

      {!learner && (
      <div className="card flex flex-wrap items-start gap-4">
        <div className="min-w-[240px] flex-1">
          {/* Empty = every student's transcripts (the list below); picking one narrows it and enables Generate. */}
          <StudentPicker
            students={students}
            value={studentId}
            onChange={setStudentId}
            placeholder="All students: type a name or class to pick one…"
          />
        </div>
        {/* items-start + a label-height offset: the picker grows an e-mail line under the input once a student is chosen, which with items-end dropped the button below the input. */}
        {mayWrite && (
          <button className="btn-primary sm:mt-[1.625rem]" onClick={generate} disabled={!studentId || generating}>
            {generating ? <Loader2 size={16} className="mr-1.5 animate-spin" /> : <FilePlus2 size={16} className="mr-1.5" />}
            Generate {studentName ? `for ${studentName}` : 'transcript'}
          </button>
        )}
      </div>
      )}

      {error && (
        <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-300">{error}</p>
      )}

      <div className="card p-0 overflow-hidden">
        {loading ? (
          <div className="flex items-center justify-center gap-2 py-12 text-surface-500">
            <Loader2 size={18} className="animate-spin" /> Loading…
          </div>
        ) : transcripts.length === 0 ? (
          <div className="flex flex-col items-center gap-2 py-12 text-center">
            <FileText size={26} className="text-surface-400" />
            <p className="text-sm text-surface-500">
              {studentId ? 'No transcripts yet for this student.' : 'No transcripts generated yet.'}
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-surface-200 text-left text-surface-500 dark:border-surface-800">
                  <th className="px-4 py-3 font-medium">Student</th>
                  <th className="px-4 py-3 font-medium">Generated</th>
                  <th className="px-4 py-3 font-medium">Classes</th>
                  <th className="px-4 py-3 font-medium">Overall avg</th>
                  <th className="px-4 py-3 font-medium text-right">Actions</th>
                </tr>
              </thead>
              <tbody>
                {transcripts.map((t) => (
                  <tr key={t.id} className="border-b border-surface-100 last:border-0 dark:border-surface-800/60">
                    <td className="px-4 py-3 font-medium">{t.studentName ?? `#${t.studentId}`}</td>
                    <td className="px-4 py-3 text-surface-500">{when(t.generatedAt)}</td>
                    <td className="px-4 py-3 text-surface-600 dark:text-surface-300">{t.data.classes.length}</td>
                    <td className="px-4 py-3 font-semibold">{fmt(t.data.overallAverage)}</td>
                    <td className="px-4 py-3">
                      <div className="flex items-center justify-end gap-1">
                        <button
                          className="grid h-8 w-8 place-items-center rounded-lg text-surface-500 hover:bg-surface-100 dark:hover:bg-surface-800"
                          title="View"
                          onClick={() => setViewing(t)}
                        >
                          <Eye size={15} />
                        </button>
                        {mayWrite && (
                          <button
                            className="grid h-8 w-8 place-items-center rounded-lg text-red-500 hover:bg-red-50 dark:hover:bg-red-500/10"
                            title="Delete"
                            onClick={() => setDeleting(t)}
                          >
                            <Trash2 size={15} />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {viewing && <TranscriptView transcript={viewing} onClose={() => setViewing(null)} />}
      {deleting && (
        <ConfirmModal
          title="Delete this transcript?"
          description={`The transcript generated on ${when(deleting.generatedAt)} for ${deleting.studentName ?? `#${deleting.studentId}`} will be deleted. You can generate a new one at any time.`}
          confirmLabel="Delete"
          busy={deletingBusy}
          onConfirm={() => void confirmRemove()}
          onClose={() => setDeleting(null)}
        />
      )}
    </div>
  );
}

/** Σ(value·coefficient) / Σcoefficient — the same rule the transcript uses for a class average. */
function weightedMean(marks: Array<{ value: number; coefficient: number }>): number | null {
  const w = marks.reduce((sum, m) => sum + m.coefficient, 0);
  return marks.length && w > 0 ? marks.reduce((sum, m) => sum + m.value * m.coefficient, 0) / w : null;
}

/** A class's marks grouped by subject, in first-seen order. Older snapshots carry no subject. */
function bySubject(grades: Transcript['data']['classes'][number]['grades']) {
  const groups = new Map<string, typeof grades>();
  for (const g of grades) {
    const key = g.courseName ?? '';
    groups.set(key, [...(groups.get(key) ?? []), g]);
  }
  return [...groups.entries()].map(([subject, marks]) => ({ subject, marks, average: weightedMean(marks) }));
}

/**
 * The transcript as a document (feedback #538): the school's letterhead, the student, one table
 * per class with a row per SUBJECT (its marks and its average), the general average and a place
 * for the stamp. "Print" prints this sheet alone — index.css hides the app behind it
 * (`.print-sheet`), so the output is the document, not the dashboard with a dialog on top.
 */
function TranscriptView({ transcript, onClose }: { transcript: Transcript; onClose: () => void }) {
  const d = transcript.data;
  const { t, lang } = useI18n();
  const { branding } = useBranding();
  const issued = new Date(transcript.generatedAt).toLocaleDateString(lang === 'fr' ? 'fr-FR' : 'en-GB', { day: 'numeric', month: 'long', year: 'numeric' });
  // Snapshots generated before marks carried their subject cannot be split by subject.
  const legacy = d.classes.some((c) => c.grades.some((g) => g.courseName === undefined));

  useEffect(() => {
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prevOverflow;
    };
  }, []);

  return createPortal(
    <div
      className="print-overlay fixed inset-0 z-50 grid place-items-center overflow-auto bg-black/60 p-4 backdrop-blur-sm"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="print-sheet w-full max-w-3xl rounded-xl bg-white p-10 text-surface-900 shadow-xl">
        <div className="mb-6 flex justify-end gap-1 print:hidden">
          <button
            className="inline-flex items-center rounded-lg bg-brand-600 px-3 py-1.5 text-sm font-semibold text-white hover:bg-brand-700"
            onClick={() => window.print()}
          >
            <Printer size={15} className="mr-1.5" /> {t('Print')}
          </button>
          <button className="grid h-8 w-8 place-items-center rounded-lg text-surface-400 hover:bg-surface-100" onClick={onClose} aria-label={t('Close')}>
            <X size={18} />
          </button>
        </div>

        {/* Letterhead */}
        <header className="flex items-center justify-between gap-6 border-b-2 border-surface-800 pb-4">
          <div className="flex items-center gap-4">
            {branding?.logoUrl && <img src={branding.logoUrl} alt="" className="h-14 w-auto object-contain" />}
            <p className="text-lg font-bold uppercase tracking-wide" data-no-translate>{branding?.name ?? ''}</p>
          </div>
          <p className="text-right text-xs text-surface-500">{t('Issued on')} {issued}</p>
        </header>

        <h2 className="mt-6 text-center text-2xl font-bold uppercase tracking-widest">{t('Academic Transcript')}</h2>

        {/* Student */}
        <section className="mt-6 grid grid-cols-[auto_1fr] gap-x-6 gap-y-1 text-sm">
          <span className="text-surface-500">{t('Student')}</span>
          <span className="font-semibold" data-no-translate>{d.student.name ?? `#${d.student.id}`}</span>
          <span className="text-surface-500">{t('Student code')}</span>
          <span className="tabular-nums" data-no-translate>{d.student.id}</span>
          {d.student.email && (
            <>
              <span className="text-surface-500">{t('Email')}</span>
              <span data-no-translate>{d.student.email}</span>
            </>
          )}
        </section>

        {legacy && (
          <p className="mt-4 rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-800 print:hidden">
            {t('This transcript was generated before marks recorded their subject. Generate it again to list the marks subject by subject.')}
          </p>
        )}

        {d.classes.length === 0 ? (
          <p className="py-10 text-center text-sm text-surface-500">{t('No graded classes for this student.')}</p>
        ) : (
          d.classes.map((c) => (
            <section key={c.classId} className="mt-6 break-inside-avoid">
              <div className="mb-2 flex items-baseline justify-between gap-4">
                <p className="font-semibold" data-no-translate>{c.className ?? c.courseName ?? '—'}</p>
                {c.teacherName && <p className="text-xs text-surface-500" data-no-translate>{c.teacherName}</p>}
              </div>
              <table className="w-full border-collapse text-sm">
                <thead>
                  <tr className="bg-surface-100 text-left text-xs uppercase tracking-wide text-surface-600">
                    <th className="border border-surface-300 px-3 py-2 font-semibold">{t('Course')}</th>
                    <th className="border border-surface-300 px-3 py-2 font-semibold">{t('Marks')}</th>
                    <th className="w-28 border border-surface-300 px-3 py-2 text-right font-semibold">{t('Average')}</th>
                  </tr>
                </thead>
                <tbody>
                  {bySubject(c.grades).map(({ subject, marks, average }) => (
                    <tr key={subject || '-'} className="break-inside-avoid align-top">
                      <td className="border border-surface-300 px-3 py-2 font-medium" data-no-translate>{subject || c.courseName || '—'}</td>
                      <td className="border border-surface-300 px-3 py-2 text-surface-700">
                        {marks.map((g, i) => (
                          <span key={i} className="mr-3 inline-block whitespace-nowrap">
                            <span className="text-surface-500">{g.type ?? '—'}</span>{' '}
                            <span className="font-semibold tabular-nums">{fmt(g.value)}</span>
                            {g.coefficient !== 1 && <span className="text-xs text-surface-500"> ×{g.coefficient}</span>}
                          </span>
                        ))}
                      </td>
                      <td className="border border-surface-300 px-3 py-2 text-right font-semibold tabular-nums">{fmt(average)}</td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr className="bg-surface-50">
                    <td colSpan={2} className="border border-surface-300 px-3 py-2 text-right font-semibold">{t('Class average')}</td>
                    <td className="border border-surface-300 px-3 py-2 text-right font-bold tabular-nums">{fmt(c.average)}</td>
                  </tr>
                </tfoot>
              </table>
            </section>
          ))
        )}

        {/* Result */}
        <section className="mt-8 flex flex-wrap justify-end gap-8 border-t-2 border-surface-800 pt-4 text-sm break-inside-avoid">
          {d.totalCredits !== undefined && (
            <p>{t('Total credits')} : <span className="font-bold tabular-nums">{d.totalCredits}</span></p>
          )}
          <p className="text-base">{t('Overall average')} : <span className="font-bold tabular-nums">{fmt(d.overallAverage)}</span> / 20</p>
        </section>

        <section className="mt-14 flex justify-end break-inside-avoid">
          <div className="w-64 text-center text-xs text-surface-500">
            <div className="h-20 border-b border-surface-300" />
            <p className="mt-1">{t('Stamp and signature')}</p>
          </div>
        </section>
      </div>
    </div>,
    modalHost(),
  );
}

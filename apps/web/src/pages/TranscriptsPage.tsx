import { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { Link } from 'react-router-dom';
import { modalHost, ConfirmModal, Modal } from '../components/ui/Modal';
import { PdfPlaceholderFields } from '../components/PdfPlaceholderFields';
import { StudentPicker } from '../components/StudentPicker';
import { FileText, Loader2, FilePlus2, Eye, Trash2, X, Printer, Send } from 'lucide-react';
import {
  apiListStudents,
  apiListTranscripts,
  apiTranscriptsByStudent,
  apiGenerateTranscript,
  apiDeleteTranscript,
  apiOpenTemplatedTranscriptPdf,
  apiGetPdfTemplateFields,
  apiOpenDocumentPdfWithValues,
  PdfTemplateFields,
  Student,
  Transcript,
} from '../api';
import { useStaffWrite } from '../hooks/useStaffWrite';
import { useAuth } from '../auth';
import { useSubscription } from '../subscription';
import { msg, useI18n, type TranslationKey } from '../i18n';
import { useBranding } from '../branding';
import { useToast } from '../toast';

const fmt = (n: number | null | undefined) => (n === null || n === undefined ? '—' : n.toFixed(2));
/** Mark types as the snapshot stores them; any other value shows as stored. */
const TYPE_LABEL: Record<string, TranslationKey> = {
  exam: msg('Exam'), cc: msg('CC'), tp: msg('TP'), ds: msg('DS'), quiz: msg('Quiz'), homework: msg('Homework'), project: msg('Project'), rattrapage: msg('Retake'),
};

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
  const staff = user?.role === 'Admin' || user?.role === 'Manager';
  // Asking the school for an official transcript goes through the Documents
  // request workflow (feedback #637); offered only where POST /documents/requests
  // would pass FeatureGuard, i.e. the role holds `documents` write.
  const { canWrite } = useSubscription();
  const mayRequestTranscript = learner && canWrite('documents');
  const { t, formatDateTime } = useI18n();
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
      <div className="flex flex-wrap items-start justify-between gap-3">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">{learner ? t(user?.role === 'Parent' ? "My Children's Transcripts" : 'My transcripts') : t('Transcripts')}</h1>
        <p className="mt-1 text-surface-500">{learner ? t('Your report cards, as issued by the school.') : t('Generate and view student report cards.')}</p>
      </div>
        {mayRequestTranscript && (
          <Link to="/dashboard/documents?request=transcript" className="btn-primary">
            <Send size={16} className="mr-1.5" /> {t('Request a transcript')}
          </Link>
        )}
      </div>

      {!learner && (
      <div className="card flex flex-wrap items-start gap-4">
        <div className="min-w-[240px] flex-1">
          {/* Empty = every student's transcripts (the list below); picking one narrows it and enables Generate. */}
          <StudentPicker
            students={students}
            value={studentId}
            onChange={setStudentId}
            placeholder={t('All students: type a name or class to pick one…')}
          />
        </div>
        {/* items-start + a label-height offset: the picker grows an e-mail line under the input once a student is chosen, which with items-end dropped the button below the input. */}
        {mayWrite && (
          <button className="btn-primary sm:mt-[1.625rem]" onClick={generate} disabled={!studentId || generating}>
            {generating ? <Loader2 size={16} className="mr-1.5 animate-spin" /> : <FilePlus2 size={16} className="mr-1.5" />}
            {studentName ? t('Generate for {name}', { name: studentName }) : t('Generate transcript')}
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
            <Loader2 size={18} className="animate-spin" /> {t('Loading…')}
          </div>
        ) : transcripts.length === 0 ? (
          <div className="flex flex-col items-center gap-2 py-12 text-center">
            <FileText size={26} className="text-surface-400" />
            <p className="text-sm text-surface-500">
              {studentId ? t('No transcripts yet for this student.') : t('No transcripts generated yet.')}
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-surface-200 text-left text-surface-500 dark:border-surface-800">
                  <th className="px-4 py-3 font-medium">{t('Student')}</th>
                  <th className="px-4 py-3 font-medium">{t('Generated')}</th>
                  <th className="px-4 py-3 font-medium">{t('Overall avg')}</th>
                  <th className="px-4 py-3 font-medium text-right">{t('Actions')}</th>
                </tr>
              </thead>
              <tbody>
                {transcripts.map((tr) => (
                  <tr key={tr.id} className="border-b border-surface-100 last:border-0 dark:border-surface-800/60">
                    <td className="px-4 py-3 font-medium">
                      {/* The student file (students/:id) is a StaffOnly route — a learner's own name stays plain text (feedback #638). */}
                      {staff ? (
                        <Link to={`/dashboard/students/${tr.studentId}`} className="hover:text-brand-600 hover:underline" translate="no">
                          {tr.studentName ?? `#${tr.studentId}`}
                        </Link>
                      ) : (
                        tr.studentName ?? `#${tr.studentId}`
                      )}
                    </td>
                    <td className="px-4 py-3 text-surface-500">{formatDateTime(tr.generatedAt)}</td>
                    <td className="px-4 py-3 font-semibold">{fmt(tr.data.overallAverage)}</td>
                    <td className="px-4 py-3">
                      <div className="flex items-center justify-end gap-1">
                        <button
                          className="grid h-8 w-8 place-items-center rounded-lg text-surface-500 hover:bg-surface-100 dark:hover:bg-surface-800"
                          title={t('View')}
                          onClick={() => setViewing(tr)}
                        >
                          <Eye size={15} />
                        </button>
                        {mayWrite && (
                          <button
                            className="grid h-8 w-8 place-items-center rounded-lg text-red-500 hover:bg-red-50 dark:hover:bg-red-500/10"
                            title={t('Delete')}
                            onClick={() => setDeleting(tr)}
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
          title={t('Delete this transcript?')}
          description={t('The transcript generated on {date} for {name} will be deleted. You can generate a new one at any time.', {
            date: formatDateTime(deleting.generatedAt),
            name: deleting.studentName ?? `#${deleting.studentId}`,
          })}
          confirmLabel={t('Delete')}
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

/** Whether the marks column tells the reader anything the average does not: a subject with a
 *  single mark (a school recording only the jury PV mark) shows the same number twice
 *  (feedback #690), so the column is kept only where some subject has a real breakdown. */
function marksAddDetail(rows: ReturnType<typeof bySubject>): boolean {
  return rows.some(({ marks, average }) => marks.length > 1 || (marks.length === 1 && fmt(marks[0].value) !== fmt(average)));
}

/**
 * The transcript, two ways from one component (feedback #538, #540).
 *
 * ON SCREEN it is a dialog meant for reading: a title bar with Print/Close that stays put while the
 * body scrolls, the student, two headline figures, then a card per class with a row per subject.
 * PRINTED (the `print:` variants, and index.css hiding the app) it is the official document: the
 * school's letterhead, the student block, ruled tables, the general average and a stamp block.
 * The printed output is unchanged by the dialog redesign — only what is shown on screen differs.
 * Also opened from the jury PV, one student at a time (DeliberationPage, feedback #702).
 */
export function TranscriptView({ transcript, onClose }: { transcript: Transcript; onClose: () => void }) {
  const d = transcript.data;
  const { t, rich, formatDate, formatDateTime } = useI18n();
  const { branding } = useBranding();
  const issued = formatDate(transcript.generatedAt, { day: 'numeric', month: 'long', year: 'numeric' });
  // Snapshots generated before marks carried their subject cannot be split by subject.
  const legacy = d.classes.some((c) => c.grades.some((g) => g.courseName === undefined));

  const toast = useToast();
  const { user } = useAuth();
  // GET/POST /documents/pdf/:kind[/fields] are Admin/Manager: the typed values land on an official document.
  const mayFill = user?.role === 'Admin' || user?.role === 'Manager';
  const [printing, setPrinting] = useState(false);
  // The fill step (feedback #697): the template's placeholders, shown before the print.
  const [fill, setFill] = useState<PdfTemplateFields | null>(null);
  const [values, setValues] = useState<Record<string, string>>({});
  /**
   * The school's own « Relevé de notes » template (Documents → generated PDFs) is the official
   * document when there is one (feedback #696); without one, the layout below is printed by the
   * browser as before. A template that fails says so — never a silent return to this layout.
   * Staff first get the template's placeholders to complete by hand or with AI (feedback #697);
   * a template without placeholders, and every other role, prints directly.
   */
  async function print() {
    setPrinting(true);
    try {
      if (mayFill) {
        // A failure here must not block the print: the direct path below reports real errors.
        const f = await apiGetPdfTemplateFields('transcript', String(transcript.studentId), String(transcript.id)).catch(() => null);
        if (f && f.template.source !== 'builtin' && f.fields.length > 0) {
          setFill(f);
          return;
        }
      }
      if (!(await apiOpenTemplatedTranscriptPdf(String(transcript.id)))) window.print();
    } catch (e) {
      toast((e as Error).message, 'error');
    } finally {
      setPrinting(false);
    }
  }

  async function printFilled() {
    setPrinting(true);
    try {
      const typed = Object.fromEntries(Object.entries(values).filter(([, v]) => v.trim()));
      if (Object.keys(typed).length) await apiOpenDocumentPdfWithValues('transcript', String(transcript.studentId), typed, String(transcript.id));
      else await apiOpenTemplatedTranscriptPdf(String(transcript.id));
      setFill(null);
    } catch (e) {
      toast((e as Error).message, 'error');
    } finally {
      setPrinting(false);
    }
  }

  useEffect(() => {
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prevOverflow;
    };
  }, []);

  const avgTone = (n: number | null | undefined) =>
    n === null || n === undefined ? 'text-surface-500' : n >= 10 ? 'text-emerald-600 dark:text-emerald-400' : 'text-red-600 dark:text-red-400';

  return createPortal(
    <>
    <div
      className="print-overlay fixed inset-0 z-50 grid place-items-center overflow-auto bg-black/60 p-4 backdrop-blur-sm"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="print-sheet flex max-h-[92vh] w-full max-w-3xl flex-col overflow-hidden rounded-xl bg-white text-surface-900 shadow-xl print:block print:max-h-none print:overflow-visible">
        {/* Screen title bar — sticky because only the body below scrolls. */}
        <div className="flex items-center justify-between gap-3 border-b border-surface-200 px-6 py-3 print:hidden">
          <div className="min-w-0">
            <h2 className="truncate text-lg font-bold">{t('Academic Transcript')}</h2>
            <p className="text-xs text-surface-500">{t('Generated {date}', { date: formatDateTime(transcript.generatedAt) })}</p>
          </div>
          <div className="flex shrink-0 items-center gap-1">
            <button
              className="inline-flex items-center rounded-lg bg-brand-600 px-3 py-1.5 text-sm font-semibold text-white hover:bg-brand-700 disabled:opacity-60"
              disabled={printing}
              onClick={print}
            >
              {printing ? <Loader2 size={15} className="mr-1.5 animate-spin" /> : <Printer size={15} className="mr-1.5" />} {t('Print')}
            </button>
            <button className="grid h-8 w-8 place-items-center rounded-lg text-surface-400 hover:bg-surface-100" onClick={onClose} aria-label={t('Close')}>
              <X size={18} />
            </button>
          </div>
        </div>

        <div className="overflow-y-auto px-6 py-5 print:overflow-visible print:p-0">
          {/* Letterhead and title — the printed document only. */}
          <div className="hidden print:block">
            <header className="flex items-center justify-between gap-6 border-b-2 border-surface-800 pb-3">
              <div className="flex items-center gap-4">
                {branding?.logoUrl && <img src={branding.logoUrl} alt="" className="h-14 w-auto object-contain" />}
                <p className="text-lg font-bold uppercase tracking-wide" translate="no">{branding?.name ?? ''}</p>
              </div>
              <p className="text-right text-xs text-surface-500">{t('Issued on {date}', { date: issued })}</p>
            </header>
            <h2 className="mt-4 text-center text-xl font-bold uppercase tracking-widest">{t('Academic Transcript')}</h2>
          </div>

          {/* Student — a card on screen, a ruled block in print. */}
          <section className="rounded-xl bg-surface-50 px-4 py-3 print:mt-4 print:grid print:grid-cols-[auto_1fr] print:gap-x-6 print:gap-y-0.5 print:rounded-none print:bg-transparent print:p-0 print:text-sm">
            <span className="hidden text-surface-500 print:inline">{t('Student')}</span>
            <span className="text-base font-semibold print:text-sm" translate="no">{d.student.name ?? `#${d.student.id}`}</span>
            <span className="hidden text-surface-500 print:inline">{t('Student code')}</span>
            <span className="text-xs text-surface-500 print:text-sm print:text-surface-900" translate="no">
              <span className="print:hidden">{t('Student code')} </span><span className="tabular-nums">{d.student.id}</span>
              {d.student.email && <span className="print:hidden"> · {d.student.email}</span>}
            </span>
            {d.student.email && (
              <>
                <span className="hidden text-surface-500 print:inline">{t('Email')}</span>
                <span className="hidden print:inline" translate="no">{d.student.email}</span>
              </>
            )}
          </section>

          {/* Headline figures — screen only (print carries them in the footer). */}
          <div className="mt-4 grid grid-cols-2 gap-3 print:hidden">
            <div className="rounded-xl border border-surface-200 px-4 py-3">
              <p className="text-xs text-surface-500">{t('Overall average')}</p>
              <p className={`text-2xl font-bold tabular-nums ${avgTone(d.overallAverage)}`}>{fmt(d.overallAverage)}<span className="text-sm font-medium text-surface-400"> / 20</span></p>
            </div>
            <div className="rounded-xl border border-surface-200 px-4 py-3">
              <p className="text-xs text-surface-500">{t('Total credits')}</p>
              <p className="text-2xl font-bold tabular-nums">{d.totalCredits ?? '—'}</p>
            </div>
          </div>

          {legacy && (
            <p className="mt-4 rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-800 print:hidden">
              {t('This transcript was generated before marks recorded their subject. Generate it again to list the marks subject by subject.')}
            </p>
          )}

          {d.classes.length === 0 ? (
            <p className="py-10 text-center text-sm text-surface-500">{t('No graded classes for this student.')}</p>
          ) : (
            d.classes.map((c) => {
              const rows = bySubject(c.grades);
              const showMarks = marksAddDetail(rows);
              return (
              <section key={c.classId} className="mt-5 rounded-xl border border-surface-200 print:mt-3 print:rounded-none print:border-0">
                <div className="flex items-baseline justify-between gap-4 border-b border-surface-200 bg-surface-50 px-4 py-2.5 print:break-after-avoid print:border-0 print:bg-transparent print:px-0 print:py-1.5">
                  <div className="min-w-0">
                    <p className="truncate font-semibold" translate="no">{c.className ?? c.courseName ?? '—'}</p>
                    {c.teacherName && <p className="truncate text-xs text-surface-500" translate="no">{c.teacherName}</p>}
                  </div>
                  <p className="shrink-0 text-sm text-surface-500 print:hidden">
                    {t('Class average')} <span className={`text-base font-bold tabular-nums ${avgTone(c.average)}`}>{fmt(c.average)}</span>
                  </p>
                </div>
                <table className="w-full border-collapse text-sm print:text-[12px] print:leading-tight">
                  <thead>
                    <tr className="text-left text-xs uppercase tracking-wide text-surface-500 print:bg-surface-100 print:text-surface-600">
                      <th className="px-4 py-2 font-medium print:border print:border-surface-300 print:px-3 print:py-1 print:font-semibold">{t('Course')}</th>
                      {showMarks && <th className="px-4 py-2 font-medium print:border print:border-surface-300 print:px-3 print:py-1 print:font-semibold">{t('Marks')}</th>}
                      <th className="w-24 px-4 py-2 text-right font-medium print:w-28 print:border print:border-surface-300 print:px-3 print:py-1 print:font-semibold">{t('Average')}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-surface-100 print:divide-y-0">
                    {rows.map(({ subject, marks, average }) => (
                      <tr key={subject || '-'} className="break-inside-avoid align-top">
                        <td className="px-4 py-2.5 font-medium print:border print:border-surface-300 print:px-3 print:py-1" translate="no">
                          {subject || c.courseName || <span className="font-normal text-surface-400">{t('All subjects')}</span>}
                        </td>
                        {showMarks && <td className="px-4 py-2.5 print:border print:border-surface-300 print:px-3 print:py-1">
                          <div className="flex flex-wrap gap-1.5 print:block">
                            {marks.map((g, i) => (
                              <span key={i} className="inline-flex items-baseline gap-1 rounded-md bg-surface-100 px-2 py-0.5 text-xs print:mr-3 print:bg-transparent print:p-0 print:text-[12px]">
                                <span className="text-surface-500">{g.type ? (TYPE_LABEL[g.type.toLowerCase()] ? t(TYPE_LABEL[g.type.toLowerCase()]) : g.type) : '—'}</span>
                                <span className="font-semibold tabular-nums text-surface-900">{fmt(g.value)}</span>
                                {g.coefficient !== 1 && <span className="text-surface-400">×{g.coefficient}</span>}
                              </span>
                            ))}
                          </div>
                        </td>}
                        <td className={`px-4 py-2.5 text-right font-bold tabular-nums print:border print:border-surface-300 print:px-3 print:py-1 print:text-surface-900 ${avgTone(average)}`}>{fmt(average)}</td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot className="hidden print:table-footer-group">
                    <tr className="bg-surface-50">
                      <td colSpan={showMarks ? 2 : 1} className="border border-surface-300 px-3 py-1 text-right font-semibold">{t('Class average')}</td>
                      <td className="border border-surface-300 px-3 py-1 text-right font-bold tabular-nums">{fmt(c.average)}</td>
                    </tr>
                  </tfoot>
                </table>
              </section>
              );
            })
          )}

          {/* Result and stamp — the printed document only. */}
          <div className="hidden print:block">
            <section className="mt-5 flex flex-wrap justify-end gap-8 border-t-2 border-surface-800 pt-3 text-sm break-inside-avoid">
              {d.totalCredits !== undefined && (
                <p>{rich('Total credits: <b>{value}</b>', { b: (c) => <span className="font-bold tabular-nums">{c}</span>, value: d.totalCredits })}</p>
              )}
              <p className="text-base">{rich('Overall average: <b>{value}</b> / 20', { b: (c) => <span className="font-bold tabular-nums">{c}</span>, value: fmt(d.overallAverage) })}</p>
            </section>
            <section className="mt-8 flex justify-end break-inside-avoid">
              <div className="w-64 text-center text-xs text-surface-500">
                <div className="h-14 border-b border-surface-300" />
                <p className="mt-1">{t('Stamp and signature')}</p>
              </div>
            </section>
          </div>
        </div>
      </div>
    </div>
    {fill && (
      <Modal
        onClose={() => { if (!printing) setFill(null); }}
        title={t('Fill placeholders')}
        size="lg"
        footer={
          <>
            <button className="btn-secondary" disabled={printing} onClick={() => setFill(null)}>{t('Cancel')}</button>
            <button className="btn-primary" disabled={printing} onClick={printFilled}>
              {printing ? <Loader2 size={15} className="mr-1.5 animate-spin" /> : <Printer size={15} className="mr-1.5" />} {t('Print')}
            </button>
          </>
        }
      >
        <PdfPlaceholderFields
          kind="transcript"
          studentId={String(transcript.studentId)}
          transcriptId={String(transcript.id)}
          fields={fill}
          values={values}
          onChange={setValues}
        />
      </Modal>
    )}
    </>,
    modalHost(),
  );
}

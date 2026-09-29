import { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { modalHost } from '../components/ui/Modal';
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
  const [studentQuery, setStudentQuery] = useState('');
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

  async function remove(id: string) {
    try {
      await apiDeleteTranscript(id);
      await reload();
    } catch (e) {
      setError((e as Error).message);
    }
  }

  const studentName = useMemo(() => students.find((s) => String(s.id) === studentId)?.name, [students, studentId]);

  /**
   * Keyword filter for the student picker. A plain <select> listing every
   * student is unusable once a school has thousands of them (iTeam University
   * has ~2k), which is what the report on this page was about.
   *
   * The currently-selected student is always kept in the list: filtering it out
   * would leave the <select> with a value matching no option, which silently
   * renders as blank and looks like the selection was lost.
   */
  const filteredStudents = useMemo(() => {
    const q = studentQuery.trim().toLowerCase();
    if (!q) return students;
    return students.filter((s) => String(s.id) === studentId || (s.name ?? '').toLowerCase().includes(q));
  }, [students, studentQuery, studentId]);

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">{learner ? t(user?.role === 'Parent' ? "My Children's Transcripts" : 'My transcripts') : 'Transcripts'}</h1>
        <p className="mt-1 text-surface-500">{learner ? t('Your report cards, as issued by the school.') : 'Generate and view student report cards.'}</p>
      </div>

      {!learner && (
      <div className="card flex flex-wrap items-end gap-4">
        <div className="min-w-[240px] flex-1">
          <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">Student</label>
          <input
            className="field mb-2"
            value={studentQuery}
            onChange={(e) => setStudentQuery(e.target.value)}
            placeholder="Search students by name…"
            aria-label="Search students by name"
          />
          <select className="field" value={studentId} onChange={(e) => setStudentId(e.target.value)}>
            <option value="">All students (admin)</option>
            {filteredStudents.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
          {studentQuery && (
            <p className="mt-1 text-xs text-surface-400">
              {filteredStudents.length} of {students.length} students
            </p>
          )}
        </div>
        {mayWrite && (
          <button className="btn-primary" onClick={generate} disabled={!studentId || generating}>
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
                            onClick={() => remove(t.id)}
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
    </div>
  );
}

/** Clean, printable transcript layout. */
function TranscriptView({ transcript, onClose }: { transcript: Transcript; onClose: () => void }) {
  const d = transcript.data;

  useEffect(() => {
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prevOverflow;
    };
  }, []);

  return createPortal(
    <div
      className="fixed inset-0 z-50 grid place-items-center overflow-auto bg-black/60 p-4 backdrop-blur-sm"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-2xl space-y-5 rounded-xl bg-white p-8 text-surface-900 shadow-xl">
        <div className="flex items-start justify-between">
          <div>
            <h2 className="text-xl font-bold">Academic Transcript</h2>
            <p className="text-sm text-surface-500">Generated {when(transcript.generatedAt)}</p>
          </div>
          <div className="flex gap-1 print:hidden">
            <button
              className="inline-flex items-center rounded-lg bg-brand-600 px-3 py-1.5 text-sm font-semibold text-white hover:bg-brand-700"
              onClick={() => window.print()}
            >
              <Printer size={15} className="mr-1.5" /> Print / PDF
            </button>
            <button className="grid h-8 w-8 place-items-center rounded-lg text-surface-400 hover:bg-surface-100" onClick={onClose} aria-label="Close">
              <X size={18} />
            </button>
          </div>
        </div>

        <div className="rounded-lg bg-surface-50 p-4">
          <p className="text-lg font-semibold">{d.student.name ?? `Student #${d.student.id}`}</p>
          {d.student.email && <p className="text-sm text-surface-500">{d.student.email}</p>}
          <div className="mt-2 flex gap-6 text-sm">
            <span>
              Overall average: <span className="font-bold">{fmt(d.overallAverage)}</span>
            </span>
            {d.totalCredits !== undefined && (
              <span>
                Total credits: <span className="font-bold">{d.totalCredits}</span>
              </span>
            )}
          </div>
        </div>

        {d.classes.length === 0 ? (
          <p className="py-6 text-center text-sm text-surface-500">No graded classes for this student.</p>
        ) : (
          <div className="space-y-4">
            {d.classes.map((c) => (
              <div key={c.classId} className="rounded-lg border border-surface-200 p-4">
                <div className="mb-2 flex items-baseline justify-between">
                  <div>
                    <p className="font-semibold">{c.className ?? c.courseName ?? 'Class'}</p>
                    <p className="text-xs text-surface-500">
                      {c.courseName ?? '—'}
                      {c.teacherName ? ` · ${c.teacherName}` : ''}
                    </p>
                  </div>
                  <p className="text-sm">
                    Average: <span className="font-bold">{fmt(c.average)}</span>
                  </p>
                </div>
                {c.grades.length > 0 && (
                  <div className="overflow-x-auto">
                    <table className="w-full text-sm">
                      <thead>
                        <tr className="text-left text-surface-500">
                          <th className="py-1 font-medium">Type</th>
                          <th className="py-1 font-medium">Value</th>
                          <th className="py-1 font-medium">Coefficient</th>
                        </tr>
                      </thead>
                      <tbody>
                        {c.grades.map((g, i) => (
                          <tr key={i} className="border-t border-surface-100">
                            <td className="py-1 text-surface-500">{g.type ?? '—'}</td>
                            <td className="py-1 font-medium">{g.value}</td>
                            <td className="py-1 text-surface-500">{g.coefficient}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>,
    modalHost(),
  );
}

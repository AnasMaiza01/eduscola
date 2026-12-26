import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  ClipboardList,
  Gavel,
  RefreshCw,
  Megaphone,
  FileText,
  Loader2,
  Award,
  Plus,
  GraduationCap,
  ArrowRight,
} from 'lucide-react';
import {
  apiListClasses,
  apiListDeliberations,
  apiModuleDebts,
  apiCreateExam,
  apiGetPublication,
  apiPublishResults,
  apiListStudents,
  apiListRooms,
  apiOpenDocumentPdf,
  apiGetPdfTemplateFields,
  type ReleveSession,
  apiOpenDocumentPdfWithValues,
  PdfTemplateFields,
  ClassItem,
  Room,
  Deliberation,
  ModuleDebt,
  Publication,
  Student,
  DocumentPdfKind,
} from '../api';
import { useAcademicYear } from '../academic-year';
import { msg, useI18n, type TranslationKey } from '../i18n';
import { useToast } from '../toast';
import { useAuth } from '../auth';
import { StudentMarksTable } from '../components/StudentMarksTable';
import { DeliberationPage } from './DeliberationPage';
import { PageTabs } from '../components/ui/Tabs';
import { Pager, usePaged } from '../components/ui/Pager';
import { PdfPlaceholderFields } from '../components/PdfPlaceholderFields';
import { StudentPicker } from '../components/StudentPicker';

/**
 * Evaluations — a staff-only umbrella page over the grading lifecycle. Grade
 * entry (GradesPage), jury PV (DeliberationPage, now with a full workflow —
 * see its own file) are already complete, standalone surfaces and are embedded
 * here as-is rather than re-implemented; the Documents tab prints the student
 * documents, the relevé included (the transcript history is /dashboard/transcripts).
 * The remaining tabs are genuinely new: a ranked averages view, a retakes
 * workspace built on the deliberation/module-debts data that already exists,
 * and a bulk publication overview (GradesPage only ever shows one class at a
 * time). None of this required backend changes — the one real gap (a single
 * pv_validated boolean instead of a workflow) was closed in the deliberation
 * plugin/DeliberationPage themselves, not duplicated here.
 *
 * A Teacher (permanent or vacataire) can also reach this page, but only its
 * "Saisie des notes" tab (reset to a class + subject table of the students' marks,
 * with the former "Gestion notes CC" tab merged in — feedback #541; the
 * former entry page is still GradesPage, used by Scolarité) — "evaluate their
 * own students in their own classes", not administer the grading lifecycle.
 * PV/Retakes/Publication/Documents stay Admin+Manager-only: PV and retakes
 * are the DeliberationController's Admin/Manager-only surface (a teacher
 * hitting it would just 403), and Documents reaches any student's transcript,
 * not only a teacher's own.
 */

type Tab = 'entry' | 'pv' | 'retakes' | 'publication' | 'documents';

const TABS: Array<{ key: Tab; label: TranslationKey; icon: React.ReactNode }> = [
  { key: 'entry', label: msg('Grade entry'), icon: <ClipboardList size={16} /> },
  { key: 'pv', label: msg('Annual PVs'), icon: <Gavel size={16} /> },
  { key: 'retakes', label: msg('Retakes'), icon: <RefreshCw size={16} /> },
  { key: 'publication', label: msg('Publication'), icon: <Megaphone size={16} /> },
  { key: 'documents', label: msg('Transcripts & certificates'), icon: <FileText size={16} /> },
];

const TEACHER_TABS: Tab[] = ['entry'];

export function EvaluationsPage() {
  const { t } = useI18n();
  const { user } = useAuth();
  const isTeacher = user?.role === 'Teacher';
  const tabs = isTeacher ? TABS.filter((tb) => TEACHER_TABS.includes(tb.key)) : TABS;
  const [searchParams] = useSearchParams();
  const [tab, setTab] = useState<Tab>(() => !isTeacher && searchParams.get('tab') === 'pv' ? 'pv' : 'entry');
  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">{t('Evaluations')}</h1>
        <p className="mt-1 text-surface-500">
          {isTeacher
            ? t('Grade entry and class averages for the classes you teach.')
            : t('Grade entry, CC marks, PVs, retakes, publication and transcripts — in one place.')}
        </p>
      </div>
      <PageTabs
        label={t('Evaluations')}
        value={tab}
        onChange={setTab}
        tabs={tabs.map((tb) => ({ key: tb.key, label: t(tb.label), icon: tb.icon }))}
      >
        {tab === 'entry' && <StudentMarksTable />}
        {!isTeacher && tab === 'pv' && <DeliberationPage />}
        {!isTeacher && tab === 'retakes' && <RetakesTab />}
        {!isTeacher && tab === 'publication' && <PublicationTab />}
        {/* The transcript list that sat under the panel is gone (feedback #536): the relevé prints from the
            panel, and saved transcripts stay at /dashboard/transcripts, linked from the panel. */}
        {!isTeacher && tab === 'documents' && <CertificatesPanel />}
      </PageTabs>
    </div>
  );
}

const fmt = (n: number | null) => (n === null ? '—' : n.toFixed(2));

/* ============================ 5. Rattrapages ============================ */

function RetakesTab() {
  const { t, formatDate } = useI18n();
  const toast = useToast();
  const { academicYearId } = useAcademicYear();
  const [classes, setClasses] = useState<ClassItem[]>([]);
  const [classId, setClassId] = useState('');
  const [latest, setLatest] = useState<Deliberation | null>(null);
  const [debts, setDebts] = useState<ModuleDebt[] | null>(null);
  const [scheduling, setScheduling] = useState(false);
  const [form, setForm] = useState({ date: '', startTime: '', endTime: '', room: '', roomId: '' });
  // The school's rooms (feedback #539): pick one instead of typing it, like the Exams form.
  const [rooms, setRooms] = useState<Room[] | null>(null);

  useEffect(() => { apiListClasses(academicYearId).then(setClasses).catch(() => setClasses([])); }, [academicYearId]);
  useEffect(() => { apiListRooms().then((r) => setRooms(r.filter((x) => x.isActive))).catch(() => setRooms([])); }, []);
  useEffect(() => { apiModuleDebts().then(setDebts).catch(() => setDebts([])); }, []);

  async function loadClass(id: string) {
    setClassId(id);
    setLatest(null);
    if (!id) return;
    try {
      const rows = await apiListDeliberations(id); // ordered newest first
      setLatest(rows[0] ?? null);
    } catch {
      setLatest(null);
    }
  }

  // Whoever the first session did not admit sits the resit, in every programme (2026-12-02 rules:
  // below 10 — or, in the engineering cycle, a UE below 8 — is ajourné). A PV saved under the older
  // rules may still carry the 8–10 « rattrapage » decision; those students are below 10 too.
  const eligible = latest
    ? latest.data.rules === 'ingenieur' && latest.data.session === 'rattrapage'
      ? []
      : latest.data.results.filter((r) => r.decision === 'ajourne' || r.decision === 'rattrapage')
    : [];
  const selectedClass = classes.find((c) => c.id === classId);
  // Feedback #727: both lists can run to hundreds of rows school-wide, so they page.
  const pagedEligible = usePaged(eligible);
  const pagedDebts = usePaged(debts ?? []);

  async function scheduleSession(e: React.FormEvent) {
    e.preventDefault();
    if (!classId || !form.date || !form.startTime || !form.endTime) return;
    setScheduling(true);
    try {
      await apiCreateExam({
        classId,
        name: `Rattrapage — ${selectedClass?.name ?? classId}`,
        date: form.date,
        startTime: form.startTime,
        endTime: form.endTime,
        room: (form.roomId ? rooms?.find((r) => r.id === form.roomId)?.name : form.room.trim()) || undefined,
        roomId: form.roomId || undefined,
        session: 'rattrapage',
        examType: 'exam',
      });
      toast(t('Retake session created'), 'success');
      setForm({ date: '', startTime: '', endTime: '', room: '', roomId: '' });
    } catch (e2) {
      toast((e2 as Error).message, 'error');
    } finally {
      setScheduling(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="card space-y-3">
        <select className="field max-w-sm" value={classId} onChange={(e) => loadClass(e.target.value)}>
          <option value="">{t('Select a class…')}</option>
          {classes.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>

        {classId && !latest && (
          <p className="text-sm text-surface-500">
            {t('No saved PV yet for this class — compute and save one in “Annual PVs” first, then come back here.')}
          </p>
        )}

        {latest && (
          <>
            <p className="text-xs text-surface-500">
              {t('Eligible students, from PV #{id} ({date})', { id: latest.id, date: formatDate(latest.createdAt) })}
            </p>
            <div className="overflow-x-auto rounded-lg border border-surface-200 dark:border-surface-800">
              {eligible.length === 0 ? (
                <p className="px-4 py-6 text-center text-sm text-surface-400">{t('No students eligible for a retake in this class.')}</p>
              ) : (
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-surface-200 text-left text-xs uppercase tracking-wide text-surface-400 dark:border-surface-800">
                      <th className="px-4 py-2">{t('Student')}</th>
                      <th className="px-4 py-2 text-right">{t('Final average')}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-surface-100 dark:divide-surface-800">
                    {pagedEligible.rows.map((r) => (
                      <tr key={r.studentId}>
                        <td className="px-4 py-2">{r.studentName ?? r.studentId}</td>
                        <td className="px-4 py-2 text-right font-semibold text-amber-600">{fmt(r.finalAverage)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
              <Pager paged={pagedEligible} />
            </div>
            <p className="text-xs text-surface-400">
              {t('Enter retake marks from “Grade entry” using the Rattrapage category — the best of the exam and the retake mark is kept automatically.')}
            </p>
          </>
        )}

        {classId && (
          <form onSubmit={scheduleSession} className="flex flex-wrap items-end gap-3 border-t border-surface-200 pt-3 dark:border-surface-800">
            <div className="w-40">
              <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">{t('Date')}</label>
              <input className="field" type="date" value={form.date} onChange={(e) => setForm((f) => ({ ...f, date: e.target.value }))} required />
            </div>
            <div className="w-28">
              <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">{t('Start')}</label>
              <input className="field" type="time" value={form.startTime} onChange={(e) => setForm((f) => ({ ...f, startTime: e.target.value }))} required />
            </div>
            <div className="w-28">
              <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">{t('End')}</label>
              <input className="field" type="time" value={form.endTime} onChange={(e) => setForm((f) => ({ ...f, endTime: e.target.value }))} required />
            </div>
            <div className="w-56">
              <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">{t('Room')}</label>
              {rooms && rooms.length === 0 ? (
                // No room catalogue yet (Planning → Salles): typing one in stays possible.
                <input className="field" value={form.room} onChange={(e) => setForm((f) => ({ ...f, room: e.target.value }))} />
              ) : (
                <select className="field" value={form.roomId} disabled={rooms === null} onChange={(e) => setForm((f) => ({ ...f, roomId: e.target.value }))}>
                  <option value="">{t('Choose a room…')}</option>
                  {(rooms ?? []).map((r) => (
                    <option key={r.id} value={r.id}>{t('{name} ({capacity} seats)', { name: r.name, capacity: r.capacity })}</option>
                  ))}
                </select>
              )}
            </div>
            <button className="btn-primary" disabled={scheduling}>
              {scheduling ? <Loader2 size={16} className="mr-1.5 animate-spin" /> : <Plus size={16} className="mr-1.5" />} {t('Schedule retake session')}
            </button>
          </form>
        )}
      </div>

      <div className="card space-y-3">
        <div>
          <h3 className="text-sm font-semibold text-surface-800 dark:text-surface-200">{t('Module debts')}</h3>
          <p className="text-xs text-surface-500">{t('Every student, across all classes, whose UE average is below 10 (a module outside any UE counts on its own).')}</p>
        </div>
        <div className="overflow-x-auto rounded-lg border border-surface-200 dark:border-surface-800">
          {debts === null ? (
            <div className="flex items-center justify-center gap-2 py-8 text-surface-500"><Loader2 size={16} className="animate-spin" /></div>
          ) : debts.length === 0 ? (
            <p className="px-4 py-6 text-center text-sm text-surface-400">{t('No module debts.')}</p>
          ) : (
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-surface-200 text-left text-xs uppercase tracking-wide text-surface-400 dark:border-surface-800">
                  <th className="px-4 py-2">{t('Student')}</th>
                  <th className="px-4 py-2">{t('Module (UE)')}</th>
                  <th className="px-4 py-2 text-right">{t('Average')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-surface-100 dark:divide-surface-800">
                {pagedDebts.rows.map((d, i) => (
                  <tr key={i}>
                    <td className="px-4 py-2">{d.studentName ?? d.studentId}</td>
                    <td className="px-4 py-2">{d.moduleName ?? d.moduleId}</td>
                    <td className="px-4 py-2 text-right font-bold text-red-600">{d.average}/20</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          <Pager paged={pagedDebts} />
        </div>
      </div>
    </div>
  );
}

/* ============================ 6. Publication ============================ */

function PublicationTab() {
  const { t, formatDate } = useI18n();
  const toast = useToast();
  const { academicYearId } = useAcademicYear();
  const [classes, setClasses] = useState<ClassItem[]>([]);
  const [pubs, setPubs] = useState<Map<string, Publication>>(new Map());
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const paged = usePaged(classes); // feedback #767: a school has well over a hundred classes

  useEffect(() => {
    let live = true;
    setLoading(true);
    Promise.all([apiListClasses(academicYearId), apiGetPublication()])
      .then(([cls, allPubs]) => {
        if (!live) return;
        setClasses(cls);
        setPubs(new Map(allPubs.map((p) => [p.classId, p])));
      })
      .catch(() => { if (live) { setClasses([]); setPubs(new Map()); } })
      .finally(() => { if (live) setLoading(false); });
    return () => { live = false; };
  }, [academicYearId]);

  async function toggle(c: ClassItem) {
    setBusyId(c.id);
    try {
      const current = pubs.get(c.id);
      const next = await apiPublishResults(c.id, !current?.published);
      setPubs((prev) => new Map(prev).set(c.id, next));
      toast(next.published ? t('Published results — students were notified.') : t('Unpublished results.'), 'success');
    } catch (e) {
      toast((e as Error).message, 'error');
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className="card p-0 overflow-hidden">
      <div className="border-b border-surface-200 p-4 dark:border-surface-800">
        <h3 className="text-sm font-semibold text-surface-800 dark:text-surface-200">{t('Results publication')}</h3>
        <p className="text-xs text-surface-500">{t('Publishing a class makes its grades visible to students and parents, and sends them a notification.')}</p>
      </div>
      {loading ? (
        <div className="flex items-center justify-center gap-2 py-12 text-surface-500"><Loader2 size={18} className="animate-spin" /> {t('Loading…')}</div>
      ) : classes.length === 0 ? (
        <p className="py-12 text-center text-sm text-surface-400">{t('No classes yet.')}</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-surface-200 text-left text-xs uppercase tracking-wide text-surface-400 dark:border-surface-800">
                <th className="px-4 py-2">{t('Class')}</th>
                <th className="px-4 py-2">{t('Status')}</th>
                <th className="px-4 py-2 text-right">{t('Action')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-surface-100 dark:divide-surface-800">
              {paged.rows.map((c) => {
                const p = pubs.get(c.id);
                return (
                  <tr key={c.id}>
                    <td className="px-4 py-2 font-medium">{c.name}</td>
                    <td className="px-4 py-2">
                      {p?.published ? (
                        <span className="inline-flex items-center gap-1 rounded-full bg-green-100 px-2 py-0.5 text-xs font-medium text-green-700 dark:bg-green-500/10 dark:text-green-300">
                          {t('Published')} {p.publishedAt ? `· ${formatDate(p.publishedAt)}` : ''}
                        </span>
                      ) : (
                        <span className="text-xs text-surface-400">{t('Not published')}</span>
                      )}
                    </td>
                    <td className="px-4 py-2 text-right">
                      <button
                        onClick={() => toggle(c)}
                        disabled={busyId === c.id}
                        className={
                          'inline-flex items-center rounded-lg px-3 py-1.5 text-xs font-semibold disabled:opacity-40 ' +
                          (p?.published ? 'bg-surface-200 text-surface-700 hover:bg-surface-300 dark:bg-surface-800 dark:text-surface-200' : 'bg-brand-600 text-white hover:bg-brand-700')
                        }
                      >
                        {busyId === c.id ? <Loader2 size={13} className="mr-1 animate-spin" /> : null}
                        {p?.published ? t('Unpublish') : t('Publish')}
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          <Pager paged={paged} />
        </div>
      )}
    </div>
  );
}

/* ==================== 7. Certificates (Relevés & attestations) ==================== */

const CERT_KINDS: Array<{ kind: DocumentPdfKind; label: TranslationKey; hint: TranslationKey; icon: React.ReactNode }> = [
  { kind: 'success-attestation', label: msg('Pass certificate'), hint: msg('Attests that the student passed the academic year.'), icon: <Award size={20} /> },
  { kind: 'enrollment-certificate', label: msg('Enrollment certificate'), hint: msg('Certifies that the student is enrolled this academic year.'), icon: <GraduationCap size={20} /> },
  // The relevé is one of the documents printed here too (feedback #725); it prints the student's latest saved transcript.
  { kind: 'transcript', label: msg('Transcript'), hint: msg("The student's marks by module, with their averages."), icon: <FileText size={20} /> },
];

function CertificatesPanel() {
  const { t } = useI18n();
  const toast = useToast();
  const { user } = useAuth();
  // GET/POST /documents/pdf/:kind[/fields] are Admin/Manager: the typed values land on an official document.
  const mayFill = user?.role === 'Admin' || user?.role === 'Manager';
  const [students, setStudents] = useState<Student[]>([]);
  const [studentId, setStudentId] = useState('');
  const [kind, setKind] = useState<DocumentPdfKind>('success-attestation');
  // The relevé is the main session's or the resit's — two documents, never a mix (transcript only).
  const [session, setSession] = useState<ReleveSession>('principale');
  const sessionOf = kind === 'transcript' ? session : undefined;
  const [busy, setBusy] = useState(false);
  // The template's placeholders for this student and document (feedback: "set the
  // placeholders manually before printing"). Typed values are sent with the print
  // only — nothing is stored; an empty box keeps the platform's value.
  const [fields, setFields] = useState<PdfTemplateFields | null>(null);
  const [fieldsLoading, setFieldsLoading] = useState(false);
  const [values, setValues] = useState<Record<string, string>>({});

  useEffect(() => { apiListStudents().then(setStudents).catch(() => setStudents([])); }, []);
  useEffect(() => {
    setFields(null);
    setValues({});
    if (!mayFill || !studentId) return;
    let live = true;
    setFieldsLoading(true);
    apiGetPdfTemplateFields(kind, studentId, undefined, sessionOf)
      .then((f) => { if (live) setFields(f); })
      .catch(() => { if (live) setFields(null); })
      .finally(() => { if (live) setFieldsLoading(false); });
    return () => { live = false; };
  }, [mayFill, studentId, kind, sessionOf]);

  async function generate() {
    if (!studentId) return;
    setBusy(true);
    try {
      const typed = Object.fromEntries(Object.entries(values).filter(([, v]) => v.trim()));
      if (Object.keys(typed).length) await apiOpenDocumentPdfWithValues(kind, studentId, typed, undefined, sessionOf);
      else await apiOpenDocumentPdf(kind, { studentId, ...(sessionOf ? { session: sessionOf } : {}) });
    } catch (e) {
      toast((e as Error).message, 'error');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="card space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="text-base font-semibold text-surface-800 dark:text-surface-200">{t('Certificates & attestations')}</h3>
          <p className="text-sm text-surface-500">{t('Generate a pass certificate, an enrollment certificate or a transcript for one student, on demand.')}</p>
        </div>
        <Link to="/dashboard/transcripts" className="inline-flex items-center gap-1 text-sm font-medium text-brand-600 hover:underline dark:text-brand-400">
          {t('Saved transcripts')} <ArrowRight size={14} />
        </Link>
      </div>
      {/* The documents as cards rather than a dropdown (feedback #536: the tab felt empty). */}
      <div>
        <p className="mb-2 text-sm font-medium text-surface-700 dark:text-surface-300">{t('Document')}</p>
        <div className="grid gap-3 sm:grid-cols-3" role="radiogroup" aria-label={t('Document')}>
          {CERT_KINDS.map((c) => {
            const on = c.kind === kind;
            return (
              <button
                key={c.kind}
                type="button"
                role="radio"
                aria-checked={on}
                onClick={() => setKind(c.kind)}
                className={
                  'flex items-start gap-3 rounded-xl border p-4 text-left transition ' +
                  (on
                    ? 'border-brand-500 bg-brand-50 ring-1 ring-brand-500 dark:bg-brand-500/10'
                    : 'border-surface-200 hover:border-surface-300 hover:bg-surface-50 dark:border-surface-800 dark:hover:bg-surface-800/50')
                }
              >
                <span className={'mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg ' + (on ? 'bg-brand-600 text-white' : 'bg-surface-100 text-surface-500 dark:bg-surface-800')}>
                  {c.icon}
                </span>
                <span>
                  <span className="block text-sm font-semibold text-surface-800 dark:text-surface-100">{t(c.label)}</span>
                  <span className="mt-0.5 block text-xs text-surface-500">{t(c.hint)}</span>
                </span>
              </button>
            );
          })}
        </div>
      </div>
      {kind === 'transcript' && (
        <div>
          <p className="mb-2 text-sm font-medium text-surface-700 dark:text-surface-300">{t('Transcript session')}</p>
          <div className="inline-flex rounded-lg border border-surface-200 p-0.5 dark:border-surface-700" role="radiogroup" aria-label={t('Transcript session')}>
            {(['principale', 'rattrapage'] as const).map((v) => (
              <button
                key={v}
                type="button"
                role="radio"
                aria-checked={session === v}
                onClick={() => setSession(v)}
                className={'rounded-md px-3 py-1.5 text-sm font-medium transition ' + (session === v ? 'bg-brand-600 text-white' : 'text-surface-600 hover:bg-surface-100 dark:text-surface-300 dark:hover:bg-surface-800')}
              >
                {v === 'principale' ? t('Main session') : t('Retake session')}
              </button>
            ))}
          </div>
        </div>
      )}
      <div className="flex flex-wrap items-start gap-3">
        <div className="min-w-[220px] flex-1">
          <StudentPicker students={students} value={studentId} onChange={setStudentId} label={t('Student')} placeholder={t('Search students by name…')} />
        </div>
        <button className="btn-primary sm:mt-[1.625rem]" disabled={!studentId || busy} onClick={generate}>
          {busy ? <Loader2 size={16} className="mr-1.5 animate-spin" /> : <Award size={16} className="mr-1.5" />} {t('Generate')}
        </button>
      </div>
      {mayFill && studentId && (
        fieldsLoading ? (
          <p className="flex items-center gap-2 text-xs text-surface-400"><Loader2 size={13} className="animate-spin" /> {t('Loading the template placeholders…')}</p>
        ) : fields && (
          <div className="border-t border-surface-100 pt-3 dark:border-surface-800">
            <PdfPlaceholderFields kind={kind} studentId={studentId} session={sessionOf} fields={fields} values={values} onChange={setValues} />
          </div>
        )
      )}
    </div>
  );
}

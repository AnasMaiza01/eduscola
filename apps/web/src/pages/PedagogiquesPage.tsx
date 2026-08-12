import { useEffect, useMemo, useState, FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  BookMarked, Layers, CalendarCheck, Users2, CalendarClock, CalendarRange, FileSpreadsheet, MessageSquareWarning,
  ChevronDown, ChevronRight, Plus, X, Loader2, CheckCircle2, Printer, AlertTriangle, Trash2, Send,
} from 'lucide-react';
import {
  apiListPrograms, Program, apiListModules, Module, apiListCourses, Course,
  apiListClasses, ClassItem, apiListTeachers, Teacher, apiListStudents, Student,
  apiUpdateClass, apiUpdateCourse,
  apiListSessions, apiCreateSession, apiMarkAttendance, AttendanceSession, apiAttendanceByStudent,
  apiListTeacherAttendance, apiMarkTeacherAttendance, TeacherAttendanceRecord, TeacherAttendanceStatus,
  apiAssignStudentsBatch,
  apiListTimetable, apiCheckConflicts, TimetableSlot, ConflictCheck,
  apiListCalendarEvents, CalendarEvent,
  apiListExams, Exam, apiCreateExam, apiPlanExams, apiDeleteExam,
  apiListComplaints, apiUpdateComplaint, Complaint, ComplaintStatus,
  apiOpenDocumentPdf,
} from '../api';
import { ProgramModal } from '../components/ProgramModal';
import { ModuleModal } from '../components/ModuleModal';
import { CourseModal } from '../components/CourseModal';
import { useI18n } from '../i18n';
import { useToast } from '../toast';
import { useAcademicYear } from '../academic-year';
import { Skeleton } from '../components/Skeleton';

type Tab = 'structure' | 'modules' | 'absences' | 'affectation' | 'planning' | 'calendar' | 'exams' | 'complaints';

const TABS: Array<{ key: Tab; label: string; icon: React.ReactNode }> = [
  { key: 'structure', label: 'Structure académique', icon: <Layers size={16} /> },
  { key: 'modules', label: 'Modules & Matières', icon: <BookMarked size={16} /> },
  { key: 'absences', label: 'Absences', icon: <CalendarCheck size={16} /> },
  { key: 'affectation', label: 'Affectation', icon: <Users2 size={16} /> },
  { key: 'planning', label: 'Planning des cours', icon: <CalendarClock size={16} /> },
  { key: 'calendar', label: 'Calendrier universitaire', icon: <CalendarRange size={16} /> },
  { key: 'exams', label: 'Examens/DS', icon: <FileSpreadsheet size={16} /> },
  { key: 'complaints', label: 'Réclamations', icon: <MessageSquareWarning size={16} /> },
];

function Overlay({ children, onClose }: { children: React.ReactNode; onClose: () => void }) {
  return (
    <div className="fixed inset-0 z-50 grid place-items-center overflow-auto bg-black/40 p-4" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      {children}
    </div>
  );
}

export function PedagogiquesPage() {
  const { t } = useI18n();
  const [tab, setTab] = useState<Tab>('structure');
  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">{t('Pédagogiques')}</h1>
        <p className="mt-1 text-surface-500">{t('Curriculum structure, absences, assignments, planning and exams — in one place.')}</p>
      </div>
      <div className="flex flex-wrap gap-1 border-b border-surface-200 dark:border-surface-800">
        {TABS.map((tb) => (
          <button
            key={tb.key}
            onClick={() => setTab(tb.key)}
            className={'flex items-center gap-1.5 border-b-2 px-3 py-2.5 text-sm font-medium transition ' + (tab === tb.key ? 'border-brand-600 text-brand-700 dark:text-brand-300' : 'border-transparent text-surface-500 hover:text-surface-800 dark:hover:text-surface-200')}
          >
            {tb.icon} {t(tb.label)}
          </button>
        ))}
      </div>
      {tab === 'structure' && <StructureTab />}
      {tab === 'modules' && <ModulesMatieresTab />}
      {tab === 'absences' && <AbsencesTab />}
      {tab === 'affectation' && <AffectationTab />}
      {tab === 'planning' && <PlanningTab />}
      {tab === 'calendar' && <CalendarTab />}
      {tab === 'exams' && <ExamsTab />}
      {tab === 'complaints' && <ComplaintsTab />}
    </div>
  );
}

/* ======================== 1. Structure académique ======================== */

function StructureTab() {
  const { t } = useI18n();
  const { selected } = useAcademicYear();
  const academicYearId = selected ? String(selected.id) : undefined;
  const [programs, setPrograms] = useState<Program[] | null>(null);
  const [modules, setModules] = useState<Module[]>([]);
  const [courses, setCourses] = useState<Course[]>([]);
  const [expandedPrograms, setExpandedPrograms] = useState<Set<string>>(new Set());
  const [expandedModules, setExpandedModules] = useState<Set<string>>(new Set());
  const [editingProgram, setEditingProgram] = useState<{ program: Program | null } | null>(null);
  const [editingModule, setEditingModule] = useState<{ module: Module | null; programId?: string } | null>(null);
  const [editingCourse, setEditingCourse] = useState<{ course: Course | null; programId?: string; moduleId?: string } | null>(null);

  async function reload() {
    const [p, m, c] = await Promise.all([apiListPrograms(), apiListModules(), apiListCourses()]);
    setPrograms(p);
    setModules(m);
    setCourses(c);
  }
  useEffect(() => { reload(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  function toggleProgram(id: string) {
    setExpandedPrograms((s) => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n; });
  }
  function toggleModule(id: string) {
    setExpandedModules((s) => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n; });
  }

  return (
    <div className="space-y-4">
      <div className="flex justify-end">
        <button className="btn-primary" onClick={() => setEditingProgram({ program: null })}><Plus size={16} className="mr-1.5" /> {t('Add Program')}</button>
      </div>
      {programs === null ? (
        <div className="space-y-2">{Array.from({ length: 3 }).map((_, i) => <Skeleton key={i} className="h-12 w-full" />)}</div>
      ) : programs.length === 0 ? (
        <p className="py-8 text-center text-sm text-surface-400">{t('No programs yet.')}</p>
      ) : (
        <div className="space-y-2">
          {programs.map((p) => {
            const programModules = modules.filter((m) => m.programId === p.id).sort((a, b) => a.semester - b.semester);
            const open = expandedPrograms.has(p.id);
            return (
              <div key={p.id} className="card p-0 overflow-hidden">
                <button onClick={() => toggleProgram(p.id)} className="flex w-full items-center gap-2 px-4 py-3 text-left hover:bg-surface-50 dark:hover:bg-surface-800/40">
                  {open ? <ChevronDown size={16} className="shrink-0 text-surface-400" /> : <ChevronRight size={16} className="shrink-0 text-surface-400" />}
                  <span className="min-w-0 flex-1">
                    <span className="font-semibold">{p.name}</span>
                    <span className="ml-2 text-xs text-surface-400">{p.code}{p.level ? ` · ${p.level}` : ''}</span>
                  </span>
                  <span className="shrink-0 text-xs text-surface-400">{programModules.length} {t('modules')}</span>
                  <button onClick={(e) => { e.stopPropagation(); setEditingModule({ module: null, programId: p.id }); }} className="shrink-0 rounded-md px-2 py-1 text-xs font-medium text-brand-700 hover:bg-brand-50 dark:text-brand-300 dark:hover:bg-brand-500/10">{t('+ Module')}</button>
                  <button onClick={(e) => { e.stopPropagation(); setEditingProgram({ program: p }); }} className="shrink-0 rounded-md px-2 py-1 text-xs font-medium text-surface-500 hover:bg-surface-100 dark:hover:bg-surface-800">{t('Edit')}</button>
                </button>
                {open && (
                  <div className="border-t border-surface-100 px-4 py-2 dark:border-surface-800">
                    {programModules.length === 0 ? (
                      <p className="py-3 text-center text-xs text-surface-400">{t('No modules yet.')}</p>
                    ) : programModules.map((m) => {
                      const moduleCourses = courses.filter((c) => c.module_id === m.id);
                      const mOpen = expandedModules.has(m.id);
                      return (
                        <div key={m.id} className="border-b border-surface-50 py-2 last:border-0 dark:border-surface-800/60">
                          <button onClick={() => toggleModule(m.id)} className="flex w-full items-center gap-2 text-left">
                            {mOpen ? <ChevronDown size={14} className="shrink-0 text-surface-400" /> : <ChevronRight size={14} className="shrink-0 text-surface-400" />}
                            <span className="min-w-0 flex-1 text-sm">
                              <span className="font-medium">S{m.semester} · {m.name}</span>
                              <span className="ml-2 text-xs text-surface-400">{m.credits} ECTS{m.prerequisites.length ? ` · ${t('prereq')}: ${m.prerequisites.join(', ')}` : ''}</span>
                            </span>
                            <span className="shrink-0 text-xs text-surface-400">{moduleCourses.length} {t('courses')}</span>
                            <button onClick={(e) => { e.stopPropagation(); setEditingCourse({ course: null, programId: p.id, moduleId: m.id }); }} className="shrink-0 rounded-md px-2 py-0.5 text-xs font-medium text-brand-700 hover:bg-brand-50 dark:text-brand-300 dark:hover:bg-brand-500/10">{t('+ Course')}</button>
                            <button onClick={(e) => { e.stopPropagation(); setEditingModule({ module: m, programId: p.id }); }} className="shrink-0 rounded-md px-2 py-0.5 text-xs font-medium text-surface-500 hover:bg-surface-100 dark:hover:bg-surface-800">{t('Edit')}</button>
                          </button>
                          {mOpen && (
                            <ul className="ml-6 mt-1.5 space-y-1">
                              {moduleCourses.length === 0 ? (
                                <li className="text-xs text-surface-400">{t('No courses yet.')}</li>
                              ) : moduleCourses.map((c) => (
                                <li key={c.id} className="flex items-center gap-2 text-sm">
                                  <span className="h-1.5 w-1.5 rounded-full bg-surface-300 dark:bg-surface-600" />
                                  <span className="min-w-0 flex-1 truncate">{c.name} <span className="text-xs text-surface-400">({c.code})</span></span>
                                  <button onClick={() => setEditingCourse({ course: c })} className="shrink-0 text-xs font-medium text-surface-400 hover:text-brand-600">{t('Edit')}</button>
                                </li>
                              ))}
                            </ul>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
      {editingProgram && <ProgramModal program={editingProgram.program} academicYearId={academicYearId} onClose={() => setEditingProgram(null)} onSaved={async () => { setEditingProgram(null); await reload(); }} />}
      {editingModule && <ModuleModal module={editingModule.module} programs={programs ?? []} academicYearId={academicYearId} defaultProgramId={editingModule.programId} onClose={() => setEditingModule(null)} onSaved={async () => { setEditingModule(null); await reload(); }} />}
      {editingCourse && <CourseModal course={editingCourse.course} academicYearId={academicYearId} defaultProgramId={editingCourse.programId} defaultModuleId={editingCourse.moduleId} onClose={() => setEditingCourse(null)} onSaved={async () => { setEditingCourse(null); await reload(); }} />}
    </div>
  );
}

/* ======================== 2. Modules & Matières ======================== */

function ModulesMatieresTab() {
  const { t } = useI18n();
  const [courses, setCourses] = useState<Course[] | null>(null);
  const [programs, setPrograms] = useState<Program[]>([]);
  const [modules, setModules] = useState<Module[]>([]);
  const [programId, setProgramId] = useState('');
  const [moduleId, setModuleId] = useState('');
  const [fiche, setFiche] = useState<Course | null>(null);

  async function reload() {
    const [c, p, m] = await Promise.all([apiListCourses(), apiListPrograms(), apiListModules()]);
    setCourses(c);
    setPrograms(p);
    setModules(m);
  }
  useEffect(() => { reload(); }, []);

  const filtered = (courses ?? []).filter((c) => (!programId || c.program_id === programId) && (!moduleId || c.module_id === moduleId));

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-2">
        <select className="field w-auto" value={programId} onChange={(e) => { setProgramId(e.target.value); setModuleId(''); }}>
          <option value="">{t('All programs')}</option>
          {programs.map((p) => (<option key={p.id} value={p.id}>{p.name}</option>))}
        </select>
        <select className="field w-auto" value={moduleId} onChange={(e) => setModuleId(e.target.value)}>
          <option value="">{t('All modules')}</option>
          {modules.filter((m) => !programId || m.programId === programId).map((m) => (<option key={m.id} value={m.id}>{m.name}</option>))}
        </select>
      </div>
      <div className="card overflow-hidden p-0">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-surface-200 text-left text-surface-500 dark:border-surface-800">
                <th className="px-4 py-3 font-medium">{t('Course')}</th>
                <th className="px-4 py-3 font-medium">{t('Module')}</th>
                <th className="px-4 py-3 font-medium">{t('Teacher')}</th>
                <th className="px-4 py-3 font-medium">{t('Hours')}</th>
                <th className="px-4 py-3 font-medium">{t('Régime')}</th>
                <th className="px-4 py-3 font-medium text-right">{t('Actions')}</th>
              </tr>
            </thead>
            <tbody>
              {courses === null ? (
                <tr><td colSpan={6} className="px-4 py-8 text-center text-surface-400"><Loader2 size={18} className="mx-auto animate-spin" /></td></tr>
              ) : filtered.length === 0 ? (
                <tr><td colSpan={6} className="px-4 py-8 text-center text-surface-400">{t('No courses found.')}</td></tr>
              ) : filtered.map((c) => (
                <tr key={c.id} className="border-b border-surface-100 last:border-0 dark:border-surface-800/60">
                  <td className="px-4 py-3 font-medium">{c.name} <span className="text-xs text-surface-400">({c.code})</span></td>
                  <td className="px-4 py-3 text-surface-600 dark:text-surface-300">{c.module_name ?? '—'}</td>
                  <td className="px-4 py-3 text-surface-600 dark:text-surface-300">{c.teacher_name ?? '—'}</td>
                  <td className="px-4 py-3 text-surface-600 dark:text-surface-300">{c.heures_cours ?? c.hours_per_week ?? '—'}h</td>
                  <td className="px-4 py-3 text-surface-600 dark:text-surface-300">{c.regime ?? '—'}</td>
                  <td className="px-4 py-3 text-right">
                    <button onClick={() => setFiche(c)} className="rounded-lg px-2.5 py-1.5 text-xs font-medium text-brand-700 hover:bg-brand-50 dark:text-brand-300 dark:hover:bg-brand-500/10">{t('Fiche matière')}</button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
      {fiche && <FicheMatiereModal course={fiche} onClose={() => setFiche(null)} onSaved={async () => { setFiche(null); await reload(); }} />}
    </div>
  );
}

function FicheMatiereModal({ course, onClose, onSaved }: { course: Course; onClose: () => void; onSaved: () => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const [form, setForm] = useState({
    semester: course.semester ?? '', level: course.level ?? '',
    heuresCours: course.heures_cours != null ? String(course.heures_cours) : '',
    heuresTp: course.heures_tp != null ? String(course.heures_tp) : '',
    heuresProjet: course.heures_projet != null ? String(course.heures_projet) : '',
    heuresTravailPersonnel: course.heures_travail_personnel != null ? String(course.heures_travail_personnel) : '',
    regime: course.regime ?? '',
    objectives: course.objectives ?? '', learningOutcomes: course.learning_outcomes ?? '',
    teachingMethods: course.teaching_methods ?? '', bibliography: course.bibliography ?? '',
  });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = <K extends keyof typeof form>(k: K, v: (typeof form)[K]) => setForm((f) => ({ ...f, [k]: v }));

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      await apiUpdateCourse(course.id, {
        semester: form.semester || undefined, level: form.level || undefined,
        heuresCours: form.heuresCours ? Number(form.heuresCours) : undefined,
        heuresTp: form.heuresTp ? Number(form.heuresTp) : undefined,
        heuresProjet: form.heuresProjet ? Number(form.heuresProjet) : undefined,
        heuresTravailPersonnel: form.heuresTravailPersonnel ? Number(form.heuresTravailPersonnel) : undefined,
        regime: form.regime || undefined,
        objectives: form.objectives || undefined, learningOutcomes: form.learningOutcomes || undefined,
        teachingMethods: form.teachingMethods || undefined, bibliography: form.bibliography || undefined,
      });
      toast(t('Saved'), 'success');
      onSaved();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSaving(false);
    }
  }

  async function onGeneratePdf() {
    try {
      await apiOpenDocumentPdf('course-sheet', { courseId: course.id });
    } catch (err) {
      toast((err as Error).message, 'error');
    }
  }

  return (
    <Overlay onClose={onClose}>
      <div className="w-full max-w-2xl rounded-xl bg-white shadow-xl dark:bg-surface-900" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between border-b border-surface-200 px-5 py-3.5 dark:border-surface-800">
          <h2 className="text-lg font-semibold">{t('Fiche matière')} — {course.name}</h2>
          <button onClick={onClose} className="text-surface-400 hover:text-surface-600"><X size={18} /></button>
        </div>
        <form onSubmit={onSubmit} className="max-h-[70vh] space-y-4 overflow-y-auto p-5">
          <div className="grid gap-4 sm:grid-cols-4">
            <div><label className="mb-1 block text-xs font-medium text-surface-500">{t('Semester')}</label><input className="field w-full" value={form.semester} onChange={(e) => set('semester', e.target.value)} placeholder="S1" /></div>
            <div><label className="mb-1 block text-xs font-medium text-surface-500">{t('Level')}</label><input className="field w-full" value={form.level} onChange={(e) => set('level', e.target.value)} placeholder="L1" /></div>
            <div><label className="mb-1 block text-xs font-medium text-surface-500">{t('Régime')}</label><input className="field w-full" value={form.regime} onChange={(e) => set('regime', e.target.value)} placeholder="MX / CC / P" /></div>
            <div><label className="mb-1 block text-xs font-medium text-surface-500">{t('Cours (h)')}</label><input type="number" className="field w-full" value={form.heuresCours} onChange={(e) => set('heuresCours', e.target.value)} /></div>
            <div><label className="mb-1 block text-xs font-medium text-surface-500">{t('TP (h)')}</label><input type="number" className="field w-full" value={form.heuresTp} onChange={(e) => set('heuresTp', e.target.value)} /></div>
            <div><label className="mb-1 block text-xs font-medium text-surface-500">{t('Projet (h)')}</label><input type="number" className="field w-full" value={form.heuresProjet} onChange={(e) => set('heuresProjet', e.target.value)} /></div>
            <div className="sm:col-span-2"><label className="mb-1 block text-xs font-medium text-surface-500">{t('Travail personnel (h)')}</label><input type="number" className="field w-full" value={form.heuresTravailPersonnel} onChange={(e) => set('heuresTravailPersonnel', e.target.value)} /></div>
          </div>
          <div><label className="mb-1.5 block text-sm font-medium">{t('Objectifs')}</label><textarea className="field w-full" rows={2} value={form.objectives} onChange={(e) => set('objectives', e.target.value)} /></div>
          <div><label className="mb-1.5 block text-sm font-medium">{t('Acquis d’apprentissage')}</label><textarea className="field w-full" rows={2} value={form.learningOutcomes} onChange={(e) => set('learningOutcomes', e.target.value)} /></div>
          <div><label className="mb-1.5 block text-sm font-medium">{t('Méthodes pédagogiques')}</label><textarea className="field w-full" rows={2} value={form.teachingMethods} onChange={(e) => set('teachingMethods', e.target.value)} /></div>
          <div><label className="mb-1.5 block text-sm font-medium">{t('Bibliographie')}</label><textarea className="field w-full" rows={2} value={form.bibliography} onChange={(e) => set('bibliography', e.target.value)} /></div>
          {error && <p className="text-sm text-red-600 dark:text-red-400">{error}</p>}
          <div className="flex justify-between gap-2 pt-2">
            <button type="button" onClick={onGeneratePdf} className="rounded-lg border border-surface-200 px-4 py-2.5 text-sm font-medium text-surface-700 hover:bg-surface-50 dark:border-surface-700 dark:text-surface-300 dark:hover:bg-surface-800"><Printer size={15} className="mr-1.5 inline" /> {t('Generate PDF')}</button>
            <button type="submit" className="btn-primary" disabled={saving}>{saving ? <Loader2 size={16} className="mr-1.5 animate-spin" /> : null}{t('Save')}</button>
          </div>
        </form>
      </div>
    </Overlay>
  );
}

/* ======================== 3. Absences ======================== */

function AbsencesTab() {
  const { t } = useI18n();
  const [sub, setSub] = useState<'student' | 'teacher'>('student');
  return (
    <div className="space-y-4">
      <div className="flex gap-1 border-b border-surface-200 dark:border-surface-800">
        <button onClick={() => setSub('student')} className={'px-3 py-2 text-sm font-medium ' + (sub === 'student' ? 'border-b-2 border-brand-600 text-brand-700 dark:text-brand-300' : 'text-surface-500')}>{t('Student absences')}</button>
        <button onClick={() => setSub('teacher')} className={'px-3 py-2 text-sm font-medium ' + (sub === 'teacher' ? 'border-b-2 border-brand-600 text-brand-700 dark:text-brand-300' : 'text-surface-500')}>{t('Teacher absences')}</button>
      </div>
      {sub === 'student' ? <StudentAbsences /> : <TeacherAbsences />}
    </div>
  );
}

function StudentAbsences() {
  const { t } = useI18n();
  const toast = useToast();
  const { selected } = useAcademicYear();
  const academicYearId = selected ? String(selected.id) : undefined;
  const [classes, setClasses] = useState<ClassItem[]>([]);
  const [classId, setClassId] = useState('');
  const [sessions, setSessions] = useState<AttendanceSession[]>([]);
  const [date, setDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [reason, setReason] = useState('');
  const [marking, setMarking] = useState<AttendanceSession | null>(null);
  const [absentIds, setAbsentIds] = useState<Set<string>>(new Set());
  const [roster, setRoster] = useState<Student[]>([]);
  const [reportStudentId, setReportStudentId] = useState('');
  const [reportSessions, setReportSessions] = useState<AttendanceSession[] | null>(null);
  const [students, setStudents] = useState<Student[]>([]);

  useEffect(() => { apiListClasses(academicYearId).then(setClasses).catch(() => undefined); apiListStudents().then(setStudents).catch(() => undefined); }, [academicYearId]);
  useEffect(() => { if (classId) apiListSessions({ classId, academicYearId }).then(setSessions).catch(() => setSessions([])); }, [classId, academicYearId]);

  async function onCreateSession(e: FormEvent) {
    e.preventDefault();
    if (!classId) return;
    try {
      const session = await apiCreateSession({ classId, date, academicYearId });
      setSessions((s) => [session, ...s]);
      const r = await apiListStudents({ classId });
      setRoster(r);
      setAbsentIds(new Set());
      setMarking(session);
    } catch (err) {
      toast((err as Error).message, 'error');
    }
  }

  async function onSaveMarks() {
    if (!marking) return;
    try {
      const presentIds = roster.map((s) => String(s.id)).filter((id) => !absentIds.has(id));
      await apiMarkAttendance(marking.id, presentIds);
      toast(t('Attendance recorded'), 'success');
      setMarking(null);
      if (classId) apiListSessions({ classId, academicYearId }).then(setSessions).catch(() => undefined);
    } catch (err) {
      toast((err as Error).message, 'error');
    }
  }

  async function onLoadReport() {
    if (!reportStudentId) return;
    setReportSessions(null);
    try { setReportSessions(await apiAttendanceByStudent(reportStudentId, { academicYearId })); } catch { setReportSessions([]); }
  }

  const reportAbsenceCount = useMemo(() => (reportSessions ?? []).reduce((n, s) => n + (s.records.find((r) => r.studentId === reportStudentId)?.status === 'absent' ? 1 : 0), 0), [reportSessions, reportStudentId]);

  return (
    <div className="space-y-6">
      <div className="card">
        <p className="mb-3 text-sm font-medium">{t('Record a session')}</p>
        <form onSubmit={onCreateSession} className="flex flex-wrap items-end gap-2">
          <div>
            <label className="mb-1 block text-xs text-surface-500">{t('Class')}</label>
            <select className="field w-auto" value={classId} onChange={(e) => setClassId(e.target.value)} required>
              <option value="">{t('Select a class')}</option>
              {classes.map((c) => (<option key={c.id} value={c.id}>{c.name}</option>))}
            </select>
          </div>
          <div>
            <label className="mb-1 block text-xs text-surface-500">{t('Date')}</label>
            <input type="date" className="field w-auto" value={date} onChange={(e) => setDate(e.target.value)} required />
          </div>
          <input className="field w-48" placeholder={t('Reason (optional)')} value={reason} onChange={(e) => setReason(e.target.value)} />
          <button type="submit" className="btn-primary">{t('New session')}</button>
        </form>
        {sessions.length > 0 && (
          <ul className="mt-4 divide-y divide-surface-100 dark:divide-surface-800">
            {sessions.slice(0, 8).map((s) => (
              <li key={s.id} className="flex items-center justify-between py-2 text-sm">
                <span>{s.date} · {s.className ?? '—'}</span>
                <span className="flex items-center gap-2">
                  <span className="text-xs text-surface-400">{s.presentCount} {t('present')} / {s.absentCount} {t('absent')}</span>
                  <button onClick={async () => { setRoster(await apiListStudents({ classId: s.classId })); setAbsentIds(new Set(s.records.filter((r) => r.status === 'absent').map((r) => r.studentId))); setMarking(s); }} className="rounded-md px-2 py-0.5 text-xs font-medium text-brand-700 hover:bg-brand-50 dark:text-brand-300 dark:hover:bg-brand-500/10">{t('Mark')}</button>
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="card">
        <p className="mb-3 text-sm font-medium">{t('Per-student report')}</p>
        <div className="flex flex-wrap items-end gap-2">
          <select className="field w-64" value={reportStudentId} onChange={(e) => setReportStudentId(e.target.value)}>
            <option value="">{t('Select a student')}</option>
            {students.map((s) => (<option key={s.id} value={String(s.id)}>{s.name}</option>))}
          </select>
          <button className="btn-primary" onClick={onLoadReport} disabled={!reportStudentId}>{t('Load')}</button>
        </div>
        {reportSessions !== null && (
          <p className="mt-3 text-sm">
            <AlertTriangle size={14} className={`mr-1.5 inline ${reportAbsenceCount >= 3 ? 'text-red-500' : 'text-surface-400'}`} />
            {t('Total absences')}: <strong>{reportAbsenceCount}</strong> / {reportSessions.length} {t('sessions')}
          </p>
        )}
      </div>

      {marking && (
        <Overlay onClose={() => setMarking(null)}>
          <div className="w-full max-w-md rounded-xl bg-white p-6 shadow-xl dark:bg-surface-900" onClick={(e) => e.stopPropagation()}>
            <div className="mb-4 flex items-center justify-between">
              <h2 className="text-lg font-semibold">{t('Mark attendance')} — {marking.date}</h2>
              <button onClick={() => setMarking(null)} className="text-surface-400 hover:text-surface-600"><X size={18} /></button>
            </div>
            <ul className="max-h-72 space-y-1 overflow-y-auto">
              {roster.map((s) => (
                <li key={s.id} className="flex items-center gap-2 text-sm">
                  <input type="checkbox" className="h-4 w-4 rounded border-surface-300" checked={absentIds.has(String(s.id))} onChange={() => setAbsentIds((a) => { const n = new Set(a); const id = String(s.id); n.has(id) ? n.delete(id) : n.add(id); return n; })} />
                  {s.name} <span className="text-xs text-surface-400">{absentIds.has(String(s.id)) ? t('absent') : t('present')}</span>
                </li>
              ))}
            </ul>
            <div className="mt-4 flex justify-end gap-2">
              <button onClick={() => setMarking(null)} className="rounded-lg px-4 py-2.5 text-sm font-semibold text-surface-600 hover:bg-surface-100 dark:hover:bg-surface-800">{t('Cancel')}</button>
              <button onClick={onSaveMarks} className="btn-primary">{t('Save')}</button>
            </div>
          </div>
        </Overlay>
      )}
    </div>
  );
}

function TeacherAbsences() {
  const { t } = useI18n();
  const toast = useToast();
  const [teachers, setTeachers] = useState<Teacher[]>([]);
  const [classes, setClasses] = useState<ClassItem[]>([]);
  const [records, setRecords] = useState<TeacherAttendanceRecord[] | null>(null);
  const [form, setForm] = useState({ teacherId: '', date: new Date().toISOString().slice(0, 10), status: 'absent' as TeacherAttendanceStatus, justification: '', classId: '', replacementTeacherId: '' });

  async function reload() {
    try { setRecords(await apiListTeacherAttendance()); } catch { setRecords([]); }
  }
  useEffect(() => { apiListTeachers().then(setTeachers).catch(() => undefined); apiListClasses().then(setClasses).catch(() => undefined); reload(); }, []);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (!form.teacherId) return;
    try {
      await apiMarkTeacherAttendance({
        teacherId: form.teacherId, date: form.date, status: form.status,
        justification: form.justification || undefined, classId: form.classId || undefined, replacementTeacherId: form.replacementTeacherId || undefined,
      });
      toast(t('Recorded'), 'success');
      setForm((f) => ({ ...f, justification: '' }));
      await reload();
    } catch (err) {
      toast((err as Error).message, 'error');
    }
  }

  return (
    <div className="space-y-6">
      <form onSubmit={onSubmit} className="card grid gap-3 sm:grid-cols-3">
        <select className="field" value={form.teacherId} onChange={(e) => setForm((f) => ({ ...f, teacherId: e.target.value }))} required>
          <option value="">{t('Teacher')}</option>
          {teachers.map((t2) => (<option key={t2.id} value={t2.id}>{t2.name}</option>))}
        </select>
        <input type="date" className="field" value={form.date} onChange={(e) => setForm((f) => ({ ...f, date: e.target.value }))} required />
        <select className="field" value={form.status} onChange={(e) => setForm((f) => ({ ...f, status: e.target.value as TeacherAttendanceStatus }))}>
          <option value="present">{t('Present')}</option>
          <option value="absent">{t('Absent')}</option>
          <option value="late">{t('Late')}</option>
          <option value="justified">{t('Justified')}</option>
        </select>
        <select className="field" value={form.classId} onChange={(e) => setForm((f) => ({ ...f, classId: e.target.value }))}>
          <option value="">{t('Affected class (optional)')}</option>
          {classes.map((c) => (<option key={c.id} value={c.id}>{c.name}</option>))}
        </select>
        <select className="field" value={form.replacementTeacherId} onChange={(e) => setForm((f) => ({ ...f, replacementTeacherId: e.target.value }))}>
          <option value="">{t('Replacement teacher (optional)')}</option>
          {teachers.filter((t2) => t2.id !== form.teacherId).map((t2) => (<option key={t2.id} value={t2.id}>{t2.name}</option>))}
        </select>
        <input className="field" placeholder={t('Reason (optional)')} value={form.justification} onChange={(e) => setForm((f) => ({ ...f, justification: e.target.value }))} />
        <button type="submit" className="btn-primary sm:col-span-3 justify-center">{t('Record')}</button>
      </form>

      <div className="card overflow-hidden p-0">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-surface-200 text-left text-surface-500 dark:border-surface-800">
                <th className="px-4 py-3 font-medium">{t('Teacher')}</th>
                <th className="px-4 py-3 font-medium">{t('Date')}</th>
                <th className="px-4 py-3 font-medium">{t('Status')}</th>
                <th className="px-4 py-3 font-medium">{t('Class')}</th>
                <th className="px-4 py-3 font-medium">{t('Replacement')}</th>
              </tr>
            </thead>
            <tbody>
              {records === null ? (
                <tr><td colSpan={5} className="px-4 py-8 text-center text-surface-400"><Loader2 size={18} className="mx-auto animate-spin" /></td></tr>
              ) : records.length === 0 ? (
                <tr><td colSpan={5} className="px-4 py-8 text-center text-surface-400">{t('No records yet.')}</td></tr>
              ) : records.slice(0, 20).map((r) => (
                <tr key={r.id} className="border-b border-surface-100 last:border-0 dark:border-surface-800/60">
                  <td className="px-4 py-3 font-medium">{r.teacherName ?? r.teacherId}</td>
                  <td className="px-4 py-3 text-surface-600 dark:text-surface-300">{r.date}</td>
                  <td className="px-4 py-3 capitalize text-surface-600 dark:text-surface-300">{r.status}</td>
                  <td className="px-4 py-3 text-surface-600 dark:text-surface-300">{r.className ?? '—'}</td>
                  <td className="px-4 py-3 text-surface-600 dark:text-surface-300">{r.replacementTeacherName ?? '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

/* ======================== 4. Affectation ======================== */

function AffectationTab() {
  const { t } = useI18n();
  const [sub, setSub] = useState<'students' | 'teachers'>('students');
  return (
    <div className="space-y-4">
      <div className="flex gap-1 border-b border-surface-200 dark:border-surface-800">
        <button onClick={() => setSub('students')} className={'px-3 py-2 text-sm font-medium ' + (sub === 'students' ? 'border-b-2 border-brand-600 text-brand-700 dark:text-brand-300' : 'text-surface-500')}>{t('Students → Classes')}</button>
        <button onClick={() => setSub('teachers')} className={'px-3 py-2 text-sm font-medium ' + (sub === 'teachers' ? 'border-b-2 border-brand-600 text-brand-700 dark:text-brand-300' : 'text-surface-500')}>{t('Teachers → Modules')}</button>
      </div>
      {sub === 'students' ? <StudentAssignment /> : <TeacherAssignment />}
    </div>
  );
}

function StudentAssignment() {
  const { t } = useI18n();
  const toast = useToast();
  const [classes, setClasses] = useState<ClassItem[]>([]);
  const [sourceClassId, setSourceClassId] = useState('');
  const [targetClassId, setTargetClassId] = useState('');
  const [students, setStudents] = useState<Student[]>([]);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ succeeded: number; failed: number } | null>(null);

  useEffect(() => { apiListClasses().then(setClasses).catch(() => undefined); }, []);
  useEffect(() => { apiListStudents({ classId: sourceClassId || undefined }).then(setStudents).catch(() => setStudents([])); }, [sourceClassId]);

  function toggle(id: string) { setSelected((s) => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n; }); }

  async function onAssign() {
    if (!targetClassId || selected.size === 0) return;
    setBusy(true);
    setResult(null);
    try {
      const res = await apiAssignStudentsBatch({ studentIds: [...selected], classId: targetClassId });
      setResult({ succeeded: res.succeeded, failed: res.failed });
      toast(t('Assigned {n} student(s)').replace('{n}', String(res.succeeded)), 'success');
      setSelected(new Set());
    } catch (err) {
      toast((err as Error).message, 'error');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-4">
      <div className="card grid gap-4 sm:grid-cols-2">
        <div>
          <label className="mb-1.5 block text-sm font-medium">{t('From class')} <span className="text-surface-400">({t('optional filter')})</span></label>
          <select className="field w-full" value={sourceClassId} onChange={(e) => setSourceClassId(e.target.value)}>
            <option value="">{t('All students')}</option>
            {classes.map((c) => (<option key={c.id} value={c.id}>{c.name}</option>))}
          </select>
        </div>
        <div>
          <label className="mb-1.5 block text-sm font-medium">{t('Assign to class')}</label>
          <select className="field w-full" value={targetClassId} onChange={(e) => setTargetClassId(e.target.value)}>
            <option value="">{t('Select a class')}</option>
            {classes.map((c) => (<option key={c.id} value={c.id}>{c.name}</option>))}
          </select>
        </div>
      </div>
      {result && <p className="rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-300">{t('Done')}: {result.succeeded} {t('succeeded')}{result.failed > 0 ? `, ${result.failed} ${t('failed')}` : ''}.</p>}
      <div className="card overflow-hidden p-0">
        <div className="flex items-center justify-between border-b border-surface-200 px-4 py-2.5 dark:border-surface-800">
          <span className="text-sm font-medium">{selected.size} / {students.length} {t('selected')}</span>
          <button className="btn-primary py-1.5 text-xs" onClick={onAssign} disabled={busy || selected.size === 0 || !targetClassId}>{busy ? <Loader2 size={14} className="mr-1.5 animate-spin" /> : null}{t('Assign selected')}</button>
        </div>
        <div className="max-h-80 overflow-y-auto">
          {students.map((s) => (
            <label key={s.id} className="flex items-center gap-2 border-b border-surface-100 px-4 py-2 text-sm last:border-0 dark:border-surface-800/60">
              <input type="checkbox" className="h-4 w-4 rounded border-surface-300" checked={selected.has(String(s.id))} onChange={() => toggle(String(s.id))} />
              {s.name} <span className="text-xs text-surface-400">{s.email}</span>
            </label>
          ))}
        </div>
      </div>
    </div>
  );
}

function TeacherAssignment() {
  const { t } = useI18n();
  const toast = useToast();
  const [teachers, setTeachers] = useState<Teacher[]>([]);
  const [classes, setClasses] = useState<ClassItem[]>([]);
  const [courses, setCourses] = useState<Course[]>([]);
  const [teacherId, setTeacherId] = useState('');
  const [kind, setKind] = useState<'class' | 'course'>('course');
  const [targetId, setTargetId] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => { apiListTeachers().then(setTeachers).catch(() => undefined); apiListClasses().then(setClasses).catch(() => undefined); apiListCourses().then(setCourses).catch(() => undefined); }, []);

  async function onAssign() {
    if (!teacherId || !targetId) return;
    setSaving(true);
    try {
      if (kind === 'class') await apiUpdateClass(targetId, { teacherId });
      else await apiUpdateCourse(targetId, { teacherId });
      toast(t('Assigned'), 'success');
      const [c, k] = await Promise.all([apiListClasses(), apiListCourses()]);
      setClasses(c);
      setCourses(k);
    } catch (err) {
      toast((err as Error).message, 'error');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="card space-y-4">
      <div className="grid gap-4 sm:grid-cols-3">
        <select className="field" value={teacherId} onChange={(e) => setTeacherId(e.target.value)}>
          <option value="">{t('Teacher')}</option>
          {teachers.map((tch) => (<option key={tch.id} value={tch.id}>{tch.name}</option>))}
        </select>
        <select className="field" value={kind} onChange={(e) => { setKind(e.target.value as 'class' | 'course'); setTargetId(''); }}>
          <option value="course">{t('Module / Course')}</option>
          <option value="class">{t('Class')}</option>
        </select>
        <select className="field" value={targetId} onChange={(e) => setTargetId(e.target.value)}>
          <option value="">{t('Select')}</option>
          {(kind === 'class' ? classes : courses).map((x) => (<option key={x.id} value={x.id}>{x.name}</option>))}
        </select>
      </div>
      <button className="btn-primary" onClick={onAssign} disabled={!teacherId || !targetId || saving}>{saving ? <Loader2 size={16} className="mr-1.5 animate-spin" /> : null}{t('Assign')}</button>
      <div className="border-t border-surface-100 pt-4 dark:border-surface-800">
        <p className="mb-2 text-xs font-medium uppercase tracking-wide text-surface-400">{t('Current course assignments')}</p>
        <ul className="space-y-1 text-sm">
          {courses.filter((c) => c.teacher_id).slice(0, 10).map((c) => (
            <li key={c.id} className="flex justify-between"><span>{c.name}</span><span className="text-surface-500">{c.teacher_name}</span></li>
          ))}
        </ul>
      </div>
    </div>
  );
}

/* ======================== 5. Planning des cours ======================== */

function PlanningTab() {
  const { t } = useI18n();
  const navigate = useNavigate();
  const { selected } = useAcademicYear();
  const academicYearId = selected ? String(selected.id) : undefined;
  const [classes, setClasses] = useState<ClassItem[]>([]);
  const [teachers, setTeachers] = useState<Teacher[]>([]);
  const [classId, setClassId] = useState('');
  const [slots, setSlots] = useState<TimetableSlot[] | null>(null);
  const [conflictForm, setConflictForm] = useState({ teacherId: '', dayOfWeek: '1', startTime: '08:00', endTime: '09:30' });
  const [conflictResult, setConflictResult] = useState<ConflictCheck | null>(null);
  const [checking, setChecking] = useState(false);

  useEffect(() => { apiListClasses(academicYearId).then(setClasses).catch(() => undefined); apiListTeachers().then(setTeachers).catch(() => undefined); }, [academicYearId]);
  useEffect(() => { if (classId) apiListTimetable({ classId, academicYearId }).then((g) => setSlots(g.slots)).catch(() => setSlots([])); else setSlots(null); }, [classId, academicYearId]);

  async function onCheck() {
    setChecking(true);
    setConflictResult(null);
    try {
      setConflictResult(await apiCheckConflicts({
        teacherId: conflictForm.teacherId || undefined,
        classId: classId || undefined,
        dayOfWeek: Number(conflictForm.dayOfWeek),
        startTime: conflictForm.startTime,
        endTime: conflictForm.endTime,
      }));
    } finally {
      setChecking(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="card">
        <div className="mb-3 flex items-center justify-between">
          <p className="text-sm font-medium">{t('Scheduled slots')}</p>
          <button onClick={() => navigate('/dashboard/timetable')} className="text-xs font-medium text-brand-600 hover:underline dark:text-brand-300">{t('Open the full Timetable builder')}</button>
        </div>
        <select className="field mb-3 w-full sm:w-64" value={classId} onChange={(e) => setClassId(e.target.value)}>
          <option value="">{t('Select a class')}</option>
          {classes.map((c) => (<option key={c.id} value={c.id}>{c.name}</option>))}
        </select>
        {slots === null ? (
          <p className="py-4 text-center text-sm text-surface-400">{t('Pick a class to see its schedule.')}</p>
        ) : slots.length === 0 ? (
          <p className="py-4 text-center text-sm text-surface-400">{t('No slots scheduled.')}</p>
        ) : (
          <ul className="divide-y divide-surface-100 dark:divide-surface-800">
            {slots.map((s) => (
              <li key={s.id} className="flex items-center justify-between py-2 text-sm">
                <span>{['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][s.dayOfWeek]} {s.startTime}–{s.endTime} · {s.courseName ?? '—'}</span>
                <span className="text-xs text-surface-400">{s.teacherName ?? '—'} · {s.roomName ?? '—'}</span>
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="card">
        <p className="mb-3 text-sm font-medium">{t('Check for conflicts')}</p>
        <div className="flex flex-wrap items-end gap-2">
          <select className="field w-auto" value={conflictForm.teacherId} onChange={(e) => setConflictForm((f) => ({ ...f, teacherId: e.target.value }))}>
            <option value="">{t('Teacher')}</option>
            {teachers.map((tch) => (<option key={tch.id} value={tch.id}>{tch.name}</option>))}
          </select>
          <select className="field w-auto" value={conflictForm.dayOfWeek} onChange={(e) => setConflictForm((f) => ({ ...f, dayOfWeek: e.target.value }))}>
            {['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map((d, i) => (<option key={d} value={i}>{d}</option>))}
          </select>
          <input type="time" className="field w-auto" value={conflictForm.startTime} onChange={(e) => setConflictForm((f) => ({ ...f, startTime: e.target.value }))} />
          <input type="time" className="field w-auto" value={conflictForm.endTime} onChange={(e) => setConflictForm((f) => ({ ...f, endTime: e.target.value }))} />
          <button className="btn-primary" onClick={onCheck} disabled={checking}>{checking ? <Loader2 size={16} className="mr-1.5 animate-spin" /> : null}{t('Check')}</button>
        </div>
        {conflictResult && (
          conflictResult.hasConflict ? (
            <div className="mt-3 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-300">
              <AlertTriangle size={14} className="mr-1.5 inline" /> {conflictResult.conflicts.length} {t('conflict(s) found')}:
              <ul className="mt-1 list-inside list-disc">
                {conflictResult.conflicts.map((c) => (<li key={c.id}>{c.className} · {c.courseName} · {c.teacherName}</li>))}
              </ul>
            </div>
          ) : (
            <p className="mt-3 rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-300"><CheckCircle2 size={14} className="mr-1.5 inline" /> {t('No conflicts.')}</p>
          )
        )}
      </div>
    </div>
  );
}

/* ======================== 6. Calendrier universitaire ======================== */

function CalendarTab() {
  const { t } = useI18n();
  const navigate = useNavigate();
  const [events, setEvents] = useState<CalendarEvent[] | null>(null);

  useEffect(() => {
    const today = new Date();
    const to = new Date(today); to.setDate(to.getDate() + 90);
    apiListCalendarEvents({ from: today.toISOString().slice(0, 10), to: to.toISOString().slice(0, 10) }).then(setEvents).catch(() => setEvents([]));
  }, []);

  const TYPE_TONE: Record<string, string> = {
    holiday: 'bg-red-100 text-red-700 dark:bg-red-500/15 dark:text-red-300',
    exam: 'bg-violet-100 text-violet-700 dark:bg-violet-500/15 dark:text-violet-300',
    break: 'bg-amber-100 text-amber-700 dark:bg-amber-500/15 dark:text-amber-300',
    event: 'bg-sky-100 text-sky-700 dark:bg-sky-500/15 dark:text-sky-300',
  };

  return (
    <div className="card">
      <div className="mb-3 flex items-center justify-between">
        <p className="text-sm font-medium">{t('Upcoming (next 90 days)')}</p>
        <button onClick={() => navigate('/dashboard/calendar')} className="text-xs font-medium text-brand-600 hover:underline dark:text-brand-300">{t('Open the full Calendar')}</button>
      </div>
      {events === null ? (
        <div className="flex justify-center py-8"><Loader2 size={18} className="animate-spin text-surface-400" /></div>
      ) : events.length === 0 ? (
        <p className="py-8 text-center text-sm text-surface-400">{t('Nothing upcoming.')}</p>
      ) : (
        <ul className="divide-y divide-surface-100 dark:divide-surface-800">
          {events.map((e) => (
            <li key={e.id} className="flex items-center justify-between py-2.5 text-sm">
              <span>{new Date(e.date).toLocaleDateString()} {e.startTime ? `· ${e.startTime}` : ''} — {e.title}</span>
              <span className={`rounded-md px-2 py-0.5 text-xs font-medium ${TYPE_TONE[e.type] ?? TYPE_TONE.event}`}>{e.type}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/* ======================== 7. Examens/DS ======================== */

function ExamsTab() {
  const { t } = useI18n();
  const toast = useToast();
  const { selected } = useAcademicYear();
  const academicYearId = selected ? String(selected.id) : undefined;
  const [exams, setExams] = useState<Exam[] | null>(null);
  const [classes, setClasses] = useState<ClassItem[]>([]);
  const [creating, setCreating] = useState(false);
  const [planning, setPlanning] = useState(false);
  const [form, setForm] = useState({ classId: '', name: '', date: '', startTime: '09:00', endTime: '10:30', room: '' });

  async function reload() {
    try { setExams(await apiListExams({}, academicYearId)); } catch { setExams([]); }
  }
  useEffect(() => { apiListClasses(academicYearId).then(setClasses).catch(() => undefined); reload(); }, [academicYearId]); // eslint-disable-line react-hooks/exhaustive-deps

  async function onCreate(e: FormEvent) {
    e.preventDefault();
    try {
      await apiCreateExam({ classId: form.classId, name: form.name, date: form.date, startTime: form.startTime, endTime: form.endTime, room: form.room || undefined, academicYearId });
      toast(t('Exam created'), 'success');
      setCreating(false);
      setForm({ classId: '', name: '', date: '', startTime: '09:00', endTime: '10:30', room: '' });
      await reload();
    } catch (err) {
      toast((err as Error).message, 'error');
    }
  }

  async function onDelete(id: string) {
    try { await apiDeleteExam(id); await reload(); } catch (err) { toast((err as Error).message, 'error'); }
  }

  return (
    <div className="space-y-4">
      <div className="flex justify-end gap-2">
        <button className="rounded-lg border border-surface-200 px-4 py-2.5 text-sm font-medium text-surface-700 hover:bg-surface-50 dark:border-surface-700 dark:text-surface-300 dark:hover:bg-surface-800" onClick={() => setPlanning(true)}>{t('Batch generate')}</button>
        <button className="btn-primary" onClick={() => setCreating((v) => !v)}><Plus size={16} className="mr-1.5" /> {t('New exam')}</button>
      </div>
      {creating && (
        <form onSubmit={onCreate} className="card grid gap-3 sm:grid-cols-3">
          <select className="field" value={form.classId} onChange={(e) => setForm((f) => ({ ...f, classId: e.target.value }))} required>
            <option value="">{t('Class')}</option>
            {classes.map((c) => (<option key={c.id} value={c.id}>{c.name}</option>))}
          </select>
          <input className="field" placeholder={t('Name')} value={form.name} onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))} required />
          <input type="date" className="field" value={form.date} onChange={(e) => setForm((f) => ({ ...f, date: e.target.value }))} required />
          <input type="time" className="field" value={form.startTime} onChange={(e) => setForm((f) => ({ ...f, startTime: e.target.value }))} required />
          <input type="time" className="field" value={form.endTime} onChange={(e) => setForm((f) => ({ ...f, endTime: e.target.value }))} required />
          <input className="field" placeholder={t('Room (optional)')} value={form.room} onChange={(e) => setForm((f) => ({ ...f, room: e.target.value }))} />
          <button type="submit" className="btn-primary sm:col-span-3 justify-center">{t('Create')}</button>
        </form>
      )}
      <div className="card overflow-hidden p-0">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-surface-200 text-left text-surface-500 dark:border-surface-800">
                <th className="px-4 py-3 font-medium">{t('Exam')}</th>
                <th className="px-4 py-3 font-medium">{t('Class')}</th>
                <th className="px-4 py-3 font-medium">{t('Date')}</th>
                <th className="px-4 py-3 font-medium">{t('Time')}</th>
                <th className="px-4 py-3 font-medium">{t('Room')}</th>
                <th className="px-4 py-3 font-medium text-right">{t('Actions')}</th>
              </tr>
            </thead>
            <tbody>
              {exams === null ? (
                <tr><td colSpan={6} className="px-4 py-8 text-center text-surface-400"><Loader2 size={18} className="mx-auto animate-spin" /></td></tr>
              ) : exams.length === 0 ? (
                <tr><td colSpan={6} className="px-4 py-8 text-center text-surface-400">{t('No exams yet.')}</td></tr>
              ) : exams.slice(0, 30).map((ex) => (
                <tr key={ex.id} className="border-b border-surface-100 last:border-0 dark:border-surface-800/60">
                  <td className="px-4 py-3 font-medium">{ex.name}</td>
                  <td className="px-4 py-3 text-surface-600 dark:text-surface-300">{ex.className ?? '—'}</td>
                  <td className="px-4 py-3 text-surface-600 dark:text-surface-300">{ex.date}</td>
                  <td className="px-4 py-3 text-surface-600 dark:text-surface-300">{ex.startTime}–{ex.endTime}</td>
                  <td className="px-4 py-3 text-surface-600 dark:text-surface-300">{ex.room ?? ex.roomName ?? '—'}</td>
                  <td className="px-4 py-3 text-right"><button onClick={() => onDelete(ex.id)} className="rounded-lg p-1.5 text-red-500 hover:bg-red-50 dark:hover:bg-red-500/10"><Trash2 size={15} /></button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
      {planning && <BatchExamModal classes={classes} academicYearId={academicYearId} onClose={() => setPlanning(false)} onSaved={async () => { setPlanning(false); await reload(); }} />}
    </div>
  );
}

function BatchExamModal({ classes, academicYearId, onClose, onSaved }: { classes: ClassItem[]; academicYearId?: string; onClose: () => void; onSaved: () => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const [selectedClasses, setSelectedClasses] = useState<Set<string>>(new Set());
  const [shared, setShared] = useState({ name: '', date: '', startTime: '09:00', endTime: '10:30', room: '' });
  const [saving, setSaving] = useState(false);
  const [result, setResult] = useState<{ succeeded: number; failed: number; results: Array<{ index: number; ok: boolean; error?: string }> } | null>(null);

  function toggle(id: string) { setSelectedClasses((s) => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n; }); }

  async function onSubmit() {
    if (selectedClasses.size === 0 || !shared.name || !shared.date) return;
    setSaving(true);
    try {
      const items = [...selectedClasses].map((classId) => ({
        classId, name: shared.name, date: shared.date, startTime: shared.startTime, endTime: shared.endTime,
        room: shared.room || undefined, academicYearId,
      }));
      const res = await apiPlanExams(items);
      setResult(res);
      if (res.succeeded > 0) toast(t('Planned {n} exam(s)').replace('{n}', String(res.succeeded)), 'success');
    } catch (err) {
      toast((err as Error).message, 'error');
    } finally {
      setSaving(false);
    }
  }

  return (
    <Overlay onClose={onClose}>
      <div className="w-full max-w-lg rounded-xl bg-white p-6 shadow-xl dark:bg-surface-900" onClick={(e) => e.stopPropagation()}>
        <div className="mb-4 flex items-center justify-between">
          <h2 className="text-lg font-semibold">{t('Batch generate exams')}</h2>
          <button onClick={onClose} className="text-surface-400 hover:text-surface-600"><X size={18} /></button>
        </div>
        {result ? (
          <div className="space-y-3">
            <p className="text-sm">{t('Done')}: {result.succeeded} {t('succeeded')}{result.failed > 0 ? `, ${result.failed} ${t('failed')}` : ''}.</p>
            {result.results.filter((r) => !r.ok).length > 0 && (
              <ul className="max-h-32 space-y-1 overflow-y-auto text-xs text-red-600 dark:text-red-400">
                {result.results.filter((r) => !r.ok).map((r) => (<li key={r.index}>#{r.index + 1}: {r.error}</li>))}
              </ul>
            )}
            <button onClick={onSaved} className="btn-primary w-full justify-center">{t('Done')}</button>
          </div>
        ) : (
          <div className="space-y-4">
            <p className="text-xs text-surface-400">{t('Same name/date/time/room applied to every selected class — each still runs the normal overlap check.')}</p>
            <div className="grid gap-3 sm:grid-cols-2">
              <input className="field" placeholder={t('Exam name')} value={shared.name} onChange={(e) => setShared((f) => ({ ...f, name: e.target.value }))} />
              <input type="date" className="field" value={shared.date} onChange={(e) => setShared((f) => ({ ...f, date: e.target.value }))} />
              <input type="time" className="field" value={shared.startTime} onChange={(e) => setShared((f) => ({ ...f, startTime: e.target.value }))} />
              <input type="time" className="field" value={shared.endTime} onChange={(e) => setShared((f) => ({ ...f, endTime: e.target.value }))} />
              <input className="field sm:col-span-2" placeholder={t('Room (optional)')} value={shared.room} onChange={(e) => setShared((f) => ({ ...f, room: e.target.value }))} />
            </div>
            <div className="max-h-40 overflow-y-auto rounded-lg border border-surface-200 dark:border-surface-700">
              {classes.map((c) => (
                <label key={c.id} className="flex items-center gap-2 border-b border-surface-100 px-3 py-2 text-sm last:border-0 dark:border-surface-800">
                  <input type="checkbox" className="h-4 w-4 rounded border-surface-300" checked={selectedClasses.has(c.id)} onChange={() => toggle(c.id)} /> {c.name}
                </label>
              ))}
            </div>
            <button onClick={onSubmit} className="btn-primary w-full justify-center" disabled={saving || selectedClasses.size === 0 || !shared.name || !shared.date}>
              {saving ? <Loader2 size={16} className="mr-1.5 animate-spin" /> : <Send size={16} className="mr-1.5" />} {t('Generate')} ({selectedClasses.size})
            </button>
          </div>
        )}
      </div>
    </Overlay>
  );
}

/* ======================== 8. Réclamations ======================== */

function ComplaintsTab() {
  const { t } = useI18n();
  const [status, setStatus] = useState<ComplaintStatus | ''>('open');
  const [complaints, setComplaints] = useState<Complaint[] | null>(null);
  const [responding, setResponding] = useState<Complaint | null>(null);

  async function reload() {
    try { setComplaints(await apiListComplaints({ status: status || undefined })); } catch { setComplaints([]); }
  }
  useEffect(() => { reload(); }, [status]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className="space-y-4">
      <select className="field w-auto" value={status} onChange={(e) => setStatus(e.target.value as ComplaintStatus | '')}>
        <option value="">{t('All statuses')}</option>
        <option value="open">{t('Open')}</option>
        <option value="in_progress">{t('In progress')}</option>
        <option value="resolved">{t('Resolved')}</option>
      </select>
      <div className="card overflow-hidden p-0">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-surface-200 text-left text-surface-500 dark:border-surface-800">
                <th className="px-4 py-3 font-medium">{t('Student')}</th>
                <th className="px-4 py-3 font-medium">{t('Type')}</th>
                <th className="px-4 py-3 font-medium">{t('Subject')}</th>
                <th className="px-4 py-3 font-medium">{t('Status')}</th>
                <th className="px-4 py-3 font-medium text-right">{t('Actions')}</th>
              </tr>
            </thead>
            <tbody>
              {complaints === null ? (
                <tr><td colSpan={5} className="px-4 py-8 text-center text-surface-400"><Loader2 size={18} className="mx-auto animate-spin" /></td></tr>
              ) : complaints.length === 0 ? (
                <tr><td colSpan={5} className="px-4 py-8 text-center text-surface-400">{t('No complaints.')}</td></tr>
              ) : complaints.map((c) => (
                <tr key={c.id} className="border-b border-surface-100 last:border-0 dark:border-surface-800/60">
                  <td className="px-4 py-3 font-medium">{c.studentName ?? c.studentId}</td>
                  <td className="px-4 py-3 capitalize text-surface-600 dark:text-surface-300">{c.type}</td>
                  <td className="max-w-xs truncate px-4 py-3 text-surface-600 dark:text-surface-300">{c.subject}</td>
                  <td className="px-4 py-3"><span className="rounded-md bg-surface-100 px-2 py-0.5 text-xs font-medium capitalize dark:bg-surface-800">{c.status.replace('_', ' ')}</span></td>
                  <td className="px-4 py-3 text-right"><button onClick={() => setResponding(c)} className="rounded-lg px-2.5 py-1.5 text-xs font-medium text-brand-700 hover:bg-brand-50 dark:text-brand-300 dark:hover:bg-brand-500/10">{t('Respond')}</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
      {responding && <RespondComplaintModal complaint={responding} onClose={() => setResponding(null)} onSaved={async () => { setResponding(null); await reload(); }} />}
    </div>
  );
}

function RespondComplaintModal({ complaint, onClose, onSaved }: { complaint: Complaint; onClose: () => void; onSaved: () => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const [response, setResponse] = useState(complaint.response ?? '');
  const [status, setStatus] = useState<ComplaintStatus>(complaint.status === 'open' ? 'in_progress' : complaint.status);
  const [saving, setSaving] = useState(false);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    try {
      await apiUpdateComplaint(complaint.id, { status, response: response || undefined });
      toast(t('Saved'), 'success');
      onSaved();
    } catch (err) {
      toast((err as Error).message, 'error');
    } finally {
      setSaving(false);
    }
  }

  return (
    <Overlay onClose={onClose}>
      <form onSubmit={onSubmit} className="w-full max-w-lg space-y-4 rounded-xl bg-white p-6 shadow-xl dark:bg-surface-900" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-semibold">{complaint.subject}</h2>
          <button type="button" onClick={onClose} className="text-surface-400 hover:text-surface-600"><X size={18} /></button>
        </div>
        <p className="rounded-lg bg-surface-50 p-3 text-sm text-surface-600 dark:bg-surface-800/50 dark:text-surface-300">{complaint.message}</p>
        <div>
          <label className="mb-1.5 block text-sm font-medium">{t('Status')}</label>
          <select className="field w-full" value={status} onChange={(e) => setStatus(e.target.value as ComplaintStatus)}>
            <option value="open">{t('Open')}</option>
            <option value="in_progress">{t('In progress')}</option>
            <option value="resolved">{t('Resolved')}</option>
          </select>
        </div>
        <div>
          <label className="mb-1.5 block text-sm font-medium">{t('Response')}</label>
          <textarea className="field w-full" rows={4} value={response} onChange={(e) => setResponse(e.target.value)} />
        </div>
        <div className="flex justify-end gap-2 pt-2">
          <button type="button" onClick={onClose} className="rounded-lg px-4 py-2.5 text-sm font-semibold text-surface-600 hover:bg-surface-100 dark:hover:bg-surface-800">{t('Cancel')}</button>
          <button type="submit" className="btn-primary" disabled={saving}>{saving ? <Loader2 size={16} className="mr-1.5 animate-spin" /> : null}{t('Save')}</button>
        </div>
      </form>
    </Overlay>
  );
}

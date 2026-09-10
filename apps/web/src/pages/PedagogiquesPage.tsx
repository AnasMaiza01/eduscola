import { useEffect, useMemo, useState, FormEvent } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  BookMarked, CalendarCheck, Users2, CalendarClock, CalendarRange, FileSpreadsheet, MessageSquareWarning,
  X, Loader2, CheckCircle2, Printer, AlertTriangle,
  Search, Pencil, Trash2, ChevronDown, ChevronRight,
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
  apiListComplaints, apiUpdateComplaint, Complaint, ComplaintStatus,
  apiOpenDocumentPdf, courseTeacherNames,
  apiListAllCourseTeachers, CourseTeacherAssignment, apiAssignCourseTeacher, apiRemoveCourseTeacher,
} from '../api';
import { StaffExams } from './ExamsPage';
import { useModuleLabel } from '../hooks/useModuleLabel';
import { useI18n } from '../i18n';
import { StudentAvatar } from '../components/StudentAvatar';
import { useStudentPhotos } from '../hooks/useStudentPhotos';
import { useToast } from '../toast';
import { useAcademicYear } from '../academic-year';
import { useSubscription } from '../subscription';
import { Overlay, Modal, ConfirmModal } from '../components/ui/Modal';
import { EntityPicker } from '../components/EntityPicker';
import { PageTabs } from '../components/ui/Tabs';
import { CourseFilesTab } from '../components/CourseFilesTab';
import { semesterLabel, semesterKey } from '../utils/studyYear';

type Tab = 'modules' | 'absences' | 'affectation' | 'planning' | 'calendar' | 'exams' | 'complaints';

// "Structure académique" (Program → Modules → Courses, with a level-filtered
// accordion) was removed outright — not redesigned — at the user's explicit
// direction (feedback #418, and a later direct instruction confirming
// "remove completely... not redesign it"). It duplicated /dashboard/academics
// (AcademicsPage.tsx: the SAME Program → Semesters → Units → Modules →
// Courses hierarchy, same ProgramModal/ModuleModal/CourseModal, full CRUD),
// which is unaffected and remains the place to manage the curriculum
// structure. "Modules & Matières" (course-level detail: teacher, hours,
// régime, fiche matière) is a DIFFERENT surface with no equivalent elsewhere
// on this page, so it stays and is now the default tab.
const TABS: Array<{ key: Tab; label: string; icon: React.ReactNode }> = [
  { key: 'modules', label: 'Modules & Matières', icon: <BookMarked size={16} /> },
  { key: 'absences', label: 'Absences', icon: <CalendarCheck size={16} /> },
  { key: 'affectation', label: 'Affectation', icon: <Users2 size={16} /> },
  { key: 'planning', label: 'Planning des cours', icon: <CalendarClock size={16} /> },
  { key: 'calendar', label: 'Calendrier universitaire', icon: <CalendarRange size={16} /> },
  { key: 'exams', label: 'Examens/DS', icon: <FileSpreadsheet size={16} /> },
  { key: 'complaints', label: 'Réclamations', icon: <MessageSquareWarning size={16} /> },
];


export function PedagogiquesPage() {
  const { t } = useI18n();
  const [searchParams, setSearchParams] = useSearchParams();
  const requestedTab = searchParams.get('tab') as Tab | null;
  const [tab, setTabState] = useState<Tab>(requestedTab && TABS.some((tb) => tb.key === requestedTab) ? requestedTab : 'modules');

  // ?tab=exams — deep link from the old standalone /dashboard/exams page,
  // redirected here for Admin (see ExamsRoute in App.tsx).
  function setTab(next: Tab) {
    setTabState(next);
    setSearchParams(next === 'modules' ? {} : { tab: next }, { replace: true });
  }
  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">{t('Pédagogiques')}</h1>
        <p className="mt-1 text-surface-500">{t('Curriculum structure, absences, assignments, planning and exams — in one place.')}</p>
      </div>
      {/*
        Eight tabs used to wrap onto two ragged rows on anything narrower than
        ~1400px (feedback #413 on this exact view: "messy tab navigation") and
        then became a scrollable row. They are now the shared left rail, which
        removes the problem outright on desktop and keeps the scrollable row on
        phones — see components/ui/Tabs.tsx.
      */}
      <PageTabs
        label="Pédagogiques"
        value={tab}
        onChange={setTab}
        tabs={TABS.map((tb) => ({ key: tb.key, label: t(tb.label), icon: tb.icon }))}
      >
        {tab === 'modules' && <ModulesMatieresTab />}
        {tab === 'absences' && <AbsencesTab />}
        {tab === 'affectation' && <AffectationTab />}
        {tab === 'planning' && <PlanningTab />}
        {tab === 'calendar' && <CalendarTab />}
        {tab === 'exams' && <ExamsTabContent />}
        {tab === 'complaints' && <ComplaintsTab />}
      </PageTabs>
    </div>
  );
}

/* ======================== 1. Modules & Matières ======================== */

/** Rows per page of the "matières sans module" list — matches StudentsPage. */
const COURSE_PAGE_SIZE = 25;

/*
 * The study plan read the way a teacher reads it: filière → semestre → module
 * → the matières taught under it (user request, 2026-09-10: "I should see the
 * subjects of every module"). It used to be a flat card grid of matières with
 * a "module" dropdown that, on iteam_university, could never match anything —
 * no matière carried a module_id until the intranet import. Modules and
 * matières are both year-scoped; filières are not (same rule as AcademicsPage).
 * Matières that belong to no module are not hidden: they sit in a collapsed,
 * paginated group at the bottom, because 840 of them exist on 2024/2025 and a
 * flat list of that size is what feedback #422 was about.
 */
function ModulesMatieresTab() {
  const { t, lang } = useI18n();
  const navigate = useNavigate();
  const { academicYearId } = useAcademicYear();
  const [courses, setCourses] = useState<Course[] | null>(null);
  const [programs, setPrograms] = useState<Program[]>([]);
  const [modules, setModules] = useState<Module[]>([]);
  const [programId, setProgramId] = useState('');
  const [search, setSearch] = useState('');
  const [fiche, setFiche] = useState<Course | null>(null);
  // Modules default CLOSED (a filière has up to 60); a search opens its hits.
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [orphansOpen, setOrphansOpen] = useState(false);
  const [orphanPage, setOrphanPage] = useState(1);

  async function reload() {
    const [c, p, m] = await Promise.all([apiListCourses({ academicYearId }), apiListPrograms(), apiListModules({ academicYearId })]);
    setCourses(c);
    setPrograms(p);
    setModules(m);
  }
  useEffect(() => { reload(); }, [academicYearId]); // eslint-disable-line react-hooks/exhaustive-deps

  const q = search.trim().toLowerCase();
  const hit = (s: string | null | undefined) => q !== '' && !!s && s.toLowerCase().includes(q);

  const byModule = useMemo(() => {
    const map = new Map<string, Course[]>();
    for (const c of courses ?? []) {
      if (!c.module_id) continue;
      map.set(c.module_id, [...(map.get(c.module_id) ?? []), c]);
    }
    return map;
  }, [courses]);

  const orphans = useMemo(
    () => (courses ?? []).filter((c) => !c.module_id && (!programId || c.program_id === programId) && (!q || hit(c.name) || hit(c.code))),
    [courses, programId, q], // eslint-disable-line react-hooks/exhaustive-deps
  );

  /** filière → semester → modules (sorted by code); a module survives the search if it or one of its matières matches. */
  const groups = useMemo(() => {
    const kept = modules.filter(
      (m) => (!programId || m.programId === programId)
        && (!q || hit(m.name) || hit(m.code) || (byModule.get(m.id) ?? []).some((c) => hit(c.name) || hit(c.code))),
    );
    const byProgram = new Map<string, Module[]>();
    for (const m of kept) byProgram.set(m.programId, [...(byProgram.get(m.programId) ?? []), m]);
    return [...byProgram.entries()]
      .map(([pid, list]) => {
        // (année d'études, semestre 1|2) — feedback #381: never "Semestre 5".
        const bySemester = new Map<string, { studyYear: number; semester: number; modules: Module[] }>();
        for (const m of list) {
          const key = semesterKey(m.studyYear, m.semester);
          const entry = bySemester.get(key) ?? { studyYear: m.studyYear, semester: m.semester, modules: [] };
          entry.modules.push(m);
          bySemester.set(key, entry);
        }
        return {
          programId: pid,
          programName: list[0].programName ?? programs.find((p) => p.id === pid)?.name ?? pid,
          semesters: [...bySemester.values()]
            .sort((a, b) => a.studyYear - b.studyYear || a.semester - b.semester)
            .map((e) => ({ ...e, modules: e.modules.sort((a, b) => a.code.localeCompare(b.code)) })),
        };
      })
      .sort((a, b) => a.programName.localeCompare(b.programName));
  }, [modules, programId, q, byModule, programs]); // eslint-disable-line react-hooks/exhaustive-deps

  const moduleCount = groups.reduce((n, g) => n + g.semesters.reduce((k, s) => k + s.modules.length, 0), 0);
  const linkedCount = groups.reduce((n, g) => n + g.semesters.reduce((k, s) => k + s.modules.reduce((j, m) => j + (byModule.get(m.id)?.length ?? 0), 0), 0), 0);
  const isOpen = (id: string) => q !== '' || expanded.has(id);
  const toggleModule = (id: string) => setExpanded((prev) => { const next = new Set(prev); if (next.has(id)) next.delete(id); else next.add(id); return next; });

  const orphanPages = Math.max(1, Math.ceil(orphans.length / COURSE_PAGE_SIZE));
  const safeOrphanPage = Math.min(orphanPage, orphanPages);
  const orphanItems = orphans.slice((safeOrphanPage - 1) * COURSE_PAGE_SIZE, safeOrphanPage * COURSE_PAGE_SIZE);

  const onFilterChange = (apply: () => void) => { apply(); setOrphanPage(1); };

  /** One matière line inside a module (or in the orphan list). */
  const matiereRow = (c: Course) => {
    const hours = c.heures_cours ?? c.hours_per_week;
    return (
      <li key={c.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-2.5 text-sm">
        <div className="min-w-0 flex-1">
          <p className="truncate font-medium">{c.name}</p>
          <p className="truncate font-mono text-xs text-surface-400">{c.code}</p>
        </div>
        <span className="min-w-0 max-w-[16rem] truncate text-surface-600 dark:text-surface-300">
          {courseTeacherNames(c) || <span className="text-surface-400">{t('Unassigned')}</span>}
        </span>
        <span className="w-16 text-right text-xs text-surface-500">{hours != null ? `${hours}h` : ''}</span>
        <span className="w-10 text-right text-xs text-surface-500">{c.regime ?? ''}</span>
        <button type="button" onClick={() => setFiche(c)} className="text-xs font-medium text-brand-700 hover:underline dark:text-brand-300">
          {t('Fiche matière')} →
        </button>
      </li>
    );
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-[16rem] flex-1">
          <Search size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-surface-400" />
          <input
            className="field w-full pl-9 pr-9"
            placeholder={t('Search modules or matières…')}
            value={search}
            onChange={(e) => onFilterChange(() => setSearch(e.target.value))}
          />
          {search && (
            <button
              type="button"
              onClick={() => onFilterChange(() => setSearch(''))}
              className="absolute right-2 top-1/2 grid h-6 w-6 -translate-y-1/2 place-items-center rounded text-surface-400 hover:text-surface-700 dark:hover:text-surface-200"
              title={t('Clear')}
              aria-label={t('Clear')}
            >
              <X size={14} />
            </button>
          )}
        </div>
        <select className="field w-auto max-w-[20rem]" value={programId} onChange={(e) => onFilterChange(() => setProgramId(e.target.value))}>
          <option value="">{t('All programs')}</option>
          {programs.map((p) => (<option key={p.id} value={p.id}>{p.name}</option>))}
        </select>
      </div>

      {courses === null ? (
        <div className="card grid place-items-center py-16 text-surface-400"><Loader2 size={20} className="animate-spin" /></div>
      ) : moduleCount === 0 && orphans.length === 0 ? (
        <div className="card flex flex-col items-center gap-2 py-16 text-center">
          <BookMarked size={26} className="text-surface-400" />
          <p className="text-sm text-surface-500">{q ? t('No modules match your search.') : t('No modules for this filière this year.')}</p>
          {!q && (
            <button type="button" onClick={() => navigate('/dashboard/academics')} className="btn-secondary mt-1 py-1.5 text-sm">
              {t('Manage in Academics')}
            </button>
          )}
        </div>
      ) : (
        <>
          <p className="text-sm text-surface-500">
            {moduleCount} {t(moduleCount === 1 ? 'module' : 'modules')} · {linkedCount} {t(linkedCount === 1 ? 'matière' : 'matières')}
            {orphans.length > 0 && ` · ${orphans.length} ${t('without a module')}`}
          </p>

          {groups.map((g) => (
            <section key={g.programId} className="space-y-3">
              {!programId && <h3 className="text-sm font-semibold text-surface-700 dark:text-surface-200">{g.programName}</h3>}
              {g.semesters.map((s) => (
                <div key={semesterKey(s.studyYear, s.semester)} className="card overflow-hidden p-0">
                  <header className="flex items-center justify-between bg-surface-50 px-4 py-2 text-xs font-semibold uppercase tracking-wide text-surface-500 dark:bg-surface-800/60">
                    <span>{semesterLabel(s.studyYear, s.semester, lang)}</span>
                    <span>{s.modules.length} {t(s.modules.length === 1 ? 'module' : 'modules')} · {s.modules.reduce((n, m) => n + (m.credits ?? 0), 0)} ECTS</span>
                  </header>
                  <ul className="divide-y divide-surface-100 dark:divide-surface-800">
                    {s.modules.map((m) => {
                      const list = byModule.get(m.id) ?? [];
                      const shown = q ? list.filter((c) => hit(c.name) || hit(c.code) || hit(m.name) || hit(m.code)) : list;
                      const open = isOpen(m.id);
                      return (
                        <li key={m.id}>
                          <button
                            type="button"
                            onClick={() => toggleModule(m.id)}
                            className="flex w-full items-center gap-3 px-4 py-2.5 text-left hover:bg-surface-50 dark:hover:bg-surface-800/40"
                          >
                            {open ? <ChevronDown size={15} className="shrink-0 text-surface-400" /> : <ChevronRight size={15} className="shrink-0 text-surface-400" />}
                            <span className="w-28 shrink-0 truncate font-mono text-xs text-surface-500">{m.code}</span>
                            <span className="min-w-0 flex-1">
                              <span className="block truncate font-medium">{m.name}</span>
                              {m.unit && <span className="block truncate text-xs text-surface-400">{m.unit}</span>}
                            </span>
                            <span className="hidden text-xs text-surface-500 sm:block">{m.credits ?? 0} ECTS</span>
                            <span
                              className={
                                list.length > 0
                                  ? 'rounded-full bg-brand-50 px-2 py-0.5 text-xs font-medium text-brand-700 dark:bg-brand-500/10 dark:text-brand-300'
                                  : 'rounded-full bg-surface-100 px-2 py-0.5 text-xs text-surface-500 dark:bg-surface-800'
                              }
                            >
                              {list.length} {t(list.length === 1 ? 'matière' : 'matières')}
                            </span>
                          </button>
                          {open && (
                            shown.length === 0 ? (
                              <p className="px-11 pb-3 text-sm text-surface-400">{t('No matière is attached to this module yet.')}</p>
                            ) : (
                              <ul className="divide-y divide-surface-100 border-t border-surface-100 bg-surface-50/40 pl-7 dark:divide-surface-800 dark:border-surface-800 dark:bg-surface-900/30">
                                {shown.map(matiereRow)}
                              </ul>
                            )
                          )}
                        </li>
                      );
                    })}
                  </ul>
                </div>
              ))}
            </section>
          ))}

          {orphans.length > 0 && (
            <div className="card overflow-hidden p-0">
              <button
                type="button"
                onClick={() => setOrphansOpen((v) => !v)}
                className="flex w-full items-center gap-3 px-4 py-3 text-left text-sm font-medium hover:bg-surface-50 dark:hover:bg-surface-800/40"
              >
                {orphansOpen ? <ChevronDown size={15} className="text-surface-400" /> : <ChevronRight size={15} className="text-surface-400" />}
                {t('Matières without a module')}
                <span className="rounded-full bg-surface-100 px-2 py-0.5 text-xs text-surface-500 dark:bg-surface-800">{orphans.length}</span>
              </button>
              {orphansOpen && (
                <>
                  <ul className="divide-y divide-surface-100 border-t border-surface-100 dark:divide-surface-800 dark:border-surface-800">
                    {orphanItems.map(matiereRow)}
                  </ul>
                  {orphanPages > 1 && (
                    <div className="flex items-center justify-between gap-3 border-t border-surface-100 px-4 py-2 text-sm dark:border-surface-800">
                      <span className="text-surface-500">{t('Page')} {safeOrphanPage} {t('of')} {orphanPages}</span>
                      <div className="flex items-center gap-2">
                        <button className="rounded-lg border border-surface-200 px-3 py-1.5 disabled:opacity-40 dark:border-surface-700" onClick={() => setOrphanPage((p) => Math.max(1, p - 1))} disabled={safeOrphanPage <= 1}>
                          {t('Previous')}
                        </button>
                        <button className="rounded-lg border border-surface-200 px-3 py-1.5 disabled:opacity-40 dark:border-surface-700" onClick={() => setOrphanPage((p) => Math.min(orphanPages, p + 1))} disabled={safeOrphanPage >= orphanPages}>
                          {t('Next')}
                        </button>
                      </div>
                    </div>
                  )}
                </>
              )}
            </div>
          )}
        </>
      )}
      {fiche && <FicheMatiereModal course={fiche} modules={modules} onClose={() => setFiche(null)} onSaved={async () => { setFiche(null); await reload(); }} />}
    </div>
  );
}

function FicheMatiereModal({ course, modules, onClose, onSaved }: { course: Course; modules: Module[]; onClose: () => void; onSaved: () => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const { hasFeature } = useSubscription();
  // Every teacher assigned to this course (Phase 39: 0..N) can already reach
  // it via /dashboard/courses/:id → Fichiers — this just surfaces the same
  // materials here, where the subject's fiche is being reviewed, instead of
  // requiring a trip to the separate Courses page to check whether the
  // teacher(s) of this subject have put anything up for their classes.
  const showFiles = hasFeature('course-materials');
  // The course's module (UE), managed in Académique (AcademicsPage), already
  // carries crédits/coefficient/régime/heures Cours/TP for the whole unit —
  // dev-editor request: a matière should not need those retyped here when
  // they're already known one level up. Used only to DEFAULT an empty course
  // field, never to override a value the fiche already has: plenty of courses
  // (imports, tenants with no UE structure) legitimately set these per-course
  // with no module at all. Heures Projet has no module-level counterpart (only
  // the course table carries it), so it stays course-only.
  const module = course.module_id ? modules.find((m) => String(m.id) === String(course.module_id)) ?? null : null;
  const [form, setForm] = useState({
    semester: course.semester ?? '', level: course.level ?? '',
    // ECTS + coefficient (feedback #369). Both were settable only from the
    // course create/edit dialog, yet the PDF this very sheet generates PRINTS
    // them — so the fiche offered a "Générer le PDF" button for a document
    // whose Crédits line it gave you no way to fill in.
    credits: course.credits != null ? String(course.credits) : (module?.credits != null ? String(module.credits) : ''),
    coefficient: course.coefficient != null ? String(course.coefficient) : (module?.coefficient != null ? String(module.coefficient) : ''),
    heuresCours: course.heures_cours != null ? String(course.heures_cours) : (module?.heuresCours != null ? String(module.heuresCours) : ''),
    heuresTp: course.heures_tp != null ? String(course.heures_tp) : (module?.heuresTp != null ? String(module.heuresTp) : ''),
    heuresProjet: course.heures_projet != null ? String(course.heures_projet) : '',
    heuresTravailPersonnel: course.heures_travail_personnel != null ? String(course.heures_travail_personnel) : '',
    regime: course.regime ?? module?.regime ?? '',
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
        credits: form.credits ? Number(form.credits) : undefined,
        coefficient: form.coefficient ? Number(form.coefficient) : undefined,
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
    <Modal
      onClose={onClose}
      onSubmit={onSubmit}
      title={`${t('Fiche matière')} — ${course.name}`}
      /*
        EVERY field on this sheet is optional — all of them are `.optional()` in
        UpdateCourseSchema and none carries `required`. Tagging all fourteen
        "(optional)" would wrap the labels of a four-column grid and, once it is
        on everything, the marker stops telling the reader anything. Said once
        here instead; the mixed forms (CourseModal, ModuleModal, the slot form)
        mark their optional fields individually, which is where it informs.
      */
      description={t('All fields are optional.')}
      size="lg"
      footer={
        <div className="flex w-full items-center justify-between gap-2">
          <button type="button" onClick={onGeneratePdf} className="rounded-lg border border-surface-200 px-4 py-2.5 text-sm font-medium text-surface-700 hover:bg-surface-50 dark:border-surface-700 dark:text-surface-300 dark:hover:bg-surface-800"><Printer size={15} className="mr-1.5 inline" /> {t('Generate PDF')}</button>
          <button type="submit" className="btn-primary" disabled={saving}>{saving ? <Loader2 size={16} className="mr-1.5 animate-spin" /> : null}{t('Save')}</button>
        </div>
      }
    >
      <div className="space-y-4">
        {module && (
          <p className="text-xs text-surface-500">
            {t('Crédits, Coefficient, Régime, Cours (h) and TP (h) are pre-filled from the module')} « {module.name} » — {t('edit any of them to override just this matière.')}
          </p>
        )}
        <div className="grid gap-4 sm:grid-cols-4">
          <div><label className="mb-1 block text-xs font-medium text-surface-500">{t('Semester')}</label><input className="field w-full" value={form.semester} onChange={(e) => set('semester', e.target.value)} placeholder="S1" /></div>
          <div><label className="mb-1 block text-xs font-medium text-surface-500">{t('Level')}</label><input className="field w-full" value={form.level} onChange={(e) => set('level', e.target.value)} placeholder="L1" /></div>
          <div><label className="mb-1 block text-xs font-medium text-surface-500">{t('Crédits')}</label><input type="number" min="0" step="0.5" className="field w-full" value={form.credits} onChange={(e) => set('credits', e.target.value)} /></div>
          <div><label className="mb-1 block text-xs font-medium text-surface-500">{t('Coefficient')}</label><input type="number" min="0" step="0.5" className="field w-full" value={form.coefficient} onChange={(e) => set('coefficient', e.target.value)} /></div>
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
        {showFiles && <CourseFilesTab courseId={String(course.id)} />}
      </div>
    </Modal>
  );
}

/* ======================== 2. Absences ======================== */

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
  const { academicYearId } = useAcademicYear();
  const [classes, setClasses] = useState<ClassItem[]>([]);
  const [classId, setClassId] = useState('');
  const [sessions, setSessions] = useState<AttendanceSession[]>([]);
  const [date, setDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [reason, setReason] = useState('');
  const [marking, setMarking] = useState<AttendanceSession | null>(null);
  const [absentIds, setAbsentIds] = useState<Set<string>>(new Set());
  const [roster, setRoster] = useState<Student[]>([]);
  // Faces for the roster being marked — a class-sized, bounded set.
  const rosterPhotos = useStudentPhotos(roster.map((s) => String(s.id)));
  const [reportStudentId, setReportStudentId] = useState('');
  const [reportSessions, setReportSessions] = useState<AttendanceSession[] | null>(null);
  const [students, setStudents] = useState<Student[]>([]);

  useEffect(() => { apiListClasses(academicYearId).then(setClasses).catch(() => undefined); apiListStudents({ academicYearId }).then(setStudents).catch(() => undefined); }, [academicYearId]);
  useEffect(() => { if (classId) apiListSessions({ classId, academicYearId }).then(setSessions).catch(() => setSessions([])); }, [classId, academicYearId]);

  async function onCreateSession(e: FormEvent) {
    e.preventDefault();
    if (!classId) return;
    try {
      const session = await apiCreateSession({ classId, date, academicYearId });
      setSessions((s) => [session, ...s]);
      const r = await apiListStudents({ classId, academicYearId });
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
                  <button onClick={async () => { setRoster(await apiListStudents({ classId: s.classId, academicYearId })); setAbsentIds(new Set(s.records.filter((r) => r.status === 'absent').map((r) => r.studentId))); setMarking(s); }} className="rounded-md px-2 py-0.5 text-xs font-medium text-brand-700 hover:bg-brand-50 dark:text-brand-300 dark:hover:bg-brand-500/10">{t('Mark')}</button>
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
                <li key={s.id} className="flex items-center gap-2 py-0.5 text-sm">
                  <input type="checkbox" className="h-4 w-4 rounded border-surface-300" checked={absentIds.has(String(s.id))} onChange={() => setAbsentIds((a) => { const n = new Set(a); const id = String(s.id); n.has(id) ? n.delete(id) : n.add(id); return n; })} />
                  <StudentAvatar name={s.name} photo={rosterPhotos[String(s.id)]} size="sm" />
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
  const { academicYearId } = useAcademicYear();
  const toast = useToast();
  const [teachers, setTeachers] = useState<Teacher[]>([]);
  const [classes, setClasses] = useState<ClassItem[]>([]);
  const [records, setRecords] = useState<TeacherAttendanceRecord[] | null>(null);
  const [form, setForm] = useState({ teacherId: '', date: new Date().toISOString().slice(0, 10), status: 'absent' as TeacherAttendanceStatus, justification: '', classId: '', replacementTeacherId: '' });

  async function reload() {
    try { setRecords(await apiListTeacherAttendance()); } catch { setRecords([]); }
  }
  // Teachers are not per-year (no year column, by design); classes are.
  useEffect(() => { apiListTeachers().then(setTeachers).catch(() => undefined); apiListClasses(academicYearId).then(setClasses).catch(() => undefined); reload(); }, [academicYearId]);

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

/* ======================== 3. Affectation ======================== */

function AffectationTab() {
  const { t } = useI18n();
  const [sub, setSub] = useState<'students' | 'teachers'>('students');
  return (
    <div className="space-y-4">
      <div className="flex gap-1 border-b border-surface-200 dark:border-surface-800">
        <button onClick={() => setSub('students')} className={'px-3 py-2 text-sm font-medium ' + (sub === 'students' ? 'border-b-2 border-brand-600 text-brand-700 dark:text-brand-300' : 'text-surface-500')}>{t('Students → Classes')}</button>
        <button onClick={() => setSub('teachers')} className={'px-3 py-2 text-sm font-medium ' + (sub === 'teachers' ? 'border-b-2 border-brand-600 text-brand-700 dark:text-brand-300' : 'text-surface-500')}>{t('Teachers → Courses')}</button>
      </div>
      {sub === 'students' ? <StudentAssignment /> : <TeacherAssignment />}
    </div>
  );
}

function StudentAssignment() {
  const { t } = useI18n();
  const toast = useToast();
  const { academicYearId } = useAcademicYear();
  const [classes, setClasses] = useState<ClassItem[]>([]);
  const [sourceClassId, setSourceClassId] = useState('');
  const [targetClassId, setTargetClassId] = useState('');
  const [students, setStudents] = useState<Student[]>([]);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ succeeded: number; failed: number } | null>(null);

  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);

  // Both lists follow the header year (feedback #370): under 2025/2026 this
  // picker offered all 2 043 students the school has ever had, 889 of whom
  // are 2024/2025 enrolments. The bulk-assign therefore also only ever
  // targets classes of the year being looked at.
  useEffect(() => { apiListClasses(academicYearId).then(setClasses).catch(() => undefined); }, [academicYearId]);
  useEffect(() => { apiListStudents({ classId: sourceClassId || undefined, academicYearId }).then(setStudents).catch(() => setStudents([])); }, [sourceClassId, academicYearId]);

  function toggle(id: string) { setSelected((s) => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n; }); }

  /*
   * Paginate the picker (feedback #427: "I want to apply pagination here").
   * This list is every student in the school — 2048 on iteam_university — and
   * all of them were rendered into one 320px-tall scroll box, so choosing
   * anyone meant dragging through a couple of thousand rows inside a window
   * eight rows high.
   *
   * Two things this must not break, both because the list is a MULTI-SELECT
   * feeding a bulk assign:
   *  - `selected` holds ids, not indices, so a selection SURVIVES paging and
   *    searching. Assigning after picking people on three different pages
   *    sends all of them.
   *  - the counter therefore stays "<selected> / <all matching>", not
   *    "/ this page" — the number a user needs before pressing Assign is how
   *    many they have picked in total, including the ones now off-screen.
   * A "clear" control is offered whenever anything is selected, since those
   * off-page picks are otherwise invisible and impossible to undo.
   *
   * PAGE_SIZE is 12 rather than the 25 used by the course/student tables:
   * this is a picker sitting inside a card next to other controls, so a page
   * short enough to render WITHOUT a nested scrollbar is worth more than
   * matching the other lists — nesting a scroll region inside a paginated
   * list is exactly the fiddliness being reported.
   */
  const searchNorm = search.trim().toLowerCase();
  const matching = students.filter(
    (s) => !searchNorm || (s.name ?? '').toLowerCase().includes(searchNorm) || (s.email ?? '').toLowerCase().includes(searchNorm),
  );
  const PICKER_PAGE_SIZE = 12;
  const totalPages = Math.max(1, Math.ceil(matching.length / PICKER_PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const pageStudents = matching.slice((safePage - 1) * PICKER_PAGE_SIZE, safePage * PICKER_PAGE_SIZE);
  const rangeStart = matching.length === 0 ? 0 : (safePage - 1) * PICKER_PAGE_SIZE + 1;
  const rangeEnd = Math.min(safePage * PICKER_PAGE_SIZE, matching.length);
  // Narrowing the list invalidates the current page — go back to the first.
  useEffect(() => { setPage(1); }, [sourceClassId, searchNorm, academicYearId]);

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
          {/*
            The empty option prompts for a CLASS, not "All students" (feedback
            #437). Every other option in this list is a class name, so a
            student-noun as the first one was a category error — and in French
            "De la classe → Tous les élèves" does not even agree with its own
            label. It still means "no filter"; the label says so.
          */}
          <select className="field w-full" value={sourceClassId} onChange={(e) => setSourceClassId(e.target.value)}>
            <option value="">{t('Select a class')}</option>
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
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-surface-200 px-4 py-2.5 dark:border-surface-800">
          <span className="text-sm font-medium">
            {selected.size} / {matching.length} {t('selected')}
            {selected.size > 0 && (
              <button
                type="button"
                onClick={() => setSelected(new Set())}
                className="ml-2 text-xs font-medium text-brand-700 hover:underline dark:text-brand-300"
              >
                {t('Clear')}
              </button>
            )}
          </span>
          <button className="btn-primary py-1.5 text-xs" onClick={onAssign} disabled={busy || selected.size === 0 || !targetClassId}>{busy ? <Loader2 size={14} className="mr-1.5 animate-spin" /> : null}{t('Assign selected')}</button>
        </div>

        <div className="border-b border-surface-200 px-4 py-2.5 dark:border-surface-800">
          <div className="relative">
            <Search size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-surface-400" />
            <input
              className="field w-full pl-9 pr-9"
              placeholder={t('Search students by name or email…')}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
            {search && (
              <button
                type="button"
                onClick={() => setSearch('')}
                className="absolute right-2 top-1/2 grid h-6 w-6 -translate-y-1/2 place-items-center rounded text-surface-400 hover:text-surface-700 dark:hover:text-surface-200"
                title={t('Clear')}
                aria-label={t('Clear')}
              >
                <X size={14} />
              </button>
            )}
          </div>
        </div>

        {pageStudents.length === 0 ? (
          <p className="px-4 py-8 text-center text-sm text-surface-400">{t('No students found.')}</p>
        ) : pageStudents.map((s) => (
          <label key={s.id} className="flex cursor-pointer items-center gap-2 border-b border-surface-100 px-4 py-2 text-sm last:border-0 hover:bg-surface-50 dark:border-surface-800/60 dark:hover:bg-surface-800/40">
            <input type="checkbox" className="h-4 w-4 rounded border-surface-300" checked={selected.has(String(s.id))} onChange={() => toggle(String(s.id))} />
            <span className="min-w-0 truncate">{s.name} <span className="text-xs text-surface-400">{s.email}</span></span>
          </label>
        ))}

        {matching.length > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-surface-200 px-4 py-2.5 text-sm dark:border-surface-800">
            <span className="text-surface-500">
              {rangeStart}–{rangeEnd} {t('of')} {matching.length}
              {searchNorm && ` (${t('filtered from')} ${students.length})`}
            </span>
            <div className="flex items-center gap-2">
              <button
                className="rounded-lg border border-surface-200 px-3 py-1.5 disabled:opacity-40 dark:border-surface-700"
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                disabled={safePage <= 1}
              >
                {t('Previous')}
              </button>
              <span className="text-surface-500">{t('Page')} {safePage} {t('of')} {totalPages}</span>
              <button
                className="rounded-lg border border-surface-200 px-3 py-1.5 disabled:opacity-40 dark:border-surface-700"
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                disabled={safePage >= totalPages}
              >
                {t('Next')}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

function TeacherAssignment() {
  const { t } = useI18n();
  const toast = useToast();
  const { academicYearId } = useAcademicYear();
  const [teachers, setTeachers] = useState<Teacher[]>([]);
  const [classes, setClasses] = useState<ClassItem[]>([]);
  const [courses, setCourses] = useState<Course[]>([]);
  const [teacherId, setTeacherId] = useState('');
  const [kind, setKind] = useState<'class' | 'course'>('course');
  /*
   * Whether a teacher can be assigned to a CLASS at all in this tenant
   * (feedback #430).
   *
   * `apiListClasses` falls back to COHORTS when classes__class is empty — which
   * it is for iteam_university: 0 classes, 104 cohorts. But the write path,
   * `apiUpdateClass`, only ever targets classes__class, and a cohort has no
   * teacher column at all. So on a cohort-based tenant every "assign teacher →
   * class" throws "class not found" — the control offered an action that could
   * never succeed, for all 104 groups.
   *
   * A cohort comes back with empty course_id/teacher_id (cohortToResponse in
   * plugins/classes), so a non-empty course_id is the discriminator for a real
   * class. Where there are none, the Class option is not offered and the target
   * is a matière — which is also the model the reporter described: a class has
   * several matières, each with its own professor. That relationship already
   * exists as classes__class_course_teacher, managed from the Classes page.
   */
  const canAssignToClass = classes.some((c) => String(c.course_id ?? '') !== '');
  const [targetId, setTargetId] = useState('');
  const [saving, setSaving] = useState(false);
  // Bumped after a successful assign so the affectations table below refetches.
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => { apiListTeachers().then(setTeachers).catch(() => undefined); apiListClasses(academicYearId).then(setClasses).catch(() => undefined); apiListCourses({ academicYearId }).then(setCourses).catch(() => undefined); }, [academicYearId]);

  // Re-read everything the tab shows. Both the Assign control and the row
  // actions below go through here, so the table can never disagree with the
  // pickers about what is currently assigned.
  async function refreshAll() {
    const [c, k] = await Promise.all([apiListClasses(academicYearId), apiListCourses({ academicYearId })]);
    setClasses(c);
    setCourses(k);
    setReloadKey((n) => n + 1);
  }

  async function onAssign() {
    if (!teacherId || !targetId) return;
    setSaving(true);
    try {
      if (canAssignToClass && kind === 'class') await apiUpdateClass(targetId, { teacherId });
      else {
        // A course has a SET of teachers: ADD this one, never replace the rest.
        const target = courses.find((c) => String(c.id) === String(targetId));
        const already = (target?.teachers ?? []).map((x) => x.id);
        await apiUpdateCourse(targetId, { teacherIds: [...already, teacherId] });
      }
      toast(t('Assigned'), 'success');
      await refreshAll();
    } catch (err) {
      toast((err as Error).message, 'error');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="card space-y-4">
      {/*
        With no real classes there is exactly one thing a teacher can be assigned
        to, so the kind selector is not rendered at all rather than shown with a
        single option (feedback #431: "I still can select class in this tab").
        The grid narrows to two columns so the row does not keep an empty slot.
      */}
      <div className={'grid gap-4 ' + (canAssignToClass ? 'sm:grid-cols-3' : 'sm:grid-cols-2')}>
        <select className="field" value={teacherId} onChange={(e) => setTeacherId(e.target.value)}>
          <option value="">{t('Teacher')}</option>
          {teachers.map((tch) => (<option key={tch.id} value={tch.id}>{tch.name}</option>))}
        </select>
        {canAssignToClass && (
          <select className="field" value={kind} onChange={(e) => { setKind(e.target.value as 'class' | 'course'); setTargetId(''); }}>
            <option value="course">{t('Course')}</option>
            <option value="class">{t('Class')}</option>
          </select>
        )}
        <select className="field" value={targetId} onChange={(e) => setTargetId(e.target.value)}>
          <option value="">{t('Select')}</option>
          {(canAssignToClass && kind === 'class' ? classes : courses).map((x) => (<option key={x.id} value={x.id}>{x.name}</option>))}
        </select>
      </div>
      <button className="btn-primary" onClick={onAssign} disabled={!teacherId || !targetId || saving}>{saving ? <Loader2 size={16} className="mr-1.5 animate-spin" /> : null}{t('Assign')}</button>
      <CurrentAffectations courses={courses} classes={classes} teachers={teachers} reloadKey={reloadKey} onChanged={refreshAll} />
    </div>
  );
}

/**
 * Every affectation currently in force (feedback #433, "I want to see all the
 * current affectations").
 *
 * What was there before was a bare <ul> of `courses` carrying a teacher,
 * hard-capped at `.slice(0, 10)` with no count, no search and no empty state.
 * On iteam_university it rendered NOTHING AT ALL and said nothing about why:
 * that list reads `courses__course_teacher`, which is empty in that tenant
 * (0 of 842 courses carry a teacher), while the school's 112 real affectations
 * live in `classes__class_course_teacher` — the class+matière+professeur triple
 * written from the Classes page. So the one screen labelled "Affectation"
 * showed a blank space beneath the heading.
 *
 * Both sources are therefore listed, and the Class column is what tells them
 * apart: a class-level row names the class it applies to, a course-level one
 * says "All classes" because that is exactly what it means — the default
 * teacher for the matière, which is what the Assign control above writes.
 * Showing only one of the two would misreport the school's state either way.
 *
 * Each row is also EDITABLE (feedback #435, "what if I want to remove an
 * affectation ... I don't have the ability to do it"): the table listed the
 * school's 112 affectations with no way to act on any of them, while the
 * endpoints to change or drop one already existed and were reachable only from
 * other pages. No new server capability — the row just carries enough identity
 * to call the right one.
 */
type AffectationRow = {
  key: string;
  courseName: string;
  teacherName: string;
  className: string | null;
  /* The two sources need DIFFERENT writes, so the row remembers which it is. */
  kind: 'class' | 'course';
  courseId: string;
  teacherId: string;
  classId: string | null;
};

function CurrentAffectations({ courses, classes, teachers, reloadKey, onChanged }: {
  courses: Course[];
  /** The selected year's classes — the affectation table is scoped through them. */
  classes: ClassItem[];
  teachers: Teacher[];
  reloadKey: number;
  onChanged: () => Promise<void>;
}) {
  const { t } = useI18n();
  const toast = useToast();
  const { canWrite } = useSubscription();
  const [assignments, setAssignments] = useState<CourseTeacherAssignment[] | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [editing, setEditing] = useState<AffectationRow | null>(null);
  const [removing, setRemoving] = useState<AffectationRow | null>(null);
  const [busy, setBusy] = useState(false);

  /*
   * Gated per ROW KIND, not once for the table: the two writes hit different
   * modules, so a role that may edit courses but not classes would otherwise be
   * shown a button guaranteed to 403.
   */
  const canWriteCourse = canWrite('courses');
  const canWriteClass = canWrite('classes');
  const mayEdit = (r: AffectationRow) => (r.kind === 'class' ? canWriteClass : canWriteCourse);
  const anyEditable = canWriteCourse || canWriteClass;

  useEffect(() => {
    let live = true;
    setLoadError(false);
    apiListAllCourseTeachers()
      .then((a) => { if (live) setAssignments(a); })
      .catch(() => { if (live) { setAssignments([]); setLoadError(true); } });
    return () => { live = false; };
  }, [reloadKey]);

  /*
   * One row per (matière, professeur) pair, because that is the unit a reader
   * is looking for — a course taught by three teachers is three affectations,
   * not one row listing three names that the search box then can't match.
   */
  const rows = useMemo<AffectationRow[]>(() => {
    const out: AffectationRow[] = [];
    /*
     * classes__class_course_teacher has no year column: an affectation belongs
     * to a year THROUGH its class. `classes` is already the header year's list
     * (the server's own per-year rule, so nothing is re-derived here), and a
     * row whose class is not in it belongs to another year. Course-level rows
     * need no such test — `courses` is year-scoped too, so they follow it.
     */
    const inYear = new Set(classes.map((c) => String(c.id)));
    for (const a of assignments ?? []) {
      if (!inYear.has(String(a.classId))) continue;
      out.push({
        key: `cct-${a.id}`,
        courseName: a.courseName ?? a.courseId,
        teacherName: a.teacherName ?? a.teacherId,
        className: a.className ?? a.classId,
        kind: 'class',
        courseId: String(a.courseId),
        teacherId: String(a.teacherId),
        classId: String(a.classId),
      });
    }
    for (const c of courses) {
      for (const tch of c.teachers ?? []) {
        out.push({
          key: `crs-${c.id}-${tch.id}`,
          courseName: c.name,
          teacherName: tch.name ?? tch.id,
          className: null,
          kind: 'course',
          courseId: String(c.id),
          teacherId: String(tch.id),
          classId: null,
        });
      }
    }
    return out.sort((a, b) => a.courseName.localeCompare(b.courseName) || a.teacherName.localeCompare(b.teacherName));
  }, [assignments, courses, classes]);

  /* The teacher set a course currently has — course-level writes must PRESERVE
     the co-teachers, since apiUpdateCourse REPLACES the whole set. */
  const teacherIdsOf = (courseId: string) =>
    (courses.find((c) => String(c.id) === courseId)?.teachers ?? []).map((x) => String(x.id));

  async function applyChange(row: AffectationRow, newTeacherId: string) {
    if (row.kind === 'class') {
      // Upserts on (class_id, course_id), so assigning again IS the reassign.
      await apiAssignCourseTeacher(row.classId!, { courseId: row.courseId, teacherId: newTeacherId });
    } else {
      const next = teacherIdsOf(row.courseId).map((id) => (id === row.teacherId ? newTeacherId : id));
      await apiUpdateCourse(row.courseId, { teacherIds: [...new Set(next)] });
    }
  }

  async function applyRemove(row: AffectationRow) {
    if (row.kind === 'class') {
      await apiRemoveCourseTeacher(row.classId!, row.courseId);
    } else {
      await apiUpdateCourse(row.courseId, { teacherIds: teacherIdsOf(row.courseId).filter((id) => id !== row.teacherId) });
    }
  }

  async function run(fn: () => Promise<void>, okMessage: string) {
    setBusy(true);
    try {
      await fn();
      toast(okMessage, 'success');
      setEditing(null);
      setRemoving(null);
      await onChanged();
    } catch (err) {
      toast((err as Error).message, 'error');
    } finally {
      setBusy(false);
    }
  }

  const q = search.trim().toLowerCase();
  const matching = q
    ? rows.filter((r) => `${r.courseName} ${r.teacherName} ${r.className ?? ''}`.toLowerCase().includes(q))
    : rows;
  const PAGE_SIZE = 10;
  const totalPages = Math.max(1, Math.ceil(matching.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const pageRows = matching.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE);
  const rangeStart = matching.length === 0 ? 0 : (safePage - 1) * PAGE_SIZE + 1;
  const rangeEnd = Math.min(safePage * PAGE_SIZE, matching.length);
  useEffect(() => { setPage(1); }, [q]);

  return (
    <div className="border-t border-surface-100 pt-4 dark:border-surface-800">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs font-medium uppercase tracking-wide text-surface-400">
          {t('Current affectations')}
          {assignments !== null && <span className="ml-2 normal-case tracking-normal text-surface-500">({rows.length})</span>}
        </p>
        {rows.length > PAGE_SIZE && (
          <div className="relative w-full sm:w-72">
            <Search size={14} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-surface-400" />
            <input
              className="field w-full py-1.5 pl-8 pr-8 text-sm"
              placeholder={t('Search by course, teacher or class…')}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
            {search && (
              <button
                type="button"
                onClick={() => setSearch('')}
                className="absolute right-1.5 top-1/2 grid h-6 w-6 -translate-y-1/2 place-items-center rounded text-surface-400 hover:text-surface-700 dark:hover:text-surface-200"
                title={t('Clear')}
                aria-label={t('Clear')}
              >
                <X size={14} />
              </button>
            )}
          </div>
        )}
      </div>

      {assignments === null ? (
        <p className="py-6 text-center text-sm text-surface-400"><Loader2 size={14} className="mr-1.5 inline animate-spin" />{t('Loading…')}</p>
      ) : matching.length === 0 ? (
        <p className="py-6 text-center text-sm text-surface-400">
          {loadError ? t('Failed to load affectations.') : q ? t('No affectation matches that search.') : t('No affectation recorded yet.')}
        </p>
      ) : (
        <>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-surface-200 text-left text-xs uppercase tracking-wide text-surface-400 dark:border-surface-800">
                  <th className="py-1.5 pr-3 font-medium">{t('Course')}</th>
                  <th className="py-1.5 pr-3 font-medium">{t('Teacher')}</th>
                  <th className="py-1.5 font-medium">{t('Class')}</th>
                  {anyEditable && <th className="w-20 py-1.5 text-right font-medium">{t('Actions')}</th>}
                </tr>
              </thead>
              <tbody>
                {pageRows.map((r) => (
                  <tr key={r.key} className="border-b border-surface-100 last:border-0 dark:border-surface-800/60">
                    <td className="py-1.5 pr-3">{r.courseName}</td>
                    <td className="py-1.5 pr-3 text-surface-500">{r.teacherName}</td>
                    <td className="py-1.5 text-surface-500">{r.className ?? <span className="text-surface-400">{t('All classes')}</span>}</td>
                    {anyEditable && (
                      <td className="py-1.5 text-right">
                        {mayEdit(r) && (
                          <div className="flex justify-end gap-1">
                            <button
                              type="button"
                              onClick={() => setEditing(r)}
                              className="rounded p-1 text-surface-400 hover:bg-surface-100 hover:text-surface-700 dark:hover:bg-surface-800 dark:hover:text-surface-200"
                              title={t('Change teacher')}
                              aria-label={t('Change teacher')}
                            >
                              <Pencil size={14} />
                            </button>
                            <button
                              type="button"
                              onClick={() => setRemoving(r)}
                              className="rounded p-1 text-surface-400 hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-500/10"
                              title={t('Remove affectation')}
                              aria-label={t('Remove affectation')}
                            >
                              <Trash2 size={14} />
                            </button>
                          </div>
                        )}
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {matching.length > PAGE_SIZE && (
            <div className="mt-2 flex flex-wrap items-center justify-between gap-3 text-sm">
              <span className="text-surface-500">
                {rangeStart}–{rangeEnd} {t('of')} {matching.length}
                {q && ` (${t('filtered from')} ${rows.length})`}
              </span>
              <div className="flex items-center gap-2">
                <button
                  className="rounded-lg border border-surface-200 px-3 py-1 disabled:opacity-40 dark:border-surface-700"
                  onClick={() => setPage((pg) => Math.max(1, pg - 1))}
                  disabled={safePage <= 1}
                >
                  {t('Previous')}
                </button>
                <span className="text-surface-500">{t('Page')} {safePage} {t('of')} {totalPages}</span>
                <button
                  className="rounded-lg border border-surface-200 px-3 py-1 disabled:opacity-40 dark:border-surface-700"
                  onClick={() => setPage((pg) => Math.min(totalPages, pg + 1))}
                  disabled={safePage >= totalPages}
                >
                  {t('Next')}
                </button>
              </div>
            </div>
          )}
        </>
      )}

      {editing && (
        <ChangeTeacherModal
          row={editing}
          teachers={teachers}
          busy={busy}
          onClose={() => setEditing(null)}
          onSave={(id) => void run(() => applyChange(editing, id), t('Affectation updated'))}
        />
      )}

      {removing && (
        <ConfirmModal
          title={t('Remove this affectation?')}
          description={`${removing.courseName} · ${removing.teacherName}${removing.className ? ` · ${removing.className}` : ` · ${t('All classes')}`}`}
          confirmLabel={t('Remove')}
          busy={busy}
          onConfirm={() => void run(() => applyRemove(removing), t('Affectation removed'))}
          onClose={() => setRemoving(null)}
        />
      )}
    </div>
  );
}

/**
 * Reassign one affectation. A picker rather than a <select>: this tenant has
 * 240 teachers, the same reason StudentPicker/EntityPicker exist at all.
 *
 * It changes only the TEACHER — the matière and the class are the row's
 * identity, and editing those would be creating a different affectation, which
 * is what the Assign control above already does.
 */
function ChangeTeacherModal({ row, teachers, busy, onClose, onSave }: {
  row: AffectationRow;
  teachers: Teacher[];
  busy: boolean;
  onClose: () => void;
  onSave: (teacherId: string) => void;
}) {
  const { t } = useI18n();
  const [teacherId, setTeacherId] = useState(row.teacherId);
  const options = useMemo(
    () => teachers.map((x) => ({ id: String(x.id), label: x.name, hint: x.email ?? null })),
    [teachers],
  );
  return (
    <Modal
      title={t('Change teacher')}
      onClose={onClose}
      footer={
        <>
          <button type="button" className="rounded-lg px-4 py-2.5 text-sm font-semibold text-surface-600 hover:bg-surface-100 dark:hover:bg-surface-800" onClick={onClose}>{t('Cancel')}</button>
          <button
            type="button"
            className="btn-primary"
            disabled={busy || !teacherId || teacherId === row.teacherId}
            onClick={() => onSave(teacherId)}
          >
            {busy ? <Loader2 size={16} className="mr-1.5 animate-spin" /> : null}{t('Save')}
          </button>
        </>
      }
    >
      <div className="space-y-4">
        <dl className="grid grid-cols-[auto,1fr] gap-x-3 gap-y-1 text-sm">
          <dt className="text-surface-400">{t('Course')}</dt><dd>{row.courseName}</dd>
          <dt className="text-surface-400">{t('Class')}</dt><dd>{row.className ?? t('All classes')}</dd>
        </dl>
        <EntityPicker
          label={t('Teacher')}
          options={options}
          value={teacherId}
          onChange={setTeacherId}
          placeholder={t('Search teachers…')}
          emptyText={t('No teacher matches that search.')}
        />
      </div>
    </Modal>
  );
}

/* ======================== 4. Planning des cours ======================== */

function PlanningTab() {
  const { t } = useI18n();
  const navigate = useNavigate();
  const { academicYearId } = useAcademicYear();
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

/* ======================== 5. Calendrier universitaire ======================== */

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

/* ======================== 6. Examens/DS ======================== */

// Reuses the full standalone Exams page's staff view (filters, pagination,
// CSV export, edit, seating plan + convocations, absence ledger, room-
// conflict advisory) — same component the /dashboard/exams route rendered
// for Admin before that route redirected here (see ExamsRoute in App.tsx).
function ExamsTabContent() {
  const moduleTitle = useModuleLabel('exams');
  return <StaffExams moduleTitle={moduleTitle} />;
}


/* ======================== 7. Réclamations ======================== */

/** Rows per page — this table had no cap at all (feedback: "infinite scrolling"), unlike every other list on this page. */
const COMPLAINTS_PAGE_SIZE = 20;

function ComplaintsTab() {
  const { t } = useI18n();
  const [status, setStatus] = useState<ComplaintStatus | ''>('open');
  const [complaints, setComplaints] = useState<Complaint[] | null>(null);
  const [responding, setResponding] = useState<Complaint | null>(null);
  const [page, setPage] = useState(1);

  async function reload() {
    try { setComplaints(await apiListComplaints({ status: status || undefined })); } catch { setComplaints([]); }
  }
  useEffect(() => { reload(); }, [status]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { setPage(1); }, [status]);

  const total = complaints?.length ?? 0;
  const totalPages = Math.max(1, Math.ceil(total / COMPLAINTS_PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const pageRows = (complaints ?? []).slice((safePage - 1) * COMPLAINTS_PAGE_SIZE, safePage * COMPLAINTS_PAGE_SIZE);
  const rangeStart = total === 0 ? 0 : (safePage - 1) * COMPLAINTS_PAGE_SIZE + 1;
  const rangeEnd = Math.min(safePage * COMPLAINTS_PAGE_SIZE, total);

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
              ) : total === 0 ? (
                <tr><td colSpan={5} className="px-4 py-8 text-center text-surface-400">{t('No complaints.')}</td></tr>
              ) : pageRows.map((c) => (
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
        {total > COMPLAINTS_PAGE_SIZE && (
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-surface-100 px-4 py-2.5 text-sm dark:border-surface-800">
            <span className="text-surface-500">{rangeStart}–{rangeEnd} {t('of')} {total}</span>
            <div className="flex items-center gap-2">
              <button
                className="rounded-lg border border-surface-200 px-3 py-1 disabled:opacity-40 dark:border-surface-700"
                onClick={() => setPage((pg) => Math.max(1, pg - 1))}
                disabled={safePage <= 1}
              >
                {t('Previous')}
              </button>
              <span className="text-surface-500">{t('Page')} {safePage} {t('of')} {totalPages}</span>
              <button
                className="rounded-lg border border-surface-200 px-3 py-1 disabled:opacity-40 dark:border-surface-700"
                onClick={() => setPage((pg) => Math.min(totalPages, pg + 1))}
                disabled={safePage >= totalPages}
              >
                {t('Next')}
              </button>
            </div>
          </div>
        )}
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
          <button type="button" onClick={onClose} className="text-surface-400 hover:text-surface-600" aria-label="Close"><X size={18} /></button>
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

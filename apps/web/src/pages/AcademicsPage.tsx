import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams, Link } from 'react-router-dom';
import {
  BookMarked, ChevronRight, ChevronDown, GraduationCap, Layers, Loader2, Pencil, Plus, Printer, Trash2, Boxes, Clock, ListOrdered, Search, X, CalendarDays, UserRound,
} from 'lucide-react';
import {
  apiListPrograms, apiListModules, apiListCourses, apiDeleteProgram, apiDeleteModule, apiDeleteCourse,
  Program, Module, Course,
} from '../api';
import { useSubscription } from '../subscription';
import { useAuth } from '../auth';
import { useModuleLabel } from '../hooks/useModuleLabel';
import { StudentCoursesView } from '../components/StudentCoursesView';
import { TeacherCoursesView } from '../components/TeacherCoursesView';
import { useAcademicYear } from '../academic-year';
import { useI18n } from '../i18n';
import { ProgramModal } from '../components/ProgramModal';
import { ModuleModal } from '../components/ModuleModal';
import { CourseModal, CourseDeleteConfirm } from '../components/CourseModal';
import { semesterLabel, semesterKey } from '../utils/studyYear';
import { Overlay } from '../components/ui/Modal';
import { EntityPicker } from '../components/EntityPicker';
import { moduleRegimeLabel } from '../utils/moduleRegime';
import { StudyPlanPrintSheet } from '../components/StudyPlanPrintSheet';

/**
 * Academics — the merged Filières / Modules / Courses surface.
 *
 * One page shows the whole curriculum hierarchy as a semester-based study plan:
 *   Program → Semesters → Units (UE) → Modules → Courses.
 *
 * Read-only for scoped roles (a Student/Parent whose role lacks the `programs` /
 * `modules` features falls back to a read-only "My Courses" list); full CRUD at
 * every level for staff who hold the corresponding `canWrite` permission. The
 * legacy routes (/programs, /modules, /courses) keep working for bookmarks.
 */
/**
 * A STUDENT gets their own class's subjects ("Mes cours", feedback #448), and a TEACHER the
 * subjects assigned to them (#532) — not the staff curriculum browser. Branched here, before
 * the staff page's effects, so neither loads every programme of the school.
 */
export function AcademicsPage() {
  const { user } = useAuth();
  const title = useModuleLabel('courses');
  // A parent sees what their child sees (feedback #452) — the class's subjects,
  // not the staff curriculum browser of every filière.
  if (user?.role === 'Student' || user?.role === 'Parent') return <StudentCoursesView title={title} />;
  // A TEACHER gets only the subjects they are assigned to (feedback #532), not every filière.
  if (user?.role === 'Teacher') return <TeacherCoursesView title={title} />;
  return <StaffAcademicsPage />;
}

function StaffAcademicsPage() {
  const { t, plural, rich, lang, formatNumber } = useI18n();
  const { canWrite } = useSubscription();
  const { academicYearId, years, selected: selectedYear, select: selectYear } = useAcademicYear();
  const canWritePrograms = canWrite('programs');
  const canWriteModules = canWrite('modules');
  const canWriteCourses = canWrite('courses');

  const [searchParams, setSearchParams] = useSearchParams();

  const [programs, setPrograms] = useState<Program[]>([]);
  const [programsError, setProgramsError] = useState<string | null>(null);
  const [modules, setModules] = useState<Module[]>([]);
  /*
   * Where this programme's modules live when the selected year has none
   * (feedback #380: "why I don't see module or subjects here?" — the header
   * was on 2026/2027 and every module in the tenant is scoped to 2025/2026,
   * so a programme WITH a full study plan showed the same empty state as one
   * that has never had a module). Filled by a second, year-UNSCOPED fetch
   * only when the scoped one comes back empty, so the common path costs
   * nothing extra.
   */
  const [modulesElsewhere, setModulesElsewhere] = useState<Array<{ yearId: string | null; count: number }>>([]);
  const [courses, setCourses] = useState<Course[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  // True only until the FIRST programs+courses fetch settles — separate from
  // `loading` (which tracks module reloads) so the page doesn't flash an
  // empty/permissions-error state while the very first request is in flight.
  const [initialLoading, setInitialLoading] = useState(true);

  const [selectedId, setSelectedId] = useState<string | null>(() => searchParams.get('program'));
  // Search across the selected program's modules and courses.
  const [query, setQuery] = useState('');
  // Breadcrumb focus: the semester/unit the user last opened.
  const [crumbSemester, setCrumbSemester] = useState<{ studyYear: number; semester: number } | null>(null);
  const [crumbUnit, setCrumbUnit] = useState<string | null>(null);

  // Semesters/units default OPEN, so these track what the user has explicitly
  // COLLAPSED (absence = open) — that way toggling one never disturbs any
  // other section's state. (An earlier "empty set = everything open" version
  // broke exactly that: the moment ANY section was toggled, every untouched
  // sibling collapsed as a side effect, since "empty" stopped being true.)
  const [collapsedSemesters, setCollapsedSemesters] = useState<Set<string>>(new Set());
  const [collapsedUnits, setCollapsedUnits] = useState<Set<string>>(new Set());
  // Modules in the BROWSE view default CLOSED, so this tracks the opposite:
  // what the user has explicitly EXPANDED (presence = open).
  const [expandedModules, setExpandedModules] = useState<Set<string>>(new Set());
  // Search results default OPEN (you searched for it, you want to see it) —
  // same "track the exception" reasoning as the semester/unit sets above, kept
  // separate from expandedModules because the two views want opposite defaults.
  const [collapsedSearchModules, setCollapsedSearchModules] = useState<Set<string>>(new Set());

  const [programModal, setProgramModal] = useState<{ program: Program | null } | null>(null);
  const [moduleModal, setModuleModal] = useState<{
    module: Module | null;
    intent?: 'module' | 'semester';
    defaults?: { programId?: string; studyYear?: number; semester?: number; unit?: string };
  } | null>(null);
  const [courseModal, setCourseModal] = useState<{ course: Course | null; defaults?: { programId?: string; moduleId?: string } } | null>(null);
  const [deleting, setDeleting] = useState<{ kind: 'program' | 'module' | 'course'; item: Program | Module | Course } | null>(null);
  // "Add Unit" action: an inline name field appears, then the module form opens pre-filled.
  const [unitPrompt, setUnitPrompt] = useState(false);
  const [unitDraft, setUnitDraft] = useState('');
  // The printable study plan of the selected filière (feedback #683).
  const [printing, setPrinting] = useState(false);

  const toggle =
    <K extends number | string>(setter: React.Dispatch<React.SetStateAction<Set<K>>>) =>
    (key: K) =>
      setter((prev) => {
        const next = new Set(prev);
        if (next.has(key)) next.delete(key);
        else next.add(key);
        return next;
      });

  // Request-generation guards: whichever fetch was fired MOST RECENTLY is the
  // only one allowed to write state. Without this, a program (or module) list
  // request that happens to resolve LATE — e.g. an early unfiltered fetch that
  // finishes after a later one — can silently overwrite a fresher result with
  // a stale one. This is what made switching programs look broken: picking a
  // new program could get clobbered by an in-flight response for the one you
  // just left.
  const programsRequestId = useRef(0);
  const modulesRequestId = useRef(0);

  const loadPrograms = useCallback(async () => {
    const requestId = ++programsRequestId.current;
    try {
      const ps = await apiListPrograms();
      if (requestId !== programsRequestId.current) return; // superseded by a newer request
      // The API lists newest first; the filière picker reads "CODE — name", so order it by that (feedback #558).
      setPrograms([...ps].sort((a, b) => `${a.code} ${a.name}`.localeCompare(`${b.code} ${b.name}`, 'fr', { sensitivity: 'base', numeric: true })));
      setProgramsError(null);
    } catch (e) {
      if (requestId !== programsRequestId.current) return;
      setPrograms([]);
      setProgramsError((e as Error).message);
    }
  }, []);

  // Programs (Filières) are a standing curriculum track and stay UNSCOPED, but
  // the courses/modules that make up "this year's curriculum" are year-scoped.
  const loadCourses = useCallback(async () => {
    try {
      setCourses(await apiListCourses({ academicYearId }));
    } catch {
      setCourses([]);
    }
  }, [academicYearId]);

  const loadModules = useCallback(async () => {
    if (!selectedId) {
      setModules([]);
      return;
    }
    const requestId = ++modulesRequestId.current;
    setLoading(true);
    setError(null);
    try {
      const result = await apiListModules({ programId: selectedId, academicYearId });
      if (requestId !== modulesRequestId.current) return; // superseded by a newer request
      setModules(result);
      let elsewhere: Array<{ yearId: string | null; count: number }> = [];
      if (result.length === 0 && academicYearId) {
        const all = await apiListModules({ programId: selectedId });
        if (requestId !== modulesRequestId.current) return;
        const counts = new Map<string | null, number>();
        for (const m of all) {
          const ys = m.academicYearIds?.length ? m.academicYearIds : [m.academicYearId ?? null];
          for (const y of ys) counts.set(y, (counts.get(y) ?? 0) + 1);
        }
        elsewhere = [...counts.entries()].map(([yearId, count]) => ({ yearId, count }));
      }
      setModulesElsewhere(elsewhere);
    } catch (e) {
      if (requestId !== modulesRequestId.current) return;
      setModules([]);
      setError((e as Error).message);
    } finally {
      if (requestId === modulesRequestId.current) setLoading(false);
    }
  }, [selectedId, academicYearId]);

  useEffect(() => {
    Promise.all([loadPrograms(), loadCourses()]).finally(() => setInitialLoading(false));
  }, [loadPrograms, loadCourses]);

  useEffect(() => {
    loadModules();
  }, [loadModules]);

  // A collapsed/expanded semester in program A means nothing in program B —
  // reset the UI-only toggle state (not the data) whenever the selection
  // changes, so switching programs never carries over a stale accordion state.
  useEffect(() => {
    setCollapsedSemesters(new Set());
    setCollapsedUnits(new Set());
    setExpandedModules(new Set());
    setCollapsedSearchModules(new Set());
  }, [selectedId]);

  // The ?program= URL param keeps a deep link stable. With no selection yet
  // (first-ever visit) or one that has fallen out of the loaded list, default
  // to the first program — otherwise the selector shows its first option
  // while the page below renders nothing, which looks broken.
  useEffect(() => {
    if (programs.length === 0) return;
    if (!selectedId || !programs.some((p) => p.id === selectedId)) {
      setSelectedId(programs[0].id);
    }
  }, [programs, selectedId]);

  useEffect(() => {
    if (selectedId) setSearchParams({ program: selectedId }, { replace: true });
    else setSearchParams({}, { replace: true });
  }, [selectedId, setSearchParams]);

  const selectedProgram = programs.find((p) => p.id === selectedId) ?? null;
  const programModules = useMemo(() => modules.filter((m) => m.programId === selectedId), [modules, selectedId]);
  // A programme runs TWO semesters per année d'études (1ère année → S1/S2,
  // 2ème → S1/S2 again), so its positions are (year, semester) with year in
  // 1..durationYears — feedback #381: there is no "Semestre 5". That is also
  // how the iTeam workbooks are authored (Niveau + Semestre).
  const semesterCap = selectedProgram ? selectedProgram.durationYears * 2 : 0;
  // "Add Semester" action: the first (year, semester) of the programme that has
  // no module yet — NOT the highest present plus one. Specialities routinely
  // start midway (a 2ème-année parcours holds only its own years), so "max + 1"
  // both skipped the real gaps and ran off the end of the programme.
  const nextSemester = useMemo(() => {
    const present = new Set(programModules.map((m) => semesterKey(m.studyYear, m.semester)));
    const years = selectedProgram?.durationYears ?? 0;
    for (let y = 1; y <= years; y += 1) {
      for (let s = 1; s <= 2; s += 1) if (!present.has(semesterKey(y, s))) return { studyYear: y, semester: s };
    }
    return null; // every semester of the programme already exists
  }, [programModules, selectedProgram]);

  const semesters = useMemo(() => {
    // Every module is grouped by (year, semester) FIRST (the desired study-plan
    // shape), then by unit (UE). A module without a unit goes to a per-semester
    // "Uncategorized" subgroup so the semester structure is never lost.
    const bySem = new Map<string, { studyYear: number; semester: number; byUnit: Map<string, Module[]> }>();
    for (const m of programModules) {
      const key = semesterKey(m.studyYear, m.semester);
      if (!bySem.has(key)) bySem.set(key, { studyYear: m.studyYear, semester: m.semester, byUnit: new Map() });
      const byUnit = bySem.get(key)!.byUnit;
      const unitKey = m.unit ?? '';
      if (!byUnit.has(unitKey)) byUnit.set(unitKey, []);
      byUnit.get(unitKey)!.push(m);
    }
    return [...bySem.values()]
      .sort((a, b) => a.studyYear - b.studyYear || a.semester - b.semester)
      .map(({ studyYear, semester, byUnit }) => ({
        studyYear,
        semester,
        units: [...byUnit.entries()]
          .sort((a, b) => {
            // The "Uncategorized" subgroup sorts last within its semester.
            if (a[0] === '') return 1;
            if (b[0] === '') return -1;
            return a[0].localeCompare(b[0]);
          })
          .map(([unit, mods]) => ({ unit, modules: mods.sort((a, b) => a.code.localeCompare(b.code)) })),
      }));
  }, [programModules]);

  const coursesByModule = useMemo(() => {
    const map = new Map<string, Course[]>();
    for (const c of courses) {
      if (!c.module_id) continue;
      const list = map.get(c.module_id) ?? [];
      list.push(c);
      map.set(c.module_id, list);
    }
    return map;
  }, [courses]);

  const totalHours = (m: Module) => [m.heuresCours, m.heuresTd, m.heuresTp].reduce<number>((sum, h) => sum + (h ?? 0), 0);
  const moduleEcts = (m: Module) => m.credits ?? 0;

  /** Overview figures for the selected program's study plan. */
  const programStats = useMemo(() => {
    const moduleCount = programModules.length;
    const semesterCount = new Set(programModules.map((m) => semesterKey(m.studyYear, m.semester))).size;
    const courseCount = programModules.reduce((n, m) => n + (coursesByModule.get(m.id)?.length ?? 0), 0);
    const totalEcts = programModules.reduce((sum, m) => sum + moduleEcts(m), 0);
    const totalHoursSum = programModules.reduce((sum, m) => sum + totalHours(m), 0);
    const unassigned = programModules.reduce(
      (n, m) => n + (coursesByModule.get(m.id) ?? []).filter((c) => (c.teachers ?? []).length === 0).length,
      0,
    );
    return { moduleCount, semesterCount, courseCount, totalEcts, totalHours: totalHoursSum, unassigned };
  }, [programModules, coursesByModule]);

  const q = query.trim().toLowerCase();
  const searching = q.length > 0;
  const courseMatchesQuery = (c: Course) =>
    c.name.toLowerCase().includes(q) || c.code.toLowerCase().includes(q);

  /** Which modules/courses survive the search, when one is active. */
  const matches = useMemo(() => {
    if (!searching) return null;
    const namedModules = new Set<string>();
    const courseMatches = new Map<string, Course[]>();
    for (const m of programModules) {
      if (
        m.name.toLowerCase().includes(q) ||
        m.code.toLowerCase().includes(q) ||
        (m.unit ?? '').toLowerCase().includes(q)
      ) {
        namedModules.add(m.id);
      }
      const matched: Course[] = [];
      for (const c of coursesByModule.get(m.id) ?? []) {
        if (courseMatchesQuery(c)) matched.push(c);
      }
      if (matched.length > 0) courseMatches.set(m.id, matched);
    }
    const anyMatch = new Set<string>([...namedModules, ...courseMatches.keys()]);
    return { namedModules, courseMatches, anyMatch };
  }, [searching, q, programModules, coursesByModule]);

  /** Flat result list: a module matched by name shows ALL its courses, a module
   *  matched only through a course shows just that course. */
  const searchResults = useMemo(() => {
    if (!searching || !matches) return [];
    return programModules
      .filter((m) => matches.anyMatch.has(m.id))
      .map((m) => ({
        module: m,
        // A name match is a whole-module hit; a course hit is a partial one.
        courses: matches.namedModules.has(m.id) ? coursesByModule.get(m.id) ?? [] : matches.courseMatches.get(m.id) ?? [],
      }))
      .sort((a, b) => a.module.studyYear - b.module.studyYear || a.module.semester - b.module.semester || a.module.code.localeCompare(b.module.code));
  }, [searching, matches, programModules, coursesByModule]);

  // Scoped roles (Student/Parent) cannot read programs/modules — show their own
  // courses read-only instead of an empty permissions wall.
  const canReadCurriculum = programsError === null && programs.length > 0;
  const myCoursesByModule = useMemo(() => {
    const map = new Map<string, Course[]>();
    for (const c of courses) {
      if (!c.module_id && !c.module_name) continue;
      const key = c.module_name ?? c.module_id ?? '—';
      const list = map.get(key) ?? [];
      list.push(c);
      map.set(key, list);
    }
    return [...map.entries()].sort((a, b) => a[0].localeCompare(b[0]));
  }, [courses]);

  const myCoursesFiltered = useMemo(() => {
    if (!searching) return myCoursesByModule;
    return myCoursesByModule
      .map(([moduleName, list]) => [moduleName, list.filter(courseMatchesQuery)] as [string, Course[]])
      .filter(([, list]) => list.length > 0);
  }, [searching, myCoursesByModule]);

  async function onDeleteConfirmed() {
    if (!deleting) return;
    setError(null);
    try {
      if (deleting.kind === 'program') await apiDeleteProgram(deleting.item.id);
      else if (deleting.kind === 'module') await apiDeleteModule(deleting.item.id);
      else await apiDeleteCourse(deleting.item.id);
      setDeleting(null);
      if (deleting.kind === 'program') await loadPrograms();
      else if (deleting.kind === 'module') await loadModules();
      else await loadCourses();
    } catch (e) {
      setError((e as Error).message);
      setDeleting(null);
    }
  }

  function openModule(
    position: { studyYear: number; semester: number } | undefined,
    unit: string | null,
    intent: 'module' | 'semester' = 'module',
  ) {
    const targetPosition = position ?? crumbSemester ?? nextSemester ?? semesters[0] ?? { studyYear: 1, semester: 1 };
    setCrumbSemester(targetPosition);
    setCrumbUnit(unit);
    setModuleModal({
      module: null,
      intent,
      defaults: {
        programId: selectedId ?? undefined,
        studyYear: targetPosition.studyYear,
        semester: targetPosition.semester,
        unit: unit ?? undefined,
      },
    });
  }

  function confirmAddUnit() {
    const unit = unitDraft.trim();
    if (!unit) return;
    setUnitPrompt(false);
    setUnitDraft('');
    openModule(undefined, unit);
  }

  function openCourse(module: Module, course: Course | null) {
    setCourseModal({ course, defaults: { programId: selectedId ?? undefined, moduleId: module.id } });
  }

  const setCrumb = (position: { studyYear: number; semester: number } | null, unit: string | null) => {
    setCrumbSemester(position);
    setCrumbUnit(unit);
  };

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">{t('Academics')}</h1>
          <p className="mt-1 text-surface-500">{t('Programs (filières), modules and courses as a semester-based study plan.')}</p>
        </div>
        {canWritePrograms && (
          <button className="btn-primary" onClick={() => setProgramModal({ program: null })}>
            <Plus size={16} className="mr-1.5" /> {t('Add Program')}
          </button>
        )}
      </div>

      <div className="relative">
        <Search size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-surface-400" />
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={t('Search modules or courses…')}
          className="field w-full py-2 pl-9 pr-9 sm:max-w-md"
        />
        {searching && (
          <button
            className="absolute right-2 top-1/2 -translate-y-1/2 grid h-6 w-6 place-items-center rounded text-surface-400 hover:text-surface-700 dark:hover:text-surface-200"
            onClick={() => setQuery('')}
            title={t('Clear')}
          >
            <X size={14} />
          </button>
        )}
      </div>

      <Breadcrumbs
        program={selectedProgram}
        crumbSemester={crumbSemester}
        crumbUnit={crumbUnit}
        onHome={() => {
          setSelectedId(null);
          setCrumb(null, null);
        }}
        onProgram={() => setCrumb(null, null)}
        onSemester={(s) => setCrumb(s, null)}
        onUnit={(u) => setCrumb(null, u)}
      />

      {error && (
        <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-300">{error}</p>
      )}
      {programsError && !canReadCurriculum && (
        <p className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-700 dark:bg-amber-500/10 dark:text-amber-300">
          {t('You do not have access to the curriculum catalogue — showing your own courses instead.')}
        </p>
      )}

      {initialLoading ? (
        <div className="flex items-center justify-center gap-2 py-16 text-surface-500">
          <Loader2 size={18} className="animate-spin" /> {t('Loading…')}
        </div>
      ) : !canReadCurriculum ? (
        <ReadOnlyCourses courses={myCoursesFiltered} searching={searching} query={q} />
      ) : programs.length === 0 ? (
        <div className="card flex flex-col items-center gap-2 py-14 text-center">
          <GraduationCap size={28} className="text-surface-400" />
          <p className="text-sm text-surface-500">{t('No programs yet. Click “Add Program”.')}</p>
        </div>
      ) : (
        <>
          <ProgramSelector
            programs={programs}
            selectedId={selectedId}
            onSelect={(id) => {
              setSelectedId(id);
              setCrumb(null, null);
            }}
          />

          {selectedProgram && (
            <div className="card space-y-3">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="flex items-start gap-3">
                  <span className="mt-0.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-brand-100 text-brand-700 dark:bg-brand-500/15 dark:text-brand-300">
                    <Layers size={18} />
                  </span>
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      {/* The programme code is deliberately NOT shown here: most are
                          auto-generated slugs (`LICENCE-EN-SCIENCES--2915`) that mean
                          nothing to a reader. It stays in the ProgramPicker, whose
                          options and filter still use it to tell near-identical
                          filière names apart. */}
                      <h2 className="text-xl font-bold tracking-tight">{selectedProgram.name}</h2>
                      {selectedProgram.level && (
                        <span className="inline-flex rounded bg-brand-50 px-1.5 py-0.5 text-xs font-medium text-brand-700 dark:bg-brand-500/10 dark:text-brand-300">
                          {selectedProgram.level}
                        </span>
                      )}
                    </div>
                    <p className="mt-1 text-sm text-surface-500">
                      {t('{years} yr', { years: selectedProgram.durationYears })}
                      {selectedProgram.tuition != null && ` · ${t('{amount} FCFA', { amount: formatNumber(selectedProgram.tuition) })}`}
                    </p>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {programModules.length > 0 && (
                    <button className="btn-secondary" onClick={() => setPrinting(true)} title={t('Print the whole study plan of this program')}>
                      <Printer size={14} className="mr-1.5" /> {t('Print study plan')}
                    </button>
                  )}
                  {canWritePrograms && (
                    <>
                      <button className="btn-secondary" onClick={() => setProgramModal({ program: selectedProgram })}>
                        <Pencil size={14} className="mr-1.5" /> {t('Edit')}
                      </button>
                      <button
                        className="inline-flex items-center rounded-lg border border-red-200 px-3 py-2.5 text-sm font-semibold text-red-600 hover:bg-red-50 dark:border-red-500/30 dark:hover:bg-red-500/10"
                        onClick={() => setDeleting({ kind: 'program', item: selectedProgram })}
                      >
                        <Trash2 size={15} className="mr-1.5" /> {t('Delete')}
                      </button>
                    </>
                  )}
                  {canWriteModules && (
                    <button className="btn-primary" onClick={() => openModule(undefined, null)}>
                      <Plus size={16} className="mr-1.5" /> {t('Add Module')}
                    </button>
                  )}
                </div>
              </div>

              {canWriteModules && (
                <div className="border-t border-surface-100 pt-3 dark:border-surface-800">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-medium text-surface-500">{t('Structure')}</span>
                    {nextSemester === null ? (
                      <span className="text-sm text-surface-400" title={t('This programme already has all of its semesters')}>
                        {t('All semesters created')} ({semesterCap})
                      </span>
                    ) : (
                      <button className="btn-secondary" onClick={() => openModule(nextSemester, null, 'semester')} title={t('Create the next semester and its first module')}>
                        <Plus size={14} className="mr-1.5" /> {t('Add Semester')} · {semesterLabel(nextSemester.studyYear, nextSemester.semester, lang)}
                      </button>
                    )}
                    <button className="btn-secondary" onClick={() => setUnitPrompt(true)} title={t('Create a teaching unit (UE) and its first module')}>
                      <Plus size={14} className="mr-1.5" /> {t('Add Unit')}
                    </button>
                    {unitPrompt && (
                      <span className="flex items-center gap-2">
                        <input
                          autoFocus
                          value={unitDraft}
                          onChange={(e) => setUnitDraft(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') confirmAddUnit();
                            if (e.key === 'Escape') setUnitPrompt(false);
                          }}
                          placeholder={t('Unit name (UE)…')}
                          className="field w-48 py-1.5"
                        />
                        <button className="btn-secondary py-1.5" onClick={confirmAddUnit}>
                          {t('Add')}
                        </button>
                      </span>
                    )}
                  </div>
                </div>
              )}

              {programModules.length > 0 && (
                <div className="grid grid-cols-2 gap-3 border-t border-surface-100 pt-4 sm:grid-cols-3 lg:grid-cols-6 dark:border-surface-800">
                  <Stat icon={<Boxes size={14} />} label={t('Modules')} value={programStats.moduleCount} />
                  <Stat icon={<BookMarked size={14} />} label={t('Courses')} value={programStats.courseCount} />
                  <Stat icon={<Clock size={14} />} label={t('Hours')} value={`${programStats.totalHours}h`} />
                  <Stat icon={<ListOrdered size={14} />} label={t('ECTS')} value={programStats.totalEcts} />
                  <Stat icon={<CalendarDays size={14} />} label={t('Semesters')} value={programStats.semesterCount} />
                  <Stat
                    icon={<UserRound size={14} />}
                    label={t('Unassigned')}
                    value={programStats.unassigned}
                    warn={programStats.unassigned > 0}
                  />
                </div>
              )}
            </div>
          )}

          {loading ? (
            // Only the content area reloads — the header, search bar, program
            // selector and overview card stay put, so switching programs
            // doesn't flash the whole page blank.
            <div className="flex items-center justify-center gap-2 py-16 text-surface-500">
              <Loader2 size={18} className="animate-spin" /> {t('Loading…')}
            </div>
          ) : searching ? (
            searchResults.length === 0 ? (
              <div className="card flex flex-col items-center gap-2 py-12 text-center">
                <Search size={26} className="text-surface-400" />
                <p className="text-sm text-surface-500">
                  {t('No modules match your search.')} <span className="font-medium">“{query}”</span>
                </p>
                <button className="text-sm font-semibold text-brand-600 hover:underline dark:text-brand-300" onClick={() => setQuery('')}>
                  {t('Clear search')}
                </button>
              </div>
            ) : (
              <div className="space-y-3">
                <p className="text-sm text-surface-500">
                  {plural(searchResults.length, { one: '{count} module', other: '{count} modules' })} ·{' '}
                  {plural(searchResults.reduce((n, r) => n + r.courses.length, 0), { one: '{count} course', other: '{count} courses' })}
                </p>
                {searchResults.map(({ module: m, courses: matched }) => (
                  <section key={m.id} className="card p-0 overflow-hidden">
                    <ul className="divide-y divide-surface-100 dark:divide-surface-800">
                      <ModuleRow
                        module={m}
                        totalHours={totalHours(m)}
                        courses={matched}
                        expanded={!collapsedSearchModules.has(m.id)}
                        query={q}
                        canWriteModules={canWriteModules}
                        canWriteCourses={canWriteCourses}
                        onToggle={() => toggle(setCollapsedSearchModules)(m.id)}
                        onEdit={() => setModuleModal({ module: m })}
                        onDelete={() => setDeleting({ kind: 'module', item: m })}
                        onAddCourse={() => openCourse(m, null)}
                        onEditCourse={(c) => openCourse(m, c)}
                        onDeleteCourse={(c) => setDeleting({ kind: 'course', item: c })}
                      />
                    </ul>
                  </section>
                ))}
              </div>
            )
          ) : programModules.length === 0 ? (
            <div className="card flex flex-col items-center gap-2 py-12 text-center">
              <Boxes size={26} className="text-surface-400" />
              {modulesElsewhere.length > 0 && selectedYear ? (
                <>
                  {/* The year filter is what is hiding them — say so, and offer
                      the switch, instead of the same wording a programme with
                      no study plan at all gets. */}
                  <p className="text-sm text-surface-500">
                    {rich('This program has no modules for <year>{name}</year>.', {
                      year: (c) => <span className="font-medium text-surface-700 dark:text-surface-200">{c}</span>,
                      name: selectedYear.name,
                    })}
                  </p>
                  <p className="text-sm text-surface-500">{t('They exist for other years — switch the header year to see them:')}</p>
                  <div className="mt-1 flex flex-wrap justify-center gap-2">
                    {modulesElsewhere.map(({ yearId, count }) => {
                      const year = yearId ? years.find((y) => String(y.id) === String(yearId)) ?? null : null;
                      const label = year ? year.name : yearId ? `#${yearId}` : t('No year');
                      return year ? (
                        <button
                          key={label}
                          type="button"
                          onClick={() => selectYear(String(year.id))}
                          className="rounded-lg border border-brand-200 bg-brand-50 px-3 py-1.5 text-sm font-medium text-brand-700 hover:bg-brand-100 dark:border-brand-500/30 dark:bg-brand-500/10 dark:text-brand-300 dark:hover:bg-brand-500/20"
                        >
                          {label} · {plural(count, { one: '{count} module', other: '{count} modules' })}
                        </button>
                      ) : (
                        <span key={label} className="rounded-lg border border-surface-200 px-3 py-1.5 text-sm text-surface-500 dark:border-surface-700">
                          {label} · {plural(count, { one: '{count} module', other: '{count} modules' })}
                        </span>
                      );
                    })}
                  </div>
                </>
              ) : (
                <>
                  {/* Not a year-filter effect (that case is above): this programme has
                      no study plan in ANY year — feedback #395 read the generic
                      wording as "hidden by the year I picked". */}
                  <p className="text-sm text-surface-500">{t('This program has no modules in any academic year yet.')}</p>
                  <p className="text-xs text-surface-400">{t('Add its study plan with “Add Semester” / “Add Module” above — a module is kept for every year until you change it.')}</p>
                </>
              )}
            </div>
          ) : (
            <div className="space-y-4">
              {semesters.map(({ studyYear, semester, units }) => {
                const key = semesterKey(studyYear, semester);
                const position = { studyYear, semester };
                const open = !collapsedSemesters.has(key);
                return (
                  <section key={key} className="card p-0 overflow-hidden">
                    <header
                      className="flex cursor-pointer items-center justify-between gap-2 px-4 py-3 select-none hover:bg-surface-50 dark:hover:bg-surface-800/40"
                      onClick={() => {
                        toggle(setCollapsedSemesters)(key);
                        // Clicking a header always focuses the breadcrumb on that
                        // level — collapse/expand stays orthogonal.
                        setCrumb(position, null);
                      }}
                    >
                      <h3 className="flex items-center gap-2 text-base font-bold">
                        <ChevronDown size={16} className={`text-surface-400 transition-transform ${open ? '' : '-rotate-90'}`} />
                        {semesterLabel(studyYear, semester, lang)}
                      </h3>
                      <div className="flex items-center gap-2 text-xs text-surface-500">
                        {canWriteModules && (
                          <button
                            className="btn-secondary !py-1.5 !text-xs"
                            onClick={(e) => {
                              e.stopPropagation();
                              openModule(position, null);
                            }}
                          >
                            <Plus size={13} className="mr-1" /> {t('Add Module')}
                          </button>
                        )}
                        <span className="rounded bg-surface-100 px-1.5 py-0.5 dark:bg-surface-800">
                          {plural(units.reduce((n, u) => n + u.modules.length, 0), { one: '{count} module', other: '{count} modules' })}
                        </span>
                        <span className="rounded bg-brand-50 px-1.5 py-0.5 font-medium text-brand-700 dark:bg-brand-500/10 dark:text-brand-300">
                          {t('{count} ECTS', { count: units.reduce((ects, u) => ects + u.modules.reduce((s, m) => s + moduleEcts(m), 0), 0) })}
                        </span>
                      </div>
                    </header>
                    {open && (
                      <div className="space-y-2 px-4 pb-4">
                        {units.map(({ unit, modules: mods }) => {
                          const unitOpen = !collapsedUnits.has(unit);
                          return (
                            <div key={unit} className="rounded-lg border border-surface-200 dark:border-surface-700">
                              <header
                                className="flex cursor-pointer items-center justify-between gap-2 px-3 py-2 select-none hover:bg-surface-50 dark:hover:bg-surface-800/40"
                                onClick={() => {
                                  toggle(setCollapsedUnits)(unit);
                                  // Always focus the breadcrumb on the unit.
                                  setCrumb(position, unit);
                                }}
                              >
                                <h4 className="flex items-center gap-2 text-sm font-semibold">
                                  <ChevronDown size={15} className={`text-surface-400 transition-transform ${unitOpen ? '' : '-rotate-90'}`} />
                                  {unit === '' ? (
                                    <span className="inline-flex items-center gap-1.5 text-surface-500 dark:text-surface-400">
                                      <Boxes size={13} /> {t('Uncategorized')}
                                    </span>
                                  ) : (
                                    <Highlight text={unit} query={q} />
                                  )}
                                  <span className="rounded bg-surface-100 px-1.5 py-0.5 text-xs font-normal text-surface-500 dark:bg-surface-800">
                                    {t('{count} ECTS', { count: mods.reduce((s, m) => s + moduleEcts(m), 0) })}
                                  </span>
                                </h4>
                              </header>
                              {unitOpen && (
                                <ul className="divide-y divide-surface-100 dark:divide-surface-800">
                                  {mods.map((m) => (
                                    <ModuleRow
                                      key={m.id}
                                      module={m}
                                      totalHours={totalHours(m)}
                                      courses={coursesByModule.get(m.id) ?? []}
                                      expanded={expandedModules.has(m.id)}
                                      query={q}
                                      canWriteModules={canWriteModules}
                                      canWriteCourses={canWriteCourses}
                                      onToggle={() => toggle(setExpandedModules)(m.id)}
                                      onEdit={() => setModuleModal({ module: m })}
                                      onDelete={() => setDeleting({ kind: 'module', item: m })}
                                      onAddCourse={() => openCourse(m, null)}
                                      onEditCourse={(c) => openCourse(m, c)}
                                      onDeleteCourse={(c) => setDeleting({ kind: 'course', item: c })}
                                    />
                                  ))}
                                </ul>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </section>
                );
              })}
            </div>
          )}
        </>
      )}

      {printing && selectedProgram && (
        <StudyPlanPrintSheet
          program={selectedProgram}
          semesters={semesters}
          yearName={selectedYear?.name ?? null}
          onClose={() => setPrinting(false)}
        />
      )}

      {programModal && (
        <ProgramModal
          program={programModal.program}
          academicYearId={academicYearId}
          onClose={() => setProgramModal(null)}
          onSaved={async () => {
            setProgramModal(null);
            await loadPrograms();
          }}
        />
      )}

      {moduleModal && (
        <ModuleModal
          module={moduleModal.module}
          programs={programs}
          academicYearId={academicYearId}
          defaultProgramId={moduleModal.defaults?.programId}
          defaultUnit={moduleModal.defaults?.unit}
          defaultStudyYear={moduleModal.defaults?.studyYear != null ? String(moduleModal.defaults.studyYear) : undefined}
          defaultSemester={moduleModal.defaults?.semester != null ? String(moduleModal.defaults.semester) : undefined}
          intent={moduleModal.intent}
          fixedPlacement
          onClose={() => setModuleModal(null)}
          onSaved={async () => {
            setModuleModal(null);
            await loadModules();
          }}
        />
      )}

      {courseModal && (
        <CourseModal
          course={courseModal.course}
          academicYearId={academicYearId}
          defaultProgramId={courseModal.defaults?.programId}
          defaultModuleId={courseModal.defaults?.moduleId}
          onClose={() => setCourseModal(null)}
          onSaved={async () => {
            setCourseModal(null);
            await loadCourses();
          }}
        />
      )}

      {deleting &&
        (deleting.kind === 'course' ? (
          <CourseDeleteConfirm
            course={deleting.item as Course}
            onCancel={() => setDeleting(null)}
            onConfirm={onDeleteConfirmed}
          />
        ) : (
          <DeleteConfirm
            kind={deleting.kind}
            label={(deleting.item as Program | Module).name}
            code={(deleting.item as Program | Module).code}
            onCancel={() => setDeleting(null)}
            onConfirm={onDeleteConfirmed}
          />
        ))}
    </div>
  );
}

/* ------------------------------------------------------------------ */

function Breadcrumbs({
  program,
  crumbSemester,
  crumbUnit,
  onHome,
  onProgram,
  onSemester,
  onUnit,
}: {
  program: Program | null;
  crumbSemester: { studyYear: number; semester: number } | null;
  crumbUnit: string | null;
  onHome: () => void;
  onProgram: () => void;
  onSemester: (s: { studyYear: number; semester: number }) => void;
  onUnit: (u: string) => void;
}) {
  const { t, lang } = useI18n();
  const crumb = (label: React.ReactNode, onClick: () => void, active: boolean) => (
    <button
      onClick={onClick}
      className={
        active
          ? 'rounded px-1.5 py-0.5 font-medium text-brand-700 dark:text-brand-300'
          : 'rounded px-1.5 py-0.5 text-surface-500 hover:text-surface-800 dark:hover:text-surface-200'
      }
    >
      {label}
    </button>
  );
  return (
    <nav className="flex flex-wrap items-center gap-1 text-sm">
      {crumb(t('Academics'), onHome, program === null)}
      {program && (
        <>
          <ChevronRight size={14} className="text-surface-400" />
          {crumb(program.name, onProgram, crumbSemester === null && crumbUnit === null)}
        </>
      )}
      {program && crumbSemester != null && (
        <>
          <ChevronRight size={14} className="text-surface-400" />
          {crumb(semesterLabel(crumbSemester.studyYear, crumbSemester.semester, lang), () => onSemester(crumbSemester), crumbUnit === null)}
        </>
      )}
      {program && crumbUnit != null && (
        <>
          <ChevronRight size={14} className="text-surface-400" />
          {crumb(crumbUnit === '' ? t('Uncategorized') : crumbUnit, () => onUnit(crumbUnit), true)}
        </>
      )}
    </nav>
  );
}

/**
 * ONE searchable control to pick the filière (feedback #510). It was a filter box plus a native
 * <select> — two widgets for one choice, and a dropdown that must be scrolled once the list is
 * long (real institutions run into the hundreds of programmes). Typing IS the filtering; code,
 * name, level and duration are all searched, so "ING", "master" or "3 yr" find it.
 */
function ProgramSelector({
  programs,
  selectedId,
  onSelect,
}: {
  programs: Program[];
  selectedId: string | null;
  onSelect: (id: string) => void;
}) {
  const { t } = useI18n();
  const options = useMemo(
    () => programs.map((p) => ({
      id: String(p.id),
      label: `${p.code} — ${p.name}`,
      hint: [p.level, t('{years} yr', { years: p.durationYears })].filter(Boolean).join(' · '),
    })),
    [programs, t],
  );
  return (
    <div className="w-full max-w-xl">
      <EntityPicker
        label={t('Program')}
        options={options}
        value={selectedId ?? ''}
        onChange={(id) => { if (id) onSelect(id); }}
        allowClear={false}
        placeholder={t('Search a program by name, code or level…')}
        emptyText={t('No program matches your search.')}
      />
    </div>
  );
}

function ModuleRow({
  module: m,
  totalHours,
  courses,
  expanded,
  query,
  canWriteModules,
  canWriteCourses,
  onToggle,
  onEdit,
  onDelete,
  onAddCourse,
  onEditCourse,
  onDeleteCourse,
}: {
  module: Module;
  totalHours: number;
  courses: Course[];
  expanded: boolean;
  query?: string;
  canWriteModules: boolean;
  canWriteCourses: boolean;
  onToggle: () => void;
  onEdit: () => void;
  onDelete: () => void;
  onAddCourse: () => void;
  onEditCourse: (c: Course) => void;
  onDeleteCourse: (c: Course) => void;
}) {
  const { t } = useI18n();
  return (
    <li>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 px-3 py-2.5">
        <button
          className="grid h-6 w-6 place-items-center text-surface-400 hover:text-surface-600 dark:hover:text-surface-200"
          onClick={onToggle}
          title={expanded ? t('Collapse') : t('Expand')}
        >
          <ChevronDown size={14} className={`transition-transform ${expanded ? '' : '-rotate-90'}`} />
        </button>
        <span className="font-mono text-xs text-surface-500"><Highlight text={m.code} query={query} /></span>
        <span className="font-medium"><Highlight text={m.name} query={query} /></span>
        <div className="ml-auto flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-surface-500">
          {totalHours > 0 && (
            <span className="inline-flex items-center gap-1">
              <Clock size={12} /> {totalHours}h
            </span>
          )}
          <span className="inline-flex items-center gap-1">
            <ListOrdered size={12} /> {t('{count} ECTS', { count: m.credits })}
          </span>
          {m.coefficient != null && <span>{t('{value} Coeff', { value: m.coefficient })}</span>}
          {m.regime && (
            <span className="inline-flex rounded bg-surface-100 px-1.5 py-0.5 text-xs font-medium text-surface-600 dark:bg-surface-800 dark:text-surface-300">
              {moduleRegimeLabel(m.regime)}
            </span>
          )}
        </div>
        <div className="flex items-center gap-1">
          {canWriteModules && (
            <>
              <button className="grid h-7 w-7 place-items-center rounded-lg text-surface-500 hover:bg-surface-100 dark:hover:bg-surface-800" title={t('Edit')} onClick={onEdit}>
                <Pencil size={14} />
              </button>
              <button
                className="grid h-7 w-7 place-items-center rounded-lg text-red-500 hover:bg-red-50 dark:hover:bg-red-500/10"
                title={t('Delete')}
                onClick={onDelete}
              >
                <Trash2 size={14} />
              </button>
            </>
          )}
          {canWriteCourses && (
            <button className="grid h-7 w-7 place-items-center rounded-lg text-brand-600 hover:bg-brand-50 dark:hover:bg-brand-500/10" title={t('Add Course')} onClick={onAddCourse}>
              <Plus size={14} />
            </button>
          )}
        </div>
      </div>
      {expanded && (
        <div className="border-t border-surface-100 bg-surface-50/50 dark:border-surface-800 dark:bg-surface-900/40">
          <div className="px-4 py-3">
            {courses.length === 0 ? (
              <p className="py-2 text-center text-sm text-surface-400">{t('No courses yet for this module.')}</p>
            ) : (
              <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-surface-200 text-left text-surface-500 dark:border-surface-800">
                    <th className="px-3 py-2 font-medium">{t('Code')}</th>
                    <th className="px-3 py-2 font-medium">{t('Name')}</th>
                    <th className="px-3 py-2 font-medium">{t('Type')}</th>
                    <th className="px-3 py-2 font-medium">{t('Credits')}</th>
                    <th className="px-3 py-2 font-medium">{t('Coefficient')}</th>
                    <th className="px-3 py-2 font-medium">{t('Hours / week')}</th>
                    <th className="px-3 py-2 font-medium text-right">{t('Actions')}</th>
                  </tr>
                </thead>
                <tbody>
                  {courses.map((c) => (
                    <tr key={c.id} className="border-b border-surface-100 last:border-0 dark:border-surface-800/60">
                      <td className="px-3 py-2 font-mono text-xs text-surface-500"><Highlight text={c.code} query={query} /></td>
                      <td className="px-3 py-2 font-medium">
                        <Link to={`/dashboard/courses/${c.id}`} className="text-brand-600 hover:underline dark:text-brand-400">
                          <Highlight text={c.name} query={query} />
                        </Link>
                      </td>
                      <td className="px-3 py-2 text-surface-600 dark:text-surface-300">
                        {c.type ? (
                          <span className="inline-flex rounded bg-brand-50 px-1.5 py-0.5 text-xs font-medium text-brand-700 dark:bg-brand-500/10 dark:text-brand-300">
                            {moduleRegimeLabel(c.type)}
                          </span>
                        ) : (
                          <span className="text-surface-400">—</span>
                        )}
                      </td>
                      <td className="px-3 py-2 text-surface-600 dark:text-surface-300">{c.credits}</td>
                      <td className="px-3 py-2 text-surface-600 dark:text-surface-300">{c.coefficient ?? '—'}</td>
                      <td className="px-3 py-2 text-surface-600 dark:text-surface-300">
                        {c.hours_per_week != null ? t('{hours}h/w', { hours: c.hours_per_week }) : '—'}
                      </td>
                      <td className="px-3 py-2" onClick={(e) => e.stopPropagation()}>
                        <div className="flex items-center justify-end gap-1">
                          {canWriteCourses && (
                            <>
                              <button className="grid h-7 w-7 place-items-center rounded-lg text-surface-500 hover:bg-surface-100 dark:hover:bg-surface-800" title={t('Edit')} onClick={() => onEditCourse(c)}>
                                <Pencil size={13} />
                              </button>
                              <button
                                className="grid h-7 w-7 place-items-center rounded-lg text-red-500 hover:bg-red-50 dark:hover:bg-red-500/10"
                                title={t('Delete')}
                                onClick={() => onDeleteCourse(c)}
                              >
                                <Trash2 size={13} />
                              </button>
                            </>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              </div>
            )}
            {canWriteCourses && (
              <button className="mt-2 inline-flex items-center gap-1.5 text-sm font-semibold text-brand-600 hover:underline dark:text-brand-300" onClick={onAddCourse}>
                <Plus size={14} /> {t('Add Course')}
              </button>
            )}
          </div>
        </div>
      )}
    </li>
  );
}

/** Read-only fallback for scoped roles: their own courses grouped by module. */
function ReadOnlyCourses({ courses, searching, query }: { courses: Array<[string, Course[]]>; searching: boolean; query: string }) {
  const { t } = useI18n();
  if (courses.length === 0) {
    return (
      <div className="card flex flex-col items-center gap-2 py-14 text-center">
        <BookMarked size={28} className="text-surface-400" />
        <p className="text-sm text-surface-500">{searching ? t('No courses match your search.') : t('No courses available.')}</p>
      </div>
    );
  }
  return (
    <div className="space-y-3">
      <h2 className="text-lg font-semibold">{t('My Courses')}</h2>
      {courses.map(([moduleName, list]) => (
        <section key={moduleName} className="card p-0 overflow-hidden">
          <header className="border-b border-surface-100 px-4 py-3 font-semibold dark:border-surface-800"><Highlight text={moduleName} query={query} /></header>
          <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-surface-200 text-left text-surface-500 dark:border-surface-800">
                <th className="px-4 py-2 font-medium">{t('Code')}</th>
                <th className="px-4 py-2 font-medium">{t('Name')}</th>
                <th className="px-4 py-2 font-medium">{t('Type')}</th>
                <th className="px-4 py-2 font-medium">{t('Credits')}</th>
                <th className="px-4 py-2 font-medium">{t('Coefficient')}</th>
                <th className="px-4 py-2 font-medium">{t('Hours / week')}</th>
              </tr>
            </thead>
            <tbody>
              {list.map((c) => (
                <tr key={c.id} className="border-b border-surface-100 last:border-0 dark:border-surface-800/60">
                  <td className="px-4 py-2 font-mono text-xs text-surface-500"><Highlight text={c.code} query={query} /></td>
                  <td className="px-4 py-2 font-medium"><Highlight text={c.name} query={query} /></td>
                  <td className="px-4 py-2 text-surface-600 dark:text-surface-300">
                    {c.type ? (
                      <span className="inline-flex rounded bg-brand-50 px-1.5 py-0.5 text-xs font-medium text-brand-700 dark:bg-brand-500/10 dark:text-brand-300">
                        {moduleRegimeLabel(c.type)}
                      </span>
                    ) : (
                      <span className="text-surface-400">—</span>
                    )}
                  </td>
                  <td className="px-4 py-2 text-surface-600 dark:text-surface-300">{c.credits}</td>
                  <td className="px-4 py-2 text-surface-600 dark:text-surface-300">{c.coefficient ?? '—'}</td>
                  <td className="px-4 py-2 text-surface-600 dark:text-surface-300">
                    {c.hours_per_week != null ? t('{hours}h/w', { hours: c.hours_per_week }) : '—'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          </div>
        </section>
      ))}
    </div>
  );
}

/** Emphasises the part of `text` that matches the search query. */
function Highlight({ text, query }: { text: string; query?: string }) {
  const q = (query ?? '').trim().toLowerCase();
  if (!q) return <>{text}</>;
  const idx = text.toLowerCase().indexOf(q);
  if (idx === -1) return <>{text}</>;
  return (
    <>
      {text.slice(0, idx)}
      <mark className="rounded bg-amber-200/70 px-0.5 dark:bg-amber-400/30">{text.slice(idx, idx + q.length)}</mark>
      {text.slice(idx + q.length)}
    </>
  );
}

/** One figure in the program overview strip. */
function Stat({ icon, label, value, warn }: { icon: React.ReactNode; label: string; value: number | string; warn?: boolean }) {
  return (
    <div className="flex items-center gap-2">
      <span className={`grid h-8 w-8 shrink-0 place-items-center rounded-lg ${warn ? 'bg-amber-50 text-amber-600 dark:bg-amber-500/10 dark:text-amber-400' : 'bg-surface-100 text-surface-500 dark:bg-surface-800'}`}>
        {icon}
      </span>
      <div className="min-w-0">
        <p className="text-lg font-bold leading-tight">{value}</p>
        <p className={`truncate text-xs ${warn ? 'text-amber-600 dark:text-amber-400' : 'text-surface-500'}`}>{label}</p>
      </div>
    </div>
  );
}

function DeleteConfirm({
  kind,
  label,
  code,
  onCancel,
  onConfirm,
}: {
  kind: 'program' | 'module';
  label: string;
  code: string;
  onCancel: () => void;
  onConfirm: () => void | Promise<void>;
}) {
  const [busy, setBusy] = useState(false);
  const { t, rich } = useI18n();
  const values = { name: (c: React.ReactNode) => <span className="font-medium">{c}</span>, program: label, module: label, code };
  return (
    <Overlay onClose={onCancel}>
      <div className="w-full max-w-sm space-y-4 rounded-xl bg-white p-6 shadow-xl dark:bg-surface-900">
        <h2 className="text-lg font-semibold">{kind === 'program' ? t('Delete program?') : t('Delete module?')}</h2>
        <p className="text-sm text-surface-600 dark:text-surface-300">
          {kind === 'program'
            ? rich('This removes <name>{program}</name> ({code}). Its modules and courses are kept but detached. This cannot be undone.', values)
            : rich('This removes <name>{module}</name> ({code}). Its courses are kept but detached. This cannot be undone.', values)}
        </p>
        <div className="flex justify-end gap-2 pt-2">
          <button className="rounded-lg px-4 py-2.5 text-sm font-semibold text-surface-600 hover:bg-surface-100 dark:hover:bg-surface-800" onClick={onCancel} disabled={busy}>
            {t('Cancel')}
          </button>
          <button
            className="inline-flex items-center rounded-lg bg-red-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-red-700 disabled:opacity-60"
            onClick={async () => {
              setBusy(true);
              await onConfirm();
            }}
            disabled={busy}
          >
            {busy ? <Loader2 size={16} className="mr-1.5 animate-spin" /> : <Trash2 size={16} className="mr-1.5" />}
            {t('Delete')}
          </button>
        </div>
      </div>
    </Overlay>
  );
}

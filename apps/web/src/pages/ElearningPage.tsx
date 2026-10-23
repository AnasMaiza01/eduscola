import { useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { BookMarked, ChevronDown, ChevronRight, ExternalLink, Hash, Loader2, MonitorPlay, Search, Users } from 'lucide-react';
import {
  apiListCourses, Course, apiListClasses, ClassItem, apiListAllCourseTeachers, CourseTeacherAssignment,
  apiListModules, Module,
} from '../api';
import { useAcademicYear } from '../academic-year';
import { useAuth } from '../auth';
import { useI18n } from '../i18n';
import { CourseFilesTab } from '../components/CourseFilesTab';
import { classStudyYear, programmeCoursesFor } from './ClassesPage';

/**
 * E-Learning (/dashboard/elearning) — classes and their subject channels, the
 * way Teams shows teams and channels (feedback #401: "the admin should see the
 * classes, and for every class he sees the canals (canal for every subject)…
 * the teacher can manage the canal of the subject he teaches").
 *
 * A CHANNEL is a (class, subject) pair. It is not a new entity: materials
 * already carry `class_id` (a file posted in one class's channel is not seen
 * by the parallel class), and `GET/POST /materials?classId=` is already
 * scope-checked per class AND per course. This page only changes how you get
 * there — the flat course list it replaced listed every subject of the school
 * (842 on iteam_university) in one column, which is what the report calls
 * "so huge".
 *
 * Which channels a class shows:
 *  - the class's affectations (`classes__class_course_teacher`, one row per
 *    subject that HAS a teacher) — the teacher is named on the channel;
 *  - for staff, the programme's remaining subjects for the class's study year
 *    (same derivation as the class page's Matières tab), shown as unstaffed;
 *  - only subjects the caller may open: `GET /courses` is already narrowed
 *    by ScopeService to the courses a teacher teaches / a student follows, so
 *    a channel outside that list would only ever 403 and is not offered.
 * Classes come from `GET /classes`, also scoped (a teacher: the classes they
 * teach in; a student: their own). Nothing new server-side.
 */
type Channel = { key: string; course: Course; teacherName: string | null };

export function ElearningPage() {
  const { t, plural } = useI18n();
  const { academicYearId } = useAcademicYear();
  const { user } = useAuth();
  const staff = user?.role === 'Admin' || user?.role === 'Manager';

  const [classes, setClasses] = useState<ClassItem[]>([]);
  const [courses, setCourses] = useState<Course[]>([]);
  const [assignments, setAssignments] = useState<CourseTeacherAssignment[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [openClassId, setOpenClassId] = useState<string | null>(null);
  const [selected, setSelected] = useState<{ classId: string; courseId: string } | null>(null);
  // ?class=&course= opens one subject's channel directly (the student's
  // "Mes cours" cards link here, feedback #448). Consumed once, on first load.
  const [searchParams] = useSearchParams();
  const [deepLink, setDeepLink] = useState<{ classId: string; courseId: string } | null>(() => {
    const classId = searchParams.get('class');
    const courseId = searchParams.get('course');
    return classId && courseId ? { classId, courseId } : null;
  });
  /* Programme modules per class, fetched lazily when a staff member opens a
     class — needed only to list the subjects nobody has been assigned to. */
  const [modulesByProgram, setModulesByProgram] = useState<Map<string, Module[]>>(new Map());

  useEffect(() => {
    let live = true;
    setLoading(true);
    setError(null);
    setModulesByProgram(new Map());
    Promise.all([
      apiListClasses(academicYearId),
      // Not year-filtered: GET /courses is already scoped to what the caller
      // teaches/follows, and a class's subjects often point at a course stamped
      // with an earlier year (iteam's Audexy import) — the filter hid 11 of 12.
      apiListCourses(),
      // Affectations are optional context: without them the channels are the
      // subjects the caller may open, just with no teacher named.
      apiListAllCourseTeachers().catch(() => [] as CourseTeacherAssignment[]),
    ])
      .then(([cls, crs, asg]) => {
        if (!live) return;
        setClasses(cls);
        setCourses(crs);
        setAssignments(asg);
        setOpenClassId((prev) => (prev && cls.some((c) => String(c.id) === prev) ? prev : cls[0] ? String(cls[0].id) : null));
        setSelected(null);
        if (deepLink && cls.some((c) => String(c.id) === deepLink.classId)) {
          setOpenClassId(deepLink.classId);
          setSelected(deepLink);
          setDeepLink(null);
        }
      })
      .catch((e) => { if (live) setError((e as Error).message); })
      .finally(() => { if (live) setLoading(false); });
    return () => { live = false; };
  }, [academicYearId]);

  const openClass = useMemo(() => classes.find((c) => String(c.id) === openClassId) ?? null, [classes, openClassId]);

  useEffect(() => {
    const programId = openClass?.program_id ? String(openClass.program_id) : null;
    if (!staff || !programId || modulesByProgram.has(programId)) return;
    let live = true;
    apiListModules({ programId, academicYearId })
      .then((mods) => { if (live) setModulesByProgram((m) => new Map(m).set(programId, mods)); })
      .catch(() => { if (live) setModulesByProgram((m) => new Map(m).set(programId, [])); });
    return () => { live = false; };
  }, [staff, openClass, academicYearId, modulesByProgram]);

  const courseById = useMemo(() => new Map(courses.map((c) => [String(c.id), c])), [courses]);

  const channelsOf = useMemo(() => {
    const out = new Map<string, Channel[]>();
    for (const k of classes) {
      const classId = String(k.id);
      const list: Channel[] = [];
      const seen = new Set<string>();
      for (const a of assignments) {
        if (String(a.classId) !== classId) continue;
        const course = courseById.get(String(a.courseId));
        if (!course || seen.has(String(course.id))) continue;
        seen.add(String(course.id));
        list.push({ key: `${classId}:${course.id}`, course, teacherName: a.teacherName ?? null });
      }
      if (staff && k.program_id) {
        const mods = modulesByProgram.get(String(k.program_id));
        if (mods) {
          const moduleById = new Map(mods.map((m) => [String(m.id), m]));
          for (const course of programmeCoursesFor(courses, moduleById, String(k.program_id), classStudyYear(k.level ?? null))) {
            if (seen.has(String(course.id))) continue;
            seen.add(String(course.id));
            list.push({ key: `${classId}:${course.id}`, course, teacherName: null });
          }
        }
      }
      list.sort((a, b) => a.course.name.localeCompare(b.course.name));
      out.set(classId, list);
    }
    return out;
  }, [classes, assignments, courseById, courses, staff, modulesByProgram]);

  // Land on the first channel of the open class so the page opens on content.
  useEffect(() => {
    if (!openClassId) return;
    const list = channelsOf.get(openClassId) ?? [];
    if (selected && selected.classId === openClassId && list.some((ch) => String(ch.course.id) === selected.courseId)) return;
    if (list[0]) setSelected({ classId: openClassId, courseId: String(list[0].course.id) });
  }, [openClassId, channelsOf, selected]);

  const filteredClasses = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return classes;
    return classes.filter((k) =>
      k.name.toLowerCase().includes(q)
      || (k.program_name ?? '').toLowerCase().includes(q)
      || (channelsOf.get(String(k.id)) ?? []).some((ch) => ch.course.name.toLowerCase().includes(q) || (ch.teacherName ?? '').toLowerCase().includes(q)));
  }, [classes, query, channelsOf]);

  const selectedClass = selected ? classes.find((k) => String(k.id) === selected.classId) ?? null : null;
  const selectedChannel = selected ? (channelsOf.get(selected.classId) ?? []).find((ch) => String(ch.course.id) === selected.courseId) ?? null : null;

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <div>
        <h1 className="flex items-center gap-2 text-2xl font-bold tracking-tight">
          <MonitorPlay size={22} className="text-brand-600 dark:text-brand-400" /> {t('E-Learning')}
        </h1>
        <p className="mt-1 text-surface-500">
          {t('Each class has one channel per subject: the teacher’s materials and messages are posted there for the students of the class.')}
        </p>
      </div>

      {error && (
        <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-300">{error}</p>
      )}

      {loading ? (
        <div className="card flex items-center justify-center gap-2 py-16 text-surface-500">
          <Loader2 size={18} className="animate-spin" /> {t('Loading…')}
        </div>
      ) : classes.length === 0 ? (
        <div className="card flex flex-col items-center gap-2 py-16 text-center">
          <BookMarked size={24} className="text-surface-300 dark:text-surface-600" />
          <p className="text-sm text-surface-500">{t('No class available for this academic year.')}</p>
        </div>
      ) : (
        <div className="grid gap-6 lg:grid-cols-[minmax(0,20rem)_minmax(0,1fr)]">
          <div className="card space-y-3 self-start p-3">
            <label className="relative block">
              <Search size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-surface-400" />
              <input
                className="field pl-9"
                type="search"
                placeholder={t('Search a class or a subject…')}
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
            </label>
            <p className="px-1 text-xs text-surface-400">
              {plural(filteredClasses.length, { one: '{count} class of {total}', other: '{count} classes of {total}' }, { total: classes.length })}
            </p>
            <ul className="max-h-[32rem] space-y-0.5 overflow-y-auto">
              {filteredClasses.map((k) => {
                const classId = String(k.id);
                const open = classId === openClassId;
                const channels = channelsOf.get(classId) ?? [];
                const loadingChannels = staff && !!k.program_id && !modulesByProgram.has(String(k.program_id));
                return (
                  <li key={classId}>
                    <button
                      type="button"
                      onClick={() => setOpenClassId(open ? null : classId)}
                      aria-expanded={open}
                      className={
                        'flex w-full items-center gap-2 rounded-lg px-2 py-2 text-left text-sm transition ' +
                        (open ? 'bg-surface-100 font-semibold dark:bg-surface-800' : 'text-surface-700 hover:bg-surface-100 dark:text-surface-300 dark:hover:bg-surface-800')
                      }
                    >
                      {open ? <ChevronDown size={14} className="shrink-0 text-surface-400" /> : <ChevronRight size={14} className="shrink-0 text-surface-400" />}
                      <Users size={14} className="shrink-0 text-brand-600 dark:text-brand-400" />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate">{k.name}</span>
                        {k.program_name && <span className="block truncate text-xs font-normal text-surface-400">{k.program_name}</span>}
                      </span>
                      <span className="shrink-0 rounded-full bg-surface-100 px-1.5 text-[11px] tabular-nums text-surface-500 dark:bg-surface-800 dark:text-surface-400">{channels.length}</span>
                    </button>
                    {open && (
                      <ul className="ml-5 mt-0.5 space-y-0.5 border-l border-surface-200 pl-2 dark:border-surface-800">
                        {channels.map((ch) => {
                          const active = selected?.classId === classId && selected.courseId === String(ch.course.id);
                          return (
                            <li key={ch.key}>
                              <button
                                type="button"
                                onClick={() => setSelected({ classId, courseId: String(ch.course.id) })}
                                className={
                                  'flex w-full items-start gap-1.5 rounded-md px-2 py-1.5 text-left text-sm transition ' +
                                  (active
                                    ? 'bg-brand-50 font-medium text-brand-700 dark:bg-brand-500/10 dark:text-brand-300'
                                    : 'text-surface-600 hover:bg-surface-100 dark:text-surface-300 dark:hover:bg-surface-800')
                                }
                              >
                                <Hash size={13} className="mt-0.5 shrink-0 text-surface-400" />
                                <span className="min-w-0 flex-1">
                                  <span className="block truncate">{ch.course.name}</span>
                                  <span className={'block truncate text-xs font-normal ' + (ch.teacherName ? 'text-surface-400' : 'text-amber-600 dark:text-amber-400')}>
                                    {ch.teacherName ?? t('channel::No teacher')}
                                  </span>
                                </span>
                              </button>
                            </li>
                          );
                        })}
                        {channels.length === 0 && (
                          <li className="px-2 py-2 text-xs text-surface-400">
                            {loadingChannels ? t('Loading…') : staff ? t('No subject: assign teachers in Pédagogiques → Group assignments.') : t('No channel available in this class.')}
                          </li>
                        )}
                      </ul>
                    )}
                  </li>
                );
              })}
              {filteredClasses.length === 0 && (
                <li className="px-3 py-6 text-center text-sm text-surface-400">{t('No class matches.')}</li>
              )}
            </ul>
          </div>

          <div className="space-y-3">
            {selectedClass && selectedChannel ? (
              <>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="min-w-0">
                    <p className="truncate text-xs font-medium uppercase tracking-wide text-surface-400">{selectedClass.name}</p>
                    <h2 className="flex items-center gap-1.5 truncate text-lg font-semibold">
                      <Hash size={16} className="shrink-0 text-surface-400" /> {selectedChannel.course.name}
                    </h2>
                    <p className="truncate text-xs text-surface-400">
                      {selectedChannel.course.code}
                      {' · '}{selectedChannel.teacherName ?? t('channel::No teacher assigned')}
                    </p>
                  </div>
                  <Link
                    to={`/dashboard/courses/${selectedChannel.course.id}`}
                    className="inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-sm font-medium text-brand-700 hover:bg-brand-50 dark:text-brand-300 dark:hover:bg-brand-500/10"
                  >
                    <ExternalLink size={14} /> {t('Open the subject')}
                  </Link>
                </div>
                {/* Keyed on the channel so switching remounts the feed and
                    refetches rather than showing the previous channel's files. */}
                <CourseFilesTab key={selectedChannel.key} courseId={String(selectedChannel.course.id)} classId={selectedChannel.key.split(':')[0]} />
              </>
            ) : (
              <div className="card flex flex-col items-center gap-2 py-16 text-center">
                <Hash size={24} className="text-surface-300 dark:text-surface-600" />
                <p className="text-sm text-surface-500">{t('Choose a class, then a subject channel.')}</p>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

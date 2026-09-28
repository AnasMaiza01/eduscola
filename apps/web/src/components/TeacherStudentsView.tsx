import { useEffect, useMemo, useState } from 'react';
import { BookOpen, ChevronDown, ChevronRight, GraduationCap, Loader2, Mail, Search, Users, X } from 'lucide-react';
import {
  apiGetClassStudents,
  apiListAllCourseTeachers,
  apiListClasses,
  apiTeacherMe,
  ClassItem,
  CourseTeacherAssignment,
  RosterStudent,
} from '../api';
import { useAcademicYear } from '../academic-year';
import { useI18n } from '../i18n';
import { StudentAvatar } from './StudentAvatar';

/**
 * "My students" for a TEACHER: the students of the classes they teach,
 * grouped BY CLASS, with the subjects they teach there — rather than the flat,
 * class-less list the staff page shows (which is all a teacher used to get).
 *
 * Everything it reads is already scoped server-side: `GET /classes` returns only
 * the classes the teacher teaches (ScopeService class authority, incl. the
 * (classe, matière, enseignant) affectations), each roster is
 * `GET /classes/:id/students` (assertClass), and `GET /classes/course-teachers`
 * returns the affectations of those classes. The teacher's own record
 * (`/portal/teacher/me`) is only used to highlight THEIR subjects and is
 * best-effort — on a tier without the teacher portal the page still works, it
 * just lists every subject of the class.
 */
interface ClassGroup {
  cls: ClassItem;
  students: RosterStudent[];
  subjects: string[];
  error: boolean;
}

const ROSTER_BATCH = 5; // rosters are one request per class — keep bursts small

/** "NOM Prénom" and "Prénom NOM" sort the same way a class list is read: by name, case-insensitively. */
const byName = (a: RosterStudent, b: RosterStudent) =>
  (a.name ?? '').localeCompare(b.name ?? '', 'fr', { sensitivity: 'base' });

export function TeacherStudentsView() {
  const { t } = useI18n();
  const { academicYearId, selected } = useAcademicYear();
  const [groups, setGroups] = useState<ClassGroup[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [classFilter, setClassFilter] = useState('');
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());

  useEffect(() => {
    let live = true;
    setGroups(null);
    setError(null);
    (async () => {
      try {
        const [classes, assignments, me] = await Promise.all([
          apiListClasses(academicYearId),
          apiListAllCourseTeachers().catch(() => [] as CourseTeacherAssignment[]),
          apiTeacherMe().then((r) => r.teacher).catch(() => null),
        ]);
        const myId = me?.id != null ? String(me.id) : null;
        const subjectsOf = (classId: string) => {
          const rows = assignments.filter((a) => String(a.classId) === classId);
          const mine = myId ? rows.filter((a) => String(a.teacherId) === myId) : rows;
          return [...new Set(mine.map((a) => a.courseName).filter((n): n is string => Boolean(n)))].sort((a, b) => a.localeCompare(b, 'fr'));
        };
        const sorted = [...classes].sort((a, b) => a.name.localeCompare(b.name, 'fr', { numeric: true }));
        const out: ClassGroup[] = [];
        for (let i = 0; i < sorted.length; i += ROSTER_BATCH) {
          const batch = sorted.slice(i, i + ROSTER_BATCH);
          const rosters = await Promise.all(
            batch.map((c) => apiGetClassStudents(String(c.id)).then((s) => ({ s, err: false })).catch(() => ({ s: [] as RosterStudent[], err: true }))),
          );
          batch.forEach((cls, k) => out.push({ cls, students: [...rosters[k].s].sort(byName), subjects: subjectsOf(String(cls.id)), error: rosters[k].err }));
          if (!live) return;
        }
        if (live) setGroups(out);
      } catch (e) {
        if (live) setError((e as Error).message);
      }
    })();
    return () => {
      live = false;
    };
  }, [academicYearId]);

  const q = query.trim().toLowerCase();
  const visible = useMemo(() => {
    if (!groups) return [];
    return groups
      .filter((g) => !classFilter || String(g.cls.id) === classFilter)
      .map((g) => ({
        ...g,
        shown: q ? g.students.filter((s) => `${s.name ?? ''} ${s.email ?? ''}`.toLowerCase().includes(q)) : g.students,
      }))
      .filter((g) => !q || g.shown.length > 0);
  }, [groups, classFilter, q]);

  const totals = useMemo(() => {
    const ids = new Set<string>();
    const subjects = new Set<string>();
    for (const g of groups ?? []) {
      g.students.forEach((s) => ids.add(String(s.id)));
      g.subjects.forEach((s) => subjects.add(s));
    }
    return { classes: groups?.length ?? 0, students: ids.size, subjects: subjects.size };
  }, [groups]);

  const toggle = (id: string) =>
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  const allCollapsed = visible.length > 0 && visible.every((g) => collapsed.has(String(g.cls.id)));

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">{t('My Students')}</h1>
        <p className="mt-1 text-surface-500">
          {t('The students of the classes you teach, class by class.')}
          {selected ? <span className="text-surface-400"> · {selected.name}</span> : null}
        </p>
      </div>

      {error && (
        <div className="rounded-lg border border-red-300 bg-red-50 p-3 text-sm text-red-700 dark:border-red-500/40 dark:bg-red-500/10 dark:text-red-300">{error}</div>
      )}

      {!groups && !error ? (
        <div className="flex items-center justify-center p-12 text-surface-500">
          <Loader2 className="animate-spin" />
        </div>
      ) : groups && groups.length === 0 ? (
        <div className="card flex flex-col items-center gap-2 p-10 text-center">
          <GraduationCap size={28} className="text-surface-400" />
          <p className="font-semibold">{t('You are not assigned to any class for this academic year.')}</p>
          <p className="max-w-md text-sm text-surface-500">
            {t('Your classes appear here once the administration assigns you a subject in a class (Pédagogiques → Affectation).')}
          </p>
        </div>
      ) : groups ? (
        <>
          <div className="grid gap-3 sm:grid-cols-3">
            <Stat icon={<GraduationCap size={18} />} label={t('Classes')} value={totals.classes} />
            <Stat icon={<Users size={18} />} label={t('Students')} value={totals.students} />
            <Stat icon={<BookOpen size={18} />} label={t('Subjects I teach')} value={totals.subjects} />
          </div>

          <div className="card flex flex-wrap items-center gap-3 p-3">
            <div className="relative min-w-[14rem] flex-1">
              <Search size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-surface-400" />
              <input
                className="field w-full pl-9 pr-8"
                placeholder={t('Search a student by name or e-mail…')}
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
              {query && (
                <button type="button" onClick={() => setQuery('')} className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-1 text-surface-400 hover:text-surface-600" aria-label={t('Clear')}>
                  <X size={14} />
                </button>
              )}
            </div>
            <select className="field w-auto" value={classFilter} onChange={(e) => setClassFilter(e.target.value)} aria-label={t('Class')}>
              <option value="">{t('All my classes')}</option>
              {groups.map((g) => (
                <option key={g.cls.id} value={String(g.cls.id)}>
                  {g.cls.name} ({g.students.length})
                </option>
              ))}
            </select>
            <button
              type="button"
              className="text-sm font-semibold text-brand-600 hover:underline dark:text-brand-400"
              onClick={() => setCollapsed(allCollapsed ? new Set() : new Set(visible.map((g) => String(g.cls.id))))}
            >
              {allCollapsed ? t('Expand all') : t('Collapse all')}
            </button>
          </div>

          {visible.length === 0 ? (
            <p className="card p-6 text-center text-sm text-surface-500">{t('No student matches this search.')}</p>
          ) : (
            <div className="space-y-4">
              {visible.map((g) => {
                const id = String(g.cls.id);
                const open = !collapsed.has(id);
                const meta = [g.cls.program_name, g.cls.level].filter(Boolean).join(' · ');
                return (
                  <section key={id} className="card overflow-hidden p-0">
                    <button
                      type="button"
                      onClick={() => toggle(id)}
                      className="flex w-full flex-wrap items-center gap-x-3 gap-y-2 bg-surface-50 px-4 py-3 text-left hover:bg-surface-100 dark:bg-surface-800/40 dark:hover:bg-surface-800"
                      aria-expanded={open}
                    >
                      {open ? <ChevronDown size={16} className="text-surface-400" /> : <ChevronRight size={16} className="text-surface-400" />}
                      <div className="min-w-0 flex-1">
                        <p className="font-semibold">{g.cls.name}</p>
                        {meta && <p className="truncate text-xs text-surface-500">{meta}</p>}
                      </div>
                      {g.subjects.length > 0 && (
                        <div className="flex flex-wrap gap-1.5">
                          {g.subjects.map((s) => (
                            <span key={s} className="rounded-full bg-brand-50 px-2 py-0.5 text-xs font-medium text-brand-700 dark:bg-brand-500/10 dark:text-brand-300">
                              {s}
                            </span>
                          ))}
                        </div>
                      )}
                      <span className="rounded-full bg-surface-200 px-2.5 py-0.5 text-xs font-semibold tabular-nums text-surface-700 dark:bg-surface-700 dark:text-surface-200">
                        {q ? `${g.shown.length} / ${g.students.length}` : g.students.length} {t(g.students.length === 1 ? 'student' : 'students')}
                      </span>
                    </button>
                    {open &&
                      (g.error ? (
                        <p className="px-4 py-4 text-sm text-red-600 dark:text-red-400">{t('Could not load this class list.')}</p>
                      ) : g.shown.length === 0 ? (
                        <p className="px-4 py-4 text-sm text-surface-500">{t('No students in this class yet.')}</p>
                      ) : (
                        <table className="w-full text-sm">
                          <thead className="border-b border-surface-200 text-left text-xs uppercase tracking-wide text-surface-500 dark:border-surface-800">
                            <tr>
                              <th className="w-12 px-4 py-2 font-medium">#</th>
                              <th className="px-4 py-2 font-medium">{t('Name')}</th>
                              <th className="hidden px-4 py-2 font-medium sm:table-cell">{t('Email')}</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-surface-100 dark:divide-surface-800">
                            {g.shown.map((s, i) => (
                              <tr key={s.id}>
                                <td className="px-4 py-2 tabular-nums text-surface-400">{i + 1}</td>
                                <td className="px-4 py-2">
                                  <div className="flex items-center gap-2.5">
                                    <StudentAvatar name={s.name} size="sm" />
                                    <div className="min-w-0">
                                      <p className="truncate font-medium">{s.name ?? `#${s.id}`}</p>
                                      {s.email && <p className="truncate text-xs text-surface-500 sm:hidden">{s.email}</p>}
                                    </div>
                                  </div>
                                </td>
                                <td className="hidden px-4 py-2 sm:table-cell">
                                  {s.email ? (
                                    <a href={`mailto:${s.email}`} className="inline-flex items-center gap-1.5 text-surface-600 hover:text-brand-600 dark:text-surface-300">
                                      <Mail size={13} /> {s.email}
                                    </a>
                                  ) : (
                                    <span className="text-surface-400">—</span>
                                  )}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      ))}
                  </section>
                );
              })}
            </div>
          )}
        </>
      ) : null}
    </div>
  );
}

function Stat({ icon, label, value }: { icon: React.ReactNode; label: string; value: number }) {
  return (
    <div className="card flex items-center gap-3 p-4">
      <span className="grid h-10 w-10 place-items-center rounded-lg bg-brand-50 text-brand-600 dark:bg-brand-500/10 dark:text-brand-300">{icon}</span>
      <div>
        <p className="text-2xl font-bold tabular-nums">{value}</p>
        <p className="text-xs text-surface-500">{label}</p>
      </div>
    </div>
  );
}

import { useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { BookMarked, Plus, Loader2, Pencil, Trash2, ChevronLeft, ChevronRight, Search } from 'lucide-react';
import { apiListCourses, apiListTeachers, apiListModules, apiDeleteCourse, Course, Teacher, Module, courseTeacherNames
} from '../api';
import { CourseModal, CourseDeleteConfirm } from '../components/CourseModal';
import { useSubscription } from '../subscription';
import { useModuleLabel } from '../hooks/useModuleLabel';
import { useAcademicYear } from '../academic-year';
import { useI18n } from '../i18n';

const PAGE_SIZE = 6;

/**
 * Courses management: paginated + filterable list (code, name, module, type,
 * weekly hours, teacher) + a shared create/edit modal + delete confirmation.
 * Talks ONLY to the gateway (/courses, /teachers, /modules); the teacher and
 * module names shown are resolved server-side over the bus.
 *
 * Arriving at /dashboard/courses?module=<id>&program=<id> (the "Add course"
 * button on a module detail page) auto-opens the create modal pre-filled with
 * that module/program.
 */
export function CoursesPage() {
  const { t, plural } = useI18n();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  // Role-aware heading: "Courses" for staff, "My Courses" for a teacher or
  // student, "My Children's Courses" for a parent — one route, one page.
  const moduleTitle = useModuleLabel('courses');
  // Students/parents reach this page read-only: the API filters their rows,
  // and `canWrite` hides every mutating control (the backend enforces too).
  const mayWrite = useSubscription().canWrite('courses');
  // Courses are scoped to the header's selected year.
  const { academicYearId } = useAcademicYear();

  // Consume the ?module=/?program= prefill exactly once (used by the module
  // detail "Add course" button) — then the URL is cleaned up.
  const [prefill] = useState<{ program: string | null; module: string | null } | null>(() => {
    const program = searchParams.get('program');
    const module = searchParams.get('module');
    return program || module ? { program, module } : null;
  });

  const [courses, setCourses] = useState<Course[]>([]);
  const [teachers, setTeachers] = useState<Teacher[]>([]);
  const [modules, setModules] = useState<Module[]>([]);
  const [nameFilter, setNameFilter] = useState('');
  const [moduleFilter, setModuleFilter] = useState('');
  const [teacherFilter, setTeacherFilter] = useState('');
  const [typeFilter, setTypeFilter] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [page, setPage] = useState(1);

  const [editing, setEditing] = useState<{ course: Course | null } | null>(null);
  const [deleting, setDeleting] = useState<Course | null>(null);

  async function reload() {
    setLoading(true);
    setError(null);
    try {
      setCourses(
        await apiListCourses({
          academicYearId,
          name: nameFilter.trim() || undefined,
          type: typeFilter || undefined,
          moduleId: moduleFilter || undefined,
          teacherId: teacherFilter || undefined,
        }),
      );
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }

  // Reference data for the filters + the modal's dropdowns.
  useEffect(() => {
    apiListTeachers({ academicYearId }).then(setTeachers).catch(() => setTeachers([]));
    apiListModules().then(setModules).catch(() => setModules([]));
  }, [academicYearId]);

  // Debounce the text filter; the selects refetch immediately.
  useEffect(() => {
    const t = setTimeout(reload, 200);
    return () => clearTimeout(t);
  }, [nameFilter, moduleFilter, teacherFilter, typeFilter, academicYearId]); // eslint-disable-line react-hooks/exhaustive-deps

  // Auto-open the pre-filled "Add course" modal once, then drop the query params.
  useEffect(() => {
    if (prefill) {
      setEditing({ course: null });
      setSearchParams({}, { replace: true });
    }
  }, [prefill]); // eslint-disable-line react-hooks/exhaustive-deps

  const pageCount = Math.max(1, Math.ceil(courses.length / PAGE_SIZE));
  const current = useMemo(() => courses.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE), [courses, page]);
  useEffect(() => {
    if (page > pageCount) setPage(pageCount);
  }, [page, pageCount]);

  async function onDeleteConfirmed() {
    if (!deleting) return;
    try {
      await apiDeleteCourse(deleting.id);
      setDeleting(null);
      await reload();
    } catch (e) {
      setError((e as Error).message);
      setDeleting(null);
    }
  }

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">{moduleTitle}</h1>
          <p className="mt-1 text-surface-500">{t("Manage your school's course catalog.")}</p>
        </div>
        {mayWrite && (
          <button className="btn-primary" onClick={() => setEditing({ course: null })}>
            <Plus size={16} className="mr-1.5" /> {t('Add Course')}
          </button>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <div className="card flex flex-1 min-w-[14rem] items-center gap-2">
          <Search size={16} className="text-surface-400" />
          <input
            className="field border-0 bg-transparent p-0 focus:ring-0"
            placeholder={t('Search by name or code…')}
            value={nameFilter}
            onChange={(e) => {
              setNameFilter(e.target.value);
              setPage(1);
            }}
          />
        </div>
        <select className="field max-w-[15rem]" value={moduleFilter} onChange={(e) => { setModuleFilter(e.target.value); setPage(1); }}>
          <option value="">{t('All modules')}</option>
          {modules.map((m) => (
            <option key={m.id} value={m.id}>
              {m.code} — {m.name}
            </option>
          ))}
        </select>
        <select className="field max-w-[13rem]" value={teacherFilter} onChange={(e) => { setTeacherFilter(e.target.value); setPage(1); }}>
          <option value="">{t('All teachers')}</option>
          {teachers.map((tc) => (
            <option key={tc.id} value={tc.id}>
              {tc.name}
            </option>
          ))}
        </select>
        <select className="field max-w-[9rem]" value={typeFilter} onChange={(e) => { setTypeFilter(e.target.value); setPage(1); }}>
          <option value="">{t('All types')}</option>
          <option value="CM">CM</option>
          <option value="TD">TD</option>
          <option value="TP">TP</option>
        </select>
      </div>

      {error && (
        <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-300">
          {error}
        </p>
      )}

      <div className="card p-0 overflow-hidden">
        {loading ? (
          <div className="flex items-center justify-center gap-2 py-12 text-surface-500">
            <Loader2 size={18} className="animate-spin" /> {t('Loading…')}
          </div>
        ) : courses.length === 0 ? (
          <div className="flex flex-col items-center gap-2 py-12 text-center">
            <BookMarked size={26} className="text-surface-400" />
            <p className="text-sm text-surface-500">
              {nameFilter || moduleFilter || teacherFilter || typeFilter
                ? t('No courses match your filters.')
                : t('No courses yet. Click “Add Course”.')}
            </p>
          </div>
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-surface-200 text-left text-surface-500 dark:border-surface-800">
                    <th className="px-4 py-3 font-medium">{t('Code')}</th>
                    <th className="px-4 py-3 font-medium">{t('Name')}</th>
                    <th className="px-4 py-3 font-medium">{t('Module')}</th>
                    <th className="px-4 py-3 font-medium">{t('Type')}</th>
                    <th className="px-4 py-3 font-medium">{t('Hours')}</th>
                    <th className="px-4 py-3 font-medium">{t('Teacher')}</th>
                    <th className="px-4 py-3 font-medium text-right">{t('Actions')}</th>
                  </tr>
                </thead>
                <tbody>
                  {current.map((c) => (
                    <tr
                      key={c.id}
                      tabIndex={0}
                      onClick={() => navigate(`/dashboard/courses/${c.id}`)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          navigate(`/dashboard/courses/${c.id}`);
                        }
                      }}
                      className="cursor-pointer border-b border-surface-100 last:border-0 hover:bg-surface-50 focus:bg-surface-50 focus:outline-none dark:border-surface-800/60 dark:hover:bg-surface-800/40 dark:focus:bg-surface-800/40"
                    >
                      <td className="px-4 py-3 font-mono text-xs text-surface-500">{c.code}</td>
                      <td className="px-4 py-3 font-medium">{c.name}</td>
                      <td className="px-4 py-3 text-surface-600 dark:text-surface-300">
                        {c.module_name ?? <span className="text-surface-400">—</span>}
                      </td>
                      <td className="px-4 py-3 text-surface-600 dark:text-surface-300">
                        {c.type ? (
                          <span className="inline-flex rounded bg-brand-50 px-1.5 py-0.5 text-xs font-medium text-brand-700 dark:bg-brand-500/10 dark:text-brand-300">
                            {c.type}
                          </span>
                        ) : (
                          <span className="text-surface-400">—</span>
                        )}
                      </td>
                      <td className="px-4 py-3 text-surface-600 dark:text-surface-300">{c.hours_per_week ?? '—'}</td>
                      <td className="px-4 py-3 text-surface-600 dark:text-surface-300">
                        {courseTeacherNames(c) || <span className="text-surface-400">{t('Unassigned')}</span>}
                      </td>
                      <td className="px-4 py-3" onClick={(e) => e.stopPropagation()}>
                        <div className="flex items-center justify-end gap-1">
                          {mayWrite && (
                            <>
                              <button
                                className="grid h-8 w-8 place-items-center rounded-lg text-surface-500 hover:bg-surface-100 dark:hover:bg-surface-800"
                                title={t('Edit')}
                                onClick={() => setEditing({ course: c })}
                              >
                                <Pencil size={15} />
                              </button>
                              <button
                                className="grid h-8 w-8 place-items-center rounded-lg text-red-500 hover:bg-red-50 dark:hover:bg-red-500/10"
                                title={t('Delete')}
                                onClick={() => setDeleting(c)}
                              >
                                <Trash2 size={15} />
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

            <div className="flex items-center justify-between border-t border-surface-200 px-4 py-3 text-sm text-surface-500 dark:border-surface-800">
              <span>
                {plural(courses.length, { one: '{count} course · page {page} of {pages}', other: '{count} courses · page {page} of {pages}' }, { page, pages: pageCount })}
              </span>
              <div className="flex items-center gap-1">
                <button
                  className="grid h-8 w-8 place-items-center rounded-lg hover:bg-surface-100 disabled:opacity-40 dark:hover:bg-surface-800"
                  disabled={page <= 1}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                >
                  <ChevronLeft size={16} />
                </button>
                <button
                  className="grid h-8 w-8 place-items-center rounded-lg hover:bg-surface-100 disabled:opacity-40 dark:hover:bg-surface-800"
                  disabled={page >= pageCount}
                  onClick={() => setPage((p) => Math.min(pageCount, p + 1))}
                >
                  <ChevronRight size={16} />
                </button>
              </div>
            </div>
          </>
        )}
      </div>

      {editing && (
        <CourseModal
          course={editing.course}
          academicYearId={academicYearId}
          defaultProgramId={prefill?.program ?? undefined}
          defaultModuleId={prefill?.module ?? undefined}
          onClose={() => setEditing(null)}
          onSaved={async () => {
            setEditing(null);
            await reload();
          }}
        />
      )}

      {deleting && <CourseDeleteConfirm course={deleting} onCancel={() => setDeleting(null)} onConfirm={onDeleteConfirmed} />}
    </div>
  );
}

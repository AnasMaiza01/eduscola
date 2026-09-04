import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { BookMarked, ExternalLink, Loader2, MonitorPlay, Search } from 'lucide-react';
import { apiListCourses, Course, courseTeacherNames
} from '../api';
import { useAcademicYear } from '../academic-year';
import { CourseFilesTab } from '../components/CourseFilesTab';

/**
 * E-Learning (/dashboard/elearning) — the course-document library.
 *
 * This is the module that replaced the Moodle integration. It adds no API of
 * its own: it lists the courses the caller may already see (`GET /courses`,
 * which ScopeService narrows to the courses a teacher teaches and a student is
 * enrolled in) and renders the selected one's files with the same
 * `CourseFilesTab` the course detail page uses. Staff see every course.
 *
 * Why it exists alongside that tab: the tab answers "what documents does THIS
 * course have?", which assumes you already navigated to the course. This page
 * answers "where are my course files?" — the question a student actually has,
 * and the reason the E-Learning entry was worth keeping in the nav once the
 * Moodle machinery behind it was gone.
 *
 * Roles: everyone but Parent. That is enforced in two places that agree — the
 * `course-materials` permission (revoked from Parent in control-plane migration
 * 0045, so every /materials route 403s for them) and `ROLE_MODULES` in
 * moduleLabels.ts, which keeps the nav entry out of their sidebar. The page
 * itself needs no role check: with no granted courses it simply has nothing to
 * show, and the server refuses the files either way.
 *
 * Scoped to the header's academic year, like every other year-scoped page.
 */
export function ElearningPage() {
  const { academicYearId } = useAcademicYear();

  const [courses, setCourses] = useState<Course[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    setLoading(true);
    setError(null);
    apiListCourses(academicYearId ? { academicYearId } : undefined)
      .then((list) => {
        if (!live) return;
        setCourses(list);
        // Select the first course so the page opens on content rather than on
        // an instruction to click something.
        setSelectedId((prev) => (prev && list.some((c) => String(c.id) === prev) ? prev : list[0] ? String(list[0].id) : null));
      })
      .catch((e) => { if (live) setError((e as Error).message); })
      .finally(() => { if (live) setLoading(false); });
    return () => { live = false; };
  }, [academicYearId]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return courses;
    return courses.filter((c) =>
      c.name.toLowerCase().includes(q) ||
      (c.code ?? '').toLowerCase().includes(q) ||
      (c.module_name ?? '').toLowerCase().includes(q) ||
      courseTeacherNames(c).toLowerCase().includes(q));
  }, [courses, query]);

  const selected = courses.find((c) => String(c.id) === selectedId) ?? null;

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <div>
        <h1 className="flex items-center gap-2 text-2xl font-bold tracking-tight">
          <MonitorPlay size={22} className="text-brand-600 dark:text-brand-400" /> E-Learning
        </h1>
        <p className="mt-1 text-surface-500">
          Les supports de cours mis en ligne par les enseignants, cours par cours.
        </p>
      </div>

      {error && (
        <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-300">{error}</p>
      )}

      {loading ? (
        <div className="card flex items-center justify-center gap-2 py-16 text-surface-500">
          <Loader2 size={18} className="animate-spin" /> Chargement…
        </div>
      ) : courses.length === 0 ? (
        <div className="card flex flex-col items-center gap-2 py-16 text-center">
          <BookMarked size={24} className="text-surface-300 dark:text-surface-600" />
          <p className="text-sm text-surface-500">Aucun cours accessible pour cette année académique.</p>
        </div>
      ) : (
        <div className="grid gap-6 lg:grid-cols-[minmax(0,18rem)_minmax(0,1fr)]">
          <div className="card space-y-3 self-start">
            <label className="relative block">
              <Search size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-surface-400" />
              <input
                className="field pl-9"
                type="search"
                placeholder="Rechercher un cours…"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
            </label>
            <p className="text-xs text-surface-400">
              {filtered.length} cours sur {courses.length}
            </p>
            <ul className="max-h-[28rem] space-y-0.5 overflow-y-auto">
              {filtered.map((c) => {
                const active = String(c.id) === selectedId;
                return (
                  <li key={c.id}>
                    <button
                      onClick={() => setSelectedId(String(c.id))}
                      className={
                        'w-full rounded-lg px-3 py-2 text-left text-sm transition ' +
                        (active
                          ? 'bg-brand-50 font-semibold text-brand-700 dark:bg-brand-500/10 dark:text-brand-300'
                          : 'text-surface-600 hover:bg-surface-100 dark:text-surface-300 dark:hover:bg-surface-800')
                      }
                    >
                      <span className="block truncate">{c.name}</span>
                      <span className="block truncate text-xs font-normal text-surface-400">
                        {c.code}{courseTeacherNames(c) ? ` · ${courseTeacherNames(c)}` : ''}
                      </span>
                    </button>
                  </li>
                );
              })}
              {filtered.length === 0 && (
                <li className="px-3 py-6 text-center text-sm text-surface-400">Aucun cours ne correspond.</li>
              )}
            </ul>
          </div>

          <div className="space-y-3">
            {selected && (
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="min-w-0">
                  <h2 className="truncate text-lg font-semibold">{selected.name}</h2>
                  <p className="truncate text-xs text-surface-400">
                    {selected.code}
                    {selected.module_name ? ` · ${selected.module_name}` : ''}
                    {courseTeacherNames(selected) ? ` · ${courseTeacherNames(selected)}` : ''}
                  </p>
                </div>
                <Link
                  to={`/dashboard/courses/${selected.id}`}
                  className="inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-sm font-medium text-brand-700 hover:bg-brand-50 dark:text-brand-300 dark:hover:bg-brand-500/10"
                >
                  <ExternalLink size={14} /> Ouvrir le cours
                </Link>
              </div>
            )}
            {/* Keyed on the course so switching selection remounts the tab and
                refetches, rather than showing the previous course's files. */}
            {selectedId && <CourseFilesTab key={selectedId} courseId={selectedId} />}
          </div>
        </div>
      )}
    </div>
  );
}

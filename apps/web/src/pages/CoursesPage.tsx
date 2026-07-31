import { useEffect, useMemo, useState, FormEvent } from 'react';
import { BookMarked, Plus, Loader2, Pencil, Trash2, ChevronLeft, ChevronRight, X } from 'lucide-react';
import {
  apiListCourses,
  apiCreateCourse,
  apiUpdateCourse,
  apiDeleteCourse,
  apiListTeachers,
  apiListPrograms,
  apiListModules,
  Course,
  Teacher,
  Program,
  Module,
} from '../api';
import { useSubscription } from '../subscription';
import { useModuleLabel } from '../hooks/useModuleLabel';
import { useAcademicYear } from '../academic-year';

const PAGE_SIZE = 5;

/**
 * Courses management: paginated list (name, code, credits, teacher) + a
 * create/edit modal (with a teacher dropdown populated from the Teachers API) +
 * a delete confirmation. Talks ONLY to the gateway (/courses, /teachers); the
 * teacher name shown per course is resolved server-side over the bus.
 */
export function CoursesPage() {
  // Role-aware heading: "Courses" for staff, "My Courses" for a teacher or
  // student, "My Children's Courses" for a parent — one route, one page.
  const moduleTitle = useModuleLabel('courses');
  // Students/parents reach this page read-only: the API filters their rows,
  // and `canWrite` hides every mutating control (the backend enforces too).
  const mayWrite = useSubscription().canWrite('courses');
  // Courses are scoped to the header's selected year.
  const { selected } = useAcademicYear();
  const academicYearId = selected ? String(selected.id) : undefined;
  const [courses, setCourses] = useState<Course[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [page, setPage] = useState(1);

  const [editing, setEditing] = useState<{ course: Course | null } | null>(null);
  const [deleting, setDeleting] = useState<Course | null>(null);

  async function reload() {
    setLoading(true);
    setError(null);
    try {
      setCourses(await apiListCourses({ academicYearId }));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    reload();
  }, [academicYearId]); // eslint-disable-line react-hooks/exhaustive-deps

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
    <div className="mx-auto max-w-4xl space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">{moduleTitle}</h1>
          <p className="mt-1 text-surface-500">Manage your school's course catalog.</p>
        </div>
        {mayWrite && (
          <button className="btn-primary" onClick={() => setEditing({ course: null })}>
            <Plus size={16} className="mr-1.5" /> Add Course
          </button>
        )}
      </div>

      {error && (
        <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-300">
          {error}
        </p>
      )}

      <div className="card p-0 overflow-hidden">
        {loading ? (
          <div className="flex items-center justify-center gap-2 py-12 text-surface-500">
            <Loader2 size={18} className="animate-spin" /> Loading…
          </div>
        ) : courses.length === 0 ? (
          <div className="flex flex-col items-center gap-2 py-12 text-center">
            <BookMarked size={26} className="text-surface-400" />
            <p className="text-sm text-surface-500">No courses yet. Click “Add Course”.</p>
          </div>
        ) : (
          <>
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-surface-200 text-left text-surface-500 dark:border-surface-800">
                  <th className="px-4 py-3 font-medium">Code</th>
                  <th className="px-4 py-3 font-medium">Name</th>
                  <th className="px-4 py-3 font-medium">Credits</th>
                  <th className="px-4 py-3 font-medium">Teacher</th>
                  <th className="px-4 py-3 font-medium text-right">Actions</th>
                </tr>
              </thead>
              <tbody>
                {current.map((c) => (
                  <tr key={c.id} className="border-b border-surface-100 last:border-0 dark:border-surface-800/60">
                    <td className="px-4 py-3 font-mono text-xs text-surface-500">{c.code}</td>
                    <td className="px-4 py-3 font-medium">{c.name}</td>
                    <td className="px-4 py-3 text-surface-600 dark:text-surface-300">{c.credits}</td>
                    <td className="px-4 py-3 text-surface-600 dark:text-surface-300">
                      {c.teacher_name ?? <span className="text-surface-400">Unassigned</span>}
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex items-center justify-end gap-1">
                        {mayWrite && (
                          <>
                            <button
                              className="grid h-8 w-8 place-items-center rounded-lg text-surface-500 hover:bg-surface-100 dark:hover:bg-surface-800"
                              title="Edit"
                              onClick={() => setEditing({ course: c })}
                            >
                              <Pencil size={15} />
                            </button>
                            <button
                              className="grid h-8 w-8 place-items-center rounded-lg text-red-500 hover:bg-red-50 dark:hover:bg-red-500/10"
                              title="Delete"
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

            <div className="flex items-center justify-between border-t border-surface-200 px-4 py-3 text-sm text-surface-500 dark:border-surface-800">
              <span>
                {courses.length} course{courses.length === 1 ? '' : 's'} · page {page} of {pageCount}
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
          onClose={() => setEditing(null)}
          onSaved={async () => {
            setEditing(null);
            await reload();
          }}
        />
      )}

      {deleting && (
        <ConfirmDelete course={deleting} onCancel={() => setDeleting(null)} onConfirm={onDeleteConfirmed} />
      )}
    </div>
  );
}

function CourseModal({
  course,
  academicYearId,
  onClose,
  onSaved,
}: {
  course: Course | null;
  academicYearId?: string;
  onClose: () => void;
  onSaved: () => void | Promise<void>;
}) {
  const [name, setName] = useState(course?.name ?? '');
  const [code, setCode] = useState(course?.code ?? '');
  const [description, setDescription] = useState(course?.description ?? '');
  const [credits, setCredits] = useState(String(course?.credits ?? 0));
  const [teacherId, setTeacherId] = useState(course?.teacher_id ?? '');
  const [programId, setProgramId] = useState(course?.program_id ?? '');
  const [moduleId, setModuleId] = useState(course?.module_id ?? '');
  const [teachers, setTeachers] = useState<Teacher[]>([]);
  const [programs, setPrograms] = useState<Program[]>([]);
  const [modules, setModules] = useState<Module[]>([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Populate the teacher + program dropdowns (via the gateway).
  useEffect(() => {
    apiListTeachers()
      .then(setTeachers)
      .catch(() => setTeachers([]));
    apiListPrograms()
      .then(setPrograms)
      .catch(() => setPrograms([]));
  }, []);

  // The module dropdown is scoped to the selected program (a module belongs to one).
  useEffect(() => {
    if (!programId) {
      setModules([]);
      setModuleId('');
      return;
    }
    apiListModules({ programId, academicYearId })
      .then((ms) => {
        setModules(ms);
        // Drop a stale module selection that isn't in the chosen program.
        setModuleId((cur) => (ms.some((m) => m.id === cur) ? cur : ''));
      })
      .catch(() => setModules([]));
  }, [programId]);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      const payload = {
        name: name.trim(),
        code: code.trim(),
        description: description.trim() || null,
        credits: Number(credits) || 0,
        teacherId: teacherId || null,
        programId: programId || null,
        moduleId: moduleId || null,
        academicYearId,
      };
      if (course) await apiUpdateCourse(course.id, payload);
      else
        await apiCreateCourse({
          ...payload,
          description: payload.description ?? undefined,
          teacherId: payload.teacherId ?? undefined,
          programId: payload.programId ?? undefined,
          moduleId: payload.moduleId ?? undefined,
        });
      await onSaved();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <Overlay onClose={onClose}>
      <form onSubmit={onSubmit} className="w-full max-w-lg space-y-4 rounded-xl bg-white p-6 shadow-xl dark:bg-surface-900">
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-semibold">{course ? 'Edit course' : 'Add course'}</h2>
          <button type="button" onClick={onClose} className="text-surface-400 hover:text-surface-600">
            <X size={18} />
          </button>
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">Name</label>
            <input className="field" value={name} onChange={(e) => setName(e.target.value)} required />
          </div>
          <div>
            <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">Code</label>
            <input className="field" value={code} onChange={(e) => setCode(e.target.value)} required />
          </div>
          <div>
            <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">Credits</label>
            <input
              className="field"
              type="number"
              min={0}
              step="0.5"
              value={credits}
              onChange={(e) => setCredits(e.target.value)}
              required
            />
          </div>
          <div>
            <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">Teacher</label>
            <select className="field" value={teacherId} onChange={(e) => setTeacherId(e.target.value)}>
              <option value="">Unassigned</option>
              {teachers.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">Program</label>
            <select className="field" value={programId} onChange={(e) => setProgramId(e.target.value)}>
              <option value="">None</option>
              {programs.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.code} — {p.name}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">Module</label>
            <select
              className="field"
              value={moduleId}
              onChange={(e) => setModuleId(e.target.value)}
              disabled={!programId}
              title={!programId ? 'Select a program first' : undefined}
            >
              <option value="">None</option>
              {modules.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.code} — {m.name}
                </option>
              ))}
            </select>
          </div>
        </div>
        <div>
          <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">
            Description <span className="text-surface-400">(optional)</span>
          </label>
          <textarea
            className="field min-h-[72px]"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
          />
        </div>
        {error && <p className="text-sm text-red-600">{error}</p>}
        <div className="flex justify-end gap-2 pt-2">
          <button
            type="button"
            className="rounded-lg px-4 py-2.5 text-sm font-semibold text-surface-600 hover:bg-surface-100 dark:hover:bg-surface-800"
            onClick={onClose}
          >
            Cancel
          </button>
          <button type="submit" className="btn-primary" disabled={saving}>
            {saving ? <Loader2 size={16} className="mr-1.5 animate-spin" /> : null}
            {saving ? 'Saving…' : course ? 'Save changes' : 'Create course'}
          </button>
        </div>
      </form>
    </Overlay>
  );
}

function ConfirmDelete({
  course,
  onCancel,
  onConfirm,
}: {
  course: Course;
  onCancel: () => void;
  onConfirm: () => void | Promise<void>;
}) {
  const [busy, setBusy] = useState(false);
  return (
    <Overlay onClose={onCancel}>
      <div className="w-full max-w-sm space-y-4 rounded-xl bg-white p-6 shadow-xl dark:bg-surface-900">
        <h2 className="text-lg font-semibold">Delete course?</h2>
        <p className="text-sm text-surface-600 dark:text-surface-300">
          This permanently removes <span className="font-medium">{course.name}</span> ({course.code}). This cannot
          be undone.
        </p>
        <div className="flex justify-end gap-2 pt-2">
          <button
            className="rounded-lg px-4 py-2.5 text-sm font-semibold text-surface-600 hover:bg-surface-100 dark:hover:bg-surface-800"
            onClick={onCancel}
            disabled={busy}
          >
            Cancel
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
            Delete
          </button>
        </div>
      </div>
    </Overlay>
  );
}

function Overlay({ children, onClose }: { children: React.ReactNode; onClose: () => void }) {
  return (
    <div
      className="fixed inset-0 z-50 grid place-items-center bg-black/40 p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      {children}
    </div>
  );
}

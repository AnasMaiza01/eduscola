import { useEffect, useMemo, useState, FormEvent } from 'react';
import { CalendarDays, Plus, Loader2, Pencil, Trash2, Users, ChevronLeft, ChevronRight, X, UserPlus } from 'lucide-react';
import {
  apiListClasses,
  apiCreateClass,
  apiUpdateClass,
  apiDeleteClass,
  apiGetClassStudents,
  apiEnrollStudent,
  apiUnenrollStudent,
  apiListCourses,
  apiListTeachers,
  apiListStudents,
  ClassItem,
  ClassInput,
  RosterStudent,
  Course,
  Teacher,
  Student,
} from '../api';

const PAGE_SIZE = 5;

/**
 * Classes management: paginated list + create/edit modal (course & teacher
 * dropdowns) + a roster modal (enroll/unenroll with a student dropdown) + delete
 * confirmation. Course/teacher/student names are resolved server-side over the bus.
 */
export function ClassesPage() {
  const [classes, setClasses] = useState<ClassItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [page, setPage] = useState(1);

  const [editing, setEditing] = useState<{ item: ClassItem | null } | null>(null);
  const [roster, setRoster] = useState<ClassItem | null>(null);
  const [deleting, setDeleting] = useState<ClassItem | null>(null);

  async function reload() {
    setLoading(true);
    setError(null);
    try {
      setClasses(await apiListClasses());
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    reload();
  }, []);

  const pageCount = Math.max(1, Math.ceil(classes.length / PAGE_SIZE));
  const current = useMemo(() => classes.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE), [classes, page]);
  useEffect(() => {
    if (page > pageCount) setPage(pageCount);
  }, [page, pageCount]);

  async function onDeleteConfirmed() {
    if (!deleting) return;
    try {
      await apiDeleteClass(deleting.id);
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
          <h1 className="text-2xl font-bold tracking-tight">Classes</h1>
          <p className="mt-1 text-surface-500">Course offerings with a teacher and a student roster.</p>
        </div>
        <button className="btn-primary" onClick={() => setEditing({ item: null })}>
          <Plus size={16} className="mr-1.5" /> Add Class
        </button>
      </div>

      {error && (
        <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-300">{error}</p>
      )}

      <div className="card p-0 overflow-hidden">
        {loading ? (
          <div className="flex items-center justify-center gap-2 py-12 text-surface-500">
            <Loader2 size={18} className="animate-spin" /> Loading…
          </div>
        ) : classes.length === 0 ? (
          <div className="flex flex-col items-center gap-2 py-12 text-center">
            <CalendarDays size={26} className="text-surface-400" />
            <p className="text-sm text-surface-500">No classes yet. Click “Add Class”.</p>
          </div>
        ) : (
          <>
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-surface-200 text-left text-surface-500 dark:border-surface-800">
                  <th className="px-4 py-3 font-medium">Class</th>
                  <th className="px-4 py-3 font-medium">Course</th>
                  <th className="px-4 py-3 font-medium">Teacher</th>
                  <th className="px-4 py-3 font-medium">Room</th>
                  <th className="px-4 py-3 font-medium">Roster</th>
                  <th className="px-4 py-3 font-medium text-right">Actions</th>
                </tr>
              </thead>
              <tbody>
                {current.map((c) => (
                  <tr key={c.id} className="border-b border-surface-100 last:border-0 dark:border-surface-800/60">
                    <td className="px-4 py-3 font-medium">{c.name}</td>
                    <td className="px-4 py-3 text-surface-600 dark:text-surface-300">{c.course_name ?? '—'}</td>
                    <td className="px-4 py-3 text-surface-600 dark:text-surface-300">{c.teacher_name ?? '—'}</td>
                    <td className="px-4 py-3 text-surface-600 dark:text-surface-300">{c.room}</td>
                    <td className="px-4 py-3 text-surface-600 dark:text-surface-300">
                      {c.student_count}/{c.capacity}
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex items-center justify-end gap-1">
                        <button
                          className="grid h-8 w-8 place-items-center rounded-lg text-surface-500 hover:bg-surface-100 dark:hover:bg-surface-800"
                          title="Roster"
                          onClick={() => setRoster(c)}
                        >
                          <Users size={15} />
                        </button>
                        <button
                          className="grid h-8 w-8 place-items-center rounded-lg text-surface-500 hover:bg-surface-100 dark:hover:bg-surface-800"
                          title="Edit"
                          onClick={() => setEditing({ item: c })}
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
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>

            <div className="flex items-center justify-between border-t border-surface-200 px-4 py-3 text-sm text-surface-500 dark:border-surface-800">
              <span>
                {classes.length} class{classes.length === 1 ? '' : 'es'} · page {page} of {pageCount}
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
        <ClassModal
          item={editing.item}
          onClose={() => setEditing(null)}
          onSaved={async () => {
            setEditing(null);
            await reload();
          }}
        />
      )}

      {roster && (
        <RosterModal
          klass={roster}
          onClose={() => setRoster(null)}
          onChanged={reload}
        />
      )}

      {deleting && <ConfirmDelete klass={deleting} onCancel={() => setDeleting(null)} onConfirm={onDeleteConfirmed} />}
    </div>
  );
}

function ClassModal({
  item,
  onClose,
  onSaved,
}: {
  item: ClassItem | null;
  onClose: () => void;
  onSaved: () => void | Promise<void>;
}) {
  const [form, setForm] = useState<ClassInput>({
    courseId: item?.course_id ?? '',
    teacherId: item?.teacher_id ?? '',
    name: item?.name ?? '',
    startDate: item?.start_date ?? '',
    endDate: item?.end_date ?? '',
    room: item?.room ?? '',
    capacity: item?.capacity ?? 30,
    schedule: item?.schedule ?? '',
    hoursPerWeek: item?.hours_per_week ?? 0,
  });
  const [courses, setCourses] = useState<Course[]>([]);
  const [teachers, setTeachers] = useState<Teacher[]>([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    apiListCourses().then(setCourses).catch(() => setCourses([]));
    apiListTeachers().then(setTeachers).catch(() => setTeachers([]));
  }, []);

  const set = <K extends keyof ClassInput>(k: K, v: ClassInput[K]) => setForm((f) => ({ ...f, [k]: v }));

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      const payload: ClassInput = {
        ...form,
        name: form.name.trim(),
        room: form.room.trim(),
        capacity: Number(form.capacity) || 1,
        schedule: (form.schedule ?? '').toString().trim() || null,
        hoursPerWeek: Number(form.hoursPerWeek) || 0,
      };
      if (item) await apiUpdateClass(item.id, payload);
      else await apiCreateClass({ ...payload, schedule: payload.schedule ?? undefined });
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
          <h2 className="text-lg font-semibold">{item ? 'Edit class' : 'Add class'}</h2>
          <button type="button" onClick={onClose} className="text-surface-400 hover:text-surface-600">
            <X size={18} />
          </button>
        </div>
        <div>
          <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">Name</label>
          <input className="field" value={form.name} onChange={(e) => set('name', e.target.value)} required />
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">Course</label>
            <select className="field" value={form.courseId} onChange={(e) => set('courseId', e.target.value)} required>
              <option value="">Select a course…</option>
              {courses.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.code} — {c.name}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">Teacher</label>
            <select className="field" value={form.teacherId} onChange={(e) => set('teacherId', e.target.value)} required>
              <option value="">Select a teacher…</option>
              {teachers.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">Start date</label>
            <input className="field" type="date" value={form.startDate} onChange={(e) => set('startDate', e.target.value)} required />
          </div>
          <div>
            <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">End date</label>
            <input className="field" type="date" value={form.endDate} onChange={(e) => set('endDate', e.target.value)} required />
          </div>
          <div>
            <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">Room</label>
            <input className="field" value={form.room} onChange={(e) => set('room', e.target.value)} required />
          </div>
          <div>
            <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">Capacity</label>
            <input className="field" type="number" min={1} value={form.capacity} onChange={(e) => set('capacity', Number(e.target.value))} required />
          </div>
          <div>
            <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">Hours / week</label>
            <input className="field" type="number" min={0} step="0.5" value={form.hoursPerWeek ?? 0} onChange={(e) => set('hoursPerWeek', Number(e.target.value))} />
          </div>
        </div>
        <div>
          <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">
            Schedule <span className="text-surface-400">(optional)</span>
          </label>
          <input className="field" value={form.schedule ?? ''} onChange={(e) => set('schedule', e.target.value)} placeholder="e.g. Mon/Wed 10:00" />
        </div>
        {error && <p className="text-sm text-red-600">{error}</p>}
        <div className="flex justify-end gap-2 pt-2">
          <button type="button" className="rounded-lg px-4 py-2.5 text-sm font-semibold text-surface-600 hover:bg-surface-100 dark:hover:bg-surface-800" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="btn-primary" disabled={saving}>
            {saving ? <Loader2 size={16} className="mr-1.5 animate-spin" /> : null}
            {saving ? 'Saving…' : item ? 'Save changes' : 'Create class'}
          </button>
        </div>
      </form>
    </Overlay>
  );
}

function RosterModal({ klass, onClose, onChanged }: { klass: ClassItem; onClose: () => void; onChanged: () => void | Promise<void> }) {
  const [roster, setRoster] = useState<RosterStudent[]>([]);
  const [students, setStudents] = useState<Student[]>([]);
  const [pick, setPick] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function reloadRoster() {
    setError(null);
    try {
      setRoster(await apiGetClassStudents(klass.id));
    } catch (e) {
      setError((e as Error).message);
    }
  }

  useEffect(() => {
    reloadRoster();
    apiListStudents().then(setStudents).catch(() => setStudents([]));
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const enrolledIds = new Set(roster.map((r) => r.id));
  const available = students.filter((s) => !enrolledIds.has(String(s.id)));

  async function enroll() {
    if (!pick) return;
    setBusy(true);
    setError(null);
    try {
      await apiEnrollStudent(klass.id, pick);
      setPick('');
      await reloadRoster();
      await onChanged();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function unenroll(studentId: string) {
    setBusy(true);
    setError(null);
    try {
      await apiUnenrollStudent(klass.id, studentId);
      await reloadRoster();
      await onChanged();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Overlay onClose={onClose}>
      <div className="w-full max-w-lg space-y-4 rounded-xl bg-white p-6 shadow-xl dark:bg-surface-900">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="text-lg font-semibold">{klass.name} — roster</h2>
            <p className="text-sm text-surface-500">
              {roster.length}/{klass.capacity} enrolled
            </p>
          </div>
          <button type="button" onClick={onClose} className="text-surface-400 hover:text-surface-600">
            <X size={18} />
          </button>
        </div>

        <div className="flex gap-2">
          <select className="field" value={pick} onChange={(e) => setPick(e.target.value)}>
            <option value="">Add a student…</option>
            {available.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
          <button className="btn-primary shrink-0" onClick={enroll} disabled={!pick || busy}>
            <UserPlus size={16} className="mr-1.5" /> Enroll
          </button>
        </div>

        {error && <p className="text-sm text-red-600">{error}</p>}

        <div className="max-h-64 overflow-auto rounded-lg border border-surface-200 dark:border-surface-800">
          {roster.length === 0 ? (
            <p className="py-8 text-center text-sm text-surface-500">No students enrolled yet.</p>
          ) : (
            <ul className="divide-y divide-surface-100 dark:divide-surface-800/60">
              {roster.map((s) => (
                <li key={s.id} className="flex items-center justify-between px-4 py-2.5 text-sm">
                  <span>
                    <span className="font-medium">{s.name ?? `#${s.id}`}</span>
                    {s.email && <span className="ml-2 text-surface-500">{s.email}</span>}
                  </span>
                  <button
                    className="rounded-lg px-2 py-1 text-xs font-medium text-red-600 hover:bg-red-50 disabled:opacity-50 dark:hover:bg-red-500/10"
                    onClick={() => unenroll(s.id)}
                    disabled={busy}
                  >
                    Remove
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </Overlay>
  );
}

function ConfirmDelete({ klass, onCancel, onConfirm }: { klass: ClassItem; onCancel: () => void; onConfirm: () => void | Promise<void> }) {
  const [busy, setBusy] = useState(false);
  return (
    <Overlay onClose={onCancel}>
      <div className="w-full max-w-sm space-y-4 rounded-xl bg-white p-6 shadow-xl dark:bg-surface-900">
        <h2 className="text-lg font-semibold">Delete class?</h2>
        <p className="text-sm text-surface-600 dark:text-surface-300">
          This permanently removes <span className="font-medium">{klass.name}</span> and its enrollments. This cannot be undone.
        </p>
        <div className="flex justify-end gap-2 pt-2">
          <button className="rounded-lg px-4 py-2.5 text-sm font-semibold text-surface-600 hover:bg-surface-100 dark:hover:bg-surface-800" onClick={onCancel} disabled={busy}>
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

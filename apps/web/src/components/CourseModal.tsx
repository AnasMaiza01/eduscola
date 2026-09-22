import { useEffect, useState, FormEvent } from 'react';
import { Loader2, Trash2, X } from 'lucide-react';
import { apiListTeachers, apiListPrograms, apiListModules, apiCreateCourse, apiUpdateCourse, Course, Teacher, Program, Module } from '../api';
import { Modal, Overlay } from './ui/Modal';

/**
 * Create/edit modal for a Course, shared by the Courses list page and the
 * Course detail page. The module dropdown is scoped to the selected program
 * (a module belongs to exactly one program — strict hierarchy), so picking a
 * module also fills the program for a new course. `defaultProgramId` /
 * `defaultModuleId` pre-fill the form when arriving from a program/module
 * detail page (e.g. "Add course" under a module).
 */
export function CourseModal({
  course,
  academicYearId,
  defaultProgramId,
  defaultModuleId,
  onClose,
  onSaved,
}: {
  course: Course | null;
  academicYearId?: string;
  defaultProgramId?: string;
  defaultModuleId?: string;
  onClose: () => void;
  onSaved: () => void | Promise<void>;
}) {
  const [name, setName] = useState(course?.name ?? '');
  const [code, setCode] = useState(course?.code ?? '');
  const [description, setDescription] = useState(course?.description ?? '');
  const [credits, setCredits] = useState(String(course?.credits ?? 0));
  const [type, setType] = useState(course?.type ?? '');
  const [hoursPerWeek, setHoursPerWeek] = useState(course?.hours_per_week != null ? String(course.hours_per_week) : '');
  const [coefficient, setCoefficient] = useState(course?.coefficient != null ? String(course.coefficient) : '');
  // A course is taught by a SET of teachers (0..N), edited as one control.
  const [teacherIds, setTeacherIds] = useState<string[]>(() => (course?.teachers ?? []).map((t) => t.id));
  const [programId, setProgramId] = useState(course?.program_id ?? defaultProgramId ?? '');
  const [moduleId, setModuleId] = useState(course?.module_id ?? defaultModuleId ?? '');
  const [teachers, setTeachers] = useState<Teacher[]>([]);
  const [programs, setPrograms] = useState<Program[]>([]);
  const [modules, setModules] = useState<Module[]>([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Populate the teacher + program dropdowns (via the gateway).
  useEffect(() => {
    apiListTeachers({ academicYearId })
      .then(setTeachers)
      .catch(() => setTeachers([]));
    apiListPrograms()
      .then(setPrograms)
      .catch(() => setPrograms([]));
  }, [academicYearId]);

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
  }, [programId]); // eslint-disable-line react-hooks/exhaustive-deps

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      const payload: Record<string, unknown> = {
        name: name.trim(),
        code: code.trim(),
        description: description.trim() || null,
        credits: Number(credits) || 0,
        type: type || null,
        hoursPerWeek: hoursPerWeek ? Number(hoursPerWeek) : null,
        coefficient: coefficient ? Number(coefficient) : null,
        teacherIds,
        programId: programId || null,
        moduleId: moduleId || null,
      };
      // No academicYearId on edit: a fiche's year is set once and editing the
      // description must not re-pin a permanent (every-year) course to the
      // header year (feedback #394).
      if (course) await apiUpdateCourse(course.id, payload);
      else
        await apiCreateCourse({
          name: payload.name as string,
          code: payload.code as string,
          description: (payload.description as string) ?? undefined,
          credits: payload.credits as number,
          type: (payload.type as string) ?? undefined,
          hoursPerWeek: (payload.hoursPerWeek as number) ?? undefined,
          coefficient: (payload.coefficient as number) ?? undefined,
          teacherIds,
          programId: (payload.programId as string) ?? undefined,
          moduleId: (payload.moduleId as string) ?? undefined,
          // Permanent (every year) by default — same rule as modules (#394).
          academicYearId: null,
        });
      await onSaved();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal
      onClose={onClose}
      onSubmit={onSubmit}
      title={course ? 'Edit course' : 'Add course'}
      footer={
        <>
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
        </>
      }
    >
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
          <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">Type <span className="text-surface-400">(optional)</span></label>
          <select className="field" value={type} onChange={(e) => setType(e.target.value)}>
            <option value="">—</option>
            <option value="CM">CM (lecture)</option>
            <option value="TD">TD (tutorial)</option>
            <option value="TP">TP (practical)</option>
          </select>
        </div>
        <div>
          <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">
            Hours / week <span className="text-surface-400">(optional)</span>
          </label>
          <input
            className="field"
            type="number"
            min={0}
            step="0.5"
            value={hoursPerWeek}
            onChange={(e) => setHoursPerWeek(e.target.value)}
          />
        </div>
        <div>
          <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">Coefficient <span className="text-surface-400">(optional)</span></label>
          <input
            className="field"
            type="number"
            min={0}
            step="0.25"
            value={coefficient}
            onChange={(e) => setCoefficient(e.target.value)}
          />
        </div>
        {/*
          A course may be taught by several teachers, or none. The control is an
          "add one" <select> plus a removable chip per teacher rather than a
          <select multiple>: the largest tenant has 240 teachers, where
          ctrl-clicking through a 240-row multi-select is unusable — and it
          keeps the label→<select> pairing that the Playwright suite resolves
          controls by (tests/utils/ui.ts fieldByLabel takes the next
          input/select/textarea after the label, and chips are buttons).
        */}
        <div className="sm:col-span-2">
          <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">
            Teachers <span className="text-surface-400">(optional)</span>
          </label>
          <select
            className="field"
            value=""
            onChange={(e) => {
              const id = e.target.value;
              if (id) setTeacherIds((ids) => (ids.includes(id) ? ids : [...ids, id]));
            }}
          >
            <option value="">{teacherIds.length === 0 ? 'Unassigned — add a teacher…' : 'Add another teacher…'}</option>
            {teachers
              .filter((t) => !teacherIds.includes(String(t.id)))
              .map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
          </select>
          {teacherIds.length > 0 && (
            <ul className="mt-2 flex flex-wrap gap-1.5">
              {teacherIds.map((id) => {
                const t = teachers.find((x) => String(x.id) === id);
                return (
                  <li key={id}>
                    <span className="inline-flex items-center gap-1 rounded-full bg-brand-50 py-1 pl-2.5 pr-1 text-xs font-medium text-brand-700 dark:bg-brand-500/10 dark:text-brand-300">
                      {/* Falls back to the id, so a teacher the picker hasn't
                          loaded — or one since deleted — stays removable. */}
                      {t?.name ?? `#${id}`}
                      <button
                        type="button"
                        onClick={() => setTeacherIds((ids) => ids.filter((x) => x !== id))}
                        className="grid h-4 w-4 place-items-center rounded-full hover:bg-brand-200/60 dark:hover:bg-brand-500/20"
                        aria-label={`Remove ${t?.name ?? id}`}
                      >
                        <X size={11} />
                      </button>
                    </span>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
        <div>
          <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">Program <span className="text-surface-400">(optional)</span></label>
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
          <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">Module <span className="text-surface-400">(optional)</span></label>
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
      <div className="mt-4">
        <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">
          Description <span className="text-surface-400">(optional)</span>
        </label>
        <textarea
          className="field min-h-[72px]"
          value={description}
          onChange={(e) => setDescription(e.target.value)}
        />
      </div>
      {error && <p className="mt-4 text-sm text-red-600">{error}</p>}
    </Modal>
  );
}

export function CourseDeleteConfirm({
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
          This removes <span className="font-medium">{course.name}</span> ({course.code}). This cannot be undone.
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


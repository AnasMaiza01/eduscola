import { useEffect, useState, FormEvent } from 'react';
import { Boxes, Plus, Loader2, Pencil, Trash2, Search, X, BookMarked } from 'lucide-react';
import {
  apiListModules,
  apiCreateModule,
  apiUpdateModule,
  apiDeleteModule,
  apiListPrograms,
  Module,
  ModuleInput,
  Program,
} from '../api';
import { useAcademicYear } from '../academic-year';

/**
 * Modules (Unités d'Enseignement): groups of courses within a program. Lists
 * program/name/code/semester/credits + the course count (resolved server-side
 * over the bus). Filter by program and semester; create/edit modal + delete.
 * Per-tenant code uniqueness and program existence are enforced server-side.
 */
export function ModulesPage() {
  // Modules are scoped to the header's selected year.
  const { selected } = useAcademicYear();
  const academicYearId = selected ? String(selected.id) : undefined;
  const [modules, setModules] = useState<Module[]>([]);
  const [programs, setPrograms] = useState<Program[]>([]);
  const [search, setSearch] = useState('');
  const [programFilter, setProgramFilter] = useState('');
  const [semesterFilter, setSemesterFilter] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<{ module: Module | null } | null>(null);
  const [deleting, setDeleting] = useState<Module | null>(null);

  async function reload() {
    setLoading(true);
    setError(null);
    try {
      setModules(
        await apiListModules({
          search: search.trim() || undefined,
          programId: programFilter || undefined,
          semester: semesterFilter ? Number(semesterFilter) : undefined,
          academicYearId,
        }),
      );
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    apiListPrograms()
      .then(setPrograms)
      .catch(() => setPrograms([]));
  }, []);

  useEffect(() => {
    const t = setTimeout(reload, 200); // debounce the search box
    return () => clearTimeout(t);
  }, [search, programFilter, semesterFilter, academicYearId]); // eslint-disable-line react-hooks/exhaustive-deps

  async function onDeleteConfirmed() {
    if (!deleting) return;
    try {
      await apiDeleteModule(deleting.id);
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
          <h1 className="text-2xl font-bold tracking-tight">Modules</h1>
          <p className="mt-1 text-surface-500">Unités d'enseignement — groups of courses within a program.</p>
        </div>
        <button className="btn-primary" onClick={() => setEditing({ module: null })} disabled={programs.length === 0}>
          <Plus size={16} className="mr-1.5" /> Add Module
        </button>
      </div>

      {programs.length === 0 && !loading && (
        <p className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-700 dark:bg-amber-500/10 dark:text-amber-300">
          Create a program first — every module belongs to one.
        </p>
      )}

      <div className="flex flex-wrap items-center gap-3">
        <div className="card flex flex-1 items-center gap-2">
          <Search size={16} className="text-surface-400" />
          <input
            className="field border-0 bg-transparent p-0 focus:ring-0"
            placeholder="Search modules by name or code…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
        <select className="field max-w-[16rem]" value={programFilter} onChange={(e) => setProgramFilter(e.target.value)}>
          <option value="">All programs</option>
          {programs.map((p) => (
            <option key={p.id} value={p.id}>
              {p.code} — {p.name}
            </option>
          ))}
        </select>
        <select className="field max-w-[10rem]" value={semesterFilter} onChange={(e) => setSemesterFilter(e.target.value)}>
          <option value="">All semesters</option>
          {[1, 2, 3, 4, 5, 6, 7, 8].map((s) => (
            <option key={s} value={s}>
              Semester {s}
            </option>
          ))}
        </select>
      </div>

      {error && (
        <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-300">{error}</p>
      )}

      <div className="card p-0 overflow-hidden">
        {loading ? (
          <div className="flex items-center justify-center gap-2 py-12 text-surface-500">
            <Loader2 size={18} className="animate-spin" /> Loading…
          </div>
        ) : modules.length === 0 ? (
          <div className="flex flex-col items-center gap-2 py-12 text-center">
            <Boxes size={26} className="text-surface-400" />
            <p className="text-sm text-surface-500">
              {search || programFilter || semesterFilter ? 'No modules match your filters.' : 'No modules yet. Click “Add Module”.'}
            </p>
          </div>
        ) : (
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-surface-200 text-left text-surface-500 dark:border-surface-800">
                <th className="px-4 py-3 font-medium">Code</th>
                <th className="px-4 py-3 font-medium">Name</th>
                <th className="px-4 py-3 font-medium">Program</th>
                <th className="px-4 py-3 font-medium">Semester</th>
                <th className="px-4 py-3 font-medium">Credits</th>
                <th className="px-4 py-3 font-medium">Courses</th>
                <th className="px-4 py-3 font-medium text-right">Actions</th>
              </tr>
            </thead>
            <tbody>
              {modules.map((m) => (
                <tr key={m.id} className="border-b border-surface-100 last:border-0 dark:border-surface-800/60">
                  <td className="px-4 py-3 font-mono text-xs text-surface-500">{m.code}</td>
                  <td className="px-4 py-3">
                    <div className="font-medium">{m.name}</div>
                    {m.description && <div className="text-xs text-surface-400">{m.description}</div>}
                  </td>
                  <td className="px-4 py-3 text-surface-600 dark:text-surface-300">
                    {m.programName ?? <span className="text-surface-400">—</span>}
                  </td>
                  <td className="px-4 py-3 text-surface-600 dark:text-surface-300">S{m.semester}</td>
                  <td className="px-4 py-3 text-surface-600 dark:text-surface-300">{m.credits}</td>
                  <td className="px-4 py-3">
                    <span className="inline-flex items-center gap-1 text-surface-600 dark:text-surface-300">
                      <BookMarked size={13} className="text-surface-400" /> {m.courseCount}
                    </span>
                  </td>
                  <td className="px-4 py-3">
                    <div className="flex items-center justify-end gap-1">
                      <button
                        className="grid h-8 w-8 place-items-center rounded-lg text-surface-500 hover:bg-surface-100 dark:hover:bg-surface-800"
                        title="Edit"
                        onClick={() => setEditing({ module: m })}
                      >
                        <Pencil size={15} />
                      </button>
                      <button
                        className="grid h-8 w-8 place-items-center rounded-lg text-red-500 hover:bg-red-50 dark:hover:bg-red-500/10"
                        title="Delete"
                        onClick={() => setDeleting(m)}
                      >
                        <Trash2 size={15} />
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {editing && (
        <ModuleModal
          module={editing.module}
          programs={programs}
          academicYearId={academicYearId}
          onClose={() => setEditing(null)}
          onSaved={async () => {
            setEditing(null);
            await reload();
          }}
        />
      )}

      {deleting && <ConfirmDelete module={deleting} onCancel={() => setDeleting(null)} onConfirm={onDeleteConfirmed} />}
    </div>
  );
}

function ModuleModal({
  module,
  programs,
  academicYearId,
  onClose,
  onSaved,
}: {
  module: Module | null;
  programs: Program[];
  academicYearId?: string;
  onClose: () => void;
  onSaved: () => void | Promise<void>;
}) {
  const [programId, setProgramId] = useState(module?.programId ?? programs[0]?.id ?? '');
  const [name, setName] = useState(module?.name ?? '');
  const [code, setCode] = useState(module?.code ?? '');
  const [semester, setSemester] = useState(String(module?.semester ?? 1));
  const [credits, setCredits] = useState(String(module?.credits ?? 0));
  const [description, setDescription] = useState(module?.description ?? '');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      const payload: ModuleInput = {
        programId,
        name: name.trim(),
        code: code.trim(),
        semester: Number(semester) || 1,
        credits: Number(credits) || 0,
        description: description.trim() || null,
        academicYearId,
      };
      if (module) await apiUpdateModule(module.id, payload);
      else await apiCreateModule({ ...payload, description: payload.description ?? undefined });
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
          <h2 className="text-lg font-semibold">{module ? 'Edit module' : 'Add module'}</h2>
          <button type="button" onClick={onClose} className="text-surface-400 hover:text-surface-600">
            <X size={18} />
          </button>
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="sm:col-span-2">
            <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">Program</label>
            <select className="field" value={programId} onChange={(e) => setProgramId(e.target.value)} required>
              {programs.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.code} — {p.name}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">Name</label>
            <input className="field" value={name} onChange={(e) => setName(e.target.value)} required />
          </div>
          <div>
            <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">Code</label>
            <input className="field" value={code} onChange={(e) => setCode(e.target.value)} required />
          </div>
          <div>
            <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">Semester</label>
            <input className="field" type="number" min={1} value={semester} onChange={(e) => setSemester(e.target.value)} required />
          </div>
          <div>
            <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">Credits</label>
            <input className="field" type="number" min={0} step="0.5" value={credits} onChange={(e) => setCredits(e.target.value)} required />
          </div>
        </div>
        <div>
          <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">
            Description <span className="text-surface-400">(optional)</span>
          </label>
          <textarea className="field min-h-[64px]" value={description} onChange={(e) => setDescription(e.target.value)} />
        </div>
        {error && <p className="text-sm text-red-600">{error}</p>}
        <div className="flex justify-end gap-2 pt-2">
          <button type="button" className="rounded-lg px-4 py-2.5 text-sm font-semibold text-surface-600 hover:bg-surface-100 dark:hover:bg-surface-800" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="btn-primary" disabled={saving}>
            {saving ? <Loader2 size={16} className="mr-1.5 animate-spin" /> : null}
            {saving ? 'Saving…' : module ? 'Save changes' : 'Create module'}
          </button>
        </div>
      </form>
    </Overlay>
  );
}

function ConfirmDelete({ module, onCancel, onConfirm }: { module: Module; onCancel: () => void; onConfirm: () => void | Promise<void> }) {
  const [busy, setBusy] = useState(false);
  return (
    <Overlay onClose={onCancel}>
      <div className="w-full max-w-sm space-y-4 rounded-xl bg-white p-6 shadow-xl dark:bg-surface-900">
        <h2 className="text-lg font-semibold">Delete module?</h2>
        <p className="text-sm text-surface-600 dark:text-surface-300">
          This permanently removes <span className="font-medium">{module.name}</span> ({module.code}). Linked courses
          are not deleted. This cannot be undone.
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
      className="fixed inset-0 z-50 grid place-items-center overflow-auto bg-black/40 p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      {children}
    </div>
  );
}

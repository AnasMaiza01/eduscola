import { useEffect, useState, FormEvent } from 'react';
import { GraduationCap, Plus, Loader2, Pencil, Trash2, Search, X, Users, BookMarked } from 'lucide-react';
import { apiListPrograms, apiCreateProgram, apiUpdateProgram, apiDeleteProgram, Program, ProgramInput } from '../api';
import { useI18n } from '../i18n';
import { useAcademicYear } from '../academic-year';

/**
 * Programs (Filières): academic tracks. Lists name/code/description/duration plus
 * the student + course counts (resolved server-side over the bus). Create/edit
 * modal + delete; per-tenant code uniqueness is enforced server-side (surfaced
 * as an error).
 */
export function ProgramsPage() {
  const { t } = useI18n();
  // Programs are scoped to the header's selected year.
  const { selected } = useAcademicYear();
  const academicYearId = selected ? String(selected.id) : undefined;
  const [programs, setPrograms] = useState<Program[]>([]);
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<{ program: Program | null } | null>(null);
  const [deleting, setDeleting] = useState<Program | null>(null);

  async function reload() {
    setLoading(true);
    setError(null);
    try {
      setPrograms(await apiListPrograms(search.trim() || undefined, academicYearId));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    const t = setTimeout(reload, 200); // debounce the search box
    return () => clearTimeout(t);
  }, [search, academicYearId]); // eslint-disable-line react-hooks/exhaustive-deps

  async function onDeleteConfirmed() {
    if (!deleting) return;
    try {
      await apiDeleteProgram(deleting.id);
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
          <h1 className="text-2xl font-bold tracking-tight">{t('Programs')}</h1>
          <p className="mt-1 text-surface-500">{t('Academic tracks (filières) that group students and courses.')}</p>
        </div>
        <button className="btn-primary" onClick={() => setEditing({ program: null })}>
          <Plus size={16} className="mr-1.5" /> {t('Add Program')}
        </button>
      </div>

      <div className="card flex items-center gap-2">
        <Search size={16} className="text-surface-400" />
        <input
          className="field border-0 bg-transparent p-0 focus:ring-0"
          placeholder={t('Search programs by name or code…')}
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
      </div>

      {error && (
        <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-300">{error}</p>
      )}

      <div className="card p-0 overflow-hidden">
        {loading ? (
          <div className="flex items-center justify-center gap-2 py-12 text-surface-500">
            <Loader2 size={18} className="animate-spin" /> {t('Loading…')}
          </div>
        ) : programs.length === 0 ? (
          <div className="flex flex-col items-center gap-2 py-12 text-center">
            <GraduationCap size={26} className="text-surface-400" />
            <p className="text-sm text-surface-500">{search ? t('No programs match your search.') : t('No programs yet. Click “Add Program”.')}</p>
          </div>
        ) : (
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-surface-200 text-left text-surface-500 dark:border-surface-800">
                <th className="px-4 py-3 font-medium">{t('Code')}</th>
                <th className="px-4 py-3 font-medium">{t('Name')}</th>
                <th className="px-4 py-3 font-medium">{t('Duration')}</th>
                <th className="px-4 py-3 font-medium">{t('Students')}</th>
                <th className="px-4 py-3 font-medium">{t('Courses')}</th>
                <th className="px-4 py-3 font-medium text-right">{t('Actions')}</th>
              </tr>
            </thead>
            <tbody>
              {programs.map((p) => (
                <tr key={p.id} className="border-b border-surface-100 last:border-0 dark:border-surface-800/60">
                  <td className="px-4 py-3 font-mono text-xs text-surface-500">{p.code}</td>
                  <td className="px-4 py-3">
                    <div className="font-medium">{p.name}</div>
                    {p.description && <div className="text-xs text-surface-400">{p.description}</div>}
                  </td>
                  <td className="px-4 py-3 text-surface-600 dark:text-surface-300">{p.durationYears} {t('yr')}</td>
                  <td className="px-4 py-3">
                    <span className="inline-flex items-center gap-1 text-surface-600 dark:text-surface-300">
                      <Users size={13} className="text-surface-400" /> {p.studentCount}
                    </span>
                  </td>
                  <td className="px-4 py-3">
                    <span className="inline-flex items-center gap-1 text-surface-600 dark:text-surface-300">
                      <BookMarked size={13} className="text-surface-400" /> {p.courseCount}
                    </span>
                  </td>
                  <td className="px-4 py-3">
                    <div className="flex items-center justify-end gap-1">
                      <button
                        className="grid h-8 w-8 place-items-center rounded-lg text-surface-500 hover:bg-surface-100 dark:hover:bg-surface-800"
                        title={t('Edit')}
                        onClick={() => setEditing({ program: p })}
                      >
                        <Pencil size={15} />
                      </button>
                      <button
                        className="grid h-8 w-8 place-items-center rounded-lg text-red-500 hover:bg-red-50 dark:hover:bg-red-500/10"
                        title={t('Delete')}
                        onClick={() => setDeleting(p)}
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
        <ProgramModal
          program={editing.program}
          academicYearId={academicYearId}
          onClose={() => setEditing(null)}
          onSaved={async () => {
            setEditing(null);
            await reload();
          }}
        />
      )}

      {deleting && <ConfirmDelete program={deleting} onCancel={() => setDeleting(null)} onConfirm={onDeleteConfirmed} />}
    </div>
  );
}

function ProgramModal({
  program,
  academicYearId,
  onClose,
  onSaved,
}: {
  program: Program | null;
  academicYearId?: string;
  onClose: () => void;
  onSaved: () => void | Promise<void>;
}) {
  const { t } = useI18n();
  const [name, setName] = useState(program?.name ?? '');
  const [code, setCode] = useState(program?.code ?? '');
  const [description, setDescription] = useState(program?.description ?? '');
  const [durationYears, setDurationYears] = useState(String(program?.durationYears ?? 3));
  const [gradeFormula, setGradeFormula] = useState(program?.gradeFormula ?? 'CC_40_EX_60');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      const payload: ProgramInput = {
        name: name.trim(),
        code: code.trim(),
        description: description.trim() || null,
        durationYears: Number(durationYears) || 3,
        gradeFormula: gradeFormula || undefined,
      };
      if (program) await apiUpdateProgram(program.id, payload);
      else await apiCreateProgram({ ...payload, description: payload.description ?? undefined, academicYearId });
      await onSaved();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <Overlay onClose={onClose}>
      <form onSubmit={onSubmit} className="w-full max-w-md space-y-4 rounded-xl bg-white p-6 shadow-xl dark:bg-surface-900">
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-semibold">{program ? t('Edit program') : t('Add program')}</h2>
          <button type="button" onClick={onClose} className="text-surface-400 hover:text-surface-600">
            <X size={18} />
          </button>
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="sm:col-span-2">
            <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">{t('Name')}</label>
            <input className="field" value={name} onChange={(e) => setName(e.target.value)} required />
          </div>
          <div>
            <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">{t('Code')}</label>
            <input className="field" value={code} onChange={(e) => setCode(e.target.value)} required />
          </div>
          <div>
            <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">{t('Duration (years)')}</label>
            <input className="field" type="number" min={1} value={durationYears} onChange={(e) => setDurationYears(e.target.value)} required />
          </div>
          <div>
            <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">{t('Grade formula')}</label>
            <select className="field" value={gradeFormula} onChange={(e) => setGradeFormula(e.target.value)}>
              {['CC_40_EX_60', 'CC_50_EX_50', 'CC_30_EX_70', 'CC_60_EX_40', 'CC_20_EX_80'].map((f) => (
                <option key={f} value={f}>{f.replace('CC_', 'CC ').replace('_EX_', '% / Exam ') + '%'}</option>
              ))}
            </select>
          </div>
        </div>
        <div>
          <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">
            {t('Description')} <span className="text-surface-400">({t('optional')})</span>
          </label>
          <textarea className="field min-h-[64px]" value={description} onChange={(e) => setDescription(e.target.value)} />
        </div>
        {error && <p className="text-sm text-red-600">{error}</p>}
        <div className="flex justify-end gap-2 pt-2">
          <button type="button" className="rounded-lg px-4 py-2.5 text-sm font-semibold text-surface-600 hover:bg-surface-100 dark:hover:bg-surface-800" onClick={onClose}>
            {t('Cancel')}
          </button>
          <button type="submit" className="btn-primary" disabled={saving}>
            {saving ? <Loader2 size={16} className="mr-1.5 animate-spin" /> : null}
            {saving ? t('Saving…') : program ? t('Save changes') : t('Create program')}
          </button>
        </div>
      </form>
    </Overlay>
  );
}

function ConfirmDelete({ program, onCancel, onConfirm }: { program: Program; onCancel: () => void; onConfirm: () => void | Promise<void> }) {
  const [busy, setBusy] = useState(false);
  return (
    <Overlay onClose={onCancel}>
      <div className="w-full max-w-sm space-y-4 rounded-xl bg-white p-6 shadow-xl dark:bg-surface-900">
        <h2 className="text-lg font-semibold">Delete program?</h2>
        <p className="text-sm text-surface-600 dark:text-surface-300">
          This permanently removes <span className="font-medium">{program.name}</span> ({program.code}). Linked
          students/courses are not deleted. This cannot be undone.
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

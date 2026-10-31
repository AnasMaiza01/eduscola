import { useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Boxes, Plus, Loader2, Pencil, Trash2, Search, BookMarked } from 'lucide-react';
import { apiListModules, apiDeleteModule, apiListPrograms, Module, Program } from '../api';
import { useAcademicYear } from '../academic-year';
import { useI18n } from '../i18n';
import { ModuleModal } from '../components/ModuleModal';
import { Overlay } from '../components/ui/Modal';

/**
 * Modules (Unités d'Enseignement): groups of courses within a program. Lists
 * program/name/code/semester/coefficient/regime + the course count (resolved
 * server-side over the bus). Filter by program and semester; rows navigate to
 * the module detail page. Per-tenant code uniqueness and program existence are
 * enforced server-side.
 *
 * Arriving at /dashboard/modules?program=<id> (the "Add module" button on a
 * program detail page) auto-opens the create modal pre-filled with that program.
 */
export function ModulesPage() {
  const { t } = useI18n();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  // Modules are scoped to the header's selected year.
  const { academicYearId } = useAcademicYear();
  const [modules, setModules] = useState<Module[]>([]);
  const [programs, setPrograms] = useState<Program[]>([]);
  const [search, setSearch] = useState('');
  const [programFilter, setProgramFilter] = useState('');
  const [semesterFilter, setSemesterFilter] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<{ module: Module | null } | null>(null);
  const [deleting, setDeleting] = useState<Module | null>(null);

  // Consume the ?program= prefill exactly once (used by the program detail
  // "Add module" button) — then the URL is cleaned up.
  const [prefillProgram] = useState<string | null>(() => searchParams.get('program'));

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

  // Auto-open the pre-filled "Add module" modal once, then drop the query params.
  useEffect(() => {
    if (prefillProgram) {
      setEditing({ module: null });
      setSearchParams({}, { replace: true });
    }
  }, [prefillProgram]); // eslint-disable-line react-hooks/exhaustive-deps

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

  const openModule = (m: Module) => navigate(`/dashboard/modules/${m.id}`);

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">{t('Modules')}</h1>
          <p className="mt-1 text-surface-500">{t('Teaching units — groups of courses within a program.')}</p>
        </div>
        <button className="btn-primary" onClick={() => setEditing({ module: null })} disabled={programs.length === 0}>
          <Plus size={16} className="mr-1.5" /> {t('Add Module')}
        </button>
      </div>

      {programs.length === 0 && !loading && (
        <p className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-700 dark:bg-amber-500/10 dark:text-amber-300">
          {t('Create a program first — every module belongs to one.')}
        </p>
      )}

      <div className="flex flex-wrap items-center gap-3">
        <div className="card flex min-w-[14rem] flex-1 items-center gap-2">
          <Search size={16} className="text-surface-400" />
          <input
            className="field border-0 bg-transparent p-0 focus:ring-0"
            placeholder={t('Search modules by name or code…')}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
        <select className="field max-w-[16rem]" value={programFilter} onChange={(e) => setProgramFilter(e.target.value)}>
          <option value="">{t('All programs')}</option>
          {programs.map((p) => (
            <option key={p.id} value={p.id}>
              {p.code} — {p.name}
            </option>
          ))}
        </select>
        <select className="field max-w-[10rem]" value={semesterFilter} onChange={(e) => setSemesterFilter(e.target.value)}>
          <option value="">{t('All semesters')}</option>
          {/* Two semesters per année d'études (feedback #381) — the year is a
              property of the module row, not of this filter. */}
          {[1, 2].map((s) => (
            <option key={s} value={s}>
              {t('Semester {semester}', { semester: s })}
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
            <Loader2 size={18} className="animate-spin" /> {t('Loading…')}
          </div>
        ) : modules.length === 0 ? (
          <div className="flex flex-col items-center gap-2 py-12 text-center">
            <Boxes size={26} className="text-surface-400" />
            <p className="text-sm text-surface-500">
              {search || programFilter || semesterFilter ? t('No modules match your filters.') : t('No modules yet. Click “Add Module”.')}
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-surface-200 text-left text-surface-500 dark:border-surface-800">
                  <th className="px-4 py-3 font-medium">{t('Code')}</th>
                  <th className="px-4 py-3 font-medium">{t('Name')}</th>
                  <th className="px-4 py-3 font-medium">{t('Program')}</th>
                  <th className="px-4 py-3 font-medium">{t('Semester')}</th>
                  <th className="px-4 py-3 font-medium">{t('Coef')}</th>
                  <th className="px-4 py-3 font-medium">{t('Regime')}</th>
                  <th className="px-4 py-3 font-medium">{t('Courses')}</th>
                  <th className="px-4 py-3 font-medium text-right">{t('Actions')}</th>
                </tr>
              </thead>
              <tbody>
                {modules.map((m) => (
                  <tr
                    key={m.id}
                    tabIndex={0}
                    onClick={() => openModule(m)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        openModule(m);
                      }
                    }}
                    className="cursor-pointer border-b border-surface-100 last:border-0 hover:bg-surface-50 focus:bg-surface-50 focus:outline-none dark:border-surface-800/60 dark:hover:bg-surface-800/40 dark:focus:bg-surface-800/40"
                  >
                    <td className="px-4 py-3 font-mono text-xs text-surface-500">{m.code}</td>
                    <td className="px-4 py-3">
                      <div className="font-medium">{m.name}</div>
                      {m.description && <div className="text-xs text-surface-400">{m.description}</div>}
                    </td>
                    <td className="px-4 py-3 text-surface-600 dark:text-surface-300">
                      {m.programName ?? <span className="text-surface-400">—</span>}
                    </td>
                    <td className="px-4 py-3 text-surface-600 dark:text-surface-300">{t('Y{year} · S{semester}', { year: m.studyYear, semester: m.semester })}</td>
                    <td className="px-4 py-3 text-surface-600 dark:text-surface-300">{m.coefficient ?? '—'}</td>
                    <td className="px-4 py-3 text-surface-600 dark:text-surface-300">
                      {m.regime ? (
                        <span className="inline-flex rounded bg-surface-100 px-1.5 py-0.5 text-xs font-medium capitalize text-surface-600 dark:bg-surface-800 dark:text-surface-300">
                          {m.regime}
                        </span>
                      ) : (
                        <span className="text-surface-400">—</span>
                      )}
                    </td>
                    <td className="px-4 py-3">
                      <span className="inline-flex items-center gap-1 text-surface-600 dark:text-surface-300">
                        <BookMarked size={13} className="text-surface-400" /> {m.courseCount}
                      </span>
                    </td>
                    <td className="px-4 py-3" onClick={(e) => e.stopPropagation()}>
                      <div className="flex items-center justify-end gap-1">
                        <button
                          className="grid h-8 w-8 place-items-center rounded-lg text-surface-500 hover:bg-surface-100 dark:hover:bg-surface-800"
                          title={t('Edit')}
                          onClick={() => setEditing({ module: m })}
                        >
                          <Pencil size={15} />
                        </button>
                        <button
                          className="grid h-8 w-8 place-items-center rounded-lg text-red-500 hover:bg-red-50 dark:hover:bg-red-500/10"
                          title={t('Delete')}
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
          </div>
        )}
      </div>

      {editing && (
        <ModuleModal
          module={editing.module}
          programs={programs}
          academicYearId={academicYearId}
          defaultProgramId={prefillProgram ?? undefined}
          fixedProgram={Boolean(prefillProgram)}
          onClose={() => setEditing(null)}
          onSaved={async () => {
            setEditing(null);
            await reload();
          }}
        />
      )}

      {deleting && <ModuleDeleteConfirm module={deleting} onCancel={() => setDeleting(null)} onConfirm={onDeleteConfirmed} />}
    </div>
  );
}

function ModuleDeleteConfirm({ module, onCancel, onConfirm }: { module: Module; onCancel: () => void; onConfirm: () => void | Promise<void> }) {
  const [busy, setBusy] = useState(false);
  const { t, rich } = useI18n();
  return (
    <Overlay onClose={onCancel}>
      <div className="w-full max-w-sm space-y-4 rounded-xl bg-white p-6 shadow-xl dark:bg-surface-900">
        <h2 className="text-lg font-semibold">{t('Delete module?')}</h2>
        <p className="text-sm text-surface-600 dark:text-surface-300">
          {rich('This removes <name>{module}</name> ({code}). Its courses are kept but detached. This cannot be undone.', {
            name: (c) => <span className="font-medium">{c}</span>,
            module: module.name,
            code: module.code,
          })}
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

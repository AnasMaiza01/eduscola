import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { GraduationCap, Plus, Loader2, Pencil, Trash2, Search, Users, BookMarked } from 'lucide-react';
import { apiListPrograms, apiDeleteProgram, Program } from '../api';
import { useI18n } from '../i18n';
import { useAcademicYear } from '../academic-year';
import { ProgramModal } from '../components/ProgramModal';
import { Overlay } from '../components/ui/Modal';

/**
 * Programs (Filières): academic tracks. Lists name/code/level/tuition plus the
 * student + course counts (resolved server-side over the bus). Search + level
 * filters are applied SERVER-SIDE; rows navigate to the program detail page.
 * Create/edit modal + soft delete; per-tenant code uniqueness is enforced
 * server-side (surfaced as an error).
 */
export function ProgramsPage() {
  const { t, formatNumber } = useI18n();
  const navigate = useNavigate();
  // Programs are scoped to the header's selected year.
  const { academicYearId } = useAcademicYear();
  const [programs, setPrograms] = useState<Program[]>([]);
  const [search, setSearch] = useState('');
  const [level, setLevel] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<{ program: Program | null } | null>(null);
  const [deleting, setDeleting] = useState<Program | null>(null);

  async function reload() {
    setLoading(true);
    setError(null);
    try {
      setPrograms(await apiListPrograms(search.trim() || undefined, academicYearId, level || undefined));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    const t = setTimeout(reload, 200); // debounce the search box
    return () => clearTimeout(t);
  }, [search, level, academicYearId]); // eslint-disable-line react-hooks/exhaustive-deps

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

  const openProgram = (p: Program) => navigate(`/dashboard/programs/${p.id}`);

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">{t('Programs')}</h1>
          <p className="mt-1 text-surface-500">{t('Academic tracks (filières) that group students and courses.')}</p>
        </div>
        <button className="btn-primary" onClick={() => setEditing({ program: null })}>
          <Plus size={16} className="mr-1.5" /> {t('Add Program')}
        </button>
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <div className="card flex min-w-[14rem] flex-1 items-center gap-2">
          <Search size={16} className="text-surface-400" />
          <input
            className="field border-0 bg-transparent p-0 focus:ring-0"
            placeholder={t('Search programs by name or code…')}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
        <select className="field max-w-[12rem]" value={level} onChange={(e) => setLevel(e.target.value)}>
          <option value="">{t('All levels')}</option>
          {/* Levels are the stored values, shown as the school writes them. */}
          <option value="Licence" translate="no">Licence</option>
          <option value="Master" translate="no">Master</option>
          <option value="Ingénieur" translate="no">Ingénieur</option>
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
        ) : programs.length === 0 ? (
          <div className="flex flex-col items-center gap-2 py-12 text-center">
            <GraduationCap size={26} className="text-surface-400" />
            <p className="text-sm text-surface-500">
              {search || level ? t('No programs match your filters.') : t('No programs yet. Click “Add Program”.')}
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-surface-200 text-left text-surface-500 dark:border-surface-800">
                  <th className="px-4 py-3 font-medium">{t('Code')}</th>
                  <th className="px-4 py-3 font-medium">{t('Name')}</th>
                  <th className="px-4 py-3 font-medium">{t('Level')}</th>
                  <th className="px-4 py-3 font-medium">{t('Duration')}</th>
                  <th className="px-4 py-3 font-medium">{t('Tuition')}</th>
                  <th className="px-4 py-3 font-medium">{t('Students')}</th>
                  <th className="px-4 py-3 font-medium">{t('Courses')}</th>
                  <th className="px-4 py-3 font-medium text-right">{t('Actions')}</th>
                </tr>
              </thead>
              <tbody>
                {programs.map((p) => (
                  <tr
                    key={p.id}
                    tabIndex={0}
                    onClick={() => openProgram(p)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        openProgram(p);
                      }
                    }}
                    className="cursor-pointer border-b border-surface-100 last:border-0 hover:bg-surface-50 focus:bg-surface-50 focus:outline-none dark:border-surface-800/60 dark:hover:bg-surface-800/40 dark:focus:bg-surface-800/40"
                  >
                    <td className="px-4 py-3 font-mono text-xs text-surface-500">{p.code}</td>
                    <td className="px-4 py-3">
                      <div className="font-medium">{p.name}</div>
                      {p.description && <div className="text-xs text-surface-400">{p.description}</div>}
                    </td>
                    <td className="px-4 py-3 text-surface-600 dark:text-surface-300">
                      {p.level ? (
                        <span className="inline-flex rounded bg-brand-50 px-1.5 py-0.5 text-xs font-medium text-brand-700 dark:bg-brand-500/10 dark:text-brand-300">
                          {p.level}
                        </span>
                      ) : (
                        <span className="text-surface-400">—</span>
                      )}
                    </td>
                    <td className="px-4 py-3 text-surface-600 dark:text-surface-300">{t('{years} yr', { years: p.durationYears })}</td>
                    <td className="px-4 py-3 text-surface-600 dark:text-surface-300">
                      {p.tuition != null ? t('{amount} FCFA', { amount: formatNumber(p.tuition) }) : <span className="text-surface-400">—</span>}
                    </td>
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
                    <td className="px-4 py-3" onClick={(e) => e.stopPropagation()}>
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
          </div>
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

      {deleting && <ProgramDeleteConfirm program={deleting} onCancel={() => setDeleting(null)} onConfirm={onDeleteConfirmed} />}
    </div>
  );
}

function ProgramDeleteConfirm({ program, onCancel, onConfirm }: { program: Program; onCancel: () => void; onConfirm: () => void | Promise<void> }) {
  const [busy, setBusy] = useState(false);
  const { t, rich } = useI18n();
  return (
    <Overlay onClose={onCancel}>
      <div className="w-full max-w-sm space-y-4 rounded-xl bg-white p-6 shadow-xl dark:bg-surface-900">
        <h2 className="text-lg font-semibold">{t('Delete program?')}</h2>
        <p className="text-sm text-surface-600 dark:text-surface-300">
          {rich('This removes <name>{program}</name> ({code}). Its modules and courses are kept but detached. This cannot be undone.', {
            name: (c) => <span className="font-medium">{c}</span>,
            program: program.name,
            code: program.code,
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


import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { modalHost } from '../components/ui/Modal';
import { useParams, useNavigate, Link } from 'react-router-dom';
import {
  ArrowLeft, Loader2, Pencil, Trash2, GraduationCap, Plus, BookMarked, Users, Banknote, Layers,
} from 'lucide-react';
import { apiGetProgram, apiDeleteProgram, Program, Module } from '../api';
import { useI18n } from '../i18n';
import { semesterLabel } from '../utils/studyYear';
import { useSubscription } from '../subscription';
import { ProgramModal } from '../components/ProgramModal';

/**
 * One Program (Filière) with its modules nested below it.
 *
 * GET /programs/:id is merged at the gateway (program + its modules), which
 * keeps the bus acyclic: the programs plugin never calls modules, and the
 * modules plugin never calls programs back. Row-navigation from the list page
 * lands here; "Add module" deep-links to /dashboard/modules?program=<id> which
 * auto-opens the module create form pre-filled with this program.
 */
export function ProgramDetailPage() {
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const { t, rich, lang, formatNumber } = useI18n();
  const mayWrite = useSubscription().canWrite('programs');

  const [program, setProgram] = useState<Program | null>(null);
  const [modules, setModules] = useState<Module[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);

  useEffect(() => {
    if (!confirmingDelete) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prevOverflow;
    };
  }, [confirmingDelete]);

  const reload = () => {
    setLoading(true);
    setError(null);
    apiGetProgram(id)
      .then((d) => {
        setProgram(d.program);
        setModules(d.modules);
      })
      .catch((e) => setError((e as Error).message))
      .finally(() => setLoading(false));
  };
  useEffect(() => { reload(); }, [id]);

  async function onDelete() {
    if (!program) return;
    setDeleting(true);
    setError(null);
    try {
      await apiDeleteProgram(program.id);
      navigate('/dashboard/programs');
    } catch (e) {
      setError((e as Error).message);
      setDeleting(false);
    }
  }

  if (loading) {
    return (
      <div className="flex items-center justify-center gap-2 py-16 text-surface-500">
        <Loader2 size={18} className="animate-spin" /> {t('Loading…')}
      </div>
    );
  }
  if (error && !program) {
    return (
      <div className="mx-auto max-w-4xl space-y-4">
        <BackLink />
        <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-300">{error}</p>
      </div>
    );
  }
  if (!program) return null;

  const stat = (icon: React.ReactNode, label: string, value: React.ReactNode) => (
    <div className="card">
      <p className="flex items-center gap-1.5 text-xs font-medium uppercase tracking-wide text-surface-400">
        {icon} {label}
      </p>
      <p className="mt-1 text-xl font-semibold">{value}</p>
    </div>
  );

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <BackLink />

      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-start gap-3">
          <span className="mt-0.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-brand-100 text-brand-700 dark:bg-brand-500/15 dark:text-brand-300">
            <GraduationCap size={18} />
          </span>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-2xl font-bold tracking-tight">{program.name}</h1>
              <span className="rounded bg-surface-100 px-1.5 py-0.5 font-mono text-xs text-surface-500 dark:bg-surface-800 dark:text-surface-300">
                {program.code}
              </span>
              {program.level && (
                <span className="rounded bg-brand-50 px-1.5 py-0.5 text-xs font-medium text-brand-700 dark:bg-brand-500/10 dark:text-brand-300">
                  {program.level}
                </span>
              )}
            </div>
            <p className="mt-1 text-sm text-surface-500">{t('Academic track (filière)')}</p>
          </div>
        </div>
        {mayWrite && (
          <div className="flex flex-wrap items-center gap-2">
            <button className="btn-primary" onClick={() => setEditing(true)}>
              <Pencil size={15} className="mr-1.5" /> {t('Edit program')}
            </button>
            <button
              className="inline-flex items-center rounded-lg border border-red-200 px-3 py-2.5 text-sm font-semibold text-red-600 hover:bg-red-50 dark:border-red-500/30 dark:hover:bg-red-500/10"
              onClick={() => setConfirmingDelete(true)}
            >
              <Trash2 size={15} className="mr-1.5" /> {t('Delete')}
            </button>
          </div>
        )}
      </div>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {stat(<Layers size={13} />, t('Duration'), t('{years} yr', { years: program.durationYears }))}
        {stat(<Banknote size={13} />, t('Tuition / year'), program.tuition != null ? t('{amount} FCFA', { amount: formatNumber(program.tuition) }) : '—')}
        {stat(<Users size={13} />, t('Students'), program.studentCount)}
        {stat(<BookMarked size={13} />, t('Courses'), program.courseCount)}
      </div>

      <div className="card space-y-2">
        <h2 className="text-sm font-semibold uppercase tracking-wide text-surface-500">{t('Grade formula')}</h2>
        <p className="font-mono text-sm text-surface-700 dark:text-surface-200">{program.gradeFormula}</p>
        {program.description && (
          <>
            <h2 className="pt-2 text-sm font-semibold uppercase tracking-wide text-surface-500">{t('Description')}</h2>
            <p className="text-sm text-surface-700 dark:text-surface-200">{program.description}</p>
          </>
        )}
      </div>

      <div className="flex items-center justify-between">
        <h2 className="text-lg font-semibold">{t('Modules')}</h2>
        {mayWrite && (
          <Link className="btn-primary" to={`/dashboard/modules?program=${program.id}`}>
            <Plus size={16} className="mr-1.5" /> {t('Add Module')}
          </Link>
        )}
      </div>

      {modules.length === 0 ? (
        <div className="card flex flex-col items-center gap-2 py-10 text-center">
          <Layers size={26} className="text-surface-400" />
          <p className="text-sm text-surface-500">
            {t('No modules yet for this program.')} {mayWrite && t('Click “Add Module”.')}
          </p>
        </div>
      ) : (
        <div className="card overflow-hidden p-0">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-surface-200 text-left text-surface-500 dark:border-surface-800">
                  <th className="px-4 py-3 font-medium">{t('Code')}</th>
                  <th className="px-4 py-3 font-medium">{t('Name')}</th>
                  <th className="px-4 py-3 font-medium">{t('Semester')}</th>
                  <th className="px-4 py-3 font-medium">{t('Credits')}</th>
                  <th className="px-4 py-3 font-medium">{t('Courses')}</th>
                </tr>
              </thead>
              <tbody>
                {modules.map((m) => (
                  <tr
                    key={m.id}
                    tabIndex={0}
                    onClick={() => navigate(`/dashboard/modules/${m.id}`)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        navigate(`/dashboard/modules/${m.id}`);
                      }
                    }}
                    className="cursor-pointer border-b border-surface-100 last:border-0 hover:bg-surface-50 focus:bg-surface-50 focus:outline-none dark:border-surface-800/60 dark:hover:bg-surface-800/40 dark:focus:bg-surface-800/40"
                  >
                    <td className="px-4 py-3 font-mono text-xs text-surface-500">{m.code}</td>
                    <td className="px-4 py-3 font-medium">{m.name}</td>
                    <td className="px-4 py-3 text-surface-600 dark:text-surface-300">{semesterLabel(m.studyYear, m.semester, lang)}</td>
                    <td className="px-4 py-3 text-surface-600 dark:text-surface-300">{m.credits}</td>
                    <td className="px-4 py-3 text-surface-600 dark:text-surface-300">{m.courseCount}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {error && (
        <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-300">{error}</p>
      )}

      {editing && (
        <ProgramModal
          program={program}
          onClose={() => setEditing(false)}
          onSaved={async () => {
            setEditing(false);
            await reload();
          }}
        />
      )}

      {confirmingDelete && createPortal(
        <div
          className="fixed inset-0 z-50 grid place-items-center overflow-auto bg-black/60 p-4 backdrop-blur-sm"
          onClick={(e) => {
            if (e.target === e.currentTarget) setConfirmingDelete(false);
          }}
        >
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
              <button
                className="rounded-lg px-4 py-2.5 text-sm font-semibold text-surface-600 hover:bg-surface-100 dark:hover:bg-surface-800"
                onClick={() => setConfirmingDelete(false)}
                disabled={deleting}
              >
                {t('Cancel')}
              </button>
              <button
                className="inline-flex items-center rounded-lg bg-red-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-red-700 disabled:opacity-60"
                onClick={onDelete}
                disabled={deleting}
              >
                {deleting ? <Loader2 size={16} className="mr-1.5 animate-spin" /> : <Trash2 size={16} className="mr-1.5" />}
                {deleting ? t('Deleting…') : t('Delete')}
              </button>
            </div>
          </div>
        </div>,
        modalHost(),
      )}
    </div>
  );

  function BackLink() {
    return (
      <button
        onClick={() => navigate('/dashboard/programs')}
        className="inline-flex items-center gap-1.5 text-sm font-medium text-surface-500 hover:text-surface-800 dark:hover:text-surface-200"
      >
        <ArrowLeft size={15} /> {t('Back to programs')}
      </button>
    );
  }
}

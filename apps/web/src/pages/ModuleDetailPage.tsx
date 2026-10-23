import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { modalHost } from '../components/ui/Modal';
import { useParams, useNavigate, Link } from 'react-router-dom';
import {
  ArrowLeft, Loader2, Pencil, Trash2, Boxes, Plus, BookMarked, Layers, Clock, ListOrdered, CalendarDays, Printer,
} from 'lucide-react';
import { apiGetModule, apiDeleteModule, apiOpenDocumentPdf, Module, Course, courseTeacherNames
} from '../api';
import { useI18n } from '../i18n';
import { semesterLabel } from '../utils/studyYear';
import { useSubscription } from '../subscription';
import { ModuleModal } from '../components/ModuleModal';
import { apiListPrograms, Program } from '../api';
import { moduleRegimeLabel } from '../utils/moduleRegime';

/**
 * One Module (Unité d'Enseignement) with its courses nested below it.
 *
 * GET /modules/:id is merged at the gateway (module + its courses), which keeps
 * the bus acyclic. "Add course" deep-links to /dashboard/courses?module=<id>&program=<pid>
 * which auto-opens the course create form pre-filled with this module.
 */
export function ModuleDetailPage() {
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const { t, rich, lang } = useI18n();
  const mayWrite = useSubscription().canWrite('modules');

  const [module, setModule] = useState<Module | null>(null);
  const [courses, setCourses] = useState<Course[]>([]);
  const [programs, setPrograms] = useState<Program[]>([]);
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
    apiGetModule(id)
      .then((d) => {
        setModule(d.module);
        setCourses(d.courses);
      })
      .catch((e) => setError((e as Error).message))
      .finally(() => setLoading(false));
  };
  useEffect(() => { reload(); }, [id]);
  // Reference data for the edit modal.
  useEffect(() => {
    apiListPrograms()
      .then(setPrograms)
      .catch(() => setPrograms([]));
  }, []);

  async function onDelete() {
    if (!module) return;
    setDeleting(true);
    setError(null);
    try {
      await apiDeleteModule(module.id);
      navigate('/dashboard/modules');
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
  if (error && !module) {
    return (
      <div className="mx-auto max-w-4xl space-y-4">
        <BackLink />
        <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-300">{error}</p>
      </div>
    );
  }
  if (!module) return null;

  const hours = [module.heuresCours, module.heuresTd, module.heuresTp].filter((h) => h != null) as number[];
  const totalHours = hours.reduce((a, b) => a + b, 0);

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
            <Boxes size={18} />
          </span>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-2xl font-bold tracking-tight">{module.name}</h1>
              <span className="rounded bg-surface-100 px-1.5 py-0.5 font-mono text-xs text-surface-500 dark:bg-surface-800 dark:text-surface-300">
                {module.code}
              </span>
              <span className="rounded bg-surface-100 px-1.5 py-0.5 text-xs font-medium text-surface-600 dark:bg-surface-800 dark:text-surface-300">
                {semesterLabel(module.studyYear, module.semester, lang)}
              </span>
              {module.unit && (
                <span className="rounded bg-brand-50 px-1.5 py-0.5 text-xs font-medium text-brand-700 dark:bg-brand-500/10 dark:text-brand-300">
                  {module.unit}
                </span>
              )}
            </div>
            <p className="mt-1 text-sm text-surface-500">
              {rich('Module of {program}', {
                program: module.programName ? (
                  <Link
                    to={`/dashboard/programs/${module.programId}`}
                    className="font-medium text-brand-600 hover:underline dark:text-brand-300"
                  >
                    {module.programName}
                  </Link>
                ) : (
                  <span className="text-surface-400">#{module.programId}</span>
                ),
              })}
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            className="inline-flex items-center rounded-lg border border-surface-200 px-3 py-2.5 text-sm font-semibold text-surface-700 hover:bg-surface-50 dark:border-surface-700 dark:text-surface-200 dark:hover:bg-surface-800"
            onClick={() => apiOpenDocumentPdf('module-sheet', { moduleId: module.id }).catch((e) => setError((e as Error).message))}
          >
            <Printer size={15} className="mr-1.5" /> {t('Print')}
          </button>
          {mayWrite && (
            <>
              <button className="btn-primary" onClick={() => setEditing(true)}>
                <Pencil size={15} className="mr-1.5" /> {t('Edit module')}
              </button>
              <button
                className="inline-flex items-center rounded-lg border border-red-200 px-3 py-2.5 text-sm font-semibold text-red-600 hover:bg-red-50 dark:border-red-500/30 dark:hover:bg-red-500/10"
                onClick={() => setConfirmingDelete(true)}
              >
                <Trash2 size={15} className="mr-1.5" /> {t('Delete')}
              </button>
            </>
          )}
        </div>
      </div>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {stat(<Layers size={13} />, t('Coefficient'), module.coefficient ?? '—')}
        {stat(<Clock size={13} />, t('Total hours'), totalHours > 0 ? `${totalHours}h` : '—')}
        {stat(<ListOrdered size={13} />, t('Credits'), module.credits)}
        {stat(<CalendarDays size={13} />, t('Regime'), moduleRegimeLabel(module.regime) ?? '—')}
      </div>

      {(module.heuresCours != null || module.heuresTd != null || module.heuresTp != null) && (
        <div className="card">
          <h2 className="text-sm font-semibold uppercase tracking-wide text-surface-500">{t('Hour breakdown')}</h2>
          <div className="mt-2 flex flex-wrap gap-3 text-sm">
            <span className="rounded-lg bg-surface-100 px-3 py-1.5 text-surface-700 dark:bg-surface-800 dark:text-surface-200">
              {t('CM (lecture)')} <span className="font-semibold">{module.heuresCours ?? 0}h</span>
            </span>
            <span className="rounded-lg bg-surface-100 px-3 py-1.5 text-surface-700 dark:bg-surface-800 dark:text-surface-200">
              TD <span className="font-semibold">{module.heuresTd ?? 0}h</span>
            </span>
            <span className="rounded-lg bg-surface-100 px-3 py-1.5 text-surface-700 dark:bg-surface-800 dark:text-surface-200">
              TP <span className="font-semibold">{module.heuresTp ?? 0}h</span>
            </span>
          </div>
        </div>
      )}

      {module.prerequisites.length > 0 && (
        <div className="card space-y-2">
          <h2 className="text-sm font-semibold uppercase tracking-wide text-surface-500">{t('Prerequisites')}</h2>
          <div className="flex flex-wrap gap-1.5">
            {module.prerequisites.map((p) => (
              <span key={p} className="rounded bg-amber-50 px-2 py-0.5 font-mono text-xs text-amber-700 dark:bg-amber-500/10 dark:text-amber-300">
                {p}
              </span>
            ))}
          </div>
        </div>
      )}

      {module.description && (
        <div className="card space-y-2">
          <h2 className="text-sm font-semibold uppercase tracking-wide text-surface-500">{t('Description')}</h2>
          <p className="text-sm text-surface-700 dark:text-surface-200">{module.description}</p>
        </div>
      )}

      <div className="flex items-center justify-between">
        <h2 className="text-lg font-semibold">{t('Courses')}</h2>
        {mayWrite && (
          <Link className="btn-primary" to={`/dashboard/courses?module=${module.id}&program=${module.programId}`}>
            <Plus size={16} className="mr-1.5" /> {t('Add Course')}
          </Link>
        )}
      </div>

      {courses.length === 0 ? (
        <div className="card flex flex-col items-center gap-2 py-10 text-center">
          <BookMarked size={26} className="text-surface-400" />
          <p className="text-sm text-surface-500">
            {t('No courses yet for this module.')} {mayWrite && t('Click “Add Course”.')}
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
                  <th className="px-4 py-3 font-medium">{t('Type')}</th>
                  <th className="px-4 py-3 font-medium">{t('Hours')}</th>
                  <th className="px-4 py-3 font-medium">{t('Teacher')}</th>
                </tr>
              </thead>
              <tbody>
                {courses.map((c) => (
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
                      {c.type ? (
                        <span className="inline-flex rounded bg-brand-50 px-1.5 py-0.5 text-xs font-medium text-brand-700 dark:bg-brand-500/10 dark:text-brand-300">
                          {c.type}
                        </span>
                      ) : (
                        <span className="text-surface-400">—</span>
                      )}
                    </td>
                    <td className="px-4 py-3 text-surface-600 dark:text-surface-300">
                      {c.hours_per_week != null ? t('{hours}h/w', { hours: c.hours_per_week }) : '—'}
                    </td>
                    <td className="px-4 py-3 text-surface-600 dark:text-surface-300">
                      {courseTeacherNames(c) || <span className="text-surface-400">{t('Unassigned')}</span>}
                    </td>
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
        <ModuleModal
          module={module}
          programs={programs}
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
            <h2 className="text-lg font-semibold">{t('Delete module?')}</h2>
            <p className="text-sm text-surface-600 dark:text-surface-300">
              {rich('This removes <name>{module}</name> ({code}). Its courses are kept but detached. This cannot be undone.', {
                name: (c) => <span className="font-medium">{c}</span>,
                module: module.name,
                code: module.code,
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
        onClick={() => navigate('/dashboard/modules')}
        className="inline-flex items-center gap-1.5 text-sm font-medium text-surface-500 hover:text-surface-800 dark:hover:text-surface-200"
      >
        <ArrowLeft size={15} /> {t('Back to modules')}
      </button>
    );
  }
}

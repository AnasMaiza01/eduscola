import { useEffect, useState } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { ArrowLeft, BookOpen, CalendarDays, Info, Loader2, Pencil, Trash2, Users } from 'lucide-react';
import { apiGetClass, apiDeleteClass, ClassItem } from '../api';
import { useI18n } from '../i18n';
import { useSubscription } from '../subscription';
import { useAcademicYear } from '../academic-year';
import { ClassModal, ClassTeachersSection, ClassStudentsSection, ConfirmDelete } from './ClassesPage';

type Tab = 'infos' | 'teachers' | 'students';

/**
 * One class/cohort, on its own page: the full record (course, teacher, dates,
 * room, capacity/roster) plus — for whoever may write to it — the same
 * "Teachers"/"Students" management sections the list page's quick-manage
 * modal offered. Those two tabs stay HIDDEN for a read-only viewer rather
 * than opening onto a 403: `GET /classes/:id/students` and the
 * course-teacher endpoints are scoped with class AUTHORITY
 * (`assertClass`), the same requirement `mayWrite` already tracks — a
 * Student/Parent's STUDENT authority does not satisfy it.
 *
 * `GET /classes/:id` itself is scoped with `assertClass` too, so a Teacher
 * only reaches classes they teach and a Student/Parent only those they are
 * enrolled in (see ScopeService); read-only visitors still see "Informations".
 */
export function ClassDetailPage() {
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const { t } = useI18n();
  const mayWrite = useSubscription().canWrite('classes');
  const { academicYearId } = useAcademicYear();

  const [tab, setTab] = useState<Tab>('infos');
  const [klass, setKlass] = useState<ClassItem | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [editing, setEditing] = useState(false);
  const [confirmingDelete, setConfirmingDelete] = useState(false);

  function reload() {
    setLoading(true);
    setError(null);
    return apiGetClass(id)
      .then(setKlass)
      .catch((e) => setError((e as Error).message))
      .finally(() => setLoading(false));
  }

  useEffect(() => {
    let live = true;
    setLoading(true);
    setError(null);
    apiGetClass(id)
      .then((c) => { if (live) setKlass(c); })
      .catch((e) => { if (live) setError((e as Error).message); })
      .finally(() => { if (live) setLoading(false); });
    return () => { live = false; };
  }, [id]);

  // A Teacher/Student/Parent whose scope no longer includes this class
  // (roster changed, term ended) falls out of the tabs they could no
  // longer use anyway — snap back to "Informations" instead of a blank pane.
  useEffect(() => {
    if (!mayWrite && tab !== 'infos') setTab('infos');
  }, [mayWrite, tab]);

  async function onDelete() {
    if (!klass) return;
    setError(null);
    try {
      await apiDeleteClass(klass.id);
      navigate('/dashboard/classes');
    } catch (e) {
      setError((e as Error).message);
      setConfirmingDelete(false);
    }
  }

  if (loading) {
    return (
      <div className="flex items-center justify-center gap-2 py-16 text-surface-500">
        <Loader2 size={18} className="animate-spin" /> {t('Loading…')}
      </div>
    );
  }
  if (error && !klass) {
    return (
      <div className="mx-auto max-w-3xl space-y-4">
        <button onClick={() => navigate('/dashboard/classes')} className="text-sm font-medium text-surface-500 hover:text-surface-800">
          ← {t('Back to classes')}
        </button>
        <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-300">{error}</p>
      </div>
    );
  }
  if (!klass) return null;

  const TABS: Array<{ key: Tab; label: string; icon: React.ReactNode }> = [
    { key: 'infos', label: t('Informations'), icon: <Info size={16} /> },
    { key: 'teachers', label: t('Teachers'), icon: <BookOpen size={16} /> },
    { key: 'students', label: t('Students'), icon: <Users size={16} /> },
  ];

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <button
        onClick={() => navigate('/dashboard/classes')}
        className="inline-flex items-center gap-1.5 text-sm font-medium text-surface-500 hover:text-surface-800 dark:hover:text-surface-200"
      >
        <ArrowLeft size={15} /> {t('Back to classes')}
      </button>

      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-start gap-3">
          <span className="mt-0.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-brand-100 text-brand-700 dark:bg-brand-500/15 dark:text-brand-300">
            <CalendarDays size={18} />
          </span>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-2xl font-bold tracking-tight">{klass.name}</h1>
              {klass.room && (
                <span className="rounded bg-surface-100 px-1.5 py-0.5 text-xs text-surface-500 dark:bg-surface-800 dark:text-surface-300">
                  {klass.room}
                </span>
              )}
            </div>
            <p className="mt-0.5 text-sm text-surface-500">
              {klass.course_name ?? '—'} · <span className="text-surface-400">#{klass.id}</span>
            </p>
          </div>
        </div>
        {mayWrite && (
          <div className="flex flex-wrap items-center gap-2">
            <button className="btn-primary" onClick={() => setEditing(true)}>
              <Pencil size={15} className="mr-1.5" /> {t('Edit')}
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

      {error && (
        <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-300">{error}</p>
      )}

      <div className="flex flex-wrap gap-1 border-b border-surface-200 dark:border-surface-800">
        {TABS.filter((tb) => mayWrite || tb.key === 'infos').map((tb) => (
          <button
            key={tb.key}
            onClick={() => setTab(tb.key)}
            className={
              'flex items-center gap-1.5 border-b-2 px-3 py-2.5 text-sm font-medium transition ' +
              (tab === tb.key
                ? 'border-brand-600 text-brand-700 dark:text-brand-300'
                : 'border-transparent text-surface-500 hover:text-surface-800 dark:hover:text-surface-200')
            }
          >
            {tb.icon} {tb.label}
          </button>
        ))}
      </div>

      {tab === 'infos' && (
        <div className="card space-y-4">
          <h2 className="text-sm font-semibold uppercase tracking-wide text-surface-500">{t('Details')}</h2>
          <dl className="grid gap-x-6 gap-y-4 sm:grid-cols-2">
            <div>
              <dt className="text-xs font-medium uppercase tracking-wide text-surface-400">{t('Course')}</dt>
              <dd className="mt-0.5 text-sm text-surface-800 dark:text-surface-200">{klass.course_name ?? '—'}</dd>
            </div>
            <div>
              <dt className="text-xs font-medium uppercase tracking-wide text-surface-400">{t('Teacher')}</dt>
              <dd className="mt-0.5 text-sm text-surface-800 dark:text-surface-200">{klass.teacher_name ?? '—'}</dd>
            </div>
            <div>
              <dt className="text-xs font-medium uppercase tracking-wide text-surface-400">{t('Program')}</dt>
              <dd className="mt-0.5 text-sm text-surface-800 dark:text-surface-200">{klass.program_name ?? '—'}</dd>
            </div>
            <div>
              <dt className="text-xs font-medium uppercase tracking-wide text-surface-400">{t('Level')}</dt>
              <dd className="mt-0.5 text-sm text-surface-800 dark:text-surface-200">{klass.level ?? '—'}</dd>
            </div>
            <div>
              <dt className="text-xs font-medium uppercase tracking-wide text-surface-400">{t('Start date')}</dt>
              <dd className="mt-0.5 text-sm text-surface-800 dark:text-surface-200">{klass.start_date?.slice(0, 10) || '—'}</dd>
            </div>
            <div>
              <dt className="text-xs font-medium uppercase tracking-wide text-surface-400">{t('End date')}</dt>
              <dd className="mt-0.5 text-sm text-surface-800 dark:text-surface-200">{klass.end_date?.slice(0, 10) || '—'}</dd>
            </div>
            <div>
              <dt className="text-xs font-medium uppercase tracking-wide text-surface-400">{t('Room')}</dt>
              <dd className="mt-0.5 text-sm text-surface-800 dark:text-surface-200">{klass.room || '—'}</dd>
            </div>
            <div>
              <dt className="text-xs font-medium uppercase tracking-wide text-surface-400">{t('Hours / week')}</dt>
              <dd className="mt-0.5 text-sm text-surface-800 dark:text-surface-200">
                {klass.hours_per_week ? `${klass.hours_per_week} h` : '—'}
              </dd>
            </div>
            <div>
              <dt className="text-xs font-medium uppercase tracking-wide text-surface-400">{t('Schedule')}</dt>
              <dd className="mt-0.5 text-sm text-surface-800 dark:text-surface-200">{klass.schedule || '—'}</dd>
            </div>
            <div>
              <dt className="text-xs font-medium uppercase tracking-wide text-surface-400">{t('Roster')}</dt>
              <dd className="mt-0.5 text-sm text-surface-800 dark:text-surface-200">
                {klass.student_count}/{klass.capacity}
              </dd>
            </div>
          </dl>
        </div>
      )}

      {tab === 'teachers' && mayWrite && <ClassTeachersSection klass={klass} academicYearId={academicYearId} />}

      {tab === 'students' && mayWrite && (
        <ClassStudentsSection klass={klass} onChanged={reload} academicYearId={academicYearId} />
      )}

      {editing && (
        <ClassModal
          item={klass}
          onClose={() => setEditing(false)}
          onSaved={async () => {
            setEditing(false);
            await reload();
          }}
          academicYearId={academicYearId}
        />
      )}

      {confirmingDelete && (
        <ConfirmDelete klass={klass} onCancel={() => setConfirmingDelete(false)} onConfirm={onDelete} />
      )}
    </div>
  );
}

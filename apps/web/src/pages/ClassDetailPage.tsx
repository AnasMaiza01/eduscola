import { useEffect, useState } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { ArrowLeft, BookOpen, CalendarDays, Eye, Info, Loader2, Users } from 'lucide-react';
import { apiGetClass, ClassItem } from '../api';
import { useI18n } from '../i18n';
import { useSubscription } from '../subscription';
import { useAuth } from '../auth';
import { useAcademicYear } from '../academic-year';
import { ClassTeachersSection, ClassStudentsSection } from './ClassesPage';

type Tab = 'infos' | 'teachers' | 'students';

/**
 * One class/cohort, on its own page: the full record (course, teacher, dates,
 * room, capacity/roster), the subjects it takes with their teacher, and its
 * roster.
 *
 * **It is a READ-ONLY VIEW (feedback #445, "user here cannot modify a thing,
 * he can only modify in pedagogiques module, but in this page he only
 * view").** Every write this page used to offer was a SECOND door onto a
 * surface that already owns it, and two editable copies of the same thing is
 * how they drift apart:
 *   - teacher of a subject → Pédagogiques → Affectation (the (matière,
 *     enseignant, classe) table, with edit/remove per row — feedback #433/#435)
 *   - the class record + its roster → Scolarité → Classes (row Pencil/Trash2
 *     and "Gérer la classe", which is also one of the two documented
 *     membership doors, the other being the student's own record)
 * So nothing was lost here, only un-duplicated. Do not re-add an Edit/Delete
 * button or a write control to this page.
 *
 * `canWrite('classes')` still gates the VISIBILITY of the two list tabs — not
 * a write any more: they call endpoints scoped with class AUTHORITY
 * (`assertClass`), which a Student/Parent's STUDENT authority does not
 * satisfy, so it stays the proxy it already was rather than sending them into
 * a 403. `GET /classes/:id` itself is scoped the same way, so a Teacher only
 * reaches classes they teach; they still see "Informations".
 */
export function ClassDetailPage() {
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const { t } = useI18n();
  // Read the docblock: a VISIBILITY proxy for class authority, not a write gate.
  const maySeeLists = useSubscription().canWrite('classes');
  // Where "back" goes: staff manage classes from Scolarité's Classes tab,
  // everyone else from the standalone "My Classes" route.
  const { user } = useAuth();
  const classesHome = user?.role === 'Admin' || user?.role === 'Manager' ? '/dashboard/scolarite?tab=classes' : '/dashboard/classes';
  const { academicYearId } = useAcademicYear();

  const [tab, setTab] = useState<Tab>('infos');
  const [klass, setKlass] = useState<ClassItem | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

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
  // longer read anyway — snap back to "Informations" instead of a blank pane.
  useEffect(() => {
    if (!maySeeLists && tab !== 'infos') setTab('infos');
  }, [maySeeLists, tab]);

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
        <button onClick={() => navigate(classesHome)} className="text-sm font-medium text-surface-500 hover:text-surface-800">
          ← {t('Back to classes')}
        </button>
        <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-300">{error}</p>
      </div>
    );
  }
  if (!klass) return null;

  const TABS: Array<{ key: Tab; label: string; icon: React.ReactNode }> = [
    { key: 'infos', label: t('Informations'), icon: <Info size={16} /> },
    { key: 'teachers', label: t('Courses'), icon: <BookOpen size={16} /> },
    { key: 'students', label: t('Students'), icon: <Users size={16} /> },
  ];

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <button
        onClick={() => navigate(classesHome)}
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
              {klass.program_name ?? '—'}{klass.level ? ` · ${klass.level}` : ''} ·{' '}
              <span className="text-surface-400">#{klass.id}</span>
            </p>
          </div>
        </div>
        {maySeeLists && (
          <span className="inline-flex items-center gap-1.5 rounded-lg bg-surface-100 px-2.5 py-1.5 text-xs font-medium text-surface-500 dark:bg-surface-800 dark:text-surface-400">
            <Eye size={14} /> {t('View only')}
          </span>
        )}
      </div>

      {error && (
        <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-300">{error}</p>
      )}

      <div className="flex flex-wrap gap-1 border-b border-surface-200 dark:border-surface-800">
        {TABS.filter((tb) => maySeeLists || tb.key === 'infos').map((tb) => (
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
              <dt className="text-xs font-medium uppercase tracking-wide text-surface-400">{t('Program')}</dt>
              <dd className="mt-0.5 text-sm text-surface-800 dark:text-surface-200">{klass.program_name ?? '—'}</dd>
            </div>
            <div>
              <dt className="text-xs font-medium uppercase tracking-wide text-surface-400">{t('Level')}</dt>
              <dd className="mt-0.5 text-sm text-surface-800 dark:text-surface-200">{klass.level ?? '—'}</dd>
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

      {tab === 'teachers' && maySeeLists && (
        <ClassTeachersSection klass={klass} academicYearId={academicYearId} readOnly />
      )}

      {tab === 'students' && maySeeLists && (
        <ClassStudentsSection klass={klass} onChanged={reload} academicYearId={academicYearId} readOnly />
      )}
    </div>
  );
}

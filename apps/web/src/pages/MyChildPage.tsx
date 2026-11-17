import { useEffect, useState } from 'react';
import { UserRound, Loader2, GraduationCap, Globe2, Award, Repeat } from 'lucide-react';
import { apiListClasses, ClassItem } from '../api';
import { useChild, ChildSelector } from '../child-context';
import { useI18n } from '../i18n';
import { StudentAvatar } from '../components/StudentAvatar';
import { STUDENT_STATUS_LABEL } from '../components/StudentStatusBadge';
import { nationalityWithFlag } from '../utils/nationalities';
import { apiGetStudentPhoto } from '../api';

/**
 * "Mon enfant" (Parent) — a read-only profile card for the selected child.
 * Deliberately built on `GET /students` (already scope-filtered to the
 * caller's own linked children via ScopeService, and already reachable to a
 * Parent — see child-context.tsx) rather than `/students/:id`, which is
 * StaffOnly and returns PII columns (CIN, passport, address) a parent has no
 * route to today and doesn't need for this view.
 */
export function MyChildPage() {
  const { t } = useI18n();
  const { children, selectedChildId, loading } = useChild();
  const [classes, setClasses] = useState<ClassItem[]>([]);

  useEffect(() => {
    apiListClasses().then(setClasses).catch(() => setClasses([]));
  }, []);

  const child = children.find((c) => String(c.id) === selectedChildId) ?? children[0] ?? null;

  // The display size, not a thumbnail: this card is the one place a parent sees
  // their child's photo at any size, and `GET /students/:id/photo` is scoped
  // (not StaffOnly like the record itself), so a Parent may read their own
  // child's. Best-effort — the card is complete without it.
  const [photo, setPhoto] = useState<string | null>(null);
  const childId = child ? String(child.id) : null;
  useEffect(() => {
    setPhoto(null);
    if (!childId) return;
    let live = true;
    apiGetStudentPhoto(childId)
      .then((p) => { if (live) setPhoto(p.photo); })
      .catch(() => undefined);
    return () => { live = false; };
  }, [childId]);
  const className = child?.class_id ? classes.find((c) => String(c.id) === String(child.class_id))?.name : null;

  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">{t('My Child')}</h1>
        <p className="mt-1 text-surface-500">{t("Your child's profile.")}</p>
      </div>

      <ChildSelector />

      {loading ? (
        <div className="card flex items-center justify-center gap-2 py-16 text-surface-500">
          <Loader2 size={18} className="animate-spin" /> {t('Loading…')}
        </div>
      ) : !child ? (
        <div className="card flex flex-col items-center gap-2 py-16 text-center">
          <UserRound size={26} className="text-surface-400" />
          <p className="text-sm text-surface-500">{t('No linked child found on this account.')}</p>
        </div>
      ) : (
        <div className="card space-y-5">
          <div className="flex items-center gap-4">
            <StudentAvatar name={child.name} photo={photo} size="xl" />
            <div>
              <p className="text-lg font-semibold">{child.name}</p>
              <p className="text-sm text-surface-500">{child.email}</p>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-4 border-t border-surface-100 pt-5 text-sm dark:border-surface-800">
            <div>
              <p className="text-xs font-medium uppercase tracking-wide text-surface-400">{t('Class')}</p>
              <p className="mt-0.5 flex items-center gap-1.5 font-medium">
                <GraduationCap size={14} className="text-surface-400" /> {className ?? t('Not assigned')}
              </p>
            </div>
            <div>
              <p className="text-xs font-medium uppercase tracking-wide text-surface-400">{t('Status')}</p>
              <p className="mt-0.5 font-medium capitalize">{child.status ? (STUDENT_STATUS_LABEL[child.status] ? t(STUDENT_STATUS_LABEL[child.status]) : child.status) : '—'}</p>
            </div>
            <div>
              <p className="text-xs font-medium uppercase tracking-wide text-surface-400">{t('Nationality')}</p>
              <p className="mt-0.5 flex items-center gap-1.5 font-medium">
                <Globe2 size={14} className="text-surface-400" /> {child.nationality ? nationalityWithFlag(child.nationality) : '—'}
              </p>
            </div>
            <div>
              <p className="text-xs font-medium uppercase tracking-wide text-surface-400">{t('Specialization')}</p>
              <p className="mt-0.5 font-medium">{child.specialization ?? '—'}</p>
            </div>
          </div>

          {(child.is_scholarship || child.is_redoublant || child.is_international) && (
            <div className="flex flex-wrap gap-2 border-t border-surface-100 pt-4 dark:border-surface-800">
              {child.is_scholarship && (
                <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-1 text-xs font-medium text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-300">
                  <Award size={12} /> {t('Scholarship')}
                </span>
              )}
              {child.is_redoublant && (
                <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-2.5 py-1 text-xs font-medium text-amber-700 dark:bg-amber-500/10 dark:text-amber-300">
                  <Repeat size={12} /> {t('Repeating year')}
                </span>
              )}
              {child.is_international && (
                <span className="inline-flex items-center gap-1 rounded-full bg-blue-50 px-2.5 py-1 text-xs font-medium text-blue-700 dark:bg-blue-500/10 dark:text-blue-300">
                  <Globe2 size={12} /> {t('International')}
                </span>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

import { StudentStatus } from '../api';
import { msg, useI18n, type TranslationKey } from '../i18n';

/** Interface label of each enrolment status; an unknown status shows as stored. */
export const STUDENT_STATUS_LABEL: Record<string, TranslationKey> = {
  pre_enrolled: msg('Pre-enrolled'),
  registered: msg('Registered'),
  graduated: msg('Graduated'),
  dropped_out: msg('Dropped out'),
};

/** A student's enrolment status as a coloured badge — shared by the Scolarité list and the student record. */
export function StudentStatusBadge({ status }: { status?: StudentStatus | string | null }) {
  const { t } = useI18n();
  const s = (status ?? 'registered') as StudentStatus;
  const tone: Record<string, string> = {
    pre_enrolled: 'bg-amber-50 text-amber-700 dark:bg-amber-500/10 dark:text-amber-300',
    registered: 'bg-emerald-50 text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-300',
    graduated: 'bg-brand-50 text-brand-700 dark:bg-brand-500/10 dark:text-brand-300',
    dropped_out: 'bg-red-50 text-red-700 dark:bg-red-500/10 dark:text-red-300',
  };
  return <span className={`rounded-md px-2 py-0.5 text-xs font-semibold ${tone[s] ?? tone.registered}`}>{STUDENT_STATUS_LABEL[s] ? t(STUDENT_STATUS_LABEL[s]) : s}</span>;
}

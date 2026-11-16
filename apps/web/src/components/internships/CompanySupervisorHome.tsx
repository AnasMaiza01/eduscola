import { useCallback, useEffect, useState } from 'react';
import { Briefcase } from 'lucide-react';
import { apiListInternships, Internship } from '../../api';
import { Badge } from '../ui/Badge';
import { EmptyState, LoadingState } from '../ui/States';
import { useI18n } from '../../i18n';
import { InternshipDetail } from './InternshipDetail';
import { STATUS_TONE, explainInternshipError, statusText } from './labels';
import { studentLabel } from './Modals';

/**
 * The company (host organisation) supervisor's space: only the interns whose
 * internship names their e-mail — the API scopes it, this screen just lists them.
 * From the sheet they follow the journal and progress and give the company's
 * authorization.
 */
export function CompanySupervisorHome() {
  const { t, formatDate } = useI18n();
  const [rows, setRows] = useState<Internship[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setRows(await apiListInternships());
      setError(null);
    } catch (e) {
      setError(explainInternshipError(t, (e as Error).message));
    }
  }, [t]);
  useEffect(() => { void load(); }, [load]);

  if (rows === null) return error ? <p role="alert" className="text-sm text-red-600">{error}</p> : <LoadingState />;
  return (
    <div className="mx-auto flex max-w-4xl flex-col gap-5">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">{t('My interns')}</h1>
        <p className="text-sm text-surface-500">{t('Follow the journal and progress of the students you supervise in your company, and give the company’s authorization.')}</p>
      </div>
      {rows.length === 0 ? (
        <EmptyState icon={<Briefcase size={26} />} title={t('No intern is linked to your account yet')} />
      ) : (
        <ul className="divide-y divide-surface-100 rounded-xl border border-surface-200 bg-white dark:divide-surface-800 dark:border-surface-800 dark:bg-surface-900">
          {rows.map((r) => (
            <li key={r.id}>
              <button type="button" className="flex w-full items-center gap-3 px-4 py-3 text-left text-sm hover:bg-surface-50 dark:hover:bg-surface-800/40" onClick={() => setOpen(r.id)}>
                <span className="flex-1">
                  <span className="font-medium">{studentLabel(r)}</span>
                  <span className="block text-xs text-surface-500">{r.subject} · {formatDate(r.startDate)} → {formatDate(r.endDate)}</span>
                </span>
                <Badge tone={STATUS_TONE[r.status]}>{statusText(t, r.status)}</Badge>
              </button>
            </li>
          ))}
        </ul>
      )}
      {open && <InternshipDetail internshipId={open} viewer="company" onClose={() => setOpen(null)} onChanged={() => void load()} />}
    </div>
  );
}

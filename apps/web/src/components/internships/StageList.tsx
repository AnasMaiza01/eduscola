import type { Stage } from '../../api';
import { useI18n } from '../../i18n';
import { Badge } from '../ui/Badge';
import { STATUS_TONE, statusText } from './labels';

/** A plain table of internships; a row opens the internship. */
export function StageList({ stages, showStudent, onOpen, empty }: { stages: Stage[]; showStudent: boolean; onOpen: (s: Stage) => void; empty: string }) {
  const { t, formatDate } = useI18n();
  if (!stages.length) return <p className="rounded-xl border border-dashed border-surface-300 p-6 text-center text-sm text-surface-500 dark:border-surface-700">{empty}</p>;
  return (
    <div className="overflow-x-auto rounded-xl border border-surface-200 dark:border-surface-800">
      <table className="w-full text-sm">
        <thead className="bg-surface-50 text-left text-xs uppercase tracking-wide text-surface-500 dark:bg-surface-800/60">
          <tr>
            {showStudent && <th className="px-3 py-2">{t('stage::Student')}</th>}
            <th className="px-3 py-2">{t('stage::Type')}</th>
            <th className="px-3 py-2">{t('stage::Company')}</th>
            <th className="px-3 py-2">{t('stage::Dates')}</th>
            <th className="px-3 py-2">{t('stage::Status')}</th>
          </tr>
        </thead>
        <tbody>
          {stages.map((s) => (
            <tr key={s.id} onClick={() => onOpen(s)} className="cursor-pointer border-t border-surface-200 hover:bg-surface-50 dark:border-surface-800 dark:hover:bg-surface-800/50">
              {showStudent && (
                <td className="px-3 py-2 font-semibold">
                  <button type="button" onClick={(e) => { e.stopPropagation(); onOpen(s); }} className="text-left hover:underline">{s.studentName ?? `#${s.studentId}`}</button>
                </td>
              )}
              <td className="px-3 py-2">{s.typeLabel ?? '—'}</td>
              <td className="px-3 py-2">
                {!showStudent ? <button type="button" onClick={(e) => { e.stopPropagation(); onOpen(s); }} className="text-left font-semibold hover:underline">{s.company}</button> : s.company}
                <span className="block truncate text-xs text-surface-500">{s.subject}</span>
              </td>
              <td className="whitespace-nowrap px-3 py-2">{formatDate(s.startDate)} → {formatDate(s.endDate)}</td>
              <td className="px-3 py-2"><Badge tone={STATUS_TONE[s.status]}>{statusText(t, s.status)}</Badge></td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

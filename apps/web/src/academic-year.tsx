import { createContext, useContext, useEffect, useState, ReactNode } from 'react';
import { apiListAcademicYears, AcademicYear } from './api';
import { useI18n } from './i18n';

/**
 * Academic-year selector (iteam/Audexy parity: every screen there is scoped by
 * an academic-year picker in the header). The selected year is app-wide
 * context: pages can read it to prefill/scope (e.g. the timetable's term) —
 * defaulting to the ACTIVE year, persisted in localStorage.
 */

const YEAR_KEY = 'eduscola.academicYear';

interface AcademicYearContextValue {
  years: AcademicYear[];
  selected: AcademicYear | null;
  select: (id: string) => void;
}
const AcademicYearContext = createContext<AcademicYearContextValue>({ years: [], selected: null, select: () => undefined });

export function AcademicYearProvider({ children }: { children: ReactNode }) {
  const [years, setYears] = useState<AcademicYear[]>([]);
  const [selected, setSelected] = useState<AcademicYear | null>(null);

  useEffect(() => {
    apiListAcademicYears()
      .then((list) => {
        setYears(list);
        const savedId = localStorage.getItem(YEAR_KEY);
        const saved = list.find((y) => String(y.id) === savedId);
        setSelected(saved ?? list.find((y) => y.isActive) ?? list[0] ?? null);
      })
      .catch(() => undefined);
  }, []);

  const select = (id: string) => {
    const year = years.find((y) => String(y.id) === id) ?? null;
    setSelected(year);
    if (year) localStorage.setItem(YEAR_KEY, String(year.id));
  };

  return <AcademicYearContext.Provider value={{ years, selected, select }}>{children}</AcademicYearContext.Provider>;
}

export function useAcademicYear(): AcademicYearContextValue {
  return useContext(AcademicYearContext);
}

/** Header dropdown — hidden when no academic years exist yet. */
export function AcademicYearSelector() {
  const { years, selected, select } = useAcademicYear();
  const { t } = useI18n();
  if (!years.length) return null;
  return (
    <select
      value={selected ? String(selected.id) : ''}
      onChange={(e) => select(e.target.value)}
      title={t('Academic year')}
      className="rounded-lg border border-surface-200 bg-white px-2 py-1.5 text-xs font-semibold text-surface-600 dark:border-surface-700 dark:bg-surface-800 dark:text-surface-300"
    >
      {years.map((y) => (
        <option key={y.id} value={String(y.id)}>
          {y.name}{y.isActive ? ' ●' : ''}
        </option>
      ))}
    </select>
  );
}

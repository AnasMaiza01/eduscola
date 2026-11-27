import { createContext, useContext, useEffect, useState, ReactNode } from 'react';
import { apiListAcademicYears, setBrowsedAcademicYear, AcademicYear } from './api';
import { useI18n } from './i18n';

/**
 * Global academic-year context (iteam/Audexy parity: every screen there is
 * scoped by an academic-year picker in the header). The selected year is
 * app-wide: every year-scoped page reads `selected?.id` and passes it to its
 * list/create calls, so switching years re-scopes the whole app as if each
 * year were its own database. Defaults to the ACTIVE year, persisted in
 * localStorage so a reload lands on the same year.
 *
 * `version` bumps on every selection so pages that need an explicit refetch
 * trigger can depend on it (the id already changes, but the counter is a
 * stable dependency even if the same id is re-selected).
 */

const YEAR_KEY = 'eduscola.academicYear';

interface AcademicYearContextValue {
  years: AcademicYear[];
  selected: AcademicYear | null;
  /** The selected year's id, or undefined when none is chosen — the value pages pass to the API. */
  academicYearId: string | undefined;
  select: (id: string) => void;
  /** Re-fetch the year list (after a create/edit in the admin management page). */
  refresh: () => void;
  loaded: boolean;
}
const AcademicYearContext = createContext<AcademicYearContextValue>({
  years: [],
  selected: null,
  academicYearId: undefined,
  select: () => undefined,
  refresh: () => undefined,
  loaded: false,
});

export function AcademicYearProvider({ children }: { children: ReactNode }) {
  const [years, setYears] = useState<AcademicYear[]>([]);
  const [selected, setSelected] = useState<AcademicYear | null>(null);
  const [loaded, setLoaded] = useState(false);

  const load = () => {
    apiListAcademicYears()
      .then((list) => {
        setYears(list);
        setSelected((prev) => {
          // Preserve the current selection across a refresh if it still exists;
          // otherwise fall back to the saved id, then the active year, then the first.
          const savedId = localStorage.getItem(YEAR_KEY);
          return (
            (prev && list.find((y) => String(y.id) === String(prev.id))) ??
            list.find((y) => String(y.id) === savedId) ??
            list.find((y) => y.isActive) ??
            list[0] ??
            null
          );
        });
      })
      .catch(() => undefined)
      .finally(() => setLoaded(true));
  };

  useEffect(load, []);

  // The server routes on the year being browsed (X-Academic-Year, see api.ts). Set it DURING render,
  // not in an effect: a page's own effect refetches when the year changes and React runs child
  // effects before this provider's, so an effect here would let that first request carry the old year.
  setBrowsedAcademicYear(selected ? String(selected.id) : undefined);
  useEffect(() => () => setBrowsedAcademicYear(undefined), []);

  const select = (id: string) => {
    const year = years.find((y) => String(y.id) === id) ?? null;
    setSelected(year);
    if (year) localStorage.setItem(YEAR_KEY, String(year.id));
  };

  return (
    <AcademicYearContext.Provider
      value={{ years, selected, academicYearId: selected ? String(selected.id) : undefined, select, refresh: load, loaded }}
    >
      {children}
    </AcademicYearContext.Provider>
  );
}

export function useAcademicYear(): AcademicYearContextValue {
  return useContext(AcademicYearContext);
}

/**
 * Header dropdown — prominent and wide (≥200px) so the active scope is always
 * visible. Hidden only when the tenant has no academic years at all.
 */
export function AcademicYearSelector() {
  const { years, selected, select } = useAcademicYear();
  const { t } = useI18n();
  if (!years.length) return null;
  return (
    <label className="flex items-center gap-1.5" title={t('Academic year')}>
      <span className="hidden text-xs font-medium text-surface-400 xl:inline [@container_(max-width:60rem)]:!hidden">{t('Year')}</span>
      <select
        value={selected ? String(selected.id) : ''}
        onChange={(e) => select(e.target.value)}
        aria-label={t('Academic year')}
        className="min-w-[10rem] [@container_(max-width:46rem)]:!min-w-[7.5rem] rounded-lg border border-brand-200 bg-brand-50 px-3 py-1.5 text-sm font-semibold text-brand-700 dark:border-brand-500/30 dark:bg-brand-500/10 dark:text-brand-200"
      >
        {years.map((y) => (
          <option key={y.id} value={String(y.id)}>
            {y.name}
            {y.isActive ? ' ●' : ''}
          </option>
        ))}
      </select>
    </label>
  );
}

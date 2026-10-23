import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Search, Loader2, GraduationCap, BookOpen, BookMarked, CalendarDays, ClipboardList, CalendarCheck, Wallet } from 'lucide-react';
import { apiSearch, SearchResultItem, SearchResultType } from '../api';
import { msg, useI18n, type TranslationKey } from '../i18n';

const ICONS: Record<SearchResultType, React.ReactNode> = {
  student: <GraduationCap size={15} />,
  teacher: <BookOpen size={15} />,
  course: <BookMarked size={15} />,
  class: <CalendarDays size={15} />,
  grade: <ClipboardList size={15} />,
  attendance: <CalendarCheck size={15} />,
  payment: <Wallet size={15} />,
};
const TYPE_LABEL: Record<SearchResultType, TranslationKey> = {
  student: msg('Student'), teacher: msg('Teacher'), course: msg('Course'), class: msg('Class'), grade: msg('Grade'),
  attendance: msg('Attendance'), payment: msg('Payment'),
};

/**
 * Global search box for the top bar (Enterprise/AI feature). Debounced (300ms),
 * shows a dropdown of typed results; clicking one navigates to its list page.
 */
export function GlobalSearch() {
  const { t } = useI18n();
  const [q, setQ] = useState('');
  const [results, setResults] = useState<SearchResultItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [open, setOpen] = useState(false);
  const nav = useNavigate();
  const box = useRef<HTMLDivElement>(null);
  const debounce = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (debounce.current) clearTimeout(debounce.current);
    if (q.trim().length < 2) { setResults([]); setLoading(false); return; }
    setLoading(true);
    debounce.current = setTimeout(async () => {
      try {
        const { results } = await apiSearch(q.trim(), { limit: 12 });
        setResults(results);
        setOpen(true);
      } catch {
        setResults([]);
      } finally {
        setLoading(false);
      }
    }, 300);
    return () => { if (debounce.current) clearTimeout(debounce.current); };
  }, [q]);

  // Close on outside click.
  useEffect(() => {
    const onClick = (e: MouseEvent) => { if (box.current && !box.current.contains(e.target as Node)) setOpen(false); };
    document.addEventListener('mousedown', onClick);
    return () => document.removeEventListener('mousedown', onClick);
  }, []);

  function go(item: SearchResultItem) {
    setOpen(false);
    setQ('');
    setResults([]);
    nav(item.url);
  }

  return (
    <div ref={box} className="relative hidden sm:block">
      <Search size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-surface-400" />
      <input
        value={q}
        onChange={(e) => setQ(e.target.value)}
        onFocus={() => results.length && setOpen(true)}
        placeholder={t('Search…')}
        className="h-9 w-52 rounded-lg border border-surface-200 bg-surface-50 pl-9 pr-8 text-sm outline-none transition focus:w-72 focus:border-brand-400 focus:bg-white dark:border-surface-700 dark:bg-surface-800 dark:focus:bg-surface-900"
      />
      {loading && <Loader2 size={14} className="absolute right-3 top-1/2 -translate-y-1/2 animate-spin text-surface-400" />}

      {open && (
        <div className="absolute right-0 z-50 mt-2 max-h-96 w-80 overflow-auto rounded-xl border border-surface-200 bg-white p-1.5 shadow-elevated dark:border-surface-700 dark:bg-surface-900">
          {results.length === 0 ? (
            <p className="px-3 py-6 text-center text-sm text-surface-400">{q.trim().length < 2 ? t('Type to search…') : t('No results')}</p>
          ) : (
            results.map((r, i) => (
              <button key={`${r.type}-${r.id}-${i}`} onClick={() => go(r)}
                className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left hover:bg-surface-100 dark:hover:bg-surface-800">
                <span className="grid h-7 w-7 shrink-0 place-items-center rounded-md bg-surface-100 text-surface-500 dark:bg-surface-800">{ICONS[r.type]}</span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium">{r.name}</span>
                  {r.description && <span className="block truncate text-xs text-surface-400">{r.description}</span>}
                </span>
                <span className="shrink-0 rounded-md bg-surface-100 px-1.5 py-0.5 text-[10px] font-medium uppercase text-surface-400 dark:bg-surface-800">{t(TYPE_LABEL[r.type])}</span>
              </button>
            ))
          )}
        </div>
      )}
    </div>
  );
}

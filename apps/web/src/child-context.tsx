import { createContext, useCallback, useContext, useEffect, useMemo, useState, ReactNode } from 'react';
import { Users } from 'lucide-react';
import { apiListStudents, Student } from './api';
import { useAuth } from './auth';
import { useI18n } from './i18n';

/**
 * The Parent child-selector, as shared state.
 *
 * Every module page assumes ONE caller identity. A parent has several: the
 * modules must answer "whose grades?". The old Parent Portal solved this with a
 * pill selector local to that page; with the portals gone, the selection has to
 * live somewhere every module can read — hence a context in the dashboard shell.
 *
 * Where the children come from: `GET /students` is scope-filtered, and
 * ScopeService populates a parent's `studentIds` from
 * parents.getStudentsForParent during scope resolution. So the scoped student
 * list IS the caller's children — no parent-specific endpoint is needed, which
 * matters because `/parents/*` is hard @Roles('Admin','Manager') and can never
 * be opened to a parent.
 *
 * `selectedChildId` is null for every non-parent role, and pages treat null as
 * "no child filtering" — so this is inert for Admin/Teacher/Student and no page
 * needs a role check of its own.
 */

interface ChildContextValue {
  /** True only when the signed-in role is Parent. */
  isParent: boolean;
  children: Student[];
  /** The child currently in focus, or null when not applicable / not yet loaded. */
  selectedChildId: string | null;
  setSelectedChildId: (id: string) => void;
  loading: boolean;
  /**
   * Narrow a list of rows to the selected child. A no-op for every other role,
   * so a page can call it unconditionally.
   */
  filterByChild: <T extends Record<string, any>>(rows: T[], studentField?: string) => T[];
}

const ChildContext = createContext<ChildContextValue>({
  isParent: false,
  children: [],
  selectedChildId: null,
  setSelectedChildId: () => undefined,
  loading: false,
  filterByChild: (rows) => rows,
});

export function ChildProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  const isParent = user?.role === 'Parent';
  const [list, setList] = useState<Student[]>([]);
  const [selectedChildId, setSelected] = useState<string | null>(null);
  const [loading, setLoading] = useState(isParent);

  useEffect(() => {
    if (!isParent) { setList([]); setSelected(null); setLoading(false); return; }
    let live = true;
    setLoading(true);
    apiListStudents()
      .then((rows) => {
        if (!live) return;
        setList(rows);
        // Default to the first child so a page never renders "pick someone" for
        // a parent with a single child (the common case).
        setSelected(rows[0] ? String(rows[0].id) : null);
      })
      .catch(() => { if (live) setList([]); })
      .finally(() => { if (live) setLoading(false); });
    return () => { live = false; };
  }, [isParent]);

  const setSelectedChildId = useCallback((id: string) => setSelected(id), []);

  const filterByChild = useCallback(
    <T extends Record<string, any>>(rows: T[], studentField = 'studentId'): T[] => {
      if (!isParent || !selectedChildId) return rows;
      return rows.filter((r) => {
        // Rows that carry no student at all (a class, a course, a timetable
        // slot) are shared across children — keep them rather than blanking the
        // page. Only student-keyed rows are narrowed.
        const v = r[studentField] ?? r.student_id;
        return v === undefined || v === null || String(v) === selectedChildId;
      });
    },
    [isParent, selectedChildId],
  );

  const value = useMemo(
    () => ({ isParent, children: list, selectedChildId, setSelectedChildId, loading, filterByChild }),
    [isParent, list, selectedChildId, setSelectedChildId, loading, filterByChild],
  );
  return <ChildContext.Provider value={value}>{children}</ChildContext.Provider>;
}

export function useChild(): ChildContextValue {
  return useContext(ChildContext);
}

/**
 * The selector itself. Renders nothing unless the caller is a parent with more
 * than one child — a single-child parent has no choice to make, and every other
 * role has none at all, so pages can drop this in unconditionally.
 */
export function ChildSelector() {
  const { isParent, children, selectedChildId, setSelectedChildId } = useChild();
  const { t } = useI18n();
  if (!isParent || children.length <= 1) return null;
  return (
    <div className="card">
      <p className="mb-2 flex items-center gap-1.5 text-sm font-medium text-surface-700 dark:text-surface-300">
        <Users size={16} /> {t('My Children')}
      </p>
      <div className="flex flex-wrap gap-2">
        {children.map((c) => (
          <button
            key={c.id}
            onClick={() => setSelectedChildId(String(c.id))}
            className={
              'rounded-lg px-3 py-1.5 text-sm font-medium transition ' +
              (String(c.id) === selectedChildId
                ? 'bg-brand-600 text-white'
                : 'bg-surface-100 text-surface-700 hover:bg-surface-200 dark:bg-surface-800 dark:text-surface-300')
            }
          >
            {c.name ?? `#${c.id}`}
          </button>
        ))}
      </div>
    </div>
  );
}

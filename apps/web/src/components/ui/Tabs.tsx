import { createContext, KeyboardEvent, ReactNode, useContext, useEffect, useId, useRef, useState } from 'react';
import { twMerge } from 'tailwind-merge';
import { useMediaQuery } from '../../hooks/useMediaQuery';

/**
 * Page-level tab navigation — a VERTICAL rail on desktop, a scrollable row on
 * phones.
 *
 * Why it exists: sixteen pages had hand-copied the same
 * `border-b-2 px-3 py-2.5 …` strip (and four more a `rounded-full` pill
 * variant), so "make the tabs vertical" was sixteen edits and the next visual
 * change would be sixteen more. This is the one implementation; pages describe
 * their tabs as data and hand it the panel.
 *
 * The rail deliberately borrows the SIDEBAR's active style (soft brand tint,
 * `rounded-lg`, same paddings — see `navClass` in AppShell) rather than
 * inventing a second vertical-navigation look. It is NOT the sidebar: it is
 * page-level, sits inside the content column, and is 14rem wide against the
 * shell's 16rem.
 *
 * BREAKPOINT: the layout is pure CSS (`lg:`), so there is no flash of the wrong
 * arrangement and no layout shift on mount. The media query is read only to
 * report the right `aria-orientation`, which is metadata — being briefly wrong
 * costs nothing visually.
 */

export interface PageTabItem<K extends string = string> {
  key: K;
  label: ReactNode;
  icon?: ReactNode;
  /** Optional trailing count/badge, right-aligned in the rail. */
  badge?: ReactNode;
}

/**
 * How deeply nested this tab set is.
 *
 * Several pages are BOTH a route and a tab of an umbrella page —
 * TeacherPaymentsPage inside Finances, CalendarPage/TeacherSessionsPage inside
 * Planning, DeliberationPage inside Evaluations. Two rails side by side would
 * halve the content column and read as two competing navigations, so an inner
 * set falls back to the horizontal row automatically. Doing it through context
 * rather than a prop matters: the inner page cannot know whether it was
 * rendered standalone or embedded, and passing a flag from every call site is
 * exactly the duplication this component removes.
 */
const TabsDepthContext = createContext(0);

export function PageTabs<K extends string>({
  tabs,
  value,
  onChange,
  label,
  orientation = 'auto',
  className = '',
  children,
}: {
  tabs: ReadonlyArray<PageTabItem<K>>;
  value: K;
  onChange: (key: K) => void;
  /** Accessible name for the tablist — say which page's sections these are. */
  label: string;
  /**
   * 'auto' (default) = a rail at the top level, a row when nested.
   * 'horizontal' pins the row — for sub-navigation INSIDE a record (a student's
   * or a course's tabs), where a rail would compete with the record header.
   */
  orientation?: 'auto' | 'horizontal';
  className?: string;
  children: ReactNode;
}) {
  const depth = useContext(TabsDepthContext);
  const wide = useMediaQuery('(min-width: 1024px)');
  const rail = orientation === 'auto' && depth === 0;
  const uid = useId();

  // Roving tabindex with MANUAL activation: arrows move focus, Enter/Space (a
  // native button click) selects. Automatic activation is the APG default, but
  // a tab here mounts a whole page — arrowing through Finances' eleven tabs
  // would fire eleven screens' worth of API calls on the way past.
  const [focused, setFocused] = useState<K | null>(null);
  const buttons = useRef<Partial<Record<K, HTMLButtonElement | null>>>({});
  useEffect(() => setFocused(null), [value]);
  const roving = focused && tabs.some((t) => t.key === focused) ? focused : value;

  function onKeyDown(e: KeyboardEvent<HTMLButtonElement>) {
    const keys = tabs.map((t) => t.key);
    const at = Math.max(0, keys.indexOf(roving));
    // Both axes on purpose: the same list is a column on desktop and a row on a
    // phone, and a keyboard user should not have to know which one they are on.
    const next =
      e.key === 'ArrowDown' || e.key === 'ArrowRight' ? keys[(at + 1) % keys.length]
      : e.key === 'ArrowUp' || e.key === 'ArrowLeft' ? keys[(at - 1 + keys.length) % keys.length]
      : e.key === 'Home' ? keys[0]
      : e.key === 'End' ? keys[keys.length - 1]
      : null;
    if (!next) return;
    e.preventDefault();
    setFocused(next);
    buttons.current[next]?.focus();
  }

  return (
    <TabsDepthContext.Provider value={depth + 1}>
      <div className={twMerge('flex flex-col gap-4', rail && 'lg:flex-row lg:items-start lg:gap-6', className)}>
        <div
          role="tablist"
          aria-label={label}
          aria-orientation={rail && wide ? 'vertical' : 'horizontal'}
          className={twMerge(
            'flex flex-nowrap gap-1 overflow-x-auto border-b border-surface-200 dark:border-surface-800',
            rail && 'lg:w-56 lg:shrink-0 lg:flex-col lg:gap-0.5 lg:overflow-visible lg:border-b-0',
          )}
        >
          {tabs.map((tb) => {
            const active = tb.key === value;
            return (
              <button
                key={tb.key}
                type="button"
                role="tab"
                id={`${uid}-tab-${tb.key}`}
                aria-selected={active}
                aria-controls={`${uid}-panel`}
                tabIndex={tb.key === roving ? 0 : -1}
                ref={(el) => { buttons.current[tb.key] = el; }}
                onKeyDown={onKeyDown}
                onClick={() => onChange(tb.key)}
                className={twMerge(
                  'flex shrink-0 items-center gap-1.5 whitespace-nowrap border-b-2 px-3 py-2.5 text-sm font-medium transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/50',
                  active
                    ? 'border-brand-600 text-brand-700 dark:text-brand-300'
                    : 'border-transparent text-surface-500 hover:text-surface-800 dark:hover:text-surface-200',
                  // The rail: same tokens as the shell's nav items. Labels WRAP
                  // rather than truncate — "Documents administratifs" is a real
                  // label and an ellipsis would make it unreadable.
                  rail && 'lg:w-full lg:gap-2 lg:whitespace-normal lg:rounded-lg lg:border-b-0 lg:px-3 lg:py-2 lg:text-left lg:leading-snug',
                  rail && (active
                    ? 'lg:bg-brand-50 lg:text-brand-700 lg:dark:bg-brand-500/10 lg:dark:text-brand-300'
                    : 'lg:text-surface-600 lg:hover:bg-surface-100 lg:hover:text-surface-900 lg:dark:text-surface-400 lg:dark:hover:bg-surface-800'),
                )}
              >
                {tb.icon && <span className="shrink-0">{tb.icon}</span>}
                <span className={rail ? 'lg:min-w-0 lg:flex-1' : undefined}>{tb.label}</span>
                {tb.badge}
              </button>
            );
          })}
        </div>

        <div
          id={`${uid}-panel`}
          role="tabpanel"
          aria-labelledby={`${uid}-tab-${value}`}
          tabIndex={-1}
          className="min-w-0 flex-1 focus:outline-none"
        >
          {children}
        </div>
      </div>
    </TabsDepthContext.Provider>
  );
}

import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { ChevronDown, X } from 'lucide-react';
import type { Student } from '../api';

/**
 * ONE control to pick a student out of thousands: a searchable combobox.
 *
 * Replaces the "Filter students" box + capped <select> pair that several
 * modals grew (Record payment, Assign fee, Scholarship): two widgets for one
 * choice, and a native <select> that still had to be scrolled after
 * filtering. Here typing IS the filtering — matches (name, e-mail, student
 * code) drop down under the input, capped at PAGE with a "keep typing" hint
 * because on iteam_university a single letter still matches ~1 950 of
 * ~2 050 students. Arrow keys / Enter / Escape work; a chosen student shows
 * as the input's value with a clear button.
 *
 * Markup contract the Playwright suite relies on: `<label>Student</label>`
 * immediately followed by the text input (`fieldByLabel(modal, 'Student')`),
 * and each match rendered as `role="option"` with the student's name — see
 * apps/web/tests/e2e/payments.spec.ts.
 */
const PAGE = 50;

export function StudentPicker({
  students,
  value,
  onChange,
  label = 'Student',
  placeholder = 'Type a name, e-mail or code…',
  required,
  autoFocus,
  disabled,
}: {
  students: Student[];
  value: string;
  onChange: (studentId: string) => void;
  label?: string;
  placeholder?: string;
  required?: boolean;
  autoFocus?: boolean;
  disabled?: boolean;
}) {
  const id = useId();
  const selected = useMemo(() => students.find((s) => String(s.id) === String(value)) ?? null, [students, value]);
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const rootRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  // What the input displays: the chosen student's name while closed, the
  // search text while the user is typing.
  const shown = open ? query : (selected?.name ?? '');

  const matches = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return students;
    return students.filter((s) => {
      const hay = `${s.name ?? ''} ${s.email ?? ''} ${s.id ?? ''}`.toLowerCase();
      return q.split(/\s+/).every((part) => hay.includes(part));
    });
  }, [students, query]);
  const visible = matches.slice(0, PAGE);

  useEffect(() => setActive(0), [query]);

  // Close on an outside click (mousedown so an option's own mousedown wins).
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [open]);

  function choose(s: Student) {
    onChange(String(s.id));
    setQuery('');
    setOpen(false);
    inputRef.current?.blur();
  }

  function clear() {
    onChange('');
    setQuery('');
    setOpen(true);
    inputRef.current?.focus();
  }

  function onKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (!open && (e.key === 'ArrowDown' || e.key === 'Enter')) {
      setOpen(true);
      return;
    }
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActive((i) => Math.min(i + 1, visible.length - 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActive((i) => Math.max(i - 1, 0));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (visible[active]) choose(visible[active]);
    } else if (e.key === 'Escape') {
      setOpen(false);
    }
  }

  return (
    <div ref={rootRef} className="relative">
      <label htmlFor={id} className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">
        {label}
      </label>
      <div className="relative">
        <input
          ref={inputRef}
          id={id}
          role="combobox"
          aria-expanded={open}
          aria-controls={`${id}-list`}
          aria-autocomplete="list"
          aria-activedescendant={open && visible[active] ? `${id}-opt-${visible[active].id}` : undefined}
          className="field pr-16"
          value={shown}
          placeholder={placeholder}
          required={required && !selected}
          autoFocus={autoFocus}
          disabled={disabled}
          autoComplete="off"
          onFocus={() => {
            setQuery('');
            setOpen(true);
          }}
          onChange={(e) => {
            setQuery(e.target.value);
            if (!open) setOpen(true);
            if (selected) onChange('');
          }}
          onKeyDown={onKeyDown}
        />
        <div className="absolute inset-y-0 right-2 flex items-center gap-1">
          {selected && !disabled && (
            <button type="button" onClick={clear} className="rounded p-0.5 text-surface-400 hover:text-surface-700 dark:hover:text-surface-200" aria-label="Clear student" title="Clear">
              <X size={14} />
            </button>
          )}
          <ChevronDown size={14} className="pointer-events-none text-surface-400" />
        </div>
      </div>
      {open && !disabled && (
        <ul
          id={`${id}-list`}
          role="listbox"
          className="absolute z-20 mt-1 max-h-64 w-full overflow-auto rounded-lg border border-surface-200 bg-white py-1 text-sm shadow-elevated dark:border-surface-700 dark:bg-surface-900"
        >
          {visible.length === 0 ? (
            <li className="px-3 py-2 text-surface-500">No student matches “{query}”.</li>
          ) : (
            visible.map((s, i) => (
              <li
                key={s.id}
                id={`${id}-opt-${s.id}`}
                role="option"
                aria-selected={String(s.id) === String(value)}
                onMouseDown={(e) => {
                  e.preventDefault(); // keep focus; the click must not blur the input first
                  choose(s);
                }}
                onMouseEnter={() => setActive(i)}
                className={
                  'flex cursor-pointer items-baseline justify-between gap-3 px-3 py-1.5 ' +
                  (i === active ? 'bg-brand-50 text-brand-700 dark:bg-brand-500/15 dark:text-brand-200' : 'text-surface-800 dark:text-surface-100')
                }
              >
                <span className="truncate font-medium">{s.name}</span>
                <span className="shrink-0 truncate text-xs text-surface-400">{s.email ?? `#${s.id}`}</span>
              </li>
            ))
          )}
          {matches.length > PAGE && (
            <li className="border-t border-surface-100 px-3 py-1.5 text-xs text-surface-500 dark:border-surface-800">
              Showing {PAGE} of {matches.length} matches — keep typing to narrow further.
            </li>
          )}
        </ul>
      )}
    </div>
  );
}

import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ChevronDown, X } from 'lucide-react';
import type { Student } from '../api';
import { modalHost } from './ui/Modal';
import { useClassNames } from '../hooks/useClassNames';
import { useI18n } from '../i18n';
import { matchesSearch, searchWords } from '../utils/searchMatch';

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
 *
 * The list is PORTALLED to the modal host and positioned `fixed`, for the same
 * reason as EntityPicker (feedback #436) — every use of this control is inside
 * `Modal`, whose body is `overflow-y-auto`, and an `absolute` list is clipped
 * by it. Keep the two in step; they are siblings by design.
 */
const PAGE = 50;

export function StudentPicker({
  students,
  value,
  onChange,
  label,
  placeholder,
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
  const { t } = useI18n();
  const id = useId();
  const classNames = useClassNames();
  const classOf = (s: Student) => (s.class_id ? classNames.get(String(s.class_id)) ?? '' : '');
  const selected = useMemo(() => students.find((s) => String(s.id) === String(value)) ?? null, [students, value]);
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const rootRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const [pos, setPos] = useState<{ left: number; top?: number; bottom?: number; width: number; maxHeight: number } | null>(null);

  // What the input displays: the chosen student's name while closed, the
  // search text while the user is typing.
  const shown = open ? query : (selected ? `${selected.name}${classOf(selected) ? ` · ${classOf(selected)}` : ''}` : '');

  const matches = useMemo(() => {
    const words = searchWords(query);
    if (!words.length) return students;
    return students.filter((s) => matchesSearch(`${classOf(s)} ${s.name ?? ''} ${s.email ?? ''} ${s.id ?? ''}`, words));
  }, [students, query]);
  const visible = matches.slice(0, PAGE);

  useEffect(() => setActive(0), [query]);

  // Close on an outside click (mousedown so an option's own mousedown wins).
  // The list is portalled, so it is NOT inside rootRef and needs its own test —
  // otherwise clicking an option closes the dropdown before it can commit.
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node;
      if (rootRef.current?.contains(t) || listRef.current?.contains(t)) return;
      setOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [open]);

  // Anchor the fixed list under the input, flipping above when space is tight.
  // scroll listener is capture:true so a scrolling ANCESTOR (the modal body) is
  // caught, not just the window.
  useLayoutEffect(() => {
    if (!open || disabled) { setPos(null); return; }
    const place = () => {
      const el = inputRef.current;
      if (!el) return;
      const r = el.getBoundingClientRect();
      const GAP = 4;
      const below = window.innerHeight - r.bottom - GAP;
      const above = r.top - GAP;
      const flip = below < 160 && above > below;
      setPos({
        left: r.left,
        // A flipped list is pinned by its BOTTOM edge to the input: a short
        // list (two matches) must sit on the field, not float 256 px above it.
        ...(flip ? { bottom: window.innerHeight - r.top + GAP } : { top: r.bottom + GAP }),
        width: r.width,
        maxHeight: Math.max(96, Math.min(256, flip ? above : below)),
      });
    };
    place();
    window.addEventListener('scroll', place, true);
    window.addEventListener('resize', place);
    return () => {
      window.removeEventListener('scroll', place, true);
      window.removeEventListener('resize', place);
    };
  }, [open, disabled]);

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
        {label ?? t('Student')}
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
          placeholder={placeholder ?? t('Type a name, e-mail or code…')}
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
            <button type="button" onClick={clear} className="rounded p-0.5 text-surface-400 hover:text-surface-700 dark:hover:text-surface-200" aria-label={t('Clear student')} title={t('Clear')}>
              <X size={14} />
            </button>
          )}
          <ChevronDown size={14} className="pointer-events-none text-surface-400" />
        </div>
      </div>
      {/* The e-mail identifies a person but clutters a list of two thousand, so it only appears once one is chosen. */}
      {selected && !open && selected.email && (
        <p className="mt-1 truncate text-xs text-surface-500">{selected.email}</p>
      )}
      {open && !disabled && pos && createPortal(
        <ul
          ref={listRef}
          id={`${id}-list`}
          role="listbox"
          // z-[60] clears the modal backdrop's z-50; `fixed` escapes every
          // scrollable ancestor, which is the point of the portal.
          style={{ left: pos.left, top: pos.top, bottom: pos.bottom, width: pos.width, maxHeight: pos.maxHeight }}
          className="fixed z-[60] overflow-auto rounded-lg border border-surface-200 bg-white py-1 text-sm shadow-elevated dark:border-surface-700 dark:bg-surface-900"
        >
          {visible.length === 0 ? (
            <li className="px-3 py-2 text-surface-500">{t('No student matches “{query}”.', { query })}</li>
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
                {classOf(s) && <span className="shrink-0 truncate rounded bg-surface-100 px-1.5 py-0.5 text-xs font-semibold text-surface-600 dark:bg-surface-800 dark:text-surface-300">{classOf(s)}</span>}
              </li>
            ))
          )}
          {matches.length > PAGE && (
            <li className="border-t border-surface-100 px-3 py-1.5 text-xs text-surface-500 dark:border-surface-800">
              {t('Showing {shown} of {total} matches — keep typing to narrow further.', { shown: PAGE, total: matches.length })}
            </li>
          )}
        </ul>,
        modalHost(),
      )}
    </div>
  );
}

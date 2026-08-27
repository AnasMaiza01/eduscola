import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { ChevronDown, X } from 'lucide-react';

/**
 * A searchable combobox over any labelled list — the entity-agnostic sibling of
 * `StudentPicker`.
 *
 * Same reasoning: on a real tenant the lists behind these choices are long
 * (2 000+ students, 100+ cohorts, hundreds of courses), so a native <select> is
 * unusable and a filter-box + capped-select pair is two widgets for one choice.
 * Typing IS the filtering. Matches are capped at PAGE with a "keep typing" hint.
 *
 * Kept deliberately generic rather than copied per entity: Planning alone needs
 * four of these (matière, professeur, classe, salle).
 *
 * Load-bearing details carried over from StudentPicker — do not "simplify":
 *  - options commit on `onMouseDown` with `preventDefault()`, not `onClick`; a
 *    plain click blurs the input first and the widget stops working;
 *  - the outside-click listener is `mousedown` so an option's own mousedown wins;
 *  - `<label>` sits immediately before the input so Playwright's `fieldByLabel`
 *    resolves it, and each match is a `role="option"` named by the entity.
 */
const PAGE = 50;

export interface PickerOption {
  id: string;
  /** Primary text — what the user reads and types against. */
  label: string;
  /** Secondary text, right-aligned (e-mail, code, capacity…). Also searched. */
  hint?: string | null;
}

export function EntityPicker({
  options,
  value,
  onChange,
  label,
  placeholder = 'Rechercher…',
  emptyText = 'Aucun résultat',
  required,
  autoFocus,
  disabled,
  allowClear = true,
}: {
  options: PickerOption[];
  value: string;
  onChange: (id: string) => void;
  label: string;
  placeholder?: string;
  emptyText?: string;
  required?: boolean;
  autoFocus?: boolean;
  disabled?: boolean;
  /** Optional fields (a salle) can be un-set; required ones should not offer it. */
  allowClear?: boolean;
}) {
  const id = useId();
  const selected = useMemo(() => options.find((o) => String(o.id) === String(value)) ?? null, [options, value]);
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const rootRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  // The input shows the search text while open, the chosen label while closed.
  const shown = open ? query : selected?.label ?? '';

  const matches = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return options;
    return options.filter((o) => {
      const hay = `${o.label} ${o.hint ?? ''}`.toLowerCase();
      return q.split(/\s+/).every((part) => hay.includes(part));
    });
  }, [options, query]);
  const visible = matches.slice(0, PAGE);

  useEffect(() => setActive(0), [query]);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [open]);

  function choose(o: PickerOption) {
    onChange(String(o.id));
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
          {selected && allowClear && !disabled && (
            <button
              type="button"
              onClick={clear}
              className="rounded p-0.5 text-surface-400 hover:text-surface-700 dark:hover:text-surface-200"
              aria-label={`Effacer ${label}`}
              title="Effacer"
            >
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
            <li className="px-3 py-2 text-surface-500">{emptyText}</li>
          ) : (
            visible.map((o, i) => (
              <li
                key={o.id}
                id={`${id}-opt-${o.id}`}
                role="option"
                aria-selected={String(o.id) === String(value)}
                onMouseDown={(e) => {
                  e.preventDefault(); // keep focus; the click must not blur the input first
                  choose(o);
                }}
                onMouseEnter={() => setActive(i)}
                className={
                  'flex cursor-pointer items-baseline justify-between gap-3 px-3 py-1.5 ' +
                  (i === active ? 'bg-brand-50 text-brand-700 dark:bg-brand-500/15 dark:text-brand-200' : 'text-surface-800 dark:text-surface-100')
                }
              >
                <span className="truncate font-medium">{o.label}</span>
                {o.hint ? <span className="shrink-0 truncate text-xs text-surface-400">{o.hint}</span> : null}
              </li>
            ))
          )}
          {matches.length > PAGE && (
            <li className="border-t border-surface-100 px-3 py-1.5 text-xs text-surface-500 dark:border-surface-800">
              {PAGE} résultats sur {matches.length} — affinez votre recherche.
            </li>
          )}
        </ul>
      )}
    </div>
  );
}

import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ChevronDown, X } from 'lucide-react';
import { modalHost } from './ui/Modal';
import { useI18n } from '../i18n';
import { matchesSearch, searchWords } from '../utils/searchMatch';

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
 *  - the outside-click listener is `mousedown` so an option's own mousedown wins.
 *    It must test the LIST as well as the root — the list is portalled out (see
 *    below), so `rootRef.contains(option)` is false and a click would close the
 *    dropdown before the option could commit;
 *  - `<label>` sits immediately before the input so Playwright's `fieldByLabel`
 *    resolves it, and each match is a `role="option"` named by the entity.
 *
 * The list is PORTALLED to the modal host and positioned `fixed` (feedback
 * #436, "you should improve this modal"). It used to be an `absolute` child,
 * which every scrollable ancestor clipped — and `Modal`'s body is
 * `overflow-y-auto` by design (the fix for the 53 unscrollable modals), so in a
 * short dialog the options were cut off at the panel edge and reachable only by
 * scrolling the input out of view. That hit the four pickers in
 * SeanceFormModal too, not just the one that was reported.
 *
 * It portals to `modalHost()`, never `document.body`: the host is the single
 * body-level root every dialog and dropdown lives in (see ui/Modal.tsx).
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
  placeholder,
  emptyText,
  required,
  autoFocus,
  disabled,
  allowClear = true,
  hideLabel = false,
}: {
  options: PickerOption[];
  value: string;
  onChange: (id: string) => void;
  label: string;
  /** Already-translated text; defaults to « Search… ». */
  placeholder?: string;
  /** Already-translated text; defaults to « No results ». */
  emptyText?: string;
  required?: boolean;
  autoFocus?: boolean;
  disabled?: boolean;
  /** Optional fields (a salle) can be un-set; required ones should not offer it. */
  allowClear?: boolean;
  /** Keep the label for screen readers (and `fieldByLabel`) but not on screen — when a surrounding field already names it. */
  hideLabel?: boolean;
}) {
  const { t } = useI18n();
  const id = useId();
  const selected = useMemo(() => options.find((o) => String(o.id) === String(value)) ?? null, [options, value]);
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const rootRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  // Viewport coordinates for the portalled list, recomputed while it is open.
  const [pos, setPos] = useState<{ left: number; top?: number; bottom?: number; width: number; maxHeight: number } | null>(null);

  // The input shows the search text while open, the chosen label while closed.
  const shown = open ? query : selected?.label ?? '';

  const matches = useMemo(() => {
    const words = searchWords(query);
    if (!words.length) return options;
    return options.filter((o) => matchesSearch(`${o.label} ${o.hint ?? ''}`, words));
  }, [options, query]);
  const visible = matches.slice(0, PAGE);

  useEffect(() => setActive(0), [query]);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      const target = e.target as Node;
      // The list lives outside rootRef (portal), so it needs its own test —
      // without it, clicking an option closes the dropdown before it commits.
      if (rootRef.current?.contains(target) || listRef.current?.contains(target)) return;
      setOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [open]);

  /*
   * Anchor the fixed list under the input, flipping above it when the space
   * below is too small. Recomputed on scroll (capture: true, so a scrolling
   * ANCESTOR such as the modal body is caught, not just the window) and on
   * resize. useLayoutEffect so the first paint is already in place.
   */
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
      <label htmlFor={id} className={hideLabel ? 'sr-only' : 'mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300'}>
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
          placeholder={placeholder ?? t('Search…')}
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
              aria-label={t('Clear {label}', { label })}
              title={t('Clear')}
            >
              <X size={14} />
            </button>
          )}
          <ChevronDown size={14} className="pointer-events-none text-surface-400" />
        </div>
      </div>
      {open && !disabled && pos && createPortal(
        <ul
          ref={listRef}
          id={`${id}-list`}
          role="listbox"
          // z-[60] clears the modal backdrop's z-50; `fixed` escapes every
          // scrollable ancestor, which is the whole point of the portal.
          style={{ left: pos.left, top: pos.top, bottom: pos.bottom, width: pos.width, maxHeight: pos.maxHeight }}
          className="fixed z-[60] overflow-auto rounded-lg border border-surface-200 bg-white py-1 text-sm shadow-elevated dark:border-surface-700 dark:bg-surface-900"
        >
          {visible.length === 0 ? (
            <li className="px-3 py-2 text-surface-500">{emptyText ?? t('No results')}</li>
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
                {/* Name in bold, secondary text to the right. Both truncate: a long
                    hint (a filière's full name) used to be shrink-0 and squeezed the
                    NAME out of the row (feedback #471). */}
                <span className="max-w-[60%] shrink-0 truncate font-semibold">{o.label}</span>
                {o.hint ? <span className="min-w-0 flex-1 truncate text-right text-xs text-surface-500 dark:text-surface-400" title={o.hint}>{o.hint}</span> : null}
              </li>
            ))
          )}
          {matches.length > PAGE && (
            <li className="border-t border-surface-100 px-3 py-1.5 text-xs text-surface-500 dark:border-surface-800">
              {t('{shown} results out of {total} — refine your search.', { shown: PAGE, total: matches.length })}
            </li>
          )}
        </ul>,
        modalHost(),
      )}
    </div>
  );
}

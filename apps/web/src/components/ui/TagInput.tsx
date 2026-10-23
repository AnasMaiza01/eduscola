import { KeyboardEvent, useId, useState } from 'react';
import { X } from 'lucide-react';
import { useI18n } from '../../i18n';

/**
 * A list of short items — skills, keywords — entered one at a time (feedback #513: a free-text
 * description is not where a list of skills belongs). Type and press Enter or comma to add,
 * Backspace on an empty box removes the last one, × removes any. Duplicates (ignoring case) are
 * dropped; `suggestions` feed a native datalist so a skill already used elsewhere is one click.
 */
export function TagInput({
  value, onChange, label, placeholder, suggestions = [], max = 30,
}: {
  value: string[];
  onChange: (tags: string[]) => void;
  label: string;
  /** Already-translated text; defaults to « Add… ». */
  placeholder?: string;
  suggestions?: string[];
  max?: number;
}) {
  const { t } = useI18n();
  const id = useId();
  const [draft, setDraft] = useState('');
  const has = (tag: string) => value.some((v) => v.toLowerCase() === tag.toLowerCase());

  function add(raw: string) {
    // A paste like "Java, React; SQL" adds three tags.
    const parts = raw.split(/[,;\n]+/).map((p) => p.trim().slice(0, 60)).filter(Boolean);
    const next = [...value];
    for (const p of parts) if (next.length < max && !next.some((v) => v.toLowerCase() === p.toLowerCase())) next.push(p);
    if (next.length !== value.length) onChange(next);
    setDraft('');
  }

  function onKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === 'Enter' || e.key === ',') {
      e.preventDefault();
      if (draft.trim()) add(draft);
    } else if (e.key === 'Backspace' && draft === '' && value.length) {
      onChange(value.slice(0, -1));
    }
  }

  return (
    <div>
      <label htmlFor={id} className="text-sm font-medium">{label}</label>
      <div className="mt-1 flex flex-wrap items-center gap-1.5 rounded-lg border border-surface-200 px-2 py-1.5 focus-within:ring-2 focus-within:ring-brand-500/30 dark:border-surface-700 dark:bg-surface-800">
        {value.map((tag) => (
          <span key={tag} className="inline-flex items-center gap-1 rounded-full bg-brand-50 px-2.5 py-0.5 text-xs font-medium text-brand-700 dark:bg-brand-500/15 dark:text-brand-200">
            {tag}
            <button type="button" onClick={() => onChange(value.filter((v) => v !== tag))} aria-label={t('Remove {tag}', { tag })} className="rounded-full hover:bg-brand-100 dark:hover:bg-brand-500/30">
              <X size={12} />
            </button>
          </span>
        ))}
        <input
          id={id}
          list={suggestions.length ? `${id}-list` : undefined}
          className="min-w-[8rem] flex-1 bg-transparent px-1 py-1 text-sm outline-none"
          value={draft}
          placeholder={value.length >= max ? '' : placeholder ?? t('Add…')}
          disabled={value.length >= max}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={onKeyDown}
          onBlur={() => { if (draft.trim()) add(draft); }}
        />
      </div>
      {suggestions.length > 0 && (
        <datalist id={`${id}-list`}>
          {suggestions.filter((s) => !has(s)).slice(0, 50).map((s) => <option key={s} value={s} />)}
        </datalist>
      )}
      <p className="mt-1 text-xs text-surface-400">{t('Press Enter or type a comma to add a skill.')}</p>
    </div>
  );
}

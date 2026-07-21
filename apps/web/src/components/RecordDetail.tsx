import { ReactNode, useState, FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowLeft, Loader2, Pencil, Save, X } from 'lucide-react';

/**
 * A record detail page: read view, edit form, save-only-what-changed.
 *
 * Extracted so the Teacher and Parent detail pages are field definitions rather
 * than 400 lines of near-identical form plumbing each. StudentDetailPage still
 * carries its own copy of this logic — it is verified and in use, so it was left
 * alone rather than refactored in the same change; it is the obvious next
 * candidate to move onto this component.
 *
 * Two behaviours here are deliberate and worth keeping:
 *
 *  - READ mode renders only fields that HAVE a value, so an imported record with
 *    every column filled and a hand-created one with three both look deliberate
 *    rather than half-broken. EDIT mode shows the whole form, because you cannot
 *    fill in a field that is hidden for being empty.
 *  - SAVE sends only what actually changed. PATCHing every field would stamp
 *    updated_at on untouched columns and clobber a concurrent edit made
 *    elsewhere.
 */

export type FieldKind = 'text' | 'email' | 'tel' | 'date' | 'number' | 'bool' | 'select';

export interface FieldDef {
  key: string;
  label: string;
  kind?: FieldKind;
  /** For kind: 'select' — the choices, and what a stored value renders as. */
  options?: Array<{ value: string; label: string }>;
}

export interface DetailSection {
  title: string;
  fields: FieldDef[];
}

/** `date` inputs need YYYY-MM-DD; Postgres timestamps arrive as full ISO strings. */
export const toDateInput = (v: unknown): string => (typeof v === 'string' ? v.slice(0, 10) : '');

/** A record value as the form's string representation. */
function toFormValue(f: FieldDef, v: unknown): string {
  if (f.kind === 'date') return toDateInput(v);
  if (f.kind === 'bool') return v === true ? 'true' : v === false ? 'false' : '';
  return v == null ? '' : String(v);
}

/** The form's string back to the value the API expects. */
function fromFormValue(f: FieldDef, s: string): unknown {
  if (f.kind === 'bool') return s === '' ? null : s === 'true';
  if (f.kind === 'number') return s === '' ? null : Number(s);
  return s;
}

export function RecordDetail({
  record,
  sections,
  mayWrite,
  editLabel,
  onSave,
  backTo,
  backLabel,
  icon,
  title,
  subtitle,
  emptyMessage,
  children,
}: {
  record: Record<string, unknown>;
  sections: DetailSection[];
  mayWrite: boolean;
  editLabel: string;
  onSave: (changed: Record<string, unknown>) => Promise<void>;
  backTo: string;
  backLabel: string;
  icon: ReactNode;
  title: string;
  subtitle?: ReactNode;
  emptyMessage?: string;
  /** Related data (a roster, a list of children) rendered below the sections. */
  children?: ReactNode;
}) {
  const navigate = useNavigate();
  const [editing, setEditing] = useState(false);
  const [form, setForm] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function startEdit() {
    const next: Record<string, string> = {};
    for (const s of sections) for (const f of s.fields) next[f.key] = toFormValue(f, record[f.key]);
    setForm(next);
    setError(null);
    setEditing(true);
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      const changed: Record<string, unknown> = {};
      for (const s of sections) {
        for (const f of s.fields) {
          const before = toFormValue(f, record[f.key]);
          const after = form[f.key] ?? '';
          if (after !== before) changed[f.key] = fromFormValue(f, after);
        }
      }
      if (Object.keys(changed).length === 0) {
        setEditing(false);
        return;
      }
      await onSave(changed);
      setEditing(false);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSaving(false);
    }
  }

  /** What a stored value looks like in read mode ('' means "no value → hide"). */
  function display(f: FieldDef): string {
    const v = record[f.key];
    if (v == null || v === '') return '';
    if (f.kind === 'bool') return v ? 'Yes' : 'No';
    if (f.kind === 'date') return toDateInput(v);
    if (f.kind === 'select') return f.options?.find((o) => o.value === String(v))?.label ?? `#${v}`;
    return String(v);
  }

  const nothingFilled = sections.every((s) => s.fields.every((f) => display(f) === ''));

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <button
        onClick={() => navigate(backTo)}
        className="inline-flex items-center gap-1.5 text-sm font-medium text-surface-500 hover:text-surface-800 dark:hover:text-surface-200"
      >
        <ArrowLeft size={15} /> {backLabel}
      </button>

      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-start gap-3">
          <span className="mt-0.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-brand-100 text-brand-700 dark:bg-brand-500/15 dark:text-brand-300">
            {icon}
          </span>
          <div>
            <h1 className="text-2xl font-bold tracking-tight">{title}</h1>
            {subtitle && <p className="mt-0.5 text-sm text-surface-500">{subtitle}</p>}
          </div>
        </div>
        {mayWrite && !editing && (
          <button className="btn-primary" onClick={startEdit}>
            <Pencil size={15} className="mr-1.5" /> {editLabel}
          </button>
        )}
      </div>

      {error && <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-300">{error}</p>}

      {editing ? (
        <form onSubmit={submit} className="space-y-6">
          {sections.map((section) => (
            <div key={section.title} className="card space-y-4">
              <h2 className="text-sm font-semibold uppercase tracking-wide text-surface-500">{section.title}</h2>
              <div className="grid gap-4 sm:grid-cols-2">
                {section.fields.map((f) => (
                  <div key={f.key}>
                    <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">{f.label}</label>
                    <FieldInput def={f} value={form[f.key] ?? ''} onChange={(v) => setForm((p) => ({ ...p, [f.key]: v }))} />
                  </div>
                ))}
              </div>
            </div>
          ))}
          <div className="sticky bottom-0 flex gap-2 border-t border-surface-200 bg-surface-50/95 py-3 backdrop-blur dark:border-surface-800 dark:bg-surface-900/95">
            <button type="submit" className="btn-primary" disabled={saving}>
              {saving ? <Loader2 size={16} className="mr-1.5 animate-spin" /> : <Save size={15} className="mr-1.5" />}
              {saving ? 'Saving…' : 'Save changes'}
            </button>
            <button
              type="button"
              className="rounded-lg px-4 py-2.5 text-sm font-semibold text-surface-600 hover:bg-surface-100 dark:hover:bg-surface-800"
              onClick={() => { setEditing(false); setError(null); }}
              disabled={saving}
            >
              <X size={15} className="mr-1.5 inline" /> Cancel
            </button>
          </div>
        </form>
      ) : (
        <div className="space-y-6">
          {sections.map((section) => {
            const filled = section.fields.filter((f) => display(f) !== '');
            if (!filled.length) return null; // an all-empty section is noise
            return (
              <div key={section.title} className="card space-y-4">
                <h2 className="text-sm font-semibold uppercase tracking-wide text-surface-500">{section.title}</h2>
                <dl className="grid gap-x-6 gap-y-4 sm:grid-cols-2">
                  {filled.map((f) => (
                    <div key={f.key}>
                      <dt className="text-xs font-medium uppercase tracking-wide text-surface-400">{f.label}</dt>
                      <dd className="mt-0.5 break-words text-sm text-surface-800 dark:text-surface-200">{display(f)}</dd>
                    </div>
                  ))}
                </dl>
              </div>
            );
          })}
          {nothingFilled && emptyMessage && (
            <div className="card py-10 text-center text-sm text-surface-500">
              {emptyMessage}
              {mayWrite && ` Use “${editLabel}” to fill it in.`}
            </div>
          )}
        </div>
      )}

      {/* Related data stays visible in both modes: it is context for the edit,
          and it is not part of this record's own columns. */}
      {children}
    </div>
  );
}

function FieldInput({ def, value, onChange }: { def: FieldDef; value: string; onChange: (v: string) => void }) {
  if (def.kind === 'bool') {
    return (
      <select className="field" value={value} onChange={(e) => onChange(e.target.value)}>
        <option value="">—</option>
        <option value="true">Yes</option>
        <option value="false">No</option>
      </select>
    );
  }
  if (def.kind === 'select') {
    // A record may point at an option missing from the list (archived, or
    // reference data that failed to load). Keep it selectable so saving an
    // unrelated field cannot silently clear it.
    const known = (def.options ?? []).some((o) => o.value === value);
    return (
      <select className="field" value={value} onChange={(e) => onChange(e.target.value)}>
        <option value="">None</option>
        {!known && value !== '' && <option value={value}>#{value} (unknown)</option>}
        {(def.options ?? []).map((o) => (
          <option key={o.value} value={o.value}>{o.label}</option>
        ))}
      </select>
    );
  }
  return (
    <input
      className="field"
      type={def.kind === 'date' ? 'date' : def.kind === 'number' ? 'number' : def.kind === 'email' ? 'email' : def.kind === 'tel' ? 'tel' : 'text'}
      step={def.kind === 'number' ? 'any' : undefined}
      value={value}
      onChange={(e) => onChange(e.target.value)}
    />
  );
}

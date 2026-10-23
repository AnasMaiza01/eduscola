import { ReactNode, useState, FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowLeft, Info, Loader2, LucideIcon, Pencil, Save, X } from 'lucide-react';
import { HeaderFact, InitialsAvatar, ProfileHeader, ProfileTabs, SectionTitle } from './ProfileLayout';
import { formatDateFr } from '../utils/format';
import { useI18n } from '../i18n';

/**
 * A record detail page: read view, edit form, save-only-what-changed — drawn
 * with the shared profile anatomy (ProfileLayout), so it looks like the student
 * and teacher records.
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

/** Labels, titles and messages passed in are already-translated text (`t('Phone')`); a record's values are shown as stored. */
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
  icon?: LucideIcon;
}

/** An extra tab beside "Informations" (the record's own sections). */
export interface DetailTab {
  id: string;
  label: string;
  icon: LucideIcon;
  content: ReactNode;
}

/** A header fact (see ProfileLayout's HeaderFact). */
export interface DetailFact {
  icon: LucideIcon;
  label: string;
  value: string;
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
  title,
  badges,
  contact,
  actions,
  facts,
  tabs,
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
  title: string;
  badges?: ReactNode;
  contact?: ReactNode;
  /** Extra header actions, shown before the Edit button. */
  actions?: ReactNode;
  facts?: DetailFact[];
  /** Tabs after "Informations"; without any, no tab bar is drawn. */
  tabs?: DetailTab[];
  emptyMessage?: string;
  /** Related data rendered below the Informations sections (when there are no tabs). */
  children?: ReactNode;
}) {
  const { t } = useI18n();
  const navigate = useNavigate();
  const [editing, setEditing] = useState(false);
  const [form, setForm] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState('info');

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
    if (f.kind === 'bool') return v ? t('Yes') : t('No');
    if (f.kind === 'date') return formatDateFr(toDateInput(v));
    if (f.kind === 'select') return f.options?.find((o) => o.value === String(v))?.label ?? `#${v}`;
    return String(v);
  }

  const nothingFilled = sections.every((s) => s.fields.every((f) => display(f) === ''));

  const allTabs = tabs?.length ? [{ id: 'info', label: t('Information'), icon: Info }, ...tabs] : null;
  const extra = allTabs && tab !== 'info' ? tabs!.find((x) => x.id === tab) : undefined;

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <button
        onClick={() => navigate(backTo)}
        className="inline-flex items-center gap-1.5 text-sm font-medium text-surface-500 hover:text-surface-800 dark:hover:text-surface-200"
      >
        <ArrowLeft size={15} /> {backLabel}
      </button>

      <ProfileHeader
        avatar={<InitialsAvatar name={title} />}
        title={title}
        badges={badges}
        contact={contact}
        // Distinct keys on Edit vs Save (feedback #453) — otherwise React reuses
        // the clicked Edit button as the form's submit and the click submits it.
        actions={
          editing ? (
            <>
              <button
                type="button"
                className="rounded-lg px-4 py-2.5 text-sm font-semibold text-surface-600 hover:bg-surface-100 dark:hover:bg-surface-800"
                onClick={() => { setEditing(false); setError(null); }}
                disabled={saving}
              >
                <X size={15} className="mr-1.5 inline" /> {t('Cancel')}
              </button>
              <button key="save" type="submit" form="record-edit-form" className="btn-primary" disabled={saving}>
                {saving ? <Loader2 size={16} className="mr-1.5 animate-spin" /> : <Save size={15} className="mr-1.5" />}
                {saving ? t('Saving…') : t('Save changes')}
              </button>
            </>
          ) : actions || mayWrite ? (
            <>
              {actions}
              {mayWrite && (
                <button key="edit" type="button" className="btn-primary" onClick={startEdit}>
                  <Pencil size={15} className="mr-1.5" /> {editLabel}
                </button>
              )}
            </>
          ) : undefined
        }
        facts={facts?.length ? facts.map((f) => <HeaderFact key={f.label} icon={f.icon} label={f.label} value={f.value} />) : undefined}
      />

      {error && <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-300">{error}</p>}

      {!editing && allTabs && <ProfileTabs tabs={allTabs} active={tab} onChange={setTab} />}

      {editing ? (
        <form id="record-edit-form" onSubmit={submit} className="space-y-6">
          {sections.map((section) => (
            <div key={section.title} className="card space-y-4">
              <SectionTitle title={section.title} icon={section.icon} />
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
          <div className="flex justify-end gap-2 border-t border-surface-200 pt-4 dark:border-surface-800">
            <button
              type="button"
              className="rounded-lg px-4 py-2.5 text-sm font-semibold text-surface-600 hover:bg-surface-100 dark:hover:bg-surface-800"
              onClick={() => { setEditing(false); setError(null); }}
              disabled={saving}
            >
              {t('Cancel')}
            </button>
            <button type="submit" className="btn-primary" disabled={saving}>
              {saving ? <Loader2 size={16} className="mr-1.5 animate-spin" /> : <Save size={15} className="mr-1.5" />}
              {saving ? t('Saving…') : t('Save changes')}
            </button>
          </div>
        </form>
      ) : extra ? (
        extra.content
      ) : (
        <>
          <div className="grid gap-6 lg:grid-cols-2">
            {sections.map((section) => {
              const filled = section.fields.filter((f) => display(f) !== '');
              if (!filled.length) return null; // an all-empty section is noise
              return (
                <div key={section.title} className="card space-y-4">
                  <SectionTitle title={section.title} icon={section.icon} />
                  <dl className="grid gap-x-6 gap-y-4 sm:grid-cols-2">
                    {filled.map((f) => (
                      <div key={f.key}>
                        <dt className="text-xs font-medium uppercase tracking-wide text-surface-400">{f.label}</dt>
                        <dd className="mt-0.5 break-words text-sm text-surface-800 dark:text-surface-200" {...(f.kind === 'bool' || f.kind === 'select' ? {} : { translate: 'no' as const })}>{display(f)}</dd>
                      </div>
                    ))}
                  </dl>
                </div>
              );
            })}
            {nothingFilled && emptyMessage && (
              <div className="card py-10 text-center text-sm text-surface-500 lg:col-span-2">
                {emptyMessage}
                {mayWrite && ` ${t('Use “{action}” to fill it in.', { action: editLabel })}`}
              </div>
            )}
          </div>
          {children}
        </>
      )}
    </div>
  );
}

function FieldInput({ def, value, onChange }: { def: FieldDef; value: string; onChange: (v: string) => void }) {
  const { t } = useI18n();
  if (def.kind === 'bool') {
    return (
      <select className="field" value={value} onChange={(e) => onChange(e.target.value)}>
        <option value="">—</option>
        <option value="true">{t('Yes')}</option>
        <option value="false">{t('No')}</option>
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
        <option value="">{t('None')}</option>
        {!known && value !== '' && <option value={value}>{t('#{value} (unknown)', { value })}</option>}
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

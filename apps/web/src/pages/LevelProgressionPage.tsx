import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertTriangle, ArrowLeft, CheckCircle2, CircleSlash, Loader2, Save, X } from 'lucide-react';
import {
  apiListLevelProgressions, apiRemoveLevelAlias, apiSaveLevelProgressions, apiSetLevelAlias,
  LevelProgressionRow, LevelProgressionRule, LevelProgressionStatus, LevelRef,
} from '../api';
import { EntityPicker, PickerOption } from '../components/EntityPicker';
import { useToast } from '../toast';
import { msg, useI18n, type TranslationKey } from '../i18n';

const BACK = '/dashboard/scolarite?tab=re-enrollments';
const END = 'end';
/** Not a destination: opens the row's list to the levels of every programme. */
const OTHER = 'other';

/** A row's identity on this page: its level id, or its programme and label while it has no level. */
const keyOf = (r: Pick<LevelProgressionRow, 'id' | 'programId' | 'labels'>) => (r.id ? `L${r.id}` : `P${r.programId}:${r.labels[0]}`);
const refOf = (r: LevelProgressionRow): LevelRef => (r.id ? { levelId: r.id } : { programId: r.programId, label: r.labels[0] });
/** The reference behind a destination value, `L<level id>` or `P<programme id>:<label>` (the shapes of `keyOf`). */
const refOfValue = (value: string): LevelRef => {
  if (value.startsWith('L')) return { levelId: value.slice(1) };
  const at = value.indexOf(':');
  return { programId: value.slice(1, at), label: value.slice(at + 1) };
};
/** Same comparison as the server's `levelKey` (contracts/reenrollment.ts): only case and spacing are ignored. */
const labelKey = (label: string) => label.normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase();
const savedValue = (r: LevelProgressionRow) => (r.end ? END : r.nextLevelId ? `L${r.nextLevelId}` : '');

const STATUS_LABEL: Record<LevelProgressionStatus, TranslationKey> = {
  configured: msg('Configured'),
  end: msg('End of curriculum'),
  unconfigured: msg('Not configured'),
  unavailable: msg('Destination unavailable'),
};
const STATUS_CLASS: Record<LevelProgressionStatus, string> = {
  configured: 'bg-emerald-50 text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-300',
  end: 'bg-surface-100 text-surface-700 dark:bg-surface-800 dark:text-surface-300',
  unconfigured: 'bg-amber-50 text-amber-700 dark:bg-amber-500/10 dark:text-amber-300',
  unavailable: 'bg-red-50 text-red-700 dark:bg-red-500/10 dark:text-red-300',
};

/**
 * Scolarité › level progression: for each level of each programme, the level a
 * re-enrolled student moves to, or "end of curriculum". The server holds the
 * rules and checks them (contracts/reenrollment.ts); nothing here is read from
 * a level's name. Edits are kept on the page and saved together.
 *
 * The next level is picked as a level ("2nd year"), not as a programme (feedback #755): the row's
 * own programme is kept, and a level only other programmes have is offered by its name too. The
 * level of one given other programme (preparatory cycle → engineering) is behind a last choice.
 */
export function LevelProgressionPage() {
  const { t } = useI18n();
  const toast = useToast();
  const [rows, setRows] = useState<LevelProgressionRow[] | null>(null);
  const [draft, setDraft] = useState<Map<string, string>>(new Map());
  /** Rows whose list shows the levels of every programme. */
  const [wide, setWide] = useState<Set<string>>(new Set());
  const [query, setQuery] = useState('');
  const [programFilter, setProgramFilter] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    try {
      setRows(await apiListLevelProgressions());
      setDraft(new Map());
      setWide(new Set());
      setError(null);
    } catch (err) {
      setRows((cur) => cur ?? []);
      setError((err as Error).message);
    }
  }, []);
  useEffect(() => { void load(); }, [load]);

  const dirty = draft.size > 0;
  // Unsaved edits: the browser asks before the tab closes, and a link out of the page asks first.
  useEffect(() => {
    if (!dirty) return;
    const onUnload = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = ''; };
    const onClick = (e: MouseEvent) => {
      const link = (e.target as Element | null)?.closest?.('a[href]');
      if (link && !window.confirm(t('You have unsaved changes. Leave this page without saving?'))) {
        e.preventDefault();
        e.stopPropagation();
      }
    };
    window.addEventListener('beforeunload', onUnload);
    document.addEventListener('click', onClick, true);
    return () => { window.removeEventListener('beforeunload', onUnload); document.removeEventListener('click', onClick, true); };
  }, [dirty, t]);

  const known = useMemo(() => rows ?? [], [rows]);
  // A level no class carries is only a destination: it has nothing to configure until it has a rule of its own.
  const all = useMemo(() => known.filter((r) => r.hasClasses || r.status !== 'unconfigured'), [known]);
  const byKey = useMemo(() => new Map(known.map((r) => [keyOf(r), r])), [known]);
  const title = useCallback((r: LevelProgressionRow) => `${r.programName ?? t('Deleted programme')} · ${r.labels.join(' / ')}`, [t]);
  const programs = useMemo(() => {
    const seen = new Map<string, string>();
    for (const r of all) if (!seen.has(r.programId)) seen.set(r.programId, r.programName ?? t('Deleted programme'));
    return [...seen].map(([id, name]) => ({ id, name }));
  }, [all, t]);
  const everyLevel = useMemo<PickerOption[]>(
    () => [{ id: END, label: t('End of curriculum') }, ...all.filter((r) => r.programName != null).map((r) => ({ id: keyOf(r), label: title(r), hint: r.cycle }))],
    [all, t, title],
  );
  /** One entry per label in use anywhere in the school. */
  const schoolLabels = useMemo(() => {
    const seen = new Map<string, string>();
    for (const r of all) for (const label of r.labels) if (r.programName != null && !seen.has(labelKey(label))) seen.set(labelKey(label), label);
    return [...seen.values()];
  }, [all]);

  /** What a row may lead to: the levels by name, in the row's own programme. */
  function destinationsOf(row: LevelProgressionRow, value: string): PickerOption[] {
    if (wide.has(keyOf(row))) {
      const options = everyLevel.filter((o) => o.id !== keyOf(row));
      if (!value || options.some((o) => o.id === value)) return options;
      const chosen = byKey.get(value);
      return [{ id: value, label: chosen ? title(chosen) : value.slice(value.indexOf(':') + 1) }, ...options];
    }
    const own = known.filter((r) => r.programId === row.programId);
    const taken = new Set(own.flatMap((r) => r.labels.map(labelKey)));
    const levels = [
      ...own.filter((r) => keyOf(r) !== keyOf(row)).map((r) => ({ id: keyOf(r), label: r.labels.join(' / ') })),
      ...schoolLabels.filter((label) => !taken.has(labelKey(label))).map((label) => ({ id: `P${row.programId}:${label}`, label })),
    ].sort((a, b) => a.label.localeCompare(b.label, undefined, { numeric: true }));
    const current = byKey.get(value);
    if (current && current.programId !== row.programId) levels.unshift({ id: value, label: title(current) });
    return [...levels, { id: END, label: t('End of curriculum') }, { id: OTHER, label: t('Level of another programme…') }];
  }
  /** The chosen level is one the row's own programme has no class at, so re-enrolling needs a target programme. */
  const needsProgram = (row: LevelProgressionRow, value: string) => {
    if (!value || value === END) return false;
    const target = byKey.get(value);
    return target ? target.programId === row.programId && !target.hasClasses : true;
  };

  const shown = useMemo(() => {
    const fold = (v: string) => v.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase();
    const words = fold(query).split(/\s+/).filter(Boolean);
    return all.filter((r) => (!programFilter || r.programId === programFilter) && words.every((w) => fold(`${r.programName ?? ''} ${r.cycle ?? ''} ${r.labels.join(' ')}`).includes(w)));
  }, [all, query, programFilter]);
  const groups = useMemo(() => {
    const out: Array<{ programId: string; rows: LevelProgressionRow[] }> = [];
    for (const r of shown) {
      const last = out[out.length - 1];
      if (last?.programId === r.programId) last.rows.push(r); else out.push({ programId: r.programId, rows: [r] });
    }
    return out;
  }, [shown]);

  function choose(row: LevelProgressionRow, value: string) {
    if (value === OTHER) {
      setWide((cur) => new Set(cur).add(keyOf(row)));
      return;
    }
    setDraft((cur) => {
      const next = new Map(cur);
      if (value === savedValue(row)) next.delete(keyOf(row)); else next.set(keyOf(row), value);
      return next;
    });
  }

  async function save() {
    const rules: LevelProgressionRule[] = [];
    for (const [key, value] of draft) {
      const source = byKey.get(key);
      if (!source) continue;
      rules.push(value === END ? { source: refOf(source), end: true } : { source: refOf(source), target: value ? refOfValue(value) : null });
    }
    if (!rules.length) return;
    setSaving(true);
    setError(null);
    try {
      await apiSaveLevelProgressions(rules);
      toast(t('Level progression saved'), 'success');
      await load();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSaving(false);
    }
  }

  async function alias(action: () => Promise<unknown>) {
    setSaving(true);
    setError(null);
    try {
      await action();
      await load();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSaving(false);
    }
  }

  const missing = all.filter((r) => r.status === 'unconfigured' || r.status === 'unavailable').length;

  return (
    <div className="mx-auto max-w-6xl space-y-5">
      <div>
        <Link to={BACK} className="inline-flex items-center gap-1 text-sm text-brand-600 hover:underline dark:text-brand-400">
          <ArrowLeft size={14} /> {t('Back to re-enrollments')}
        </Link>
        <h1 className="mt-2 text-2xl font-bold tracking-tight">{t('Level progression settings')}</h1>
        <p className="mt-1 text-surface-500">
          {t('For each level, choose the level a re-enrolled student moves to, or mark it as the end of the curriculum. A level without a rule is never re-enrolled automatically.')}
        </p>
      </div>

      {error && <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-300">{error}</p>}

      <div className="grid gap-2 sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <input type="search" className="field w-full" value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t('Search a programme or a level')} aria-label={t('Search a programme or a level')} />
        <select className="field" value={programFilter} onChange={(e) => setProgramFilter(e.target.value)} aria-label={t('All programs')}>
          <option value="">{t('All programs')}</option>
          {programs.map((p) => (<option key={p.id} value={p.id}>{p.name}</option>))}
        </select>
      </div>

      {rows === null ? (
        <div className="card flex justify-center py-10 text-surface-400"><Loader2 size={20} className="animate-spin" /></div>
      ) : all.length === 0 ? (
        <div className="card py-10 text-center text-surface-500">{t('No level yet: give each class a programme and a level first.')}</div>
      ) : shown.length === 0 ? (
        <div className="card py-10 text-center text-surface-500">{t('No level matches this search.')}</div>
      ) : (
        <div className="space-y-4">
          {missing > 0 && (
            <p className="flex items-center gap-2 text-sm text-amber-700 dark:text-amber-300"><AlertTriangle size={15} /> {t('{n} level(s) have no usable rule', { n: missing })}</p>
          )}
          {groups.map((g) => (
            <section key={g.programId} className="card space-y-3" aria-label={g.rows[0].programName ?? t('Deleted programme')}>
              <h2 className="text-sm font-semibold">
                {g.rows[0].programName ?? t('Deleted programme')}
                {g.rows[0].cycle && <span className="ml-2 font-normal text-surface-500">{g.rows[0].cycle}</span>}
              </h2>
              {g.rows.map((r) => {
                const key = keyOf(r);
                const value = draft.get(key) ?? savedValue(r);
                const edited = draft.has(key);
                const siblings = all.filter((o) => o.id && o.programId === r.programId && keyOf(o) !== key);
                return (
                  <div key={key} className="grid items-start gap-2 border-t border-surface-100 pt-3 first:border-0 first:pt-0 dark:border-surface-800/60 md:grid-cols-[minmax(0,1fr)_minmax(0,2fr)_auto]">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        {r.labels.map((label) => (
                          <span key={label} className="inline-flex items-center gap-1 rounded bg-surface-100 px-2 py-0.5 text-sm font-medium dark:bg-surface-800">
                            {label}
                            {r.labels.length > 1 && (
                              <button type="button" className="text-surface-400 hover:text-red-600 disabled:opacity-40" disabled={saving || dirty}
                                title={t('Detach {label} from this level', { label })} aria-label={t('Detach {label} from this level', { label })}
                                onClick={() => void alias(() => apiRemoveLevelAlias({ programId: r.programId, label }))}>
                                <X size={12} />
                              </button>
                            )}
                          </span>
                        ))}
                      </div>
                      {r.labels.length === 1 && r.status === 'unconfigured' && siblings.length > 0 && (
                        <select className="mt-1.5 w-full rounded border border-surface-200 bg-transparent px-1.5 py-1 text-xs text-surface-500 dark:border-surface-700" value="" disabled={saving || dirty}
                          title={dirty ? t('Save your changes first') : undefined} aria-label={t('Same level as…')}
                          onChange={(e) => { const levelId = e.target.value; if (levelId) void alias(() => apiSetLevelAlias({ programId: r.programId, label: r.labels[0], levelId })); }}>
                          <option value="">{t('Same level as…')}</option>
                          {siblings.map((o) => (<option key={o.id} value={o.id ?? ''}>{o.labels.join(' / ')}</option>))}
                        </select>
                      )}
                    </div>
                    <div className="min-w-0">
                      <EntityPicker
                        options={destinationsOf(r, value)}
                        value={value}
                        onChange={(id) => choose(r, id)}
                        label={t('Next level for {level}', { level: title(r) })}
                        hideLabel
                        placeholder={wide.has(key) ? t('Choose a programme and its level…') : t('Choose the next level…')}
                        disabled={saving || r.programName == null}
                      />
                      {needsProgram(r, value) && (
                        <p className="mt-1 text-xs text-surface-500">{t('This programme has no class at this level: choose the target programme when you re-enroll.')}</p>
                      )}
                    </div>
                    <span className={`inline-flex items-center gap-1 self-center rounded px-2 py-1 text-xs font-medium ${edited ? 'bg-brand-50 text-brand-700 dark:bg-brand-500/10 dark:text-brand-300' : STATUS_CLASS[r.status]}`}>
                      {edited ? t('Not saved') : (
                        <>
                          {r.status === 'configured' ? <CheckCircle2 size={13} /> : r.status === 'end' ? <CircleSlash size={13} /> : <AlertTriangle size={13} />}
                          {t(STATUS_LABEL[r.status])}
                        </>
                      )}
                    </span>
                  </div>
                );
              })}
            </section>
          ))}
        </div>
      )}

      <div className="flex flex-wrap items-center justify-end gap-3 border-t border-surface-200 py-3 dark:border-surface-800">
        {dirty && <span className="mr-auto text-sm text-surface-500">{t('{n} unsaved change(s)', { n: draft.size })}</span>}
        <button type="button" className="btn-secondary" disabled={!dirty || saving} onClick={() => { setDraft(new Map()); setWide(new Set()); }}>{t('Discard changes')}</button>
        <button type="button" className="btn-primary" disabled={!dirty || saving} onClick={() => void save()}>
          {saving ? <Loader2 size={15} className="mr-1.5 animate-spin" /> : <Save size={15} className="mr-1.5" />} {t('Save')}
        </button>
      </div>
    </div>
  );
}

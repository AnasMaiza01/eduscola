import { useEffect, useMemo, useState } from 'react';
import { CalendarDays, ChevronDown, Flag, History, ListChecks, Loader2, Lock, MessageSquare, Rocket, Send, ShieldCheck, Trash2 } from 'lucide-react';
import { apiAddJournalEntry, apiDeleteJournalEntry, apiStageJournal, type JournalEntry, type Stage } from '../../../api';
import { useI18n } from '../../../i18n';
import { useToast } from '../../../toast';
import { ConfirmModal } from '../../ui/Modal';
import { LoadingState } from '../../ui/States';
import { explainStageError } from '../labels';
import { Avatar, Card, thisMonday } from './parts';

/**
 * The internship journal: one entry a week, written while the internship is validated, read and
 * commented by the academic supervisor (or the office).
 *
 * The form asks for a title, the work done, the difficulties and next week's goals; they are
 * kept as one text (the journal stores one body per week), the title on the first line and each
 * part under its heading, so the supervisors read the same layout.
 */
export function JournalTab({ stage, onEntries }: { stage: Stage; onEntries?: (entries: JournalEntry[]) => void }) {
  const { t, formatDate } = useI18n();
  const toast = useToast();
  const [entries, setEntries] = useState<JournalEntry[] | null>(null);
  const [week, setWeek] = useState(thisMonday());
  const [form, setForm] = useState({ title: '', work: '', difficulties: '', next: '' });
  const [busy, setBusy] = useState(false);
  const [removing, setRemoving] = useState<JournalEntry | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const writer = stage.status === 'validated';

  const keep = (list: JournalEntry[]) => { setEntries(list); onEntries?.(list); };
  useEffect(() => {
    apiStageJournal(stage.id).then(keep).catch((e) => { keep([]); toast(explainStageError((e as Error).message), 'error'); });
  }, [stage.id]);

  const sorted = useMemo(() => [...(entries ?? [])].sort((a, b) => b.weekStart.localeCompare(a.weekStart)), [entries]);
  const weekNo = (iso: string) => Math.max(1, Math.floor((new Date(`${iso}T00:00:00`).getTime() - new Date(`${stage.startDate}T00:00:00`).getTime()) / (7 * 86_400_000)) + 1);
  const taken = sorted.some((e) => e.weekStart === week);

  async function save() {
    if (!form.title.trim() || !form.work.trim()) return toast(t('stage::Give a title and what you did this week.'), 'error');
    const body = [
      form.title.trim(),
      `${t('stage::Work done')}:\n${form.work.trim()}`,
      form.difficulties.trim() ? `${t('stage::Difficulties and solutions')}:\n${form.difficulties.trim()}` : '',
      form.next.trim() ? `${t('stage::Goals for next week')}:\n${form.next.trim()}` : '',
    ].filter(Boolean).join('\n\n');
    setBusy(true);
    try {
      keep(await apiAddJournalEntry(stage.id, { weekStart: week, body }));
      setForm({ title: '', work: '', difficulties: '', next: '' });
      toast(t('stage::Week saved in your journal.'), 'success');
    } catch (e) {
      toast(explainStageError((e as Error).message), 'error');
    } finally {
      setBusy(false);
    }
  }

  async function remove(e: JournalEntry) {
    setBusy(true);
    try {
      keep(await apiDeleteJournalEntry(stage.id, e.id));
      setRemoving(null);
    } catch (err) {
      toast(explainStageError((err as Error).message), 'error');
    } finally {
      setBusy(false);
    }
  }

  const area = 'mt-1.5 w-full rounded-lg border-0 bg-brand-50/60 px-3 py-2.5 text-sm ring-1 ring-inset ring-transparent focus:outline-none focus:ring-brand-500 dark:bg-surface-800/60';

  return (
    <div className="flex flex-col gap-8">
      {writer ? (
        <section className="flex flex-col gap-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="border-l-4 border-brand-600 pl-3 text-lg font-semibold">{t('stage::Journal — this week’s entry')}</h2>
            <label className="inline-flex items-center gap-2 rounded-lg bg-brand-50 px-3 py-1.5 text-sm font-medium text-brand-900 dark:bg-brand-500/10 dark:text-brand-100">
              <CalendarDays size={15} aria-hidden /> {t('stage::Week of')}
              <input type="date" value={week} onChange={(e) => setWeek(e.target.value)} className="rounded border-0 bg-transparent p-0 text-sm font-semibold focus:ring-0" />
            </label>
          </div>
          <Card className="border-t-4 border-t-brand-600 p-5">
            {taken ? (
              <p className="text-sm text-surface-600 dark:text-surface-300">{t('stage::This week already has an entry.')}</p>
            ) : (
              <form onSubmit={(e) => { e.preventDefault(); void save(); }} className="flex flex-col gap-4">
                <label className="text-sm font-medium">
                  <span className="flex justify-between gap-2"><span>{t('stage::Title of the week’s work')} <span className="text-red-600">*</span></span><span className="text-xs font-normal text-surface-500">{t('stage::Week {n}', { n: weekNo(week) })}</span></span>
                  <input value={form.title} maxLength={200} onChange={(e) => setForm({ ...form, title: e.target.value })} className={area} placeholder={t('stage::e.g. Set-up of the authentication module')} />
                </label>
                <div className="grid gap-4 md:grid-cols-2">
                  <label className="text-sm font-medium">
                    <span className="flex items-center gap-1.5"><ListChecks size={15} className="text-brand-600" aria-hidden /> {t('stage::Work done')} <span className="text-red-600">*</span></span>
                    <textarea value={form.work} rows={5} onChange={(e) => setForm({ ...form, work: e.target.value })} className={area} />
                  </label>
                  <label className="text-sm font-medium">
                    <span className="flex items-center gap-1.5"><Flag size={15} className="text-red-600" aria-hidden /> {t('stage::Difficulties and solutions')}</span>
                    <textarea value={form.difficulties} rows={5} onChange={(e) => setForm({ ...form, difficulties: e.target.value })} className={area} />
                  </label>
                </div>
                <label className="text-sm font-medium">
                  <span className="flex items-center gap-1.5"><Rocket size={15} className="text-brand-600" aria-hidden /> {t('stage::Goals for next week')}</span>
                  <textarea value={form.next} rows={3} onChange={(e) => setForm({ ...form, next: e.target.value })} className={area} />
                </label>
                <div className="flex flex-wrap items-center justify-between gap-3 border-t border-surface-200 pt-4 dark:border-surface-800">
                  <p className="flex items-center gap-2 text-sm text-surface-500"><ShieldCheck size={15} aria-hidden /> {t('stage::Your academic supervisor reads your journal and can comment on it.')}</p>
                  <div className="flex gap-2">
                    <button type="button" onClick={() => setForm({ title: '', work: '', difficulties: '', next: '' })} className="rounded-lg px-3 py-2 text-sm font-medium text-surface-600 hover:bg-surface-100 dark:text-surface-300 dark:hover:bg-surface-800">{t('Cancel')}</button>
                    <button type="submit" disabled={busy} className="inline-flex items-center gap-2 rounded-lg bg-brand-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-brand-700 disabled:opacity-60">
                      {busy ? <Loader2 size={15} className="animate-spin" aria-hidden /> : <Send size={15} aria-hidden />} {t('stage::Save this week')}
                    </button>
                  </div>
                </div>
              </form>
            )}
          </Card>
        </section>
      ) : (
        <p className="flex items-center gap-2 rounded-lg bg-surface-50 px-4 py-3 text-sm text-surface-600 dark:bg-surface-800/60 dark:text-surface-300">
          <Lock size={15} aria-hidden /> {t('stage::The internship is completed: the journal is closed.')}
        </p>
      )}

      <section className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="flex items-center gap-2 text-lg font-semibold"><History size={19} className="text-brand-600" aria-hidden /> {t('stage::Previous weeks')}</h2>
          {entries && <span className="text-sm text-surface-500">{t('stage::{n} week(s) written', { n: entries.length })}</span>}
        </div>
        {entries === null ? <LoadingState /> : sorted.length === 0 ? (
          <Card className="p-6 text-center text-sm text-surface-500">{t('stage::No journal entry yet.')}</Card>
        ) : (
          <ul className="flex flex-col gap-3">
            {sorted.map((e) => {
              const [title, ...rest] = e.body.split('\n');
              const expanded = open === e.id;
              return (
                <li key={e.id}>
                  <Card className="overflow-hidden">
                    <button type="button" onClick={() => setOpen(expanded ? null : e.id)} aria-expanded={expanded}
                      className="flex w-full items-start gap-4 p-4 text-left hover:bg-surface-50 dark:hover:bg-surface-800/40">
                      <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg bg-brand-50 text-sm font-bold text-brand-800 dark:bg-brand-500/10 dark:text-brand-200">
                        S{String(weekNo(e.weekStart)).padStart(2, '0')}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="flex flex-wrap items-center gap-2">
                          <span className="truncate font-semibold">{title}</span>
                          <span className="rounded-md bg-surface-100 px-2 py-0.5 text-xs tabular-nums text-surface-600 dark:bg-surface-800 dark:text-surface-300">{formatDate(e.weekStart)}</span>
                        </span>
                        {!expanded && rest.join(' ').trim() && <span className="mt-0.5 block truncate text-sm text-surface-500">{rest.join(' ').trim()}</span>}
                      </span>
                      {e.notes.length > 0
                        ? <span className="hidden shrink-0 items-center gap-1.5 rounded-full bg-emerald-50 px-2.5 py-1 text-xs font-semibold text-emerald-800 sm:inline-flex dark:bg-emerald-500/10 dark:text-emerald-200"><MessageSquare size={13} aria-hidden /> {t('stage::Commented by your supervisor')}</span>
                        : <span className="hidden shrink-0 rounded-full bg-surface-100 px-2.5 py-1 text-xs font-medium text-surface-600 sm:inline-flex dark:bg-surface-800 dark:text-surface-300">{t('stage::Awaiting a comment')}</span>}
                      <ChevronDown size={18} className={'mt-1 shrink-0 text-surface-400 transition ' + (expanded ? 'rotate-180' : '')} aria-hidden />
                    </button>
                    {expanded && (
                      <div className="border-t border-surface-200 bg-surface-50/60 p-4 dark:border-surface-800 dark:bg-surface-800/30">
                        <p className="whitespace-pre-line text-sm">{rest.join('\n').trim() || title}</p>
                        {e.notes.map((n) => (
                          <div key={n.id} className="mt-3 flex gap-3 rounded-lg bg-white p-3 dark:bg-surface-900">
                            <Avatar name={n.authorName} className="h-9 w-9 text-xs" />
                            <div className="min-w-0">
                              <p className="text-sm"><span className="font-semibold">{n.authorName ?? t('stage::Supervisor')}</span> <span className="text-xs text-surface-500">{formatDate(n.createdAt.slice(0, 10))}</span></p>
                              <p className="mt-0.5 text-sm italic text-surface-700 dark:text-surface-200">« {n.body} »</p>
                            </div>
                          </div>
                        ))}
                        {writer && (
                          <button type="button" onClick={() => setRemoving(e)} className="mt-3 inline-flex items-center gap-1.5 text-xs font-semibold text-red-600 hover:underline">
                            <Trash2 size={13} aria-hidden /> {t('Delete')}
                          </button>
                        )}
                      </div>
                    )}
                  </Card>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {removing && (
        <ConfirmModal description={t('stage::Delete this week from your journal?')} busy={busy} onConfirm={() => void remove(removing)} onClose={() => setRemoving(null)} />
      )}
    </div>
  );
}

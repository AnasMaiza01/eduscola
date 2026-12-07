import { useEffect, useMemo, useState } from 'react';
import { Send, X } from 'lucide-react';
import { apiListStudents, apiStageAnnounce, type Student } from '../../api';
import { useClassNames } from '../../hooks/useClassNames';
import { useI18n } from '../../i18n';
import { useToast } from '../../toast';
import { Modal } from '../ui/Modal';
import { LoadingState } from '../ui/States';
import { StudentPicker } from '../StudentPicker';
import { explainStageError } from './labels';

/** Chips shown before « and N more »: a whole promotion is hundreds of names. */
const SHOWN = 40;

/**
 * The office notifies the students it chooses about internships (feedback #693): one by one, a
 * whole class/cohort, or every student. Each gets an in-app notification and an e-mail.
 */
export function AnnounceModal({ onClose }: { onClose: () => void }) {
  const { t, plural } = useI18n();
  const toast = useToast();
  const classNames = useClassNames();
  const [students, setStudents] = useState<Student[] | null>(null);
  const [chosen, setChosen] = useState<string[]>([]);
  const [title, setTitle] = useState('');
  const [message, setMessage] = useState('');
  const [sending, setSending] = useState(false);
  useEffect(() => { apiListStudents().then(setStudents).catch(() => setStudents([])); }, []);

  const byId = useMemo(() => new Map((students ?? []).map((s) => [String(s.id), s])), [students]);
  const classes = useMemo(() => {
    const count = new Map<string, number>();
    for (const s of students ?? []) if (s.class_id) count.set(String(s.class_id), (count.get(String(s.class_id)) ?? 0) + 1);
    return [...count.entries()]
      .map(([id, n]) => ({ id, n, name: classNames.get(id) ?? '' }))
      .filter((c) => c.name)
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [students, classNames]);

  const add = (ids: string[]) => setChosen((cur) => {
    const seen = new Set(cur);
    return [...cur, ...ids.filter((id) => !seen.has(id))];
  });
  const remove = (id: string) => setChosen((cur) => cur.filter((x) => x !== id));

  const send = async () => {
    if (!chosen.length || !title.trim() || !message.trim()) return;
    setSending(true);
    try {
      const r = await apiStageAnnounce({ studentIds: chosen, title: title.trim(), message: message.trim() });
      toast(plural(r.notified, { one: 'stage::{count} student notified. The e-mail is being sent.', other: 'stage::{count} students notified. The e-mails are being sent.' }), 'success');
      if (r.withoutEmail > 0) toast(plural(r.withoutEmail, { one: 'stage::{count} chosen student has no usable e-mail and was not notified.', other: 'stage::{count} chosen students have no usable e-mail and were not notified.' }), 'info');
      onClose();
    } catch (e) {
      toast(explainStageError((e as Error).message), 'error');
      setSending(false);
    }
  };

  const field = 'mt-1 w-full rounded-lg border border-surface-300 bg-white px-3 py-2 text-sm dark:border-surface-700 dark:bg-surface-900';
  return (
    <Modal onClose={onClose} size="lg" title={t('stage::Notify students')}
      description={t('stage::Each chosen student receives a notification in the app and an e-mail.')}
      onSubmit={(e) => { e.preventDefault(); void send(); }}
      footer={(
        <>
          <button type="button" onClick={onClose} className="rounded-lg px-4 py-2 text-sm font-medium text-surface-600 hover:bg-surface-100 dark:text-surface-300 dark:hover:bg-surface-800">{t('Cancel')}</button>
          <button type="submit" disabled={sending || !chosen.length || !title.trim() || !message.trim()} className="btn-primary inline-flex items-center gap-2">
            <Send size={15} aria-hidden /> {plural(chosen.length, { one: 'stage::Send to {count} student', other: 'stage::Send to {count} students' })}
          </button>
        </>
      )}>
      {students === null ? <LoadingState /> : (
        <div className="flex flex-col gap-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <StudentPicker students={students} value="" onChange={(id) => id && add([String(id)])}
              label={t('stage::Add a student')} placeholder={t('Name, e-mail or code…')} />
            <label className="text-sm font-medium">{t('stage::Add a whole class')}
              <select value="" onChange={(e) => {
                const cls = e.target.value;
                if (cls) add(students.filter((s) => String(s.class_id ?? '') === cls).map((s) => String(s.id)));
              }} className={field}>
                <option value="">—</option>
                {classes.map((c) => <option key={c.id} value={c.id}>{c.name} ({c.n})</option>)}
              </select>
            </label>
          </div>

          <div className="rounded-lg border border-surface-200 p-3 dark:border-surface-800">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-sm font-semibold">{plural(chosen.length, { one: 'stage::{count} student chosen', other: 'stage::{count} students chosen' })}</span>
              <button type="button" onClick={() => add(students.map((s) => String(s.id)))} className="ml-auto text-sm font-semibold text-brand-700 hover:underline dark:text-brand-300">
                {t('stage::Add every student ({n})', { n: students.length })}
              </button>
              {chosen.length > 0 && (
                <button type="button" onClick={() => setChosen([])} className="text-sm font-semibold text-surface-500 hover:underline">{t('stage::Clear')}</button>
              )}
            </div>
            {chosen.length > 0 && (
              <ul className="mt-2 flex max-h-40 flex-wrap gap-1.5 overflow-y-auto">
                {chosen.slice(0, SHOWN).map((id) => (
                  <li key={id} className="inline-flex items-center gap-1 rounded-full bg-surface-100 py-0.5 pl-2.5 pr-1 text-xs dark:bg-surface-800">
                    {byId.get(id)?.name ?? id}
                    <button type="button" onClick={() => remove(id)} aria-label={t('Remove')} className="rounded-full p-0.5 hover:bg-surface-200 dark:hover:bg-surface-700"><X size={12} /></button>
                  </li>
                ))}
                {chosen.length > SHOWN && <li className="py-0.5 text-xs text-surface-500">{t('stage::and {n} more', { n: chosen.length - SHOWN })}</li>}
              </ul>
            )}
          </div>

          <label className="text-sm font-medium">{t('stage::Title')}
            <input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={200} required className={field}
              placeholder={t('stage::e.g. PFE information meeting')} />
          </label>
          <label className="text-sm font-medium">{t('stage::Message')}
            <textarea value={message} onChange={(e) => setMessage(e.target.value)} maxLength={2000} required rows={6} className={field} />
          </label>
        </div>
      )}
    </Modal>
  );
}

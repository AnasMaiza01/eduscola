import { useCallback, useEffect, useMemo, useState } from 'react';
import { AlertTriangle, Trash2 } from 'lucide-react';
import {
  apiCreateHealthFollowUp,
  apiDeleteHealthFollowUp,
  apiListHealthFollowUps,
  apiListHealthPlacements,
  apiListMyHealthPlacements,
  apiUpdateHealthPlacement,
  HealthFollowUpEntry,
  HealthFollowUpKind,
  HealthPlacement,
  HealthPlacementStatus,
} from '../../api';
import { ConfirmModal, Modal } from '../../components/ui/Modal';
import { Pager, usePaged } from '../../components/ui/Pager';
import { useI18n } from '../../i18n';
import { useToast } from '../../toast';
import { HealthPluginLayout } from './HealthPluginLayout';
import {
  EmptyCard,
  ErrorNote,
  FOLLOW_UP_KIND_LABEL,
  LoadingCard,
  Pill,
  PLACEMENT_ALERT_LABEL,
  PLACEMENT_STATUS_LABEL,
  PlacementStatusPill,
  useIsHealthStaff,
} from './healthShared';

export function HealthFollowUpPage() {
  const staff = useIsHealthStaff();
  return <HealthPluginLayout>{staff ? <StaffOverview /> : <MyPlacements />}</HealthPluginLayout>;
}

// --- student: what became of my applications (the school's notes are internal) ---

function MyPlacements() {
  const { t, formatDate } = useI18n();
  const [placements, setPlacements] = useState<HealthPlacement[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    apiListMyHealthPlacements().then(setPlacements).catch((e) => setError((e as Error).message));
  }, []);
  if (error) return <ErrorNote>{error}</ErrorNote>;
  if (!placements) return <LoadingCard />;
  if (!placements.length) return <EmptyCard>{t('You have not applied for a hospital placement yet.')}</EmptyCard>;
  return (
    <section className="space-y-3">
      <h2 className="text-lg font-semibold">{t('My placements')}</h2>
      {placements.map((placement) => (
        <article key={placement.id} className="card space-y-2">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <p className="font-semibold">{placement.hospitalName ?? '—'} · {placement.departmentName ?? '—'}</p>
            <PlacementStatusPill status={placement.status} />
          </div>
          <p className="text-sm text-surface-500">
            {placement.startDate && placement.endDate
              ? t('From {start} to {end}', { start: formatDate(placement.startDate), end: formatDate(placement.endDate) })
              : t('Sent on {date}', { date: formatDate(placement.createdAt) })}
          </p>
          {placement.decisionNote && <p className="rounded-lg bg-surface-50 px-3 py-2 text-sm dark:bg-surface-800">{placement.decisionNote}</p>}
        </article>
      ))}
    </section>
  );
}

// --- staff ----------------------------------------------------------------------

const FILTERS: Array<HealthPlacementStatus | 'all'> = ['accepted', 'completed', 'pending', 'refused', 'cancelled', 'all'];

function StaffOverview() {
  const { t, formatDate, formatNumber } = useI18n();
  const [placements, setPlacements] = useState<HealthPlacement[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<HealthPlacementStatus | 'all'>('accepted');
  const [onlyAlerts, setOnlyAlerts] = useState(false);
  const [open, setOpen] = useState<HealthPlacement | null>(null);

  const load = useCallback(async () => {
    try {
      setPlacements(await apiListHealthPlacements());
      setError(null);
    } catch (e) {
      setError((e as Error).message);
    }
  }, []);
  useEffect(() => { void load(); }, [load]);

  const rows = useMemo(
    () => (placements ?? []).filter((p) => (filter === 'all' || p.status === filter) && (!onlyAlerts || (p.alerts?.length ?? 0) > 0)),
    [placements, filter, onlyAlerts],
  );
  const paged = usePaged(rows, 20);

  return (
    <section className="space-y-4">
      <div>
        <h2 className="text-lg font-semibold">{t('Placement follow-up')}</h2>
        <p className="mt-1 text-sm text-surface-500">{t('Every placement, its evaluation and the school’s follow-up notes. Notes are internal: students never see them.')}</p>
      </div>
      {error && <ErrorNote>{error}</ErrorNote>}
      <div className="flex flex-wrap items-center gap-3">
        <label htmlFor="health-followup-filter" className="sr-only">{t('Status')}</label>
        <select id="health-followup-filter" className="field max-w-xs" value={filter} onChange={(e) => setFilter(e.target.value as HealthPlacementStatus | 'all')}>
          {FILTERS.map((value) => <option key={value} value={value}>{value === 'all' ? t('All statuses') : t(PLACEMENT_STATUS_LABEL[value])}</option>)}
        </select>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={onlyAlerts} onChange={(e) => setOnlyAlerts(e.target.checked)} /> {t('Only placements needing attention')}
        </label>
      </div>
      {!placements && !error ? <LoadingCard /> : rows.length === 0 ? (
        <EmptyCard>{t('No placement matches these filters.')}</EmptyCard>
      ) : (
        <div className="card overflow-x-auto p-0">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-surface-200 text-xs uppercase tracking-wide text-surface-500 dark:border-surface-800">
              <tr>
                <th className="px-4 py-3">{t('Student')}</th>
                <th className="px-4 py-3">{t('Placement')}</th>
                <th className="px-4 py-3">{t('Period')}</th>
                <th className="px-4 py-3">{t('Status')}</th>
                <th className="px-4 py-3">{t('Evaluation')}</th>
                <th className="px-4 py-3">{t('Follow-up')}</th>
                <th className="px-4 py-3" />
              </tr>
            </thead>
            <tbody className="divide-y divide-surface-100 dark:divide-surface-800">
              {paged.rows.map((placement) => (
                <tr key={placement.id} className="align-top">
                  <td className="px-4 py-3 font-medium">{placement.studentName ?? t('Student #{id}', { id: placement.studentId })}</td>
                  <td className="px-4 py-3">{placement.hospitalName ?? '—'}<br /><span className="text-surface-500">{placement.departmentName ?? '—'}</span></td>
                  <td className="px-4 py-3 whitespace-nowrap">
                    {placement.startDate ? formatDate(placement.startDate) : '—'} → {placement.endDate ? formatDate(placement.endDate) : '—'}
                  </td>
                  <td className="px-4 py-3">
                    <PlacementStatusPill status={placement.status} />
                    {(placement.alerts ?? []).map((alert) => (
                      <p key={alert} className="mt-1 flex items-start gap-1 text-xs text-amber-700 dark:text-amber-300"><AlertTriangle size={12} className="mt-0.5 shrink-0" /> {t(PLACEMENT_ALERT_LABEL[alert])}</p>
                    ))}
                  </td>
                  <td className="px-4 py-3">
                    {placement.evaluation?.status === 'submitted'
                      ? <Pill tone="good">{formatNumber(placement.evaluation.total)} / {formatNumber(placement.evaluation.maxTotal)}</Pill>
                      : placement.evaluation ? <Pill tone="wait">{t('Draft')}</Pill> : '—'}
                  </td>
                  <td className="px-4 py-3">
                    {placement.followUpCount
                      ? t('{count} · last on {date}', { count: placement.followUpCount, date: formatDate(placement.lastFollowUpOn) })
                      : '—'}
                  </td>
                  <td className="px-4 py-3 text-right">
                    {(placement.status === 'accepted' || placement.status === 'completed') && (
                      <button type="button" className="btn-secondary" onClick={() => setOpen(placement)}>{t('Details')}</button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {rows.length > 0 && <Pager paged={paged} />}
      {open && <PlacementModal placement={open} onClose={() => { setOpen(null); void load(); }} />}
    </section>
  );
}

const KINDS: HealthFollowUpKind[] = ['visit', 'call', 'incident', 'remark'];
const today = () => new Date().toISOString().slice(0, 10);

function PlacementModal({ placement, onClose }: { placement: HealthPlacement; onClose: () => void }) {
  const { t, formatDate } = useI18n();
  const toast = useToast();
  const [entries, setEntries] = useState<HealthFollowUpEntry[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [kind, setKind] = useState<HealthFollowUpKind>('visit');
  const [occurredOn, setOccurredOn] = useState(today());
  const [note, setNote] = useState('');
  const [startDate, setStartDate] = useState(placement.startDate ?? '');
  const [endDate, setEndDate] = useState(placement.endDate ?? '');
  const [busy, setBusy] = useState(false);
  const [closing, setClosing] = useState<'completed' | 'cancelled' | null>(null);
  const [removing, setRemoving] = useState<HealthFollowUpEntry | null>(null);
  const accepted = placement.status === 'accepted';

  const load = useCallback(async () => {
    try {
      setEntries(await apiListHealthFollowUps(placement.id));
    } catch (e) {
      setError((e as Error).message);
    }
  }, [placement.id]);
  useEffect(() => { void load(); }, [load]);

  async function run(action: () => Promise<unknown>, done?: string): Promise<boolean> {
    setBusy(true);
    setError(null);
    try {
      await action();
      if (done) toast(done, 'success');
      return true;
    } catch (e) {
      setError((e as Error).message);
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function add(e: React.FormEvent) {
    e.preventDefault();
    if (await run(() => apiCreateHealthFollowUp(placement.id, { kind, occurredOn, note: note.trim() }), t('Follow-up entry added'))) {
      setNote('');
      void load();
    }
  }

  async function saveDates() {
    if (startDate && endDate && startDate > endDate) {
      setError(t('The end date must not be before the start date.'));
      return;
    }
    await run(() => apiUpdateHealthPlacement(placement.id, { startDate: startDate || null, endDate: endDate || null }), t('Saved'));
  }

  return (
    <Modal
      onClose={onClose}
      size="lg"
      title={placement.studentName ?? t('Placement')}
      description={`${placement.hospitalName ?? ''} · ${placement.departmentName ?? ''}`}
    >
      <div className="space-y-5">
        {error && <ErrorNote>{error}</ErrorNote>}
        {accepted && (
          <div className="space-y-3 rounded-lg border border-surface-200 p-3 dark:border-surface-800">
            <div className="grid gap-3 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
              <div>
                <label className="label" htmlFor="health-placement-start">{t('Start date')}</label>
                <input id="health-placement-start" type="date" className="field" value={startDate} onChange={(e) => setStartDate(e.target.value)} />
              </div>
              <div>
                <label className="label" htmlFor="health-placement-end">{t('End date')}</label>
                <input id="health-placement-end" type="date" className="field" value={endDate} onChange={(e) => setEndDate(e.target.value)} />
              </div>
              <button type="button" className="btn-secondary" disabled={busy} onClick={() => void saveDates()}>{t('Save')}</button>
            </div>
            <div className="flex flex-wrap gap-2">
              <button type="button" className="btn-secondary" disabled={busy} onClick={() => setClosing('completed')}>{t('Mark as completed')}</button>
              <button type="button" className="btn-secondary" disabled={busy} onClick={() => setClosing('cancelled')}>{t('Cancel the placement')}</button>
            </div>
          </div>
        )}

        <form className="space-y-3" onSubmit={(e) => void add(e)}>
          <h3 className="font-semibold">{t('New follow-up entry')}</h3>
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="label" htmlFor="health-followup-kind">{t('Type')}</label>
              <select id="health-followup-kind" className="field" value={kind} onChange={(e) => setKind(e.target.value as HealthFollowUpKind)}>
                {KINDS.map((value) => <option key={value} value={value}>{t(FOLLOW_UP_KIND_LABEL[value])}</option>)}
              </select>
            </div>
            <div>
              <label className="label" htmlFor="health-followup-date">{t('Date')}</label>
              <input id="health-followup-date" type="date" className="field" required max={today()} value={occurredOn} onChange={(e) => setOccurredOn(e.target.value)} />
            </div>
          </div>
          <div>
            <label className="label" htmlFor="health-followup-note">{t('Note')}</label>
            <textarea id="health-followup-note" className="field" rows={3} maxLength={4000} required value={note} onChange={(e) => setNote(e.target.value)} />
          </div>
          <div className="flex justify-end">
            <button type="submit" className="btn-primary" disabled={busy || !note.trim()}>{t('Add entry')}</button>
          </div>
        </form>

        <div className="space-y-2">
          <h3 className="font-semibold">{t('Follow-up history')}</h3>
          {!entries ? <LoadingCard /> : entries.length === 0 ? (
            <p className="text-sm text-surface-500">{t('No follow-up entry yet')}</p>
          ) : (
            <ul className="space-y-2">
              {entries.map((entry) => (
                <li key={entry.id} className="rounded-lg border border-surface-200 p-3 dark:border-surface-800">
                  <div className="flex items-start justify-between gap-3">
                    <p className="text-sm font-medium">
                      {t(FOLLOW_UP_KIND_LABEL[entry.kind])} · {formatDate(entry.occurredOn)}
                      {entry.authorName && <span className="font-normal text-surface-500"> · {entry.authorName}</span>}
                    </p>
                    <button type="button" className="rounded-lg p-1.5 text-surface-500 hover:bg-surface-100 dark:hover:bg-surface-800" aria-label={t('Delete')} title={t('Delete')} onClick={() => setRemoving(entry)}>
                      <Trash2 size={14} />
                    </button>
                  </div>
                  <p className="mt-1 whitespace-pre-wrap text-sm">{entry.note}</p>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
      {closing && (
        <ConfirmModal
          title={closing === 'completed' ? t('Mark this placement as completed?') : t('Cancel this placement?')}
          description={t('The place goes back to the department. This cannot be undone.')}
          confirmLabel={closing === 'completed' ? t('Mark as completed') : t('Cancel the placement')}
          destructive={closing === 'cancelled'}
          busy={busy}
          onConfirm={() => void run(() => apiUpdateHealthPlacement(placement.id, { status: closing }), t('Saved')).then((ok) => { setClosing(null); if (ok) onClose(); })}
          onClose={() => setClosing(null)}
        />
      )}
      {removing && (
        <ConfirmModal
          title={t('Delete this follow-up entry?')}
          busy={busy}
          onConfirm={() => void run(() => apiDeleteHealthFollowUp(placement.id, removing.id)).then(() => { setRemoving(null); void load(); })}
          onClose={() => setRemoving(null)}
        />
      )}
    </Modal>
  );
}

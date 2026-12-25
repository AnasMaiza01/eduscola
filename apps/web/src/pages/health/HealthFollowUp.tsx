import { FormEvent, useMemo, useState } from 'react';
import { BedDouble, CalendarClock, CalendarDays, CalendarX, CheckCircle2, Hourglass, Search, X } from 'lucide-react';
import { apiUpdateHealthPlacement, HealthCapacitySummary, HealthPlacement } from '../../api';
import { ConfirmModal, Modal } from '../../components/ui/Modal';
import { Pager, usePaged } from '../../components/ui/Pager';
import { useI18n } from '../../i18n';
import { useToast } from '../../toast';
import { Kpi } from './HealthOverview';
import { EmptyCard, ErrorNote, healthErrorText, LoadingCard, placementPeriod, placementPhase, PlacementPhasePill, todayIso } from './healthShared';

/**
 * Operational monitoring of the places that are held: dates, completion and
 * cancellation. Only `accepted` placements appear: they are the ones holding a place.
 */
export function HealthFollowUp({
  placements, summary, params, onParams, onChanged,
}: {
  placements: HealthPlacement[] | null;
  summary: HealthCapacitySummary | null;
  params: URLSearchParams;
  onParams: (changes: Record<string, string | null>) => void;
  onChanged: () => void;
}) {
  const { t, formatDate } = useI18n();
  const toast = useToast();
  const [search, setSearch] = useState('');
  const [dating, setDating] = useState<HealthPlacement | null>(null);
  const [closing, setClosing] = useState<{ placement: HealthPlacement; status: 'completed' | 'cancelled' } | null>(null);
  const [busy, setBusy] = useState(false);
  const filter = params.get('phase') ?? 'all';
  const today = todayIso();

  const held = useMemo(
    () => (placements ?? [])
      .filter((placement) => placement.status === 'accepted')
      .map((placement) => ({ placement, phase: placementPhase(placement, today), undated: !(placement.startDate && placement.endDate) }))
      .sort((a, b) => (a.placement.startDate ?? '9999') < (b.placement.startDate ?? '9999') ? -1 : 1),
    [placements, today],
  );
  const count = (phase: string) => held.filter((row) => (phase === 'undated' ? row.undated : row.phase === phase)).length;
  const rows = useMemo(() => {
    const q = search.trim().toLowerCase();
    return held.filter((row) => (filter === 'all' || (filter === 'undated' ? row.undated : row.phase === filter))
      && (!q || `${row.placement.studentName ?? ''} ${row.placement.hospitalName ?? ''} ${row.placement.departmentName ?? ''}`.toLowerCase().includes(q)));
  }, [held, filter, search]);
  const paged = usePaged(rows, 15);

  async function close() {
    if (!closing) return;
    setBusy(true);
    try {
      await apiUpdateHealthPlacement(closing.placement.id, { status: closing.status });
      toast(closing.status === 'completed' ? t('Placement completed') : t('Place released'), 'success');
      setClosing(null);
      onChanged();
    } catch (e) {
      toast(healthErrorText(e), 'error');
    } finally {
      setBusy(false);
    }
  }

  if (placements === null) return <LoadingCard />;
  const total = summary?.openedPlaces ?? 0;
  const occupied = summary?.occupiedSeats ?? 0;
  return (
    <div className="space-y-3">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        <Kpi icon={<CalendarClock size={22} />} tone="emerald" value={String(count('scheduled'))} label={t('Upcoming')} />
        <Kpi icon={<Hourglass size={22} />} tone="brand" value={String(count('in_progress'))} label={t('In progress')} />
        <Kpi icon={<CheckCircle2 size={22} />} tone="amber" value={String(count('to_close'))} label={t('To close')} />
        <Kpi icon={<CalendarX size={22} />} tone="amber" value={String(count('undated'))} label={t('Without dates')} />
        <Kpi icon={<BedDouble size={22} />} tone="brand" value={`${occupied}/${total}`} label={t('Occupied places')} badge={total > 0 ? `${Math.round((occupied / total) * 100)}%` : undefined} />
      </div>
      {held.length === 0 ? (
        <EmptyCard>{t('No place is held at the moment.')}</EmptyCard>
      ) : (
        <div className="overflow-hidden rounded-xl border border-surface-200 bg-white dark:border-surface-800 dark:bg-surface-900">
          <div className="flex flex-wrap gap-2 border-b border-surface-200 p-3 dark:border-surface-800">
            <div className="relative min-w-48 flex-1">
              <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-surface-400" aria-hidden="true" />
              <input className="field pl-9" value={search} onChange={(event) => setSearch(event.target.value)} placeholder={t('Search a student, hospital or department…')} aria-label={t('Search a student, hospital or department…')} />
            </div>
            <select className="field w-auto" value={filter} onChange={(event) => onParams({ phase: event.target.value })} aria-label={t('Status')}>
              <option value="all">{t('Any status')}</option>
              <option value="scheduled">{t('Upcoming')}</option>
              <option value="in_progress">{t('In progress')}</option>
              <option value="to_close">{t('To close')}</option>
              <option value="undated">{t('Without dates')}</option>
            </select>
          </div>
          {rows.length === 0 ? (
            <p className="py-10 text-center text-sm text-surface-500">{t('No placement matches these filters.')}</p>
          ) : (
            <>
              <div className="overflow-x-auto">
                <table className="w-full min-w-[860px] text-sm">
                  <thead className="bg-surface-50 text-left text-xs font-semibold text-surface-600 dark:bg-surface-800 dark:text-surface-300">
                    <tr>
                      <th scope="col" className="px-3 py-2">{t('Student')}</th>
                      <th scope="col" className="px-3 py-2">{t('Department / Hospital')}</th>
                      <th scope="col" className="px-3 py-2">{t('Period')}</th>
                      <th scope="col" className="px-3 py-2">{t('Status')}</th>
                      <th scope="col" className="px-3 py-2 text-right">{t('Actions')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {paged.rows.map(({ placement, phase }) => (
                      <tr key={placement.id} className="border-t border-surface-100 dark:border-surface-800">
                        <td className="px-3 py-2 font-medium">{placement.studentName ?? t('Student #{id}', { id: placement.studentId })}</td>
                        <td className="px-3 py-2">{placement.departmentName ?? '—'}<div className="text-xs text-surface-500">{placement.hospitalName ?? '—'}</div></td>
                        <td className="px-3 py-2">{placementPeriod(placement, formatDate) ?? <span className="text-amber-700 dark:text-amber-300">{t('Dates not set')}</span>}</td>
                        <td className="px-3 py-2"><PlacementPhasePill phase={phase} /></td>
                        <td className="px-3 py-2">
                          <div className="flex justify-end gap-2">
                            <button type="button" className="btn-secondary" onClick={() => setDating(placement)}><CalendarDays size={14} /> {t('Dates')}</button>
                            <button type="button" className="btn-secondary" onClick={() => setClosing({ placement, status: 'completed' })}><CheckCircle2 size={14} /> {t('Complete')}</button>
                            <button type="button" className="btn-secondary text-red-600 dark:text-red-400" onClick={() => setClosing({ placement, status: 'cancelled' })}><X size={14} /> {t('Cancel')}</button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <Pager paged={paged} />
            </>
          )}
        </div>
      )}
      {dating && <DatesModal placement={dating} onClose={() => setDating(null)} onDone={() => { setDating(null); onChanged(); }} />}
      {closing && (
        <ConfirmModal
          title={closing.status === 'completed' ? t('Mark this placement as completed?') : t('Cancel this placement?')}
          description={`${closing.placement.studentName ?? ''} — ${closing.placement.departmentName ?? '—'}. ${t('The place goes back to the department. This cannot be undone.')}`}
          confirmLabel={closing.status === 'completed' ? t('Complete') : t('Cancel the placement')}
          cancelLabel={t('Keep it')}
          destructive={closing.status === 'cancelled'}
          busy={busy}
          onConfirm={() => void close()}
          onClose={() => setClosing(null)}
        />
      )}
    </div>
  );
}

function DatesModal({ placement, onClose, onDone }: { placement: HealthPlacement; onClose: () => void; onDone: () => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const [startDate, setStartDate] = useState(placement.startDate ?? '');
  const [endDate, setEndDate] = useState(placement.endDate ?? '');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (startDate && endDate && startDate > endDate) {
      setError(t('The end date must not be before the start date.'));
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await apiUpdateHealthPlacement(placement.id, { startDate: startDate || null, endDate: endDate || null });
      toast(t('Dates saved'), 'success');
      onDone();
    } catch (e) {
      setError(healthErrorText(e));
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal
      onClose={onClose}
      onSubmit={submit}
      title={t('Placement dates')}
      description={`${placement.studentName ?? ''} — ${placement.hospitalName ?? ''} · ${placement.departmentName ?? ''}`}
      footer={(
        <>
          <button type="button" className="btn-secondary" onClick={onClose}>{t('Cancel')}</button>
          <button type="submit" className="btn-primary" disabled={saving}>{saving ? t('Saving…') : t('Save')}</button>
        </>
      )}
    >
      <div className="space-y-3">
        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <label className="label" htmlFor="health-dates-start">{t('Start date')}</label>
            <input id="health-dates-start" type="date" className="field" value={startDate} onChange={(event) => setStartDate(event.target.value)} />
          </div>
          <div>
            <label className="label" htmlFor="health-dates-end">{t('End date')}</label>
            <input id="health-dates-end" type="date" className="field" value={endDate} onChange={(event) => setEndDate(event.target.value)} />
          </div>
        </div>
        <p className="text-sm text-surface-500">{t('A place stays taken until the assignment is completed or cancelled. Dates do not free it.')}</p>
        {error && <ErrorNote>{error}</ErrorNote>}
      </div>
    </Modal>
  );
}

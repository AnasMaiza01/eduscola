import { useMemo, useState } from 'react';
import { Check, Search, UserPlus, X } from 'lucide-react';
import { apiUpdateHealthPlacement, HealthHospital, HealthPlacement } from '../../api';
import { ConfirmModal } from '../../components/ui/Modal';
import { Pager, usePaged } from '../../components/ui/Pager';
import { useI18n } from '../../i18n';
import { useToast } from '../../toast';
import { DecisionModal } from './HealthPlacements';
import {
  AvailabilityPills, bookablePlaces, departmentBlocks, DepartmentBlock, EmptyCard, healthErrorText, LoadingCard, OccupancyBar,
  PLACEMENT_PHASE_LABEL, PlacementPhase, placementPeriod, placementPhase, PlacementPhasePill, todayIso,
} from './healthShared';

const PHASES: PlacementPhase[] = ['pending', 'scheduled', 'in_progress', 'to_close', 'completed', 'cancelled', 'refused'];

/** Two views of the same seats: what can be booked now, and who holds what. */
export function HealthPlacementsTab({
  hospitals, placements, loading, params, onParams, onAssign, onChanged,
}: {
  hospitals: HealthHospital[];
  placements: HealthPlacement[] | null;
  loading: boolean;
  params: URLSearchParams;
  onParams: (changes: Record<string, string | null>) => void;
  onAssign: (initial?: { hospitalId: string; departmentId: string }) => void;
  onChanged: () => void;
}) {
  const { t } = useI18n();
  const view = params.get('view') === 'students' ? 'students' : 'places';
  const views = [['places', t('Available places')], ['students', t('Student placements')]] as const;
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex rounded-lg border border-surface-200 bg-white p-0.5 dark:border-surface-700 dark:bg-surface-900">
          {views.map(([id, label]) => (
            <button
              key={id}
              type="button"
              aria-pressed={view === id}
              className={`rounded-md px-3 py-1.5 text-sm font-medium ${view === id ? 'bg-brand-600 text-white' : 'text-surface-600 hover:bg-surface-100 dark:text-surface-300 dark:hover:bg-surface-800'}`}
              onClick={() => onParams({ view: id, status: null, phase: null })}
            >
              {label}
            </button>
          ))}
        </div>
        <button type="button" className="btn-primary" onClick={() => onAssign()}>
          <UserPlus size={16} /> {t('Assign students')}
        </button>
      </div>
      {view === 'places'
        ? <AvailablePlaces hospitals={hospitals} loading={loading} params={params} onParams={onParams} onAssign={onAssign} />
        : <StudentPlacements hospitals={hospitals} placements={placements} params={params} onParams={onParams} onChanged={onChanged} />}
      <p className="text-xs text-surface-500">{t('Assignments are not split by academic year. The year selected in the header does not filter this page.')}</p>
    </div>
  );
}

function AvailablePlaces({
  hospitals, loading, params, onParams, onAssign,
}: {
  hospitals: HealthHospital[];
  loading: boolean;
  params: URLSearchParams;
  onParams: (changes: Record<string, string | null>) => void;
  onAssign: (initial: { hospitalId: string; departmentId: string }) => void;
}) {
  const { t } = useI18n();
  const [search, setSearch] = useState('');
  const region = params.get('region') ?? 'all';
  const hospitalId = params.get('hospital') ?? 'all';
  const status = params.get('status') ?? 'all';
  const regions = useMemo(() => [...new Set(hospitals.map((hospital) => hospital.region))].sort(), [hospitals]);

  const rows = useMemo(() => {
    const q = search.trim().toLowerCase();
    return hospitals.flatMap((hospital) => {
      if (region !== 'all' && hospital.region !== region) return [];
      if (hospitalId !== 'all' && hospital.id !== hospitalId) return [];
      return hospital.departments.flatMap((department) => {
        const blocks = departmentBlocks(hospital, department);
        if (status === 'available' && blocks.length) return [];
        if (status !== 'all' && status !== 'available' && !blocks.includes(status as DepartmentBlock)) return [];
        if (q && !`${department.name} ${department.nameAr ?? ''} ${hospital.nameFr}`.toLowerCase().includes(q)) return [];
        return [{ hospital, department, blocks, bookable: bookablePlaces(hospital, department) }];
      });
    }).sort((a, b) => b.bookable - a.bookable);
  }, [hospitals, region, hospitalId, status, search]);
  const paged = usePaged(rows, 15);

  if (loading) return <LoadingCard />;
  return (
    <div className="overflow-hidden rounded-xl border border-surface-200 bg-white dark:border-surface-800 dark:bg-surface-900">
      <div className="flex flex-wrap gap-2 border-b border-surface-200 p-3 dark:border-surface-800">
        <div className="relative min-w-48 flex-1">
          <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-surface-400" aria-hidden="true" />
          <input className="field pl-9" value={search} onChange={(event) => setSearch(event.target.value)} placeholder={t('Search a department…')} aria-label={t('Search a department…')} />
        </div>
        <select className="field w-auto" value={region} onChange={(event) => onParams({ region: event.target.value, hospital: null })} aria-label={t('Region')}>
          <option value="all">{t('All regions')}</option>
          {regions.map((item) => <option key={item} value={item}>{item}</option>)}
        </select>
        <select className="field w-auto max-w-56" value={hospitalId} onChange={(event) => onParams({ hospital: event.target.value })} aria-label={t('Hospital')}>
          <option value="all">{t('All hospitals')}</option>
          {hospitals.filter((hospital) => region === 'all' || hospital.region === region).map((hospital) => <option key={hospital.id} value={hospital.id}>{hospital.nameFr}</option>)}
        </select>
        <AvailabilityFilter value={status} onChange={(value) => onParams({ status: value })} />
      </div>
      {rows.length === 0 ? (
        <p className="py-10 text-center text-sm text-surface-500">{hospitals.length === 0 ? t('No hospital registered.') : t('No department matches these filters.')}</p>
      ) : (
        <>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[760px] text-sm">
              <thead className="bg-surface-50 text-left text-xs font-semibold text-surface-600 dark:bg-surface-800 dark:text-surface-300">
                <tr>
                  <th scope="col" className="px-3 py-2">{t('Department')}</th>
                  <th scope="col" className="px-3 py-2">{t('Hospital')}</th>
                  <th scope="col" className="px-3 py-2">{t('Occupied')}</th>
                  <th scope="col" className="px-3 py-2 text-right">{t('Bookable')}</th>
                  <th scope="col" className="px-3 py-2">{t('Status')}</th>
                  <th scope="col" className="px-3 py-2 text-right">{t('Actions')}</th>
                </tr>
              </thead>
              <tbody>
                {paged.rows.map(({ hospital, department, blocks, bookable }) => (
                  <tr key={department.id} className="border-t border-surface-100 dark:border-surface-800">
                    <td className="px-3 py-2 font-medium">{department.name}</td>
                    <td className="px-3 py-2">{hospital.nameFr}<div className="text-xs text-surface-500">{hospital.region}</div></td>
                    <td className="px-3 py-2">
                      <span className="inline-block w-14 tabular-nums">{department.currentEnrolled}/{department.maxQuota}</span>
                      <OccupancyBar value={department.currentEnrolled} max={department.maxQuota} className="w-20" />
                    </td>
                    <td className="px-3 py-2 text-right text-base font-semibold tabular-nums">{bookable}</td>
                    <td className="px-3 py-2"><AvailabilityPills blocks={blocks} /></td>
                    <td className="px-3 py-2 text-right">
                      <button
                        type="button"
                        className="btn-secondary"
                        disabled={bookable === 0}
                        aria-label={`${t('Assign')}: ${department.name}, ${hospital.nameFr}`}
                        onClick={() => onAssign({ hospitalId: hospital.id, departmentId: department.id })}
                      >
                        <UserPlus size={14} /> {t('Assign')}
                      </button>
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
  );
}

export function AvailabilityFilter({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  const { t } = useI18n();
  return (
    <select className="field w-auto" value={value} onChange={(event) => onChange(event.target.value)} aria-label={t('Status')}>
      <option value="all">{t('Any status')}</option>
      <option value="available">{t('Available')}</option>
      <option value="full">{t('Full')}</option>
      <option value="convention">{t('Missing convention')}</option>
      <option value="authorization">{t('Missing authorization')}</option>
      <option value="regional_unset">{t('Regional cap not set')}</option>
      <option value="regional">{t('Regional limit reached')}</option>
    </select>
  );
}

function StudentPlacements({
  hospitals, placements, params, onParams, onChanged,
}: {
  hospitals: HealthHospital[];
  placements: HealthPlacement[] | null;
  params: URLSearchParams;
  onParams: (changes: Record<string, string | null>) => void;
  onChanged: () => void;
}) {
  const { t, formatDate } = useI18n();
  const toast = useToast();
  const [search, setSearch] = useState('');
  const [deciding, setDeciding] = useState<{ placement: HealthPlacement; decision: 'accept' | 'refuse' } | null>(null);
  const [releasing, setReleasing] = useState<HealthPlacement | null>(null);
  const [busy, setBusy] = useState(false);
  const phase = params.get('phase') ?? 'all';
  const hospitalId = params.get('hospital') ?? 'all';
  const today = todayIso();

  const rows = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (placements ?? [])
      .map((placement) => ({ placement, phase: placementPhase(placement, today) }))
      .filter((row) => (phase === 'all' || row.phase === phase)
        && (hospitalId === 'all' || row.placement.hospitalId === hospitalId)
        && (!q || `${row.placement.studentName ?? ''} ${row.placement.hospitalName ?? ''} ${row.placement.departmentName ?? ''}`.toLowerCase().includes(q)));
  }, [placements, phase, hospitalId, search, today]);
  const paged = usePaged(rows, 15);

  async function release() {
    if (!releasing) return;
    setBusy(true);
    try {
      await apiUpdateHealthPlacement(releasing.id, { status: 'cancelled' });
      toast(t('Place released'), 'success');
      setReleasing(null);
      onChanged();
    } catch (e) {
      toast(healthErrorText(e), 'error');
    } finally {
      setBusy(false);
    }
  }

  if (placements === null) return <LoadingCard />;
  if (placements.length === 0) return <EmptyCard>{t('No placement yet.')}</EmptyCard>;
  return (
    <div className="overflow-hidden rounded-xl border border-surface-200 bg-white dark:border-surface-800 dark:bg-surface-900">
      <div className="flex flex-wrap gap-2 border-b border-surface-200 p-3 dark:border-surface-800">
        <div className="relative min-w-48 flex-1">
          <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-surface-400" aria-hidden="true" />
          <input className="field pl-9" value={search} onChange={(event) => setSearch(event.target.value)} placeholder={t('Search a student, hospital or department…')} aria-label={t('Search a student, hospital or department…')} />
        </div>
        <select className="field w-auto max-w-56" value={hospitalId} onChange={(event) => onParams({ hospital: event.target.value })} aria-label={t('Hospital')}>
          <option value="all">{t('All hospitals')}</option>
          {hospitals.map((hospital) => <option key={hospital.id} value={hospital.id}>{hospital.nameFr}</option>)}
        </select>
        <select className="field w-auto" value={phase} onChange={(event) => onParams({ phase: event.target.value })} aria-label={t('Status')}>
          <option value="all">{t('Any status')}</option>
          {PHASES.map((item) => <option key={item} value={item}>{t(PLACEMENT_PHASE_LABEL[item])}</option>)}
        </select>
      </div>
      {rows.length === 0 ? (
        <p className="py-10 text-center text-sm text-surface-500">{t('No placement matches these filters.')}</p>
      ) : (
        <>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[820px] text-sm">
              <thead className="bg-surface-50 text-left text-xs font-semibold text-surface-600 dark:bg-surface-800 dark:text-surface-300">
                <tr>
                  <th scope="col" className="px-3 py-2">{t('Student')}</th>
                  <th scope="col" className="px-3 py-2">{t('Hospital')}</th>
                  <th scope="col" className="px-3 py-2">{t('Department')}</th>
                  <th scope="col" className="px-3 py-2">{t('Period')}</th>
                  <th scope="col" className="px-3 py-2">{t('Status')}</th>
                  <th scope="col" className="px-3 py-2 text-right">{t('Actions')}</th>
                </tr>
              </thead>
              <tbody>
                {paged.rows.map(({ placement, phase: rowPhase }) => (
                  <tr key={placement.id} className="border-t border-surface-100 dark:border-surface-800">
                    <td className="px-3 py-2 font-medium">{placement.studentName ?? t('Student #{id}', { id: placement.studentId })}</td>
                    <td className="px-3 py-2">{placement.hospitalName ?? '—'}</td>
                    <td className="px-3 py-2">{placement.departmentName ?? '—'}</td>
                    <td className="px-3 py-2">{placementPeriod(placement, formatDate) ?? <span className="text-surface-500">{t('Dates not set')}</span>}</td>
                    <td className="px-3 py-2"><PlacementPhasePill phase={rowPhase} /></td>
                    <td className="px-3 py-2">
                      <div className="flex justify-end gap-2">
                        {placement.status === 'pending' && (
                          <>
                            <button type="button" className="btn-secondary" onClick={() => setDeciding({ placement, decision: 'refuse' })}><X size={14} /> {t('Refuse')}</button>
                            <button type="button" className="btn-primary" onClick={() => setDeciding({ placement, decision: 'accept' })}><Check size={14} /> {t('Accept')}</button>
                          </>
                        )}
                        {placement.status === 'accepted' && (
                          <button type="button" className="btn-secondary" onClick={() => setReleasing(placement)}><X size={14} /> {t('Release the place')}</button>
                        )}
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
      {releasing && (
        <ConfirmModal
          title={t('Release this place?')}
          description={t('{student} loses the place in {department} and it becomes free again.', { student: releasing.studentName ?? t('Student #{id}', { id: releasing.studentId }), department: releasing.departmentName ?? '—' })}
          confirmLabel={t('Release the place')}
          cancelLabel={t('Keep it')}
          busy={busy}
          onConfirm={() => void release()}
          onClose={() => setReleasing(null)}
        />
      )}
      {deciding && (
        <DecisionModal
          placement={deciding.placement}
          decision={deciding.decision}
          onClose={() => setDeciding(null)}
          onDone={() => { setDeciding(null); onChanged(); }}
        />
      )}
    </div>
  );
}

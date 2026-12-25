import { ReactNode, useMemo } from 'react';
import { AlertTriangle, ArrowRight, BedDouble, Building2, CalendarCheck, CalendarDays, ClipboardList, GitBranch, Layers, MapPin, Plus, Stethoscope, Users, Zap } from 'lucide-react';
import type { HealthCapacitySummary, HealthHospital, HealthPlacement } from '../../api';
import { useI18n } from '../../i18n';
import { departmentBlocks, OccupancyBar, Panel, placementPeriod, placementPhase, PlacementPhasePill, todayIso } from './healthShared';

export type HealthTab = 'overview' | 'hospitals' | 'placements' | 'follow-up' | 'settings';

/**
 * Module dashboard. Every figure comes from the capacity summary, the hospital
 * listing and the placement list the module already loads: nothing is counted twice.
 */
export function HealthOverview({
  summary, hospitals, placements, loading, onOpen, onAddHospital, onAssign,
}: {
  summary: HealthCapacitySummary | null;
  hospitals: HealthHospital[];
  placements: HealthPlacement[] | null;
  loading: boolean;
  onOpen: (tab: HealthTab, params?: Record<string, string>) => void;
  onAddHospital: () => void;
  onAssign: () => void;
}) {
  const { t, formatDate } = useI18n();
  const total = summary?.openedPlaces ?? 0;
  const occupied = summary?.occupiedSeats ?? 0;
  const free = Math.max(0, total - occupied);
  const bookable = summary?.availableSeats ?? 0;
  const ratio = total > 0 ? Math.round((occupied / total) * 100) : 0;
  const departments = hospitals.reduce((sum, hospital) => sum + hospital.departments.length, 0);
  const figure = (value: number) => (loading ? '…' : String(value));

  const alerts = useMemo(() => {
    const today = todayIso();
    const all = hospitals.flatMap((hospital) => hospital.departments.map((department) => departmentBlocks(hospital, department)));
    const active = placements ?? [];
    const phases = active.map((placement) => placementPhase(placement, today));
    const rows: Array<{ key: string; text: string; tab: HealthTab; params?: Record<string, string> }> = [];
    const add = (count: number, key: string, text: string, tab: HealthTab, params?: Record<string, string>) => {
      if (count > 0) rows.push({ key, text, tab, params });
    };
    const noConvention = hospitals.filter((hospital) => !hospital.conventionDocFilename).length;
    add(noConvention, 'convention', t('{count} hospital(s) without a convention', { count: noConvention }), 'hospitals', { status: 'convention' });
    const noAuthorization = all.filter((blocks) => blocks.includes('authorization')).length;
    add(noAuthorization, 'authorization', t('{count} department(s) without a head of department authorization', { count: noAuthorization }), 'hospitals', { status: 'authorization' });
    const noCap = (summary?.regions ?? []).filter((region) => region.status === 'missing' && region.opened > 0).length;
    add(noCap, 'cap', t('{count} region(s) without a regional cap', { count: noCap }), 'settings');
    const overCap = (summary?.regions ?? []).filter((region) => region.status === 'over_cap').length;
    add(overCap, 'over', t('{count} region(s) over their regional cap', { count: overCap }), 'settings');
    const full = all.filter((blocks) => blocks.length === 1 && blocks[0] === 'full').length;
    add(full, 'full', t('{count} department(s) full', { count: full }), 'placements', { status: 'full' });
    const pending = phases.filter((phase) => phase === 'pending').length;
    add(pending, 'pending', t('{count} application(s) awaiting a decision', { count: pending }), 'placements', { view: 'students', phase: 'pending' });
    const toClose = phases.filter((phase) => phase === 'to_close').length;
    add(toClose, 'close', t('{count} placement(s) ended and still holding a place', { count: toClose }), 'follow-up', { phase: 'to_close' });
    const undated = active.filter((placement) => placement.status === 'accepted' && !(placement.startDate && placement.endDate)).length;
    add(undated, 'dates', t('{count} placement(s) without dates', { count: undated }), 'follow-up', { phase: 'undated' });
    if (summary && !summary.seatsMatchAcceptedPlacements) {
      rows.push({ key: 'mismatch', text: t('The seat counter and the accepted assignments do not match. Check the departments before assigning.'), tab: 'hospitals' });
    }
    return rows;
  }, [hospitals, placements, summary, t]);

  const recent = useMemo(
    () => [...(placements ?? [])].sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1)).slice(0, 5),
    [placements],
  );
  const today = todayIso();

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        <Kpi icon={<Building2 size={22} />} tone="brand" value={figure(hospitals.length)} label={t('Hospitals')} />
        <Kpi icon={<Layers size={22} />} tone="violet" value={figure(departments)} label={t('Departments')} />
        <Kpi icon={<BedDouble size={22} />} tone="emerald" value={figure(total)} label={t('Total places')} />
        <Kpi icon={<Users size={22} />} tone="brand" value={figure(occupied)} label={t('Occupied')} badge={loading || total === 0 ? undefined : `${ratio}%`} />
        <Kpi
          icon={<BedDouble size={22} />}
          tone="emerald"
          value={figure(free)}
          label={t('Free places')}
          hint={loading || free === bookable ? undefined : t('{count} bookable now', { count: bookable })}
        />
      </div>

      {alerts.length > 0 && (
        <Panel icon={<AlertTriangle size={18} />} title={t('Needs attention')}>
          <ul className="grid gap-2 sm:grid-cols-2">
            {alerts.map((alert) => (
              <li key={alert.key}>
                <button
                  type="button"
                  className="flex w-full items-center justify-between gap-3 rounded-lg bg-amber-50 px-3 py-2 text-left text-sm text-amber-900 hover:bg-amber-100 dark:bg-amber-500/10 dark:text-amber-200 dark:hover:bg-amber-500/20"
                  onClick={() => onOpen(alert.tab, alert.params)}
                >
                  <span>{alert.text}</span>
                  <ArrowRight size={15} className="shrink-0" aria-hidden="true" />
                </button>
              </li>
            ))}
          </ul>
        </Panel>
      )}

      <div className="grid gap-4 lg:grid-cols-5">
        <Panel icon={<Stethoscope size={18} />} title={t('Placement progress')} className="lg:col-span-2">
          <div className="flex flex-wrap items-center gap-6">
            <Donut ratio={ratio} label={t('Occupied')} empty={total === 0} />
            <dl className="min-w-40 flex-1 space-y-2 text-sm">
              <Legend swatch="bg-brand-600" label={t('Occupied')} value={total > 0 ? `${occupied} (${ratio}%)` : String(occupied)} />
              <Legend swatch="bg-emerald-500" label={t('Free')} value={total > 0 ? `${free} (${100 - ratio}%)` : String(free)} />
              <Legend swatch="bg-emerald-200 dark:bg-emerald-800" label={t('Bookable now')} value={String(bookable)} />
              <Legend swatch="bg-surface-200 dark:bg-surface-700" label={t('Total')} value={String(total)} />
            </dl>
          </div>
          {free !== bookable && (
            <p className="mt-3 text-xs text-surface-500">{t('A free place is bookable only when the convention, the head of department authorization and the regional cap are in order.')}</p>
          )}
        </Panel>

        <Panel icon={<MapPin size={18} />} title={t('By region')} className="lg:col-span-3">
          {!summary || summary.regions.length === 0 ? (
            <p className="py-6 text-center text-sm text-surface-500">{loading ? t('Loading…') : t('No region yet.')}</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[520px] text-sm">
                <thead className="bg-surface-50 text-left text-xs font-semibold text-surface-600 dark:bg-surface-800 dark:text-surface-300">
                  <tr>
                    <th scope="col" className="rounded-l-lg px-3 py-2">{t('Region')}</th>
                    <th scope="col" className="px-3 py-2 text-right">{t('Cap')}</th>
                    <th scope="col" className="px-3 py-2 text-right">{t('Opened')}</th>
                    <th scope="col" className="px-3 py-2">{t('Occupied')}</th>
                    <th scope="col" className="px-3 py-2 text-right">{t('Free')}</th>
                    <th scope="col" className="rounded-r-lg px-3 py-2 text-right">{t('Bookable')}</th>
                  </tr>
                </thead>
                <tbody>
                  {summary.regions.map((region) => (
                    <tr key={region.region} className="border-b border-surface-100 last:border-0 dark:border-surface-800">
                      <th scope="row" className="px-3 py-2 text-left font-medium">{region.region}</th>
                      <td className={`px-3 py-2 text-right tabular-nums ${region.status === 'within_cap' ? '' : 'font-semibold text-red-600 dark:text-red-400'}`}>
                        {region.authorized ?? t('Not set')}
                      </td>
                      <td className="px-3 py-2 text-right tabular-nums">{region.opened}</td>
                      <td className="px-3 py-2">
                        <span className="inline-block w-8 tabular-nums">{region.occupied}</span>
                        <OccupancyBar value={region.occupied} max={region.opened} className="w-20" />
                      </td>
                      <td className="px-3 py-2 text-right tabular-nums">{Math.max(0, region.opened - region.occupied)}</td>
                      <td className="px-3 py-2 text-right">
                        <span className={`inline-block min-w-7 rounded-full px-2 py-0.5 text-center text-xs font-semibold tabular-nums ${region.availableSeats > 0 ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-300' : 'bg-surface-100 text-surface-600 dark:bg-surface-800 dark:text-surface-300'}`}>
                          {region.availableSeats}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Panel>
      </div>

      <div className="grid gap-4 lg:grid-cols-5">
        <Panel icon={<Zap size={18} />} title={t('Quick actions')} className="lg:col-span-2">
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-2 xl:grid-cols-4">
            <QuickAction icon={<Plus size={22} />} label={t('Add hospital')} onClick={onAddHospital} />
            <QuickAction icon={<BedDouble size={22} />} label={t('Manage places')} onClick={() => onOpen('hospitals')} />
            <QuickAction icon={<Users size={22} />} label={t('Assign students')} onClick={onAssign} />
            <QuickAction icon={<CalendarCheck size={22} />} label={t('Follow-up')} onClick={() => onOpen('follow-up')} />
          </div>
        </Panel>

        <Panel icon={<GitBranch size={18} />} title={t('Workflow')} className="lg:col-span-3">
          <ol className="grid grid-cols-2 gap-x-3 gap-y-4 sm:grid-cols-3 xl:grid-cols-6">
            {([
              [t('Setup'), t('Hospitals, departments, documents')],
              [t('Open places'), t('Approvals, cap and free places')],
              [t('Placement'), t('Student pick or office assignment')],
              [t('Changes'), t('Return or cancel, before or after the start')],
              [t('Follow-up'), t('Track and update dates')],
              [t('Closing'), t('Complete or cancel: the place is freed')],
            ] as const).map(([title, text], index) => (
              <li key={title} className="text-center">
                <span className="mx-auto grid h-7 w-7 place-items-center rounded-full border border-brand-200 bg-brand-50 text-xs font-semibold text-brand-700 dark:border-brand-500/40 dark:bg-brand-500/10 dark:text-brand-300" aria-hidden="true">{index + 1}</span>
                <p className="mt-1.5 text-sm font-semibold">{title}</p>
                <p className="mt-0.5 text-xs text-surface-500">{text}</p>
              </li>
            ))}
          </ol>
        </Panel>
      </div>

      <Panel
        icon={<ClipboardList size={18} />}
        title={t('Recent placements')}
        action={recent.length > 0 && (
          <button type="button" className="inline-flex items-center gap-1 rounded-lg bg-brand-50 px-2.5 py-1 text-sm font-medium text-brand-700 hover:bg-brand-100 dark:bg-brand-500/10 dark:text-brand-300" onClick={() => onOpen('placements', { view: 'students' })}>
            {t('View all')} <ArrowRight size={14} aria-hidden="true" />
          </button>
        )}
      >
        {placements === null ? (
          <p className="py-6 text-center text-sm text-surface-500">{t('Loading…')}</p>
        ) : recent.length === 0 ? (
          <p className="py-6 text-center text-sm text-surface-500">{t('No placement yet.')}</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[640px] text-sm">
              <thead className="bg-surface-50 text-left text-xs font-semibold text-surface-600 dark:bg-surface-800 dark:text-surface-300">
                <tr>
                  <th scope="col" className="rounded-l-lg px-3 py-2">{t('Student')}</th>
                  <th scope="col" className="px-3 py-2">{t('Department / Hospital')}</th>
                  <th scope="col" className="px-3 py-2">{t('Period')}</th>
                  <th scope="col" className="px-3 py-2">{t('Status')}</th>
                  <th scope="col" className="rounded-r-lg px-3 py-2 text-right">{t('Actions')}</th>
                </tr>
              </thead>
              <tbody>
                {recent.map((placement) => {
                  const phase = placementPhase(placement, today);
                  return (
                    <tr key={placement.id} className="border-b border-surface-100 last:border-0 dark:border-surface-800">
                      <td className="px-3 py-2 font-medium">{placement.studentName ?? t('Student #{id}', { id: placement.studentId })}</td>
                      <td className="px-3 py-2">{placement.departmentName ?? '—'} – {placement.hospitalName ?? '—'}</td>
                      <td className="px-3 py-2">
                        <span className="inline-flex items-center gap-1.5"><CalendarDays size={14} className="text-surface-400" aria-hidden="true" />{placementPeriod(placement, formatDate) ?? t('Dates not set')}</span>
                      </td>
                      <td className="px-3 py-2"><PlacementPhasePill phase={phase} /></td>
                      <td className="px-3 py-2 text-right">
                        <button
                          type="button"
                          className="text-sm font-medium text-brand-600 hover:underline"
                          onClick={() => (placement.status === 'accepted' ? onOpen('follow-up') : onOpen('placements', { view: 'students', phase }))}
                        >
                          {phase === 'pending' ? t('Decide') : placement.status === 'accepted' ? t('Follow-up') : t('View')}
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Panel>
    </div>
  );
}

const KPI_TONES = {
  brand: 'bg-brand-50 text-brand-600 dark:bg-brand-500/10 dark:text-brand-300',
  violet: 'bg-violet-50 text-violet-600 dark:bg-violet-500/10 dark:text-violet-300',
  emerald: 'bg-emerald-50 text-emerald-600 dark:bg-emerald-500/10 dark:text-emerald-300',
  amber: 'bg-amber-50 text-amber-600 dark:bg-amber-500/10 dark:text-amber-300',
} as const;

export function Kpi({ icon, tone, value, label, badge, hint }: { icon: ReactNode; tone: keyof typeof KPI_TONES; value: string; label: string; badge?: string; hint?: string }) {
  return (
    <div className="flex items-center gap-3 rounded-xl border border-surface-200 bg-white p-3 dark:border-surface-800 dark:bg-surface-900">
      <span className={`grid h-11 w-11 shrink-0 place-items-center rounded-lg ${KPI_TONES[tone]}`} aria-hidden="true">{icon}</span>
      <div className="min-w-0 flex-1">
        <div className="flex items-start justify-between gap-2">
          <span className="text-2xl font-bold leading-tight tabular-nums">{value}</span>
          {badge && <span className="rounded-full bg-brand-50 px-2 py-0.5 text-xs font-semibold text-brand-700 dark:bg-brand-500/10 dark:text-brand-300">{badge}</span>}
        </div>
        <p className="text-sm text-surface-600 dark:text-surface-300">{label}</p>
        {hint && <p className="text-xs text-surface-500">{hint}</p>}
      </div>
    </div>
  );
}

function Legend({ swatch, label, value }: { swatch: string; label: string; value: string }) {
  return (
    <div className="flex items-center justify-between gap-4">
      <dt className="flex items-center gap-2"><span className={`h-3 w-3 rounded-sm ${swatch}`} aria-hidden="true" />{label}</dt>
      <dd className="tabular-nums">{value}</dd>
    </div>
  );
}

/** Two-segment ring drawn in SVG: no chart library for one ratio. */
function Donut({ ratio, label, empty }: { ratio: number; label: string; empty: boolean }) {
  const radius = 54;
  const length = 2 * Math.PI * radius;
  return (
    <div className="relative h-36 w-36 shrink-0" role="img" aria-label={`${ratio}% ${label}`}>
      <svg viewBox="0 0 140 140" className="h-full w-full -rotate-90" aria-hidden="true">
        <circle cx="70" cy="70" r={radius} fill="none" strokeWidth="20" className={empty ? 'stroke-surface-200 dark:stroke-surface-700' : 'stroke-emerald-500'} />
        {!empty && ratio > 0 && (
          <circle cx="70" cy="70" r={radius} fill="none" strokeWidth="20" className="stroke-brand-600" strokeDasharray={`${(ratio / 100) * length} ${length}`} />
        )}
      </svg>
      <div className="absolute inset-0 grid place-content-center text-center">
        <span className="text-2xl font-bold tabular-nums">{ratio}%</span>
        <span className="text-xs text-surface-500">{label}</span>
      </div>
    </div>
  );
}

function QuickAction({ icon, label, onClick }: { icon: ReactNode; label: string; onClick: () => void }) {
  return (
    <button
      type="button"
      className="flex flex-col items-center justify-center gap-2 rounded-lg bg-brand-50 px-2 py-4 text-center text-sm font-semibold text-brand-700 hover:bg-brand-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-500 dark:bg-brand-500/10 dark:text-brand-300 dark:hover:bg-brand-500/20"
      onClick={onClick}
    >
      <span aria-hidden="true">{icon}</span>
      {label}
    </button>
  );
}

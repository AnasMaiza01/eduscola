import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Bar, BarChart, CartesianGrid, Cell, Legend, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis,
} from 'recharts';
import {
  AlertTriangle, ArrowRight, BookOpenCheck, CalendarCheck, GraduationCap, Info, PieChart as PieIcon, TrendingUp, UserCheck, Users, Wallet,
} from 'lucide-react';
import {
  apiStatistics, StatisticsBySection, StatisticsError, StatisticsMetric, StatisticsQuality, StatisticsSection,
} from '../api';
import { useAcademicYear } from '../academic-year';
import { useI18n } from '../i18n';
import { useSubscription } from '../subscription';
import { STATISTICS_TEXT, statsText, StatisticsTextKey } from '../i18n/statistics';
import { StatsFormatters, useChartColors, useStatsFormatters, ChartColors } from '../utils/statsFormat';
import { PageTabs } from '../components/ui/Tabs';
import { StatCard, StatGrid } from '../components/ui/StatCard';
import { ErrorState, LoadingState } from '../components/ui/States';
import { ChartCard, ChartPlaceholder } from '../components/ui/ChartCard';
import { Pager, usePaged } from '../components/ui/Pager';
import { TD_CELL, TH_CELL, TH_ROW, TR_BODY } from '../components/ui/Table';

/**
 * Statistics — institution figures for the selected academic year (header
 * selector), Admin/Manager only.
 *
 * Every figure comes from /statistics/* (SQL aggregates in the plugins that own
 * the data). The page never computes a KPI itself: it formats, and it shows a
 * figure that could not be computed as "not available" with its reason and
 * sample size — never as 0. Tabs follow the user's feature keys (Évaluations
 * needs `grades`, Assiduité `attendance`, Finances `student-payments`); the
 * gateway enforces the same keys, the tabs only avoid showing a 403.
 *
 * Strings come from i18n/statistics.ts in both languages and the page is
 * `data-no-translate`, so the runtime machine translator never rewrites a
 * defined term. Responses are cached per (year, section) for the page's life,
 * so moving between tabs and the overview never refetches.
 */

type Tab = StatisticsSection;
type Text = (key: StatisticsTextKey, vars?: Record<string, string | number>) => string;

type Slot<S extends StatisticsSection> =
  | { state: 'loading' }
  | { state: 'ok'; data: StatisticsBySection[S] }
  | { state: 'error'; status: number };
type Cache = { [S in StatisticsSection]?: Slot<S> };

/** Per-year cache of section responses; a year switch drops it, a stale answer is ignored. */
function useStatistics(academicYearId: string | null) {
  const [cache, setCache] = useState<Cache>({});
  const generation = useRef(0);
  const inflight = useRef(new Set<StatisticsSection>());
  useEffect(() => {
    generation.current += 1;
    inflight.current = new Set();
    setCache({});
  }, [academicYearId]);
  const load = useCallback((section: StatisticsSection, force = false) => {
    if (inflight.current.has(section) && !force) return;
    inflight.current.add(section);
    const gen = generation.current;
    setCache((c) => ({ ...c, [section]: { state: 'loading' } }));
    apiStatistics(section, academicYearId)
      .then((data) => { if (gen === generation.current) setCache((c) => ({ ...c, [section]: { state: 'ok', data } })); })
      .catch((e: unknown) => {
        if (gen !== generation.current) return;
        inflight.current.delete(section);
        setCache((c) => ({ ...c, [section]: { state: 'error', status: e instanceof StatisticsError ? e.status : 0 } }));
      });
  }, [academicYearId]);
  return { cache, load };
}

export function StatisticsPage() {
  const { lang } = useI18n();
  const s: Text = useCallback((key, vars) => statsText(lang, key, vars), [lang]);
  const fmt = useStatsFormatters(lang);
  const colors = useChartColors();
  const { academicYearId, selected } = useAcademicYear();
  const { hasFeature } = useSubscription();
  const can = {
    grades: hasFeature('grades'),
    attendance: hasFeature('attendance'),
    finance: hasFeature('student-payments'),
  };
  const tabs = useMemo(() => ([
    { key: 'overview' as const, label: s('tabOverview'), icon: <TrendingUp size={16} /> },
    { key: 'enrollment' as const, label: s('tabEnrollment'), icon: <Users size={16} /> },
    { key: 'teachers' as const, label: s('tabTeachers'), icon: <GraduationCap size={16} /> },
    ...(can.grades ? [{ key: 'grades' as const, label: s('tabGrades'), icon: <BookOpenCheck size={16} /> }] : []),
    ...(can.attendance ? [{ key: 'attendance' as const, label: s('tabAttendance'), icon: <CalendarCheck size={16} /> }] : []),
    ...(can.finance ? [{ key: 'finance' as const, label: s('tabFinance'), icon: <Wallet size={16} /> }] : []),
  ]), [s, can.grades, can.attendance, can.finance]);
  const [tab, setTab] = useState<Tab>('overview');
  const active = tabs.some((t) => t.key === tab) ? tab : 'overview';

  const { cache, load } = useStatistics(academicYearId ?? null);
  // The overview's money and attendance cards read those sections' own routes,
  // and only when the user holds their keys — never a figure they may not see.
  const needed = useMemo<StatisticsSection[]>(() => (active === 'overview'
    ? ['overview', ...(can.finance ? ['finance' as const] : []), ...(can.attendance ? ['attendance' as const] : [])]
    : [active]), [active, can.finance, can.attendance]);
  useEffect(() => {
    for (const sec of needed) if (!cache[sec]) load(sec);
  }, [needed, cache, load]);

  const yearName = selected?.name ?? null;
  const ctx: SectionProps = { s, fmt, colors, lang, go: setTab };
  return (
    <div className="mx-auto max-w-6xl space-y-6" data-no-translate>
      <div>
        <h1 className="text-2xl font-bold tracking-tight">{s('title')}</h1>
        <p className="mt-1 text-surface-500">{yearName ? s('subtitle', { year: yearName }) : s('subtitleNoYear')}</p>
      </div>
      <PageTabs label={s('tabsLabel')} value={active} onChange={setTab} tabs={tabs}>
        {active === 'overview' && (
          <Section<'overview'> slot={cache.overview} s={s} onRetry={() => load('overview', true)}>
            {(d) => <Overview {...ctx} data={d} finance={cache.finance} attendance={cache.attendance} canFinance={can.finance} canAttendance={can.attendance} />}
          </Section>
        )}
        {active === 'enrollment' && (
          <Section<'enrollment'> slot={cache.enrollment} s={s} onRetry={() => load('enrollment', true)}>{(d) => <Enrollment {...ctx} data={d} />}</Section>
        )}
        {active === 'teachers' && (
          <Section<'teachers'> slot={cache.teachers} s={s} onRetry={() => load('teachers', true)}>{(d) => <Teachers {...ctx} data={d} />}</Section>
        )}
        {active === 'grades' && (
          <Section<'grades'> slot={cache.grades} s={s} onRetry={() => load('grades', true)}>{(d) => <Grades {...ctx} data={d} />}</Section>
        )}
        {active === 'attendance' && (
          <Section<'attendance'> slot={cache.attendance} s={s} onRetry={() => load('attendance', true)}>{(d) => <Attendance {...ctx} data={d} />}</Section>
        )}
        {active === 'finance' && (
          <Section<'finance'> slot={cache.finance} s={s} onRetry={() => load('finance', true)}>{(d) => <Finance {...ctx} data={d} />}</Section>
        )}
      </PageTabs>
    </div>
  );
}

interface SectionProps {
  s: Text;
  fmt: StatsFormatters;
  colors: ChartColors;
  lang: string;
  go: (tab: Tab) => void;
}

/** Loading / error / content for one section's response. */
function Section<S extends StatisticsSection>({ slot, s, onRetry, children }: {
  slot: Slot<S> | undefined; s: Text; onRetry: () => void; children: (data: StatisticsBySection[S]) => React.ReactNode;
}) {
  if (!slot || slot.state === 'loading') return <LoadingState label={s('loading')} className="card" />;
  if (slot.state === 'error') {
    return (
      <ErrorState
        className="card"
        title={s('errorTitle')}
        description={slot.status === 403 ? s('errorForbidden') : undefined}
        action={slot.status === 403 ? undefined : <button type="button" className="btn-secondary" onClick={onRetry}>{s('retry')}</button>}
      />
    );
  }
  return <div className="space-y-4">{children(slot.data)}</div>;
}

/* ------------------------------------------------------------- helpers */

/** Why a metric has no value, in words, with its sample size where it matters. */
function reasonText(m: StatisticsMetric, s: Text): string {
  const reason = m.reason ?? 'no_data';
  return s(`reason_${reason}` as StatisticsTextKey, { n: m.n });
}

/** A metric as a StatCard value: the formatted figure, or "not available". */
function metricValue(m: StatisticsMetric, format: (v: number) => string, s: Text): string {
  return m.value === null ? s('notAvailable') : format(m.value);
}

function DetailsLink({ to, s }: { to: string; s: Text }) {
  return (
    <Link to={to} className="inline-flex items-center gap-1 text-xs font-medium text-brand-700 hover:underline dark:text-brand-300">
      {s('openRecords')} <ArrowRight size={12} aria-hidden="true" />
    </Link>
  );
}

/** A note under a card or chart: the definition, or why the figure is missing. */
function Note({ children, tone = 'info' }: { children: React.ReactNode; tone?: 'info' | 'warning' }) {
  const Icon = tone === 'warning' ? AlertTriangle : Info;
  return (
    <p className={`flex items-start gap-2 rounded-lg px-3 py-2 text-xs ${tone === 'warning'
      ? 'bg-amber-50 text-amber-800 dark:bg-amber-500/10 dark:text-amber-200'
      : 'bg-surface-50 text-surface-600 dark:bg-surface-800/60 dark:text-surface-300'}`}>
      <Icon size={14} className="mt-0.5 shrink-0" aria-hidden="true" />
      <span>{children}</span>
    </p>
  );
}

/** Demo-data and unreachable-source notices, shown once per section. */
function QualityNotes({ quality, s }: { quality: StatisticsQuality; s: Text }) {
  const d = quality.demoExcluded;
  const demo = d.programs + d.groups + d.courses + d.students > 0;
  return (
    <>
      {quality.unavailableSources.length > 0 && <Note tone="warning">{s('sourcesUnavailable', { sources: quality.unavailableSources.join(', ') })}</Note>}
      {demo && <Note>{s('demoExcluded')}</Note>}
    </>
  );
}

/** Tooltip box styled from the live theme. */
function tooltipStyle(colors: ChartColors) {
  return { contentStyle: { background: colors.tooltipBg, border: `1px solid ${colors.tooltipBorder}`, borderRadius: 8, fontSize: 12 }, cursor: { fill: colors.grid } };
}

/** Horizontal bars with labels — rankings (programmes, nationalities). */
function RankBars({ items, colors, fmt, total }: { items: Array<{ label: string; count: number }>; colors: ChartColors; fmt: StatsFormatters; total: number }) {
  const max = Math.max(1, ...items.map((i) => i.count));
  return (
    <ul className="space-y-2">
      {items.map((i) => (
        <li key={i.label} className="text-sm">
          <div className="mb-0.5 flex items-baseline justify-between gap-3">
            <span className="min-w-0 truncate text-surface-700 dark:text-surface-300" title={i.label}>{i.label}</span>
            <span className="shrink-0 tabular-nums text-surface-500">{fmt.int(i.count)}{total > 0 ? ` · ${fmt.percent(i.count / total)}` : ''}</span>
          </div>
          <div className="h-2 rounded-full bg-surface-100 dark:bg-surface-800">
            <div className="h-2 rounded-full" style={{ width: `${(i.count / max) * 100}%`, background: colors.primary }} />
          </div>
        </li>
      ))}
    </ul>
  );
}

/* ------------------------------------------------------------- overview */

function Overview({ s, fmt, go, data, finance, attendance, canFinance, canAttendance }: SectionProps & {
  data: StatisticsBySection['overview'];
  finance: Slot<'finance'> | undefined;
  attendance: Slot<'attendance'> | undefined;
  canFinance: boolean;
  canAttendance: boolean;
}) {
  const year = data.period.academicYearName ?? '—';
  const fin = finance?.state === 'ok' ? finance.data : null;
  const att = attendance?.state === 'ok' ? attendance.data : null;
  const change = data.change;
  return (
    <>
      <StatGrid className="lg:grid-cols-3">
        <StatCard
          label={s('kpiEnrolled')} icon={<Users size={20} />} tone="brand" onClick={() => go('enrollment')}
          value={metricValue(data.enrolled, fmt.int, s)}
          hint={data.enrolled.value === null ? reasonText(data.enrolled, s) : s('kpiEnrolledHint', { year })}
        />
        <StatCard
          label={s('kpiChange')} icon={<TrendingUp size={20} />} onClick={() => go('enrollment')}
          tone={change.value === null ? 'neutral' : change.value >= 0 ? 'success' : 'warning'}
          value={metricValue(change, fmt.signedPercent, s)}
          hint={change.value === null ? reasonText(change, s) : s('kpiChangeHint', { prev: fmt.int(change.n), year: data.period.previousAcademicYearName ?? '' })}
        />
        <StatCard
          label={s('kpiTeachers')} icon={<GraduationCap size={20} />} tone="info" onClick={() => go('teachers')}
          value={metricValue(data.teachers, fmt.int, s)}
          hint={data.teachers.value === null ? reasonText(data.teachers, s) : year}
        />
        <StatCard
          label={s('kpiGroupsWithout')} icon={<UserCheck size={20} />} onClick={() => go('teachers')}
          tone={data.groupsWithoutAssignment.value ? 'warning' : 'neutral'}
          value={metricValue(data.groupsWithoutAssignment, fmt.int, s)}
          hint={data.groupsWithoutAssignment.value === null ? reasonText(data.groupsWithoutAssignment, s) : s('kpiGroupsWithoutHint', { n: fmt.int(data.groupsWithoutAssignment.n) })}
        />
        {canFinance && (
          <StatCard
            label={s('kpiCollection')} icon={<Wallet size={20} />} tone="success" onClick={() => go('finance')}
            loading={!finance || finance.state === 'loading'}
            value={fin ? metricValue(fin.collectionRate, (v) => fmt.percent(v, 1), s) : s('notAvailable')}
            hint={fin ? (fin.collectionRate.value === null ? reasonText(fin.collectionRate, s) : s('kpiCollectionHint', { collected: fmt.moneyCompact(fin.collected), billed: fmt.moneyCompact(fin.billed) })) : finance?.state === 'error' ? s('errorTitle') : undefined}
          />
        )}
        {canAttendance && (
          <StatCard
            label={s('kpiAttendance')} icon={<CalendarCheck size={20} />} tone="info" onClick={() => go('attendance')}
            loading={!attendance || attendance.state === 'loading'}
            value={att ? metricValue(att.rate, (v) => fmt.percent(v, 1), s) : s('notAvailable')}
            hint={att ? (att.rate.value === null ? reasonText(att.rate, s) : s('kpiAttendanceHint', { n: fmt.int(att.rate.n) })) : attendance?.state === 'error' ? s('errorTitle') : undefined}
          />
        )}
      </StatGrid>
      <QualityNotes quality={data.quality} s={s} />
    </>
  );
}

/* ------------------------------------------------------------ enrolment */

function Enrollment({ s, fmt, colors, data }: SectionProps & { data: StatisticsBySection['enrollment'] }) {
  const { hasFeature } = useSubscription();
  const year = data.period.academicYearName ?? '—';
  const prevYear = data.period.previousAcademicYearName ?? '—';
  const total = data.enrolled.value ?? 0;
  const [allPrograms, setAllPrograms] = useState(false);
  const programs = data.byProgram.map((p) => ({ label: p.name ?? s('unnamed'), count: p.count }));
  const groupRows = useMemo(() => data.byGroup.map((g) => ({ label: g.name ?? s('unnamed'), count: g.count })), [data.byGroup, s]);
  const paged = usePaged(groupRows, 15);
  const genderColors: Record<string, string> = { female: colors.palette[0], male: colors.palette[1], other: colors.palette[2], unspecified: colors.neutral };
  const gender = data.gender.map((g) => ({ key: g.key, name: s(`gender_${g.key}` as StatisticsTextKey), value: g.count }));
  const nationality = data.nationality.map((n) => ({
    label: n.key === '__other' ? s('nationality_other', { n: 3 }) : n.key === '__unspecified' ? s('nationality_unspecified') : n.key,
    count: n.count,
  }));
  return (
    <>
      <StatGrid>
        <StatCard label={s('kpiEnrolled')} icon={<Users size={20} />} tone="brand" value={metricValue(data.enrolled, fmt.int, s)}
          hint={data.enrolled.value === null ? reasonText(data.enrolled, s) : s('enrollmentRows', { n: fmt.int(data.enrollmentRows), people: fmt.int(total) })} />
        <StatCard label={s('previousEnrolled', { year: prevYear })} value={metricValue(data.previousEnrolled, fmt.int, s)}
          hint={data.previousEnrolled.value === null ? reasonText(data.previousEnrolled, s) : undefined} />
        <StatCard label={s('kpiChange')} icon={<TrendingUp size={20} />} value={metricValue(data.change, fmt.signedPercent, s)}
          tone={data.change.value === null ? 'neutral' : data.change.value >= 0 ? 'success' : 'warning'}
          hint={data.change.value === null ? reasonText(data.change, s) : `${prevYear} → ${year}`} />
        <StatCard label={s('reEnrollment')} icon={<UserCheck size={20} />} value={metricValue(data.reEnrollment, (v) => fmt.percent(v, 1), s)}
          hint={data.reEnrollment.value === null ? reasonText(data.reEnrollment, s) : s('basedOn', { n: fmt.int(data.reEnrollment.n) })} />
      </StatGrid>
      <Note>{s('enrollmentDef')}</Note>
      {data.period.previousAcademicYearId && <Note>{s('reEnrollmentDef', { prev: prevYear, year })}</Note>}

      <div className="grid gap-4 lg:grid-cols-2">
        <ChartCard icon={<Users size={16} />} title={s('byProgram')}
          action={hasFeature('students') ? <DetailsLink to="/dashboard/scolarite?tab=students" s={s} /> : undefined}>
          {programs.length === 0 ? <ChartPlaceholder loading={false} emptyText={s('noData')} /> : (
            <>
              <RankBars items={allPrograms ? programs : programs.slice(0, 8)} colors={colors} fmt={fmt} total={total} />
              {programs.length > 8 && (
                <button type="button" className="mt-3 text-xs font-medium text-brand-700 hover:underline dark:text-brand-300" onClick={() => setAllPrograms((v) => !v)}>
                  {allPrograms ? s('showLess') : s('showAll', { n: programs.length })}
                </button>
              )}
            </>
          )}
        </ChartCard>
        <ChartCard icon={<PieIcon size={16} />} title={s('gender')}>
          {gender.length === 0 ? <ChartPlaceholder loading={false} emptyText={s('noData')} /> : (
            <ResponsiveContainer width="100%" height={240}>
              <PieChart>
                <Pie data={gender} dataKey="value" nameKey="name" innerRadius={55} outerRadius={85} paddingAngle={2} stroke="none">
                  {gender.map((g) => <Cell key={g.key} fill={genderColors[g.key]} />)}
                </Pie>
                <Tooltip {...tooltipStyle(colors)} formatter={(v: number) => [`${fmt.int(v)} · ${fmt.percent(v / Math.max(total, 1))}`, '']} />
                <Legend formatter={(value: string) => <span className="text-xs text-surface-600 dark:text-surface-300">{value}</span>} />
              </PieChart>
            </ResponsiveContainer>
          )}
        </ChartCard>
        <ChartCard icon={<Users size={16} />} title={s('nationality')}>
          {nationality.length === 0 ? <ChartPlaceholder loading={false} emptyText={s('noData')} /> : <RankBars items={nationality.slice(0, 10)} colors={colors} fmt={fmt} total={total} />}
        </ChartCard>
        <div className="card p-0 overflow-hidden">
          <p className="px-4 pt-4 text-sm font-medium text-surface-700 dark:text-surface-300">{s('byGroup')}</p>
          {groupRows.length === 0 ? <ChartPlaceholder loading={false} emptyText={s('noData')} /> : (
            <>
              <table className="mt-2 w-full text-sm">
                <thead><tr className={TH_ROW}><th className={TH_CELL}>{s('group')}</th><th className={`${TH_CELL} text-right`}>{s('students')}</th></tr></thead>
                <tbody>
                  {paged.rows.map((g) => (
                    <tr key={g.label} className={TR_BODY}><td className={TD_CELL}>{g.label}</td><td className={`${TD_CELL} text-right tabular-nums`}>{fmt.int(g.count)}</td></tr>
                  ))}
                </tbody>
              </table>
              <Pager paged={paged} />
            </>
          )}
        </div>
      </div>
      <QualityNotes quality={data.quality} s={s} />
    </>
  );
}

/* ------------------------------------------------------------- teachers */

function Teachers({ s, fmt, colors, data }: SectionProps & { data: StatisticsBySection['teachers'] }) {
  const { hasFeature } = useSubscription();
  const prevYear = data.period.previousAcademicYearName ?? '—';
  const a = data.assignments;
  const buckets = a.perTeacher.map((b) => ({ name: s('perTeacherBucket', { bucket: b.bucket }), value: b.teachers }));
  const link = hasFeature('courses') ? <DetailsLink to="/dashboard/pedagogiques?tab=affectation" s={s} /> : undefined;
  return (
    <>
      <StatGrid>
        <StatCard label={s('kpiTeachers')} icon={<GraduationCap size={20} />} tone="brand" value={metricValue(data.teachers, fmt.int, s)}
          hint={data.teachers.value === null ? reasonText(data.teachers, s) : data.period.academicYearName ?? undefined} />
        <StatCard label={s('teachersPrev', { year: prevYear })} value={metricValue(data.previousTeachers, fmt.int, s)}
          hint={data.previousTeachers.value === null ? reasonText(data.previousTeachers, s) : undefined} />
        <StatCard label={s('kpiGroupsWithout')} icon={<UserCheck size={20} />} tone={a.groupsWithoutAssignment.value ? 'warning' : 'neutral'}
          value={metricValue(a.groupsWithoutAssignment, fmt.int, s)}
          hint={a.groupsWithoutAssignment.value === null ? reasonText(a.groupsWithoutAssignment, s) : s('kpiGroupsWithoutHint', { n: fmt.int(a.groupsWithoutAssignment.n) })} />
        <StatCard label={s('unassignedPairs')} value={metricValue(data.unassignedPairs, fmt.int, s)} hint={s('notAvailable')} />
      </StatGrid>
      <Note>{s('teachersDef')}</Note>
      <Note>{reasonText(data.unassignedPairs, s)}</Note>
      <ChartCard icon={<UserCheck size={16} />} title={s('perTeacher')} action={link}
        subtitle={`${s('assignmentsPairs', { n: fmt.int(a.pairs) })} · ${s('teachersAssigned', { n: fmt.int(a.teachersAssigned) })}`}>
        {a.pairs === 0 ? <ChartPlaceholder loading={false} emptyText={s('noData')} /> : (
          <ResponsiveContainer width="100%" height={240}>
            <BarChart data={buckets} margin={{ top: 8, right: 8, left: -8, bottom: 0 }}>
              <CartesianGrid vertical={false} stroke={colors.grid} />
              <XAxis dataKey="name" tick={{ fontSize: 12, fill: colors.axis }} axisLine={false} tickLine={false} />
              <YAxis allowDecimals={false} tick={{ fontSize: 12, fill: colors.axis }} axisLine={false} tickLine={false} tickFormatter={(v: number) => fmt.int(v)} />
              <Tooltip {...tooltipStyle(colors)} formatter={(v: number) => [fmt.int(v), s('teachersCount')]} />
              <Bar dataKey="value" fill={colors.primary} radius={[4, 4, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        )}
      </ChartCard>
      <QualityNotes quality={data.quality} s={s} />
    </>
  );
}

/* --------------------------------------------------------------- grades */

function Grades({ s, fmt, colors, data }: SectionProps & { data: StatisticsBySection['grades'] }) {
  const { hasFeature } = useSubscription();
  const bins = data.ccNotes.bins.map((b) => ({ name: `${fmt.int(b.from)}–${fmt.int(b.to)}`, value: b.count }));
  const showBins = data.ccNotes.status === 'ok';
  return (
    <>
      <StatGrid className="lg:grid-cols-3">
        <StatCard label={s('pairCoverage')} icon={<BookOpenCheck size={20} />} tone="brand" value={metricValue(data.pairCoverage, (v) => fmt.percent(v, 1), s)}
          hint={data.pairCoverage.value === null ? reasonText(data.pairCoverage, s) : s('basedOn', { n: fmt.int(data.pairCoverage.n) })} />
        <StatCard label={s('studentCoverage')} icon={<Users size={20} />} value={metricValue(data.studentCoverage, (v) => fmt.percent(v, 1), s)}
          hint={data.studentCoverage.value === null ? reasonText(data.studentCoverage, s) : s('basedOn', { n: fmt.int(data.studentCoverage.n) })} />
        <StatCard label={s('ccMean')} value={metricValue(data.ccNotes.mean, (v) => `${fmt.decimal(v)} / 20`, s)}
          hint={data.ccNotes.mean.value === null ? reasonText(data.ccNotes.mean, s) : s('basedOn', { n: fmt.int(data.ccNotes.n) })} />
      </StatGrid>
      <Note>{s('pairCoverageDef')} {s('studentCoverageDef')}</Note>
      <ChartCard icon={<BookOpenCheck size={16} />} title={s('ccDistribution')} subtitle={s('sampleSize', { n: fmt.int(data.ccNotes.n) })}
        action={hasFeature('grades') ? <DetailsLink to="/dashboard/evaluations" s={s} /> : undefined}>
        {!showBins ? <ChartPlaceholder loading={false} emptyText={reasonText({ value: null, n: data.ccNotes.n, status: data.ccNotes.status, reason: data.ccNotes.reason }, s)} /> : (
          <ResponsiveContainer width="100%" height={240}>
            <BarChart data={bins} margin={{ top: 8, right: 8, left: -8, bottom: 0 }}>
              <CartesianGrid vertical={false} stroke={colors.grid} />
              <XAxis dataKey="name" tick={{ fontSize: 12, fill: colors.axis }} axisLine={false} tickLine={false} />
              <YAxis allowDecimals={false} tick={{ fontSize: 12, fill: colors.axis }} axisLine={false} tickLine={false} tickFormatter={(v: number) => fmt.int(v)} />
              <Tooltip {...tooltipStyle(colors)} formatter={(v: number) => [fmt.int(v), s('ccNotes')]} />
              <Bar dataKey="value" fill={colors.primary} radius={[4, 4, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        )}
      </ChartCard>
      <Note>{s('ccDistributionDef')}</Note>
      <div className="card space-y-2">
        <p className="text-sm font-medium text-surface-700 dark:text-surface-300">{s('finalResults')}</p>
        <Note tone="warning">{reasonText(data.finalResults, s)}</Note>
        <p className="text-xs text-surface-500">{s('examMarks', { n: fmt.int(data.examMarks) })}</p>
      </div>
      <QualityNotes quality={data.quality} s={s} />
    </>
  );
}

/* ----------------------------------------------------------- attendance */

function Attendance({ s, fmt, colors, data }: SectionProps & { data: StatisticsBySection['attendance'] }) {
  const { hasFeature } = useSubscription();
  const months = data.byMonth.map((m) => ({ name: fmt.month(m.month), present: m.present, absent: m.absent }));
  const records = data.present + data.absent;
  return (
    <>
      <StatGrid className="lg:grid-cols-3">
        <StatCard label={s('kpiAttendance')} icon={<CalendarCheck size={20} />} tone="brand" value={metricValue(data.rate, (v) => fmt.percent(v, 1), s)}
          hint={data.rate.value === null ? reasonText(data.rate, s) : s('kpiAttendanceHint', { n: fmt.int(data.rate.n) })} />
        <StatCard label={s('present')} value={fmt.int(data.present)} />
        <StatCard label={s('absent')} value={fmt.int(data.absent)} hint={s('attendanceCounts', {
          present: fmt.int(data.present), absent: fmt.int(data.absent), justified: fmt.int(data.justified), sessions: fmt.int(data.sessions),
        })} />
      </StatGrid>
      <Note>{s('attendanceDef')}</Note>
      {records > 0 && records < 500 && <Note tone="warning">{s('smallSampleNote')} {s('sampleSize', { n: fmt.int(records) })}</Note>}
      <div className="grid gap-4 lg:grid-cols-2">
        <ChartCard icon={<CalendarCheck size={16} />} title={s('attendanceByMonth')}
          action={hasFeature('attendance') ? <DetailsLink to="/dashboard/attendance" s={s} /> : undefined}>
          {months.length === 0 ? <ChartPlaceholder loading={false} emptyText={s('noData')} /> : (
            <ResponsiveContainer width="100%" height={240}>
              <BarChart data={months} margin={{ top: 8, right: 8, left: -8, bottom: 0 }}>
                <CartesianGrid vertical={false} stroke={colors.grid} />
                <XAxis dataKey="name" tick={{ fontSize: 12, fill: colors.axis }} axisLine={false} tickLine={false} />
                <YAxis allowDecimals={false} tick={{ fontSize: 12, fill: colors.axis }} axisLine={false} tickLine={false} tickFormatter={(v: number) => fmt.int(v)} />
                <Tooltip {...tooltipStyle(colors)} formatter={(v: number, key: string) => [fmt.int(v), key === 'present' ? s('present') : s('absent')]} />
                <Legend formatter={(value: string) => <span className="text-xs text-surface-600 dark:text-surface-300">{value === 'present' ? s('present') : s('absent')}</span>} />
                <Bar dataKey="present" stackId="a" fill={colors.positive} />
                <Bar dataKey="absent" stackId="a" fill={colors.negative} radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          )}
        </ChartCard>
        <div className="card p-0 overflow-hidden">
          <p className="px-4 pt-4 text-sm font-medium text-surface-700 dark:text-surface-300">{s('attendanceByGroup')}</p>
          {data.byGroup.length === 0 ? <ChartPlaceholder loading={false} emptyText={s('noData')} /> : (
            <table className="mt-2 w-full text-sm">
              <thead><tr className={TH_ROW}>
                <th className={TH_CELL}>{s('group')}</th><th className={`${TH_CELL} text-right`}>{s('records')}</th><th className={`${TH_CELL} text-right`}>{s('rate')}</th>
              </tr></thead>
              <tbody>
                {data.byGroup.map((g) => (
                  <tr key={g.id} className={TR_BODY}>
                    <td className={TD_CELL}>{g.name ?? s('unnamed')}</td>
                    <td className={`${TD_CELL} text-right tabular-nums`}>{fmt.int(g.present + g.absent)}</td>
                    <td className={`${TD_CELL} text-right tabular-nums`} title={g.rate.value === null ? reasonText(g.rate, s) : undefined}>
                      {g.rate.value === null ? <span className="text-surface-400">{s('notAvailable')}</span> : fmt.percent(g.rate.value, 1)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>
      <QualityNotes quality={data.quality} s={s} />
    </>
  );
}

/* -------------------------------------------------------------- finance */

function Finance({ s, fmt, colors, data }: SectionProps & { data: StatisticsBySection['finance'] }) {
  const months = data.byMonth.map((m) => ({ name: fmt.month(m.month), billed: m.billed, collected: m.collected }));
  // A fee type the catalogue does not know (added server-side later) shows its raw key, not a blank.
  const feeLabel = (k: string) => (`fee_${k}` in STATISTICS_TEXT ? s(`fee_${k}` as StatisticsTextKey) : k);
  return (
    <>
      <StatGrid className="lg:grid-cols-3">
        <StatCard label={s('billed')} icon={<Wallet size={20} />} value={fmt.money(data.billed)} hint={s('charges', { n: fmt.int(data.charges) })} />
        <StatCard label={s('collected')} tone="success" value={fmt.money(data.collected)} />
        <StatCard label={s('outstanding')} tone="warning" value={fmt.money(data.outstanding)} />
        <StatCard label={s('kpiCollection')} tone="brand" value={metricValue(data.collectionRate, (v) => fmt.percent(v, 1), s)}
          hint={data.collectionRate.value === null ? reasonText(data.collectionRate, s) : s('basedOn', { n: s('charges', { n: fmt.int(data.collectionRate.n) }) })} />
        <StatCard label={s('overdue')} tone={data.overdue.amount > 0 ? 'danger' : 'neutral'} value={fmt.money(data.overdue.amount)} hint={s('overdueHint', { n: fmt.int(data.overdue.count) })} />
        <StatCard label={s('refunded')} value={fmt.money(data.refunded)} />
      </StatGrid>
      <Note>{s('financeDef')}</Note>
      {data.partialWithoutReceipts > 0 && <Note tone="warning">{s('partialWithoutReceipts', { n: fmt.int(data.partialWithoutReceipts) })}</Note>}
      <div className="grid gap-4 lg:grid-cols-2">
        <ChartCard icon={<Wallet size={16} />} title={s('byMonth')} action={<DetailsLink to="/dashboard/finances?tab=payments" s={s} />}>
          {months.length === 0 ? <ChartPlaceholder loading={false} emptyText={s('noData')} /> : (
            <ResponsiveContainer width="100%" height={260}>
              <BarChart data={months} margin={{ top: 8, right: 8, left: 8, bottom: 0 }}>
                <CartesianGrid vertical={false} stroke={colors.grid} />
                <XAxis dataKey="name" tick={{ fontSize: 12, fill: colors.axis }} axisLine={false} tickLine={false} />
                <YAxis tick={{ fontSize: 12, fill: colors.axis }} axisLine={false} tickLine={false} tickFormatter={(v: number) => fmt.int(v)} />
                <Tooltip {...tooltipStyle(colors)} formatter={(v: number, key: string) => [fmt.money(v), key === 'billed' ? s('billed') : s('collected')]} />
                <Legend formatter={(value: string) => <span className="text-xs text-surface-600 dark:text-surface-300">{value === 'billed' ? s('billed') : s('collected')}</span>} />
                <Bar dataKey="billed" fill={colors.primarySoft} radius={[4, 4, 0, 0]} />
                <Bar dataKey="collected" fill={colors.primary} radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          )}
        </ChartCard>
        <div className="card p-0 overflow-hidden">
          <p className="px-4 pt-4 text-sm font-medium text-surface-700 dark:text-surface-300">{s('byFeeType')}</p>
          {data.byFeeType.length === 0 ? <ChartPlaceholder loading={false} emptyText={s('noData')} /> : (
            <div className="overflow-x-auto">
              <table className="mt-2 w-full text-sm">
                <thead><tr className={TH_ROW}>
                  <th className={TH_CELL}>{s('feeType')}</th>
                  <th className={`${TH_CELL} text-right`}>{s('billed')}</th>
                  <th className={`${TH_CELL} text-right`}>{s('collected')}</th>
                  <th className={`${TH_CELL} text-right`}>{s('outstanding')}</th>
                </tr></thead>
                <tbody>
                  {data.byFeeType.map((f) => (
                    <tr key={f.feeType} className={TR_BODY}>
                      <td className={TD_CELL}>{feeLabel(f.feeType)}</td>
                      <td className={`${TD_CELL} text-right tabular-nums`}>{fmt.money(f.billed)}</td>
                      <td className={`${TD_CELL} text-right tabular-nums`}>{fmt.money(f.collected)}</td>
                      <td className={`${TD_CELL} text-right tabular-nums`}>{fmt.money(f.outstanding)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
      <QualityNotes quality={data.quality} s={s} />
    </>
  );
}

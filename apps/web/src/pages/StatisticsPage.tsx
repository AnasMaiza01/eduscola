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
import { msg, useI18n, type I18n, type TranslationKey } from '../i18n';
import { useSubscription } from '../subscription';
import { StatsFormatters, useChartColors, useStatsFormatters, ChartColors } from '../utils/statsFormat';
import { nationalityLabel } from '../utils/nationalities';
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
 * Strings come from the `statistics` catalogue (i18n/locales/fr/statistics.ts),
 * whose definitions are validated wording. Responses are cached per (year,
 * section) for the page's life, so moving between tabs and the overview never
 * refetches.
 */

type Tab = StatisticsSection;
type Text = I18n['t'];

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
  const { lang, t } = useI18n();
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
    { key: 'overview' as const, label: t('Overview'), icon: <TrendingUp size={16} /> },
    { key: 'enrollment' as const, label: t('Enrolment'), icon: <Users size={16} /> },
    { key: 'teachers' as const, label: t('Teachers'), icon: <GraduationCap size={16} /> },
    ...(can.grades ? [{ key: 'grades' as const, label: t('Assessments'), icon: <BookOpenCheck size={16} /> }] : []),
    ...(can.attendance ? [{ key: 'attendance' as const, label: t('Attendance'), icon: <CalendarCheck size={16} /> }] : []),
    ...(can.finance ? [{ key: 'finance' as const, label: t('stats::Finance'), icon: <Wallet size={16} /> }] : []),
  ]), [t, can.grades, can.attendance, can.finance]);
  const [tab, setTab] = useState<Tab>('overview');
  const active = tabs.some((tb) => tb.key === tab) ? tab : 'overview';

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
  const ctx: SectionProps = { t, fmt, colors, lang, go: setTab };
  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">{t('Statistics')}</h1>
        <p className="mt-1 text-surface-500">{yearName ? t('Institution figures for {year}, computed from the records in EduScola.', { year: yearName }) : t('Institution figures, computed from the records in EduScola.')}</p>
      </div>
      <PageTabs label={t('Statistics sections')} value={active} onChange={setTab} tabs={tabs}>
        {active === 'overview' && (
          <Section<'overview'> slot={cache.overview} t={t} onRetry={() => load('overview', true)}>
            {(d) => <Overview {...ctx} data={d} finance={cache.finance} attendance={cache.attendance} canFinance={can.finance} canAttendance={can.attendance} />}
          </Section>
        )}
        {active === 'enrollment' && (
          <Section<'enrollment'> slot={cache.enrollment} t={t} onRetry={() => load('enrollment', true)}>{(d) => <Enrollment {...ctx} data={d} />}</Section>
        )}
        {active === 'teachers' && (
          <Section<'teachers'> slot={cache.teachers} t={t} onRetry={() => load('teachers', true)}>{(d) => <Teachers {...ctx} data={d} />}</Section>
        )}
        {active === 'grades' && (
          <Section<'grades'> slot={cache.grades} t={t} onRetry={() => load('grades', true)}>{(d) => <Grades {...ctx} data={d} />}</Section>
        )}
        {active === 'attendance' && (
          <Section<'attendance'> slot={cache.attendance} t={t} onRetry={() => load('attendance', true)}>{(d) => <Attendance {...ctx} data={d} />}</Section>
        )}
        {active === 'finance' && (
          <Section<'finance'> slot={cache.finance} t={t} onRetry={() => load('finance', true)}>{(d) => <Finance {...ctx} data={d} />}</Section>
        )}
      </PageTabs>
    </div>
  );
}

interface SectionProps {
  t: Text;
  fmt: StatsFormatters;
  colors: ChartColors;
  lang: string;
  go: (tab: Tab) => void;
}

/** Loading / error / content for one section's response. */
function Section<S extends StatisticsSection>({ slot, t, onRetry, children }: {
  slot: Slot<S> | undefined; t: Text; onRetry: () => void; children: (data: StatisticsBySection[S]) => React.ReactNode;
}) {
  if (!slot || slot.state === 'loading') return <LoadingState label={t('Loading statistics…')} className="card" />;
  if (slot.state === 'error') {
    return (
      <ErrorState
        className="card"
        title={t('Statistics could not be loaded')}
        description={slot.status === 403 ? t('You do not have access to this section.') : undefined}
        action={slot.status === 403 ? undefined : <button type="button" className="btn-secondary" onClick={onRetry}>{t('Retry')}</button>}
      />
    );
  }
  return <div className="space-y-4">{children(slot.data)}</div>;
}

/* ------------------------------------------------------------- helpers */

/** Each MetricReason code in words; a code this table does not know shows as sent. */
const REASON_TEXT: Record<string, TranslationKey> = {
  no_academic_year: msg('No academic year is selected or active.'),
  no_previous_year: msg('There is no previous academic year to compare with.'),
  small_sample: msg('Too few records for a reliable rate (n = {n}).'),
  no_data: msg('No records for this period.'),
  source_unavailable: msg('The data source did not answer.'),
  unassigned_pairs_not_derivable: msg('The subjects each group should have are not recorded per group, so missing teacher assignments cannot be listed.'),
  final_results_not_reliable: msg('Final averages and pass rates are not shown yet: exam marks and jury deliberations are still too incomplete.'),
  inconsistent_sources: msg('The grade and enrolment records disagree for this year, so no rate is shown.'),
};

/** Gender keys of the enrolment breakdown. */
const GENDER_TEXT: Record<string, TranslationKey> = {
  female: msg('Female'),
  male: msg('Male'),
  other: msg('Other'),
  unspecified: msg('gender::Not specified'),
};

/** Fee types of the finance breakdown. */
const FEE_TEXT: Record<string, TranslationKey> = {
  tuition: msg('Tuition'),
  registration: msg('Registration'),
  examination: msg('Examination'),
  transport: msg('Transport'),
  lab: msg('Laboratory'),
  library: msg('Library'),
  other: msg('Other'),
};

/** Why a metric has no value, in words, with its sample size where it matters. */
function reasonText(m: StatisticsMetric, t: Text): string {
  const reason = m.reason ?? 'no_data';
  return REASON_TEXT[reason] ? t(REASON_TEXT[reason], { n: m.n }) : reason;
}

/** A metric as a StatCard value: the formatted figure, or "not available". */
function metricValue(m: StatisticsMetric, format: (v: number) => string, t: Text): string {
  return m.value === null ? t('Not available') : format(m.value);
}

function DetailsLink({ to, t }: { to: string; t: Text }) {
  return (
    <Link to={to} className="inline-flex items-center gap-1 text-xs font-medium text-brand-700 hover:underline dark:text-brand-300">
      {t('Open the records')} <ArrowRight size={12} aria-hidden="true" />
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
function QualityNotes({ quality, t }: { quality: StatisticsQuality; t: Text }) {
  const d = quality.demoExcluded;
  const demo = d.programs + d.groups + d.courses + d.students > 0;
  return (
    <>
      {quality.unavailableSources.length > 0 && <Note tone="warning">{t('Some sources did not answer ({sources}); their figures are shown as not available, not as zero.', { sources: quality.unavailableSources.join(', ') })}</Note>}
      {demo && <Note>{t('Demonstration data is excluded from every figure.')}</Note>}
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

function Overview({ t, fmt, go, data, finance, attendance, canFinance, canAttendance }: SectionProps & {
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
          label={t('Enrolled students')} icon={<Users size={20} />} tone="brand" onClick={() => go('enrollment')}
          value={metricValue(data.enrolled, fmt.int, t)}
          hint={data.enrolled.value === null ? reasonText(data.enrolled, t) : t('Distinct people, {year}', { year })}
        />
        <StatCard
          label={t('Change vs previous year')} icon={<TrendingUp size={20} />} onClick={() => go('enrollment')}
          tone={change.value === null ? 'neutral' : change.value >= 0 ? 'success' : 'warning'}
          value={metricValue(change, fmt.signedPercent, t)}
          hint={change.value === null ? reasonText(change, t) : t('{prev} in {year}', { prev: fmt.int(change.n), year: data.period.previousAcademicYearName ?? '' })}
        />
        <StatCard
          label={t('Teachers this year')} icon={<GraduationCap size={20} />} tone="info" onClick={() => go('teachers')}
          value={metricValue(data.teachers, fmt.int, t)}
          hint={data.teachers.value === null ? reasonText(data.teachers, t) : year}
        />
        <StatCard
          label={t('Groups without any teacher assignment')} icon={<UserCheck size={20} />} onClick={() => go('teachers')}
          tone={data.groupsWithoutAssignment.value ? 'warning' : 'neutral'}
          value={metricValue(data.groupsWithoutAssignment, fmt.int, t)}
          hint={data.groupsWithoutAssignment.value === null ? reasonText(data.groupsWithoutAssignment, t) : t('out of {n} groups', { n: fmt.int(data.groupsWithoutAssignment.n) })}
        />
        {canFinance && (
          <StatCard
            label={t('Collection rate')} icon={<Wallet size={20} />} tone="success" onClick={() => go('finance')}
            loading={!finance || finance.state === 'loading'}
            value={fin ? metricValue(fin.collectionRate, (v) => fmt.percent(v, 1), t) : t('Not available')}
            hint={fin ? (fin.collectionRate.value === null ? reasonText(fin.collectionRate, t) : t('{collected} collected of {billed}', { collected: fmt.moneyCompact(fin.collected), billed: fmt.moneyCompact(fin.billed) })) : finance?.state === 'error' ? t('Statistics could not be loaded') : undefined}
          />
        )}
        {canAttendance && (
          <StatCard
            label={t('Attendance rate')} icon={<CalendarCheck size={20} />} tone="info" onClick={() => go('attendance')}
            loading={!attendance || attendance.state === 'loading'}
            value={att ? metricValue(att.rate, (v) => fmt.percent(v, 1), t) : t('Not available')}
            hint={att ? (att.rate.value === null ? reasonText(att.rate, t) : t('{n} attendance records', { n: fmt.int(att.rate.n) })) : attendance?.state === 'error' ? t('Statistics could not be loaded') : undefined}
          />
        )}
      </StatGrid>
      <QualityNotes quality={data.quality} t={t} />
    </>
  );
}

/* ------------------------------------------------------------ enrolment */

function Enrollment({ t, fmt, colors, data }: SectionProps & { data: StatisticsBySection['enrollment'] }) {
  const { hasFeature } = useSubscription();
  const year = data.period.academicYearName ?? '—';
  const prevYear = data.period.previousAcademicYearName ?? '—';
  const total = data.enrolled.value ?? 0;
  const [allPrograms, setAllPrograms] = useState(false);
  const programs = data.byProgram.map((p) => ({ label: p.name ?? t('Not assigned'), count: p.count }));
  const groupRows = useMemo(() => data.byGroup.map((g) => ({ label: g.name ?? t('Not assigned'), count: g.count })), [data.byGroup, t]);
  const paged = usePaged(groupRows, 15);
  const genderColors: Record<string, string> = { female: colors.palette[0], male: colors.palette[1], other: colors.palette[2], unspecified: colors.neutral };
  const gender = data.gender.map((g) => ({ key: g.key, name: GENDER_TEXT[g.key] ? t(GENDER_TEXT[g.key]) : g.key, value: g.count }));
  const nationality = data.nationality.map((n) => ({
    label: n.key === '__other' ? t('Other nationalities (fewer than {n} students each)', { n: 3 }) : n.key === '__unspecified' ? t('nationality::Not specified') : nationalityLabel(n.key),
    count: n.count,
  }));
  return (
    <>
      <StatGrid>
        <StatCard label={t('Enrolled students')} icon={<Users size={20} />} tone="brand" value={metricValue(data.enrolled, fmt.int, t)}
          hint={data.enrolled.value === null ? reasonText(data.enrolled, t) : t('{n} enrolment records for {people} people', { n: fmt.int(data.enrollmentRows), people: fmt.int(total) })} />
        <StatCard label={t('Enrolled in {year}', { year: prevYear })} value={metricValue(data.previousEnrolled, fmt.int, t)}
          hint={data.previousEnrolled.value === null ? reasonText(data.previousEnrolled, t) : undefined} />
        <StatCard label={t('Change vs previous year')} icon={<TrendingUp size={20} />} value={metricValue(data.change, fmt.signedPercent, t)}
          tone={data.change.value === null ? 'neutral' : data.change.value >= 0 ? 'success' : 'warning'}
          hint={data.change.value === null ? reasonText(data.change, t) : `${prevYear} → ${year}`} />
        <StatCard label={t('Re-enrolment rate')} icon={<UserCheck size={20} />} value={metricValue(data.reEnrollment, (v) => fmt.percent(v, 1), t)}
          hint={data.reEnrollment.value === null ? reasonText(data.reEnrollment, t) : t('Based on {n}', { n: fmt.int(data.reEnrollment.n) })} />
      </StatGrid>
      <Note>{t('A student counts once per year (same person, several records = one), excluding cancelled, deleted and pre-enrolled records.')}</Note>
      {data.period.previousAcademicYearId && <Note>{t('People enrolled in {prev} who are enrolled again in {year}, out of the people of {prev} who can be traced. This is not retention: graduations and drop-outs are not recorded reliably, so a graduate who left counts as not re-enrolled.', { prev: prevYear, year })}</Note>}

      <div className="grid gap-4 lg:grid-cols-2">
        <ChartCard icon={<Users size={16} />} title={t('Students by programme')}
          action={hasFeature('students') ? <DetailsLink to="/dashboard/scolarite?tab=students" t={t} /> : undefined}>
          {programs.length === 0 ? <ChartPlaceholder loading={false} emptyText={t('No data for this year.')} /> : (
            <>
              <RankBars items={allPrograms ? programs : programs.slice(0, 8)} colors={colors} fmt={fmt} total={total} />
              {programs.length > 8 && (
                <button type="button" className="mt-3 text-xs font-medium text-brand-700 hover:underline dark:text-brand-300" onClick={() => setAllPrograms((v) => !v)}>
                  {allPrograms ? t('Show fewer') : t('Show all ({n})', { n: programs.length })}
                </button>
              )}
            </>
          )}
        </ChartCard>
        <ChartCard icon={<PieIcon size={16} />} title={t('Gender')}>
          {gender.length === 0 ? <ChartPlaceholder loading={false} emptyText={t('No data for this year.')} /> : (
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
        <ChartCard icon={<Users size={16} />} title={t('Nationality')}>
          {nationality.length === 0 ? <ChartPlaceholder loading={false} emptyText={t('No data for this year.')} /> : <RankBars items={nationality.slice(0, 10)} colors={colors} fmt={fmt} total={total} />}
        </ChartCard>
        <div className="card p-0 overflow-hidden">
          <p className="px-4 pt-4 text-sm font-medium text-surface-700 dark:text-surface-300">{t('Students by group')}</p>
          {groupRows.length === 0 ? <ChartPlaceholder loading={false} emptyText={t('No data for this year.')} /> : (
            <>
              <table className="mt-2 w-full text-sm">
                <thead><tr className={TH_ROW}><th className={TH_CELL}>{t('Group')}</th><th className={`${TH_CELL} text-right`}>{t('Students')}</th></tr></thead>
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
      <QualityNotes quality={data.quality} t={t} />
    </>
  );
}

/* ------------------------------------------------------------- teachers */

function Teachers({ t, fmt, colors, data }: SectionProps & { data: StatisticsBySection['teachers'] }) {
  const { hasFeature } = useSubscription();
  const prevYear = data.period.previousAcademicYearName ?? '—';
  const a = data.assignments;
  const buckets = a.perTeacher.map((b) => ({ name: t('{bucket} assignment(s)', { bucket: b.bucket }), value: b.teachers }));
  const link = hasFeature('courses') ? <DetailsLink to="/dashboard/pedagogiques?tab=affectation" t={t} /> : undefined;
  return (
    <>
      <StatGrid>
        <StatCard label={t('Teachers this year')} icon={<GraduationCap size={20} />} tone="brand" value={metricValue(data.teachers, fmt.int, t)}
          hint={data.teachers.value === null ? reasonText(data.teachers, t) : data.period.academicYearName ?? undefined} />
        <StatCard label={t('Teachers in {year}', { year: prevYear })} value={metricValue(data.previousTeachers, fmt.int, t)}
          hint={data.previousTeachers.value === null ? reasonText(data.previousTeachers, t) : undefined} />
        <StatCard label={t('Groups without any teacher assignment')} icon={<UserCheck size={20} />} tone={a.groupsWithoutAssignment.value ? 'warning' : 'neutral'}
          value={metricValue(a.groupsWithoutAssignment, fmt.int, t)}
          hint={a.groupsWithoutAssignment.value === null ? reasonText(a.groupsWithoutAssignment, t) : t('out of {n} groups', { n: fmt.int(a.groupsWithoutAssignment.n) })} />
        <StatCard label={t('Subjects without a teacher')} value={metricValue(data.unassignedPairs, fmt.int, t)} hint={t('Not available')} />
      </StatGrid>
      <Note>{t('Teachers attached to the academic year. Active/inactive status is not used: it is blank for most imported teachers.')}</Note>
      <Note>{reasonText(data.unassignedPairs, t)}</Note>
      <ChartCard icon={<UserCheck size={16} />} title={t('Assignments per teacher')} action={link}
        subtitle={`${t('{n} (group, subject) assignments', { n: fmt.int(a.pairs) })} · ${t('{n} teachers assigned', { n: fmt.int(a.teachersAssigned) })}`}>
        {a.pairs === 0 ? <ChartPlaceholder loading={false} emptyText={t('No data for this year.')} /> : (
          <ResponsiveContainer width="100%" height={240}>
            <BarChart data={buckets} margin={{ top: 8, right: 8, left: -8, bottom: 0 }}>
              <CartesianGrid vertical={false} stroke={colors.grid} />
              <XAxis dataKey="name" tick={{ fontSize: 12, fill: colors.axis }} axisLine={false} tickLine={false} />
              <YAxis allowDecimals={false} tick={{ fontSize: 12, fill: colors.axis }} axisLine={false} tickLine={false} tickFormatter={(v: number) => fmt.int(v)} />
              <Tooltip {...tooltipStyle(colors)} formatter={(v: number) => [fmt.int(v), t('Teachers')]} />
              <Bar dataKey="value" fill={colors.primary} radius={[4, 4, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        )}
      </ChartCard>
      <QualityNotes quality={data.quality} t={t} />
    </>
  );
}

/* --------------------------------------------------------------- grades */

function Grades({ t, fmt, colors, data }: SectionProps & { data: StatisticsBySection['grades'] }) {
  const { hasFeature } = useSubscription();
  const bins = data.ccNotes.bins.map((b) => ({ name: `${fmt.int(b.from)}–${fmt.int(b.to)}`, value: b.count }));
  const showBins = data.ccNotes.status === 'ok';
  return (
    <>
      <StatGrid className="lg:grid-cols-3">
        <StatCard label={t('Assignments with CC marks')} icon={<BookOpenCheck size={20} />} tone="brand" value={metricValue(data.pairCoverage, (v) => fmt.percent(v, 1), t)}
          hint={data.pairCoverage.value === null ? reasonText(data.pairCoverage, t) : t('Based on {n}', { n: fmt.int(data.pairCoverage.n) })} />
        <StatCard label={t('Students with CC marks')} icon={<Users size={20} />} value={metricValue(data.studentCoverage, (v) => fmt.percent(v, 1), t)}
          hint={data.studentCoverage.value === null ? reasonText(data.studentCoverage, t) : t('Based on {n}', { n: fmt.int(data.studentCoverage.n) })} />
        <StatCard label={t('Mean CC note')} value={metricValue(data.ccNotes.mean, (v) => `${fmt.decimal(v)} / 20`, t)}
          hint={data.ccNotes.mean.value === null ? reasonText(data.ccNotes.mean, t) : t('Based on {n}', { n: fmt.int(data.ccNotes.n) })} />
      </StatGrid>
      <Note>{t('Share of recorded (group, subject) assignments with at least one continuous-assessment mark.')} {t('Share of enrolled students with at least one continuous-assessment mark this year.')}</Note>
      <ChartCard icon={<BookOpenCheck size={16} />} title={t('CC note distribution')} subtitle={t('n = {n}', { n: fmt.int(data.ccNotes.n) })}
        action={hasFeature('grades') ? <DetailsLink to="/dashboard/evaluations" t={t} /> : undefined}>
        {!showBins ? <ChartPlaceholder loading={false} emptyText={reasonText({ value: null, n: data.ccNotes.n, status: data.ccNotes.status, reason: data.ccNotes.reason }, t)} /> : (
          <ResponsiveContainer width="100%" height={240}>
            <BarChart data={bins} margin={{ top: 8, right: 8, left: -8, bottom: 0 }}>
              <CartesianGrid vertical={false} stroke={colors.grid} />
              <XAxis dataKey="name" tick={{ fontSize: 12, fill: colors.axis }} axisLine={false} tickLine={false} />
              <YAxis allowDecimals={false} tick={{ fontSize: 12, fill: colors.axis }} axisLine={false} tickLine={false} tickFormatter={(v: number) => fmt.int(v)} />
              <Tooltip {...tooltipStyle(colors)} formatter={(v: number) => [fmt.int(v), t('CC notes')]} />
              <Bar dataKey="value" fill={colors.primary} radius={[4, 4, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        )}
      </ChartCard>
      <Note>{t('One CC note per student and subject: the coefficient-weighted average of its CC marks, as in Saisie des notes. Ranges include their lower bound; 16–20 includes 20.')}</Note>
      <div className="card space-y-2">
        <p className="text-sm font-medium text-surface-700 dark:text-surface-300">{t('Final results')}</p>
        <Note tone="warning">{reasonText(data.finalResults, t)}</Note>
        <p className="text-xs text-surface-500">{t('{n} exam marks recorded this year', { n: fmt.int(data.examMarks) })}</p>
      </div>
      <QualityNotes quality={data.quality} t={t} />
    </>
  );
}

/* ----------------------------------------------------------- attendance */

function Attendance({ t, fmt, colors, data }: SectionProps & { data: StatisticsBySection['attendance'] }) {
  const { hasFeature } = useSubscription();
  const months = data.byMonth.map((m) => ({ name: fmt.month(m.month), present: m.present, absent: m.absent }));
  const records = data.present + data.absent;
  return (
    <>
      <StatGrid className="lg:grid-cols-3">
        <StatCard label={t('Attendance rate')} icon={<CalendarCheck size={20} />} tone="brand" value={metricValue(data.rate, (v) => fmt.percent(v, 1), t)}
          hint={data.rate.value === null ? reasonText(data.rate, t) : t('{n} attendance records', { n: fmt.int(data.rate.n) })} />
        <StatCard label={t('stats::Present')} value={fmt.int(data.present)} />
        <StatCard label={t('stats::Absent')} value={fmt.int(data.absent)} hint={t('{present} present, {absent} absent ({justified} justified) over {sessions} sessions', {
          present: fmt.int(data.present), absent: fmt.int(data.absent), justified: fmt.int(data.justified), sessions: fmt.int(data.sessions),
        })} />
      </StatGrid>
      <Note>{t('Present ÷ (present + absent). A justified absence is still an absence.')}</Note>
      {records > 0 && records < 500 && <Note tone="warning">{t('Small sample: read these figures with caution.')} {t('n = {n}', { n: fmt.int(records) })}</Note>}
      <div className="grid gap-4 lg:grid-cols-2">
        <ChartCard icon={<CalendarCheck size={16} />} title={t('Attendance by month')}
          action={hasFeature('attendance') ? <DetailsLink to="/dashboard/attendance" t={t} /> : undefined}>
          {months.length === 0 ? <ChartPlaceholder loading={false} emptyText={t('No data for this year.')} /> : (
            <ResponsiveContainer width="100%" height={240}>
              <BarChart data={months} margin={{ top: 8, right: 8, left: -8, bottom: 0 }}>
                <CartesianGrid vertical={false} stroke={colors.grid} />
                <XAxis dataKey="name" tick={{ fontSize: 12, fill: colors.axis }} axisLine={false} tickLine={false} />
                <YAxis allowDecimals={false} tick={{ fontSize: 12, fill: colors.axis }} axisLine={false} tickLine={false} tickFormatter={(v: number) => fmt.int(v)} />
                <Tooltip {...tooltipStyle(colors)} formatter={(v: number, key: string) => [fmt.int(v), key === 'present' ? t('stats::Present') : t('stats::Absent')]} />
                <Legend formatter={(value: string) => <span className="text-xs text-surface-600 dark:text-surface-300">{value === 'present' ? t('stats::Present') : t('stats::Absent')}</span>} />
                <Bar dataKey="present" stackId="a" fill={colors.positive} />
                <Bar dataKey="absent" stackId="a" fill={colors.negative} radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          )}
        </ChartCard>
        <div className="card p-0 overflow-hidden">
          <p className="px-4 pt-4 text-sm font-medium text-surface-700 dark:text-surface-300">{t('Attendance by group')}</p>
          {data.byGroup.length === 0 ? <ChartPlaceholder loading={false} emptyText={t('No data for this year.')} /> : (
            <table className="mt-2 w-full text-sm">
              <thead><tr className={TH_ROW}>
                <th className={TH_CELL}>{t('Group')}</th><th className={`${TH_CELL} text-right`}>{t('Records')}</th><th className={`${TH_CELL} text-right`}>{t('Rate')}</th>
              </tr></thead>
              <tbody>
                {data.byGroup.map((g) => (
                  <tr key={g.id} className={TR_BODY}>
                    <td className={TD_CELL}>{g.name ?? t('Not assigned')}</td>
                    <td className={`${TD_CELL} text-right tabular-nums`}>{fmt.int(g.present + g.absent)}</td>
                    <td className={`${TD_CELL} text-right tabular-nums`} title={g.rate.value === null ? reasonText(g.rate, t) : undefined}>
                      {g.rate.value === null ? <span className="text-surface-400">{t('Not available')}</span> : fmt.percent(g.rate.value, 1)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>
      <QualityNotes quality={data.quality} t={t} />
    </>
  );
}

/* -------------------------------------------------------------- finance */

function Finance({ t, fmt, colors, data }: SectionProps & { data: StatisticsBySection['finance'] }) {
  const months = data.byMonth.map((m) => ({ name: fmt.month(m.month), billed: m.billed, collected: m.collected }));
  // A fee type the catalogue does not know (added server-side later) shows its raw key, not a blank.
  const feeLabel = (k: string) => (FEE_TEXT[k] ? t(FEE_TEXT[k]) : k);
  return (
    <>
      <StatGrid className="lg:grid-cols-3">
        <StatCard label={t('Billed')} icon={<Wallet size={20} />} value={fmt.money(data.billed)} hint={t('{n} charges', { n: fmt.int(data.charges) })} />
        <StatCard label={t('stats::Collected')} tone="success" value={fmt.money(data.collected)} />
        <StatCard label={t('Outstanding')} tone="warning" value={fmt.money(data.outstanding)} />
        <StatCard label={t('Collection rate')} tone="brand" value={metricValue(data.collectionRate, (v) => fmt.percent(v, 1), t)}
          hint={data.collectionRate.value === null ? reasonText(data.collectionRate, t) : t('Based on {n}', { n: t('{n} charges', { n: fmt.int(data.collectionRate.n) }) })} />
        <StatCard label={t('Overdue')} tone={data.overdue.amount > 0 ? 'danger' : 'neutral'} value={fmt.money(data.overdue.amount)} hint={t('{n} charges past their due date', { n: fmt.int(data.overdue.count) })} />
        <StatCard label={t('Refunded')} value={fmt.money(data.refunded)} />
      </StatGrid>
      <Note>{t('Student payments ledger for the year. Billed = charges not cancelled; collected = paid charges and receipts; outstanding = what remains due (billed = collected + outstanding). Refunds are shown separately. This is not accounting revenue, and legacy imported balances are not included.')}</Note>
      {data.partialWithoutReceipts > 0 && <Note tone="warning">{t('{n} partially paid charge(s) have no receipt: their paid share is unknown, so they count as fully outstanding.', { n: fmt.int(data.partialWithoutReceipts) })}</Note>}
      <div className="grid gap-4 lg:grid-cols-2">
        <ChartCard icon={<Wallet size={16} />} title={t('By month')} action={<DetailsLink to="/dashboard/finances?tab=payments" t={t} />}>
          {months.length === 0 ? <ChartPlaceholder loading={false} emptyText={t('No data for this year.')} /> : (
            <ResponsiveContainer width="100%" height={260}>
              <BarChart data={months} margin={{ top: 8, right: 8, left: 8, bottom: 0 }}>
                <CartesianGrid vertical={false} stroke={colors.grid} />
                <XAxis dataKey="name" tick={{ fontSize: 12, fill: colors.axis }} axisLine={false} tickLine={false} />
                <YAxis tick={{ fontSize: 12, fill: colors.axis }} axisLine={false} tickLine={false} tickFormatter={(v: number) => fmt.int(v)} />
                <Tooltip {...tooltipStyle(colors)} formatter={(v: number, key: string) => [fmt.money(v), key === 'billed' ? t('Billed') : t('stats::Collected')]} />
                <Legend formatter={(value: string) => <span className="text-xs text-surface-600 dark:text-surface-300">{value === 'billed' ? t('Billed') : t('stats::Collected')}</span>} />
                <Bar dataKey="billed" fill={colors.primarySoft} radius={[4, 4, 0, 0]} />
                <Bar dataKey="collected" fill={colors.primary} radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          )}
        </ChartCard>
        <div className="card p-0 overflow-hidden">
          <p className="px-4 pt-4 text-sm font-medium text-surface-700 dark:text-surface-300">{t('By fee type')}</p>
          {data.byFeeType.length === 0 ? <ChartPlaceholder loading={false} emptyText={t('No data for this year.')} /> : (
            <div className="overflow-x-auto">
              <table className="mt-2 w-full text-sm">
                <thead><tr className={TH_ROW}>
                  <th className={TH_CELL}>{t('Fee type')}</th>
                  <th className={`${TH_CELL} text-right`}>{t('Billed')}</th>
                  <th className={`${TH_CELL} text-right`}>{t('stats::Collected')}</th>
                  <th className={`${TH_CELL} text-right`}>{t('Outstanding')}</th>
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
      <QualityNotes quality={data.quality} t={t} />
    </>
  );
}

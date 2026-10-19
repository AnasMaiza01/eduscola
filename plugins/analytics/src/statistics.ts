import {
  PluginExecutionContext,
  CC_BINS,
  GENDER_KEYS,
  NATIONALITY_OTHER,
  NATIONALITY_UNSPECIFIED,
  STATISTICS_MIN_GROUP,
  GenderKey,
  Metric,
  MetricReason,
  StatisticsAttendance,
  StatisticsCountItem,
  StatisticsEnrollment,
  StatisticsFinance,
  StatisticsGrades,
  StatisticsOverview,
  StatisticsPeriod,
  StatisticsQuality,
  StatisticsTeachers,
  StatsScope,
  metric,
  rateMetric,
} from '@eduscola/contracts';

/**
 * The Statistics module's composer. Each section asks the plugins that OWN the
 * data for an SQL aggregate (`stats*` ops) — never a list — and labels the ids
 * that come back with one `statsMeta` call per catalogue. At most three rounds
 * of parallel bus calls per section: period + demo ids, aggregates, labels.
 *
 * A source that fails or times out is recorded in `quality.unavailableSources`
 * and its figures come back `unavailable` — a missing number is never a zero.
 */

type Payload = Record<string, unknown>;

/** One bus call; `null` when the plugin is missing, disabled, failed or timed out. */
async function ask<T>(ctx: PluginExecutionContext, plugin: string, op: string, payload: Payload, failed: Set<string>): Promise<T | null> {
  try {
    const res = await ctx.request(plugin, op, 1, payload);
    if (res.ok) return res.payload as T;
    ctx.logger.warn('statistics source failed', { plugin, op, error: res.error?.message });
  } catch (err) {
    ctx.logger.warn('statistics source failed', { plugin, op, error: (err as Error).message });
  }
  failed.add(plugin);
  return null;
}

interface YearInfo { id: string; name: string; startDate: unknown }

/**
 * The period: the requested year (or the active one) and the year before it —
 * the live year with the latest start date earlier than this one's.
 */
async function resolvePeriod(ctx: PluginExecutionContext, requested: unknown, failed: Set<string>): Promise<StatisticsPeriod> {
  const res = await ask<{ years?: YearInfo[] }>(ctx, 'scheduling', 'listYears', {}, failed);
  const years = (res?.years ?? []).map((y) => ({ id: String(y.id), name: String(y.name), start: new Date(String(y.startDate)).getTime() }));
  let current = requested != null && String(requested).trim() ? years.find((y) => y.id === String(requested).trim()) : undefined;
  if (!current && (requested == null || !String(requested).trim())) {
    const active = await ask<{ year?: { id?: unknown } | null }>(ctx, 'scheduling', 'getActiveYear', {}, failed);
    const activeId = active?.year?.id != null ? String(active.year.id) : null;
    current = years.find((y) => y.id === activeId);
  }
  if (!current) return { academicYearId: null, academicYearName: null, previousAcademicYearId: null, previousAcademicYearName: null };
  const previous = years
    .filter((y) => Number.isFinite(y.start) && y.start < current!.start)
    .sort((a, b) => b.start - a.start)[0];
  return {
    academicYearId: current.id,
    academicYearName: current.name,
    previousAcademicYearId: previous?.id ?? null,
    previousAcademicYearName: previous?.name ?? null,
  };
}

type DemoSource = 'programs' | 'classes' | 'courses' | 'students';
const DEMO_KEY: Record<DemoSource, keyof StatsScope['exclude']> = {
  programs: 'programIds', classes: 'groupIds', courses: 'courseIds', students: 'studentIds',
};

/**
 * The demo world's ids, from the plugins that own them. If one of these
 * lookups FAILS, the demo rows of that kind cannot be told apart, so the
 * section's figures would silently include fake data — the source is marked
 * unavailable instead (caller turns that into `unavailable` metrics).
 */
async function demoScope(ctx: PluginExecutionContext, sources: DemoSource[], failed: Set<string>): Promise<{ exclude: StatsScope['exclude']; ok: boolean }> {
  const exclude: StatsScope['exclude'] = { programIds: [], groupIds: [], courseIds: [], studentIds: [] };
  const results = await Promise.all(sources.map((s) => ask<{ demoIds?: string[] }>(ctx, s, 'statsMeta', { ids: [] }, failed)));
  let ok = true;
  sources.forEach((s, i) => {
    const r = results[i];
    if (!r) { ok = false; return; }
    exclude[DEMO_KEY[s]] = (r.demoIds ?? []).map(String);
  });
  return { exclude, ok };
}

function quality(exclude: StatsScope['exclude'], failed: Set<string>): StatisticsQuality {
  return {
    demoExcluded: {
      programs: exclude.programIds.length,
      groups: exclude.groupIds.length,
      courses: exclude.courseIds.length,
      students: exclude.studentIds.length,
    },
    unavailableSources: [...failed].sort(),
  };
}

async function labels(ctx: PluginExecutionContext, plugin: string, ids: string[], failed: Set<string>): Promise<Record<string, string>> {
  if (!ids.length) return {};
  const res = await ask<{ names?: Record<string, string> }>(ctx, plugin, 'statsMeta', { ids }, failed);
  return res?.names ?? {};
}

const unavailable = (reason: MetricReason): Metric => metric(null, 0, reason);
const count = (value: number | null | undefined, reason: MetricReason = 'source_unavailable'): Metric =>
  value == null ? unavailable(reason) : { value, n: value, status: 'ok' };

function scopeOf(period: StatisticsPeriod, exclude: StatsScope['exclude']): StatsScope {
  return { academicYearId: period.academicYearId!, previousAcademicYearId: period.previousAcademicYearId, exclude };
}

/* ------------------------------------------------------------ enrolment */

interface EnrollmentAgg {
  enrolled: number;
  enrollmentRows: number;
  previousEnrolled: number | null;
  reEnrollment: { eligible: number; returned: number } | null;
  byProgram: Array<{ id: string | null; count: number }>;
  byGroup: Array<{ id: string | null; count: number }>;
  gender: Array<{ key: string; count: number }>;
  nationality: Array<{ key: string | null; count: number }>;
}

function changeMetric(cur: number | null, prev: number | null, hasPrevYear: boolean): Metric {
  if (!hasPrevYear) return unavailable('no_previous_year');
  if (cur == null || prev == null) return unavailable('source_unavailable');
  if (prev === 0) return metric(null, 0, 'no_data');
  return { value: (cur - prev) / prev, n: prev, status: 'ok' };
}

async function nameItems(ctx: PluginExecutionContext, plugin: string, rows: Array<{ id: string | null; count: number }>, failed: Set<string>): Promise<StatisticsCountItem[]> {
  const ids = rows.map((r) => r.id).filter((x): x is string => !!x);
  const names = await labels(ctx, plugin, ids, failed);
  return rows.map((r) => ({ id: r.id ?? '', name: r.id ? names[r.id] ?? null : null, count: r.count }));
}

export async function statisticsEnrollment(ctx: PluginExecutionContext, payload: Payload, withLabels = true): Promise<StatisticsEnrollment> {
  const failed = new Set<string>();
  const period = await resolvePeriod(ctx, payload.academicYearId, failed);
  const empty = (reason: MetricReason, exclude = { programIds: [], groupIds: [], courseIds: [], studentIds: [] } as StatsScope['exclude']): StatisticsEnrollment => ({
    period, enrolled: unavailable(reason), enrollmentRows: 0, previousEnrolled: unavailable(reason), change: unavailable(reason),
    reEnrollment: unavailable(reason), byProgram: [], byGroup: [], gender: [], nationality: [], quality: quality(exclude, failed),
  });
  if (!period.academicYearId) return empty('no_academic_year');
  const demo = await demoScope(ctx, ['programs', 'classes', 'students'], failed);
  if (!demo.ok) return empty('source_unavailable', demo.exclude);
  const agg = await ask<EnrollmentAgg>(ctx, 'students', 'statsEnrollment', scopeOf(period, demo.exclude), failed);
  if (!agg) return empty('source_unavailable', demo.exclude);
  const [byProgram, byGroup] = withLabels
    ? await Promise.all([nameItems(ctx, 'programs', agg.byProgram, failed), nameItems(ctx, 'classes', agg.byGroup, failed)])
    : [[], []];
  const hasPrev = !!period.previousAcademicYearId;
  const genderMap = new Map(agg.gender.map((g) => [g.key, g.count]));
  // Small-cell suppression: a nationality held by fewer than STATISTICS_MIN_GROUP
  // people is folded into "other" so a count of 1 cannot single a student out.
  const nat = new Map<string, number>();
  for (const r of agg.nationality) {
    const key = r.key == null ? NATIONALITY_UNSPECIFIED : r.count < STATISTICS_MIN_GROUP ? NATIONALITY_OTHER : r.key;
    nat.set(key, (nat.get(key) ?? 0) + r.count);
  }
  return {
    period,
    enrolled: count(agg.enrolled),
    enrollmentRows: agg.enrollmentRows,
    previousEnrolled: hasPrev ? count(agg.previousEnrolled) : unavailable('no_previous_year'),
    change: changeMetric(agg.enrolled, agg.previousEnrolled, hasPrev),
    reEnrollment: hasPrev && agg.reEnrollment ? rateMetric(agg.reEnrollment.returned, agg.reEnrollment.eligible) : unavailable('no_previous_year'),
    byProgram,
    byGroup,
    gender: GENDER_KEYS.map((key: GenderKey) => ({ key, count: genderMap.get(key) ?? 0 })).filter((g) => g.count > 0),
    nationality: [...nat.entries()].map(([key, c]) => ({ key, count: c })).sort((a, b) => b.count - a.count),
    quality: quality(demo.exclude, failed),
  };
}

/* ------------------------------------------------------------- teachers */

interface AssignmentsAgg {
  groupsInYear: number;
  groupsWithoutAssignment: number;
  pairs: number;
  teachersAssigned: number;
  perTeacher: Array<{ bucket: string; teachers: number }>;
  pairList?: Array<{ classId: string; courseId: string }>;
}

export async function statisticsTeachers(ctx: PluginExecutionContext, payload: Payload): Promise<StatisticsTeachers> {
  const failed = new Set<string>();
  const period = await resolvePeriod(ctx, payload.academicYearId, failed);
  const empty = (reason: MetricReason, exclude = { programIds: [], groupIds: [], courseIds: [], studentIds: [] } as StatsScope['exclude']): StatisticsTeachers => ({
    period, teachers: unavailable(reason), previousTeachers: unavailable(reason),
    assignments: { pairs: 0, teachersAssigned: 0, groupsInYear: 0, groupsWithoutAssignment: unavailable(reason), perTeacher: [] },
    unassignedPairs: unavailable('unassigned_pairs_not_derivable'), quality: quality(exclude, failed),
  });
  if (!period.academicYearId) return empty('no_academic_year');
  const demo = await demoScope(ctx, ['classes'], failed);
  if (!demo.ok) return empty('source_unavailable', demo.exclude);
  const scope = scopeOf(period, demo.exclude);
  const [teachers, assignments] = await Promise.all([
    ask<{ teachers: number; previousTeachers: number | null }>(ctx, 'teachers', 'statsByYear', scope, failed),
    ask<AssignmentsAgg>(ctx, 'classes', 'statsAssignments', scope, failed),
  ]);
  const order = ['1', '2', '3-4', '5+'] as const;
  return {
    period,
    teachers: count(teachers?.teachers),
    previousTeachers: period.previousAcademicYearId ? count(teachers?.previousTeachers) : unavailable('no_previous_year'),
    assignments: {
      pairs: assignments?.pairs ?? 0,
      teachersAssigned: assignments?.teachersAssigned ?? 0,
      groupsInYear: assignments?.groupsInYear ?? 0,
      groupsWithoutAssignment: !assignments
        ? unavailable('source_unavailable')
        : assignments.groupsInYear === 0
          ? metric(null, 0, 'no_data')
          : { value: assignments.groupsWithoutAssignment, n: assignments.groupsInYear, status: 'ok' },
      perTeacher: order.map((bucket) => ({ bucket, teachers: assignments?.perTeacher.find((p) => p.bucket === bucket)?.teachers ?? 0 })),
    },
    unassignedPairs: unavailable('unassigned_pairs_not_derivable'),
    quality: quality(demo.exclude, failed),
  };
}

/* --------------------------------------------------------------- grades */

export async function statisticsGrades(ctx: PluginExecutionContext, payload: Payload): Promise<StatisticsGrades> {
  const failed = new Set<string>();
  const period = await resolvePeriod(ctx, payload.academicYearId, failed);
  const empty = (reason: MetricReason, exclude = { programIds: [], groupIds: [], courseIds: [], studentIds: [] } as StatsScope['exclude']): StatisticsGrades => ({
    period, pairCoverage: unavailable(reason), studentCoverage: unavailable(reason),
    ccNotes: { n: 0, mean: unavailable(reason), bins: CC_BINS.map((b) => ({ ...b, count: 0 })), status: 'unavailable', reason },
    examMarks: 0, finalResults: unavailable('final_results_not_reliable'), quality: quality(exclude, failed),
  });
  if (!period.academicYearId) return empty('no_academic_year');
  const demo = await demoScope(ctx, ['programs', 'classes', 'courses', 'students'], failed);
  if (!demo.ok) return empty('source_unavailable', demo.exclude);
  const scope = scopeOf(period, demo.exclude);
  const [assignments, enrollment] = await Promise.all([
    ask<AssignmentsAgg>(ctx, 'classes', 'statsAssignments', { ...scope, includePairs: true }, failed),
    ask<EnrollmentAgg>(ctx, 'students', 'statsEnrollment', { ...scope, previousAcademicYearId: null }, failed),
  ]);
  const cc = await ask<{ bins: number[]; notes: number; mean: number | null; studentsWithCc: number; examMarks: number; pairs: number; pairsWithCc: number }>(
    ctx, 'grades', 'statsCcCoverage', { ...scope, pairs: assignments?.pairList ?? [] }, failed,
  );
  if (!cc) return empty('source_unavailable', demo.exclude);
  // Grade rows of students outside the year's enrolment would push coverage
  // past 100 %: then the two sources disagree and no rate is shown.
  const studentCoverage = !enrollment
    ? unavailable('source_unavailable')
    : cc.studentsWithCc > enrollment.enrolled
      ? metric(null, enrollment.enrolled, 'inconsistent_sources')
      : rateMetric(cc.studentsWithCc, enrollment.enrolled);
  const notesRate = rateMetric(cc.notes, cc.notes); // reuses the minimum-sample rule
  return {
    period,
    pairCoverage: assignments ? rateMetric(cc.pairsWithCc, cc.pairs) : unavailable('source_unavailable'),
    studentCoverage,
    ccNotes: {
      n: cc.notes,
      mean: notesRate.status === 'ok' && cc.mean != null ? { value: cc.mean, n: cc.notes, status: 'ok' } : { ...notesRate, value: null },
      bins: CC_BINS.map((b, i) => ({ ...b, count: cc.bins[i] ?? 0 })),
      status: notesRate.status,
      ...(notesRate.reason ? { reason: notesRate.reason } : {}),
    },
    examMarks: cc.examMarks,
    finalResults: unavailable('final_results_not_reliable'),
    quality: quality(demo.exclude, failed),
  };
}

/* ----------------------------------------------------------- attendance */

export async function statisticsAttendance(ctx: PluginExecutionContext, payload: Payload): Promise<StatisticsAttendance> {
  const failed = new Set<string>();
  const period = await resolvePeriod(ctx, payload.academicYearId, failed);
  const empty = (reason: MetricReason, exclude = { programIds: [], groupIds: [], courseIds: [], studentIds: [] } as StatsScope['exclude']): StatisticsAttendance => ({
    period, rate: unavailable(reason), sessions: 0, present: 0, absent: 0, justified: 0, byGroup: [], byMonth: [], quality: quality(exclude, failed),
  });
  if (!period.academicYearId) return empty('no_academic_year');
  const demo = await demoScope(ctx, ['classes', 'students'], failed);
  if (!demo.ok) return empty('source_unavailable', demo.exclude);
  const agg = await ask<{ sessions: number; present: number; absent: number; justified: number; byGroup: Array<{ id: string; present: number; absent: number }>; byMonth: Array<{ month: string; present: number; absent: number }> }>(
    ctx, 'attendance', 'statsAttendance', scopeOf(period, demo.exclude), failed,
  );
  if (!agg) return empty('source_unavailable', demo.exclude);
  const names = await labels(ctx, 'classes', agg.byGroup.map((g) => g.id), failed);
  return {
    period,
    rate: rateMetric(agg.present, agg.present + agg.absent),
    sessions: agg.sessions,
    present: agg.present,
    absent: agg.absent,
    justified: agg.justified,
    byGroup: agg.byGroup.map((g) => ({ id: g.id, name: names[g.id] ?? null, present: g.present, absent: g.absent, rate: rateMetric(g.present, g.present + g.absent) })),
    byMonth: agg.byMonth,
    quality: quality(demo.exclude, failed),
  };
}

/* -------------------------------------------------------------- finance */

export async function statisticsFinance(ctx: PluginExecutionContext, payload: Payload): Promise<StatisticsFinance> {
  const failed = new Set<string>();
  const period = await resolvePeriod(ctx, payload.academicYearId, failed);
  const empty = (reason: MetricReason, exclude = { programIds: [], groupIds: [], courseIds: [], studentIds: [] } as StatsScope['exclude']): StatisticsFinance => ({
    period, currency: 'TND', billed: 0, collected: 0, outstanding: 0, refunded: 0, collectionRate: unavailable(reason),
    overdue: { amount: 0, count: 0 }, charges: 0, byFeeType: [], byMonth: [], partialWithoutReceipts: 0, quality: quality(exclude, failed),
  });
  if (!period.academicYearId) return empty('no_academic_year');
  const demo = await demoScope(ctx, ['students'], failed);
  if (!demo.ok) return empty('source_unavailable', demo.exclude);
  const agg = await ask<Omit<StatisticsFinance, 'period' | 'currency' | 'collectionRate' | 'quality'>>(
    ctx, 'payments', 'statsFinance', scopeOf(period, demo.exclude), failed,
  );
  if (!agg) return empty('source_unavailable', demo.exclude);
  // collected / billed; its sample is the number of charges, not the amount.
  const sample = rateMetric(0, agg.charges);
  const collectionRate: Metric = sample.status !== 'ok' || agg.billed <= 0
    ? (agg.billed <= 0 && sample.status === 'ok' ? metric(null, agg.charges, 'no_data') : sample)
    : { value: agg.collected / agg.billed, n: agg.charges, status: 'ok' };
  return { period, currency: 'TND', ...agg, collectionRate, quality: quality(demo.exclude, failed) };
}

/* ------------------------------------------------------------- overview */

/**
 * The headline figures every Statistics viewer may see (no grade, attendance
 * or money figure here: those sections need their own feature keys, so the
 * SPA reads them from their own routes only when the user holds them).
 */
export async function statisticsOverview(ctx: PluginExecutionContext, payload: Payload): Promise<StatisticsOverview> {
  const [enrollment, teachers] = await Promise.all([statisticsEnrollment(ctx, payload, false), statisticsTeachers(ctx, payload)]);
  return {
    period: enrollment.period,
    enrolled: enrollment.enrolled,
    change: enrollment.change,
    teachers: teachers.teachers,
    groupsWithoutAssignment: teachers.assignments.groupsWithoutAssignment,
    quality: {
      demoExcluded: {
        programs: enrollment.quality.demoExcluded.programs,
        groups: Math.max(enrollment.quality.demoExcluded.groups, teachers.quality.demoExcluded.groups),
        courses: 0,
        students: enrollment.quality.demoExcluded.students,
      },
      unavailableSources: [...new Set([...enrollment.quality.unavailableSources, ...teachers.quality.unavailableSources])].sort(),
    },
  };
}

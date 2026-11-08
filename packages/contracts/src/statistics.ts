import { z } from 'zod';
import type { PluginExecutionContext } from './plugin';

/**
 * Statistics module contracts (/statistics/*, the `statistics` feature).
 *
 * Every figure is computed by an SQL aggregate in the plugin that owns the
 * table, composed by the analytics plugin — never by loading a whole list and
 * counting it in JavaScript (what the older /analytics roll-up still does).
 *
 * Rules every response follows:
 *  - A figure that cannot be computed is `value: null` with a `status` and a
 *    `reason` code — never a zero standing in for "unknown".
 *  - Every rate carries its denominator `n`; below STATISTICS_MIN_SAMPLE the
 *    rate is withheld (`insufficient`) rather than shown as a misleading %.
 *  - No names, e-mails or identifiers of students in any payload: only counts,
 *    and group/programme/course labels.
 *  - Money is a plain number in TND (payments__payment.amount is always TND);
 *    formatting is the presentation layer's job.
 */

/** Below this many observations a rate is withheld, not shown. */
export const STATISTICS_MIN_SAMPLE = 20;

/** Below this many people a nationality is folded into "other" (small-cell suppression). */
export const STATISTICS_MIN_GROUP = 3;

/**
 * The markers scripts/seed-demo-everything.mjs puts on everything it creates
 * (its rollback keys on exactly these). Statistics exclude rows carrying them,
 * and rows hanging off them (a demo cohort's grades and attendance), so fake
 * data never reaches a real school's figures. Matched as exact prefixes /
 * domain, never by resemblance.
 */
export const DEMO_MARKERS = {
  namePrefix: '[DEMO]',
  codePrefix: 'DEMO-',
  emailDomain: 'demo-eduscola.example',
} as const;

export const STATISTICS_SECTIONS = ['overview', 'enrollment', 'teachers', 'grades', 'attendance', 'finance'] as const;
export type StatisticsSection = (typeof STATISTICS_SECTIONS)[number];

/** Query string of every /statistics/* route. Ids are numeric (BigInt ids rendered as text). */
export const StatisticsQuerySchema = z.object({
  academicYearId: z.string().regex(/^\d{1,18}$/, 'academicYearId must be a numeric id').optional(),
});
export type StatisticsQuery = z.infer<typeof StatisticsQuerySchema>;

export const METRIC_STATUSES = ['ok', 'insufficient', 'unavailable'] as const;
export type MetricStatus = (typeof METRIC_STATUSES)[number];

/**
 * Why a metric is not `ok`. Codes, not sentences: the SPA owns the wording in
 * both languages.
 */
export const METRIC_REASONS = [
  'no_academic_year',
  'no_previous_year',
  'small_sample',
  'no_data',
  'source_unavailable',
  'unassigned_pairs_not_derivable',
  'final_results_not_reliable',
  'inconsistent_sources',
] as const;
export type MetricReason = (typeof METRIC_REASONS)[number];

export const MetricSchema = z.object({
  value: z.number().nullable(),
  n: z.number().int().nonnegative(),
  status: z.enum(METRIC_STATUSES),
  reason: z.enum(METRIC_REASONS).optional(),
});
export type Metric = z.infer<typeof MetricSchema>;

export const StatisticsPeriodSchema = z.object({
  academicYearId: z.string().nullable(),
  academicYearName: z.string().nullable(),
  previousAcademicYearId: z.string().nullable(),
  previousAcademicYearName: z.string().nullable(),
});
export type StatisticsPeriod = z.infer<typeof StatisticsPeriodSchema>;

/** What was left out of the figures, and which sources could not be reached. */
export const StatisticsQualitySchema = z.object({
  demoExcluded: z.object({
    programs: z.number().int().nonnegative(),
    groups: z.number().int().nonnegative(),
    courses: z.number().int().nonnegative(),
    students: z.number().int().nonnegative(),
  }),
  /** Plugins whose aggregate failed or timed out — their figures are `unavailable`, not zero. */
  unavailableSources: z.array(z.string()),
});
export type StatisticsQuality = z.infer<typeof StatisticsQualitySchema>;

const CountItemSchema = z.object({ id: z.string(), name: z.string().nullable(), count: z.number().int().nonnegative() });
export type StatisticsCountItem = z.infer<typeof CountItemSchema>;

export const GENDER_KEYS = ['female', 'male', 'other', 'unspecified'] as const;
export type GenderKey = (typeof GENDER_KEYS)[number];

/** Nationality bucket: a raw value, or one of the two synthetic keys. */
export const NATIONALITY_OTHER = '__other';
export const NATIONALITY_UNSPECIFIED = '__unspecified';

export const StatisticsEnrollmentSchema = z.object({
  period: StatisticsPeriodSchema,
  /** Distinct people enrolled in the year (person_id; a row without one counts once). */
  enrolled: MetricSchema,
  /** Enrollment rows behind `enrolled` — differs when a person has several rows in a year. */
  enrollmentRows: z.number().int().nonnegative(),
  previousEnrolled: MetricSchema,
  /** (enrolled − previousEnrolled) / previousEnrolled. */
  change: MetricSchema,
  /** People enrolled in Y−1 and again in Y ÷ people enrolled in Y−1 (matched on person_id). */
  reEnrollment: MetricSchema,
  byProgram: z.array(CountItemSchema),
  byGroup: z.array(CountItemSchema),
  gender: z.array(z.object({ key: z.enum(GENDER_KEYS), count: z.number().int().nonnegative() })),
  nationality: z.array(z.object({ key: z.string(), count: z.number().int().nonnegative() })),
  quality: StatisticsQualitySchema,
});
export type StatisticsEnrollment = z.infer<typeof StatisticsEnrollmentSchema>;

export const ASSIGNMENT_BUCKETS = ['1', '2', '3-4', '5+'] as const;

export const StatisticsTeachersSchema = z.object({
  period: StatisticsPeriodSchema,
  /** Distinct teachers who are members of the year (teachers__teacher_year). */
  teachers: MetricSchema,
  previousTeachers: MetricSchema,
  assignments: z.object({
    /** Recorded (group, subject) → teacher assignments for the year's groups. */
    pairs: z.number().int().nonnegative(),
    teachersAssigned: z.number().int().nonnegative(),
    /** Groups (classes, or cohorts) of the year. */
    groupsInYear: z.number().int().nonnegative(),
    /** Groups of the year with NO recorded subject assignment at all; n = groupsInYear. */
    groupsWithoutAssignment: MetricSchema,
    perTeacher: z.array(z.object({ bucket: z.enum(ASSIGNMENT_BUCKETS), teachers: z.number().int().nonnegative() })),
  }),
  /**
   * (group, subject) pairs with no teacher. Always `unavailable` today: the
   * expected pairs are derived on read from the programme plan and most
   * courses are not linked to one, so the missing ones cannot be listed.
   */
  unassignedPairs: MetricSchema,
  quality: StatisticsQualitySchema,
});
export type StatisticsTeachers = z.infer<typeof StatisticsTeachersSchema>;

/** CC note bins: [0,4) [4,8) [8,12) [12,16) [16,20] — lower bound inclusive, the last bin closed. */
export const CC_BINS = [
  { from: 0, to: 4 },
  { from: 4, to: 8 },
  { from: 8, to: 12 },
  { from: 12, to: 16 },
  { from: 16, to: 20 },
] as const;

export const StatisticsGradesSchema = z.object({
  period: StatisticsPeriodSchema,
  /** Recorded (group, subject) assignments with at least one CC mark; n = assignments. */
  pairCoverage: MetricSchema,
  /** Enrolled people with at least one CC mark; n = enrolled people. */
  studentCoverage: MetricSchema,
  /**
   * One CC note per (student, group, subject): Σ(value × coefficient) / Σ coefficient
   * over its cc + project marks — the Saisie des notes CC formula.
   */
  ccNotes: z.object({
    n: z.number().int().nonnegative(),
    mean: MetricSchema,
    bins: z.array(z.object({ from: z.number(), to: z.number(), count: z.number().int().nonnegative() })),
    status: z.enum(METRIC_STATUSES),
    reason: z.enum(METRIC_REASONS).optional(),
  }),
  /** Exam marks recorded for the year — context for why final results are withheld. */
  examMarks: z.number().int().nonnegative(),
  /** Final averages / pass rates: withheld until exam marks and deliberations exist. */
  finalResults: MetricSchema,
  quality: StatisticsQualitySchema,
});
export type StatisticsGrades = z.infer<typeof StatisticsGradesSchema>;

export const StatisticsAttendanceSchema = z.object({
  period: StatisticsPeriodSchema,
  /** present / (present + absent); a justified absence is still an absence. n = records. */
  rate: MetricSchema,
  sessions: z.number().int().nonnegative(),
  present: z.number().int().nonnegative(),
  absent: z.number().int().nonnegative(),
  justified: z.number().int().nonnegative(),
  byGroup: z.array(z.object({
    id: z.string(), name: z.string().nullable(),
    present: z.number().int().nonnegative(), absent: z.number().int().nonnegative(),
    rate: MetricSchema,
  })),
  byMonth: z.array(z.object({ month: z.string(), present: z.number().int().nonnegative(), absent: z.number().int().nonnegative() })),
  quality: StatisticsQualitySchema,
});
export type StatisticsAttendance = z.infer<typeof StatisticsAttendanceSchema>;

export const StatisticsFinanceSchema = z.object({
  period: StatisticsPeriodSchema,
  currency: z.literal('TND'),
  /** Σ amount of incoming, non-cancelled charges. */
  billed: z.number(),
  /** Paid charges in full + receipts against unsettled charges (capped at the charge). Refunds are NOT netted here. */
  collected: z.number(),
  /** Σ max(amount − receipts, 0) over unsettled charges — payments.getSummary's totalDue. billed = collected + outstanding. */
  outstanding: z.number(),
  /** Paid refunds (direction 'out'), shown beside — not inside — collected. */
  refunded: z.number(),
  collectionRate: MetricSchema,
  overdue: z.object({ amount: z.number(), count: z.number().int().nonnegative() }),
  charges: z.number().int().nonnegative(),
  byFeeType: z.array(z.object({ feeType: z.string(), billed: z.number(), collected: z.number(), outstanding: z.number() })),
  /** billed by due-date month, collected by payment / receipt month. */
  byMonth: z.array(z.object({ month: z.string(), billed: z.number(), collected: z.number() })),
  /** 'partial' charges with no receipt: their paid share is unknown, so they count as fully outstanding. */
  partialWithoutReceipts: z.number().int().nonnegative(),
  quality: StatisticsQualitySchema,
});
export type StatisticsFinance = z.infer<typeof StatisticsFinanceSchema>;

export const StatisticsOverviewSchema = z.object({
  period: StatisticsPeriodSchema,
  enrolled: MetricSchema,
  change: MetricSchema,
  teachers: MetricSchema,
  groupsWithoutAssignment: MetricSchema,
  quality: StatisticsQualitySchema,
});
export type StatisticsOverview = z.infer<typeof StatisticsOverviewSchema>;

/**
 * Bus payload the analytics plugin hands each owning plugin's `stats*` op:
 * the year(s) and the ids to leave out (demo world). Ids are TEXT, as every
 * cross-plugin reference is.
 */
export const StatsScopeSchema = z.object({
  academicYearId: z.string().min(1),
  previousAcademicYearId: z.string().min(1).nullable().optional(),
  exclude: z.object({
    programIds: z.array(z.string()).default([]),
    groupIds: z.array(z.string()).default([]),
    courseIds: z.array(z.string()).default([]),
    studentIds: z.array(z.string()).default([]),
  }).default({}),
});
export type StatsScope = z.infer<typeof StatsScopeSchema>;

/** Payload of every plugin's `statsMeta` op: label these ids; demo ids always come back. */
export const StatsMetaSchema = z.object({ ids: z.array(z.string()).max(5000).default([]) });
export type StatsMetaDto = z.infer<typeof StatsMetaSchema>;
export interface StatsMetaResponse {
  names: Record<string, string>;
  demoIds: string[];
}

/** Helpers shared by the plugins and the composer so the rules exist once. */
export function metric(value: number | null, n: number, reason?: MetricReason): Metric {
  if (value === null) return { value: null, n, status: reason === 'small_sample' ? 'insufficient' : 'unavailable', reason: reason ?? 'no_data' };
  return { value, n, status: 'ok' };
}

/** A rate num/den, withheld below STATISTICS_MIN_SAMPLE and null on an empty denominator. */
export function rateMetric(num: number, den: number, minSample: number = STATISTICS_MIN_SAMPLE): Metric {
  if (den <= 0) return { value: null, n: 0, status: 'unavailable', reason: 'no_data' };
  if (den < minSample) return { value: null, n: den, status: 'insufficient', reason: 'small_sample' };
  return { value: num / den, n: den, status: 'ok' };
}

/**
 * Upper bound on any one statistics query, below the bus's 5 s request
 * timeout: when the caller has already given up, the query must not keep a
 * connection busy on the tenant's database.
 */
export const STATISTICS_STATEMENT_TIMEOUT = '4s';

/**
 * Run a plugin's statistics queries in one transaction with a transaction-local
 * `statement_timeout` (SET LOCAL ends with the transaction, so the pooled
 * connection goes back unchanged). Read-only by use: nothing is written and no
 * event is staged. A query that fails aborts the transaction, so callers probe
 * optional tables with to_regclass() rather than by catching an error.
 */
export function withStatsTimeout<T>(
  ctx: PluginExecutionContext,
  fn: (db: { query: <R = Record<string, unknown>>(sql: string, params?: unknown[]) => Promise<R[]> }) => Promise<T>,
  /** `allYears`: a year-over-year figure reads the tenant's base schema, which spans every academic year. */
  opts?: { allYears?: boolean },
): Promise<T> {
  return ctx.tx(async (t) => {
    await t.query(`SELECT set_config('statement_timeout', $1, true)`, [STATISTICS_STATEMENT_TIMEOUT]);
    return fn({ query: <R,>(sql: string, params?: unknown[]) => t.query<R>(sql, params) as Promise<R[]> });
  }, opts);
}

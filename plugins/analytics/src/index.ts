import {
  PluginModule,
  PluginRegistration,
  PluginExecutionContext,
  AnalyticsResponse,
  DashboardStatsResponse,
  DashboardUpcomingEvent,
} from '@eduscola/contracts';
import {
  statisticsAttendance,
  statisticsEnrollment,
  statisticsFinance,
  statisticsGrades,
  statisticsOverview,
  statisticsTeachers,
} from './statistics';

/**
 * Analytics — cross-platform roll-up computed entirely over the bus (each list
 * is tenant-scoped, so isolation is automatic). Imports no other plugin and
 * touches no DB. Every source is best-effort: a missing/disabled plugin yields
 * an empty slice rather than failing the whole report.
 */

async function listFrom(
  ctx: PluginExecutionContext,
  plugin: string,
  op: string,
  key: string,
  payload: Record<string, unknown> = {},
): Promise<any[]> {
  try {
    const res = await ctx.request(plugin, op, 1, payload);
    if (res.ok) return ((res.payload as Record<string, unknown>)[key] as Array<Record<string, unknown>>) ?? [];
  } catch {
    /* ignore */
  }
  return [];
}

/** The tenant's active academic year id, or null (no years, or scheduling unavailable). */
async function activeYearId(ctx: PluginExecutionContext): Promise<string | null> {
  try {
    const res = await ctx.request('scheduling', 'getActiveYear', 1, {});
    const year = res.ok ? (res.payload as { year?: { id?: unknown } | null }).year : null;
    return year?.id != null ? String(year.id) : null;
  } catch {
    return null;
  }
}

/**
 * 'YYYY-MM' for a date the bus may hand over as a string OR a Date. A Date must
 * not go through String(): that yields "Tue Jan 14 2025 …", whose first seven
 * characters are "Tue Jan" — which bucketed students by weekday+month.
 */
function monthKey(d: unknown): string | null {
  if (d instanceof Date) {
    if (Number.isNaN(d.getTime())) return null;
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
  }
  const s = String(d);
  return /^\d{4}-\d{2}/.test(s) ? s.slice(0, 7) : null;
}

/** Bucket rows into { month: 'YYYY-MM', ... } sorted ascending. */
function byMonth<T>(rows: T[], dateOf: (r: T) => unknown, reduce: (acc: number, r: T) => number): Array<{ month: string; count: number }> {
  const m = new Map<string, number>();
  for (const r of rows) {
    const d = dateOf(r);
    if (!d) continue;
    const month = monthKey(d);
    if (!month) continue;
    m.set(month, reduce(m.get(month) ?? 0, r));
  }
  return [...m.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([month, count]) => ({ month, count }));
}

const analytics: PluginModule = {
  manifest: {
    id: 'analytics',
    name: 'Analytics',
    version: '0.1.0',
    dependencies: [],
    data: { namespace: 'analytics' },
    publishes: [],
    subscribes: [],
    rpc: [
      { operation: 'getAnalytics', version: 1 },
      { operation: 'getDashboardStats', version: 1 },
      { operation: 'getUpcomingEvents', version: 1 },
      { operation: 'getStatisticsOverview', version: 1 },
      { operation: 'getStatisticsEnrollment', version: 1 },
      { operation: 'getStatisticsTeachers', version: 1 },
      { operation: 'getStatisticsGrades', version: 1 },
      { operation: 'getStatisticsAttendance', version: 1 },
      { operation: 'getStatisticsFinance', version: 1 },
    ],
    entitlement: 'analytics',
    marketplace: {
      displayName: 'Analytics',
      description: 'Explore institution-wide academic and operational analytics.',
      category: 'research',
      features: ['ai', 'statistics'],
      subscriptionFeature: 'ai',
    },
    migrations: [], // owns no data — pure aggregation over the bus
  },

  register(reg: PluginRegistration): void {
    // The Statistics module (/statistics/*): SQL aggregates from the owning
    // plugins, composed in ./statistics — see that file. getAnalytics below is
    // the older list-and-count roll-up, left as it is for the dashboard.
    const statsPayload = (p: unknown) => (p ?? {}) as Record<string, unknown>;
    reg.onRequest('getStatisticsOverview', 1, (p, ctx) => statisticsOverview(ctx, statsPayload(p)));
    reg.onRequest('getStatisticsEnrollment', 1, (p, ctx) => statisticsEnrollment(ctx, statsPayload(p)));
    reg.onRequest('getStatisticsTeachers', 1, (p, ctx) => statisticsTeachers(ctx, statsPayload(p)));
    reg.onRequest('getStatisticsGrades', 1, (p, ctx) => statisticsGrades(ctx, statsPayload(p)));
    reg.onRequest('getStatisticsAttendance', 1, (p, ctx) => statisticsAttendance(ctx, statsPayload(p)));
    reg.onRequest('getStatisticsFinance', 1, (p, ctx) => statisticsFinance(ctx, statsPayload(p)));

    reg.onRequest('getAnalytics', 1, async (payload, ctx) => {
      const today = new Date().toISOString().slice(0, 10);

      // Year-scoped like the rest of the Dashboard. No year given → the ACTIVE
      // year, not all-time (the report used to ignore the header selector);
      // all-time only when the tenant has no active year at all. Teachers are
      // per-year by MEMBERSHIP (teachers__teacher_year), so they follow too.
      const requested = (payload as { academicYearId?: unknown } | undefined)?.academicYearId;
      const academicYearId = requested != null && String(requested).trim() ? String(requested).trim() : await activeYearId(ctx);
      const yearFilter = academicYearId ? { academicYearId } : {};

      const [students, teachers, courses, classes, payments, sessions, grades] = await Promise.all([
        listFrom(ctx, 'students', 'list', 'students', yearFilter),
        listFrom(ctx, 'teachers', 'list', 'teachers', yearFilter),
        listFrom(ctx, 'courses', 'list', 'courses', yearFilter),
        listFrom(ctx, 'classes', 'list', 'classes', yearFilter),
        listFrom(ctx, 'payments', 'list', 'payments', yearFilter),
        listFrom(ctx, 'attendance', 'listSessions', 'sessions', yearFilter),
        listFrom(ctx, 'grades', 'list', 'grades', yearFilter),
      ]);

      // --- finance ---
      const paid = payments.filter((p) => p.status === 'paid');
      const unpaid = payments.filter((p) => p.status !== 'paid');
      const overdue = unpaid.filter((p) => String(p.dueDate ?? '') < today);
      const totalCollected = paid.reduce((s, p) => s + Number(p.amount ?? 0), 0);
      const totalDue = unpaid.reduce((s, p) => s + Number(p.amount ?? 0), 0);

      // --- attendance ---
      let present = 0;
      let absent = 0;
      const classAgg = new Map<string, { p: number; a: number }>();
      for (const s of sessions) {
        present += Number(s.presentCount ?? 0);
        absent += Number(s.absentCount ?? 0);
        const name = s.className ?? '—';
        const agg = classAgg.get(name) ?? { p: 0, a: 0 };
        agg.p += Number(s.presentCount ?? 0);
        agg.a += Number(s.absentCount ?? 0);
        classAgg.set(name, agg);
      }
      const overallRate = present + absent > 0 ? present / (present + absent) : 0;
      const byClass = [...classAgg.entries()].map(([className, { p, a }]) => ({ className, rate: p + a > 0 ? p / (p + a) : 0 }));

      // --- grades (values are out of 20; A≥16, B≥14, C≥12, D≥10, F<10) ---
      const distribution = { A: 0, B: 0, C: 0, D: 0, F: 0 };
      let gradeSum = 0;
      for (const g of grades) {
        const v = Number(g.value ?? 0);
        gradeSum += v;
        if (v >= 16) distribution.A++;
        else if (v >= 14) distribution.B++;
        else if (v >= 12) distribution.C++;
        else if (v >= 10) distribution.D++;
        else distribution.F++;
      }
      const averageGrade = grades.length ? Math.round((gradeSum / grades.length) * 100) / 100 : 0;

      const response: AnalyticsResponse = {
        summary: {
          totalStudents: students.length,
          totalTeachers: teachers.length,
          totalClasses: classes.length,
          totalCourses: courses.length,
          totalPayments: payments.length,
          totalOverduePayments: overdue.length,
        },
        trends: {
          studentsOverTime: byMonth(students, (s) => s.created_at, (acc) => acc + 1),
          paymentsOverTime: byMonth(payments, (p) => p.dueDate, (acc, p) => acc + Number(p.amount ?? 0)).map((x) => ({ month: x.month, amount: Math.round(x.count * 100) / 100 })),
        },
        attendance: { overallRate: Math.round(overallRate * 1000) / 1000, byClass },
        grades: { averageGrade, distribution },
        finance: { totalCollected: Math.round(totalCollected * 100) / 100, totalDue: Math.round(totalDue * 100) / 100, overdueCount: overdue.length },
      };
      return { analytics: response };
    });

    // Enrolments per program, pass/fail rate, nationality breakdown — the
    // Tableau de bord's "Student Statistics" widget. Deliberately a SEPARATE op
    // from getAnalytics (not enterprise-gated at the gateway) so the base
    // dashboard works on every tier even when 'ai' is locked.
    reg.onRequest('getDashboardStats', 1, async (payload, ctx) => {
      const p = (payload ?? {}) as { academicYearId?: string };
      const yearFilter = p.academicYearId ? { academicYearId: p.academicYearId } : {};

      const [students, programs, grades] = await Promise.all([
        listFrom(ctx, 'students', 'list', 'students', yearFilter),
        listFrom(ctx, 'programs', 'list', 'programs'),
        listFrom(ctx, 'grades', 'list', 'grades', yearFilter),
      ]);
      const active = students.filter((s) => !s.is_cancelled);

      const programNames = new Map<string, string>(programs.map((pr) => [String(pr.id), String(pr.name ?? pr.id)]));
      const byProgramCount = new Map<string, number>();
      const nationalityCount = new Map<string, number>();
      for (const s of active) {
        const programId = s.program_id != null ? String(s.program_id) : null;
        if (programId) byProgramCount.set(programId, (byProgramCount.get(programId) ?? 0) + 1);
        // Title-cased for grouping only (never written back) — free-text imports
        // carry the same nationality in mixed casing (e.g. "Tchadienne" and
        // "TCHADIENNE"), which would otherwise split one slice of the pie into two.
        const raw = s.nationality != null ? String(s.nationality).trim() : '';
        const nationality = raw ? raw.charAt(0).toUpperCase() + raw.slice(1).toLowerCase() : 'Unknown';
        nationalityCount.set(nationality, (nationalityCount.get(nationality) ?? 0) + 1);
      }
      const byProgram = [...byProgramCount.entries()]
        .map(([programId, count]) => ({ programId, programName: programNames.get(programId) ?? programId, count }))
        .sort((a, b) => b.count - a.count);
      const nationality = [...nationalityCount.entries()]
        .map(([n, count]) => ({ nationality: n, count }))
        .sort((a, b) => b.count - a.count);

      // Same pass cutoff as getAnalytics' grade distribution (F band is <10/20).
      const passed = grades.filter((g) => Number(g.value ?? 0) >= 10).length;
      const totalGrades = grades.length;

      const response: DashboardStatsResponse = {
        enrolments: { total: active.length, byProgram },
        successRate: { totalGrades, passed, rate: totalGrades ? Math.round((passed / totalGrades) * 1000) / 1000 : 0 },
        nationality,
      };
      return { stats: response };
    });

    // Merged upcoming calendar events + exams + recent announcements (published
    // blog posts) — the Tableau de bord's "University Calendar" widget.
    reg.onRequest('getUpcomingEvents', 1, async (payload, ctx): Promise<Record<string, unknown>> => {
      const p = (payload ?? {}) as { academicYearId?: string; days?: number; limit?: number };
      const yearFilter = p.academicYearId ? { academicYearId: p.academicYearId } : {};
      const limit = p.limit ?? 10;
      const days = p.days ?? 30;

      const today = new Date();
      const from = today.toISOString().slice(0, 10);
      const horizonDate = new Date(today);
      horizonDate.setDate(horizonDate.getDate() + days);
      const to = horizonDate.toISOString().slice(0, 10);
      // Announcements aren't date-ranged (a post is published once) — surface
      // only ones published in the recent past so the widget doesn't dredge up
      // the whole blog archive.
      const sinceDate = new Date(today);
      sinceDate.setDate(sinceDate.getDate() - days);
      const since = sinceDate.toISOString().slice(0, 10);

      const [calEvents, exams, posts] = await Promise.all([
        listFrom(ctx, 'scheduling', 'listEvents', 'events', { from, to, ...yearFilter }),
        listFrom(ctx, 'exams', 'list', 'exams', { from, to, ...yearFilter }),
        listFrom(ctx, 'blog', 'list', 'posts', { publishedOnly: true, limit: 20 }),
      ]);

      const items: DashboardUpcomingEvent[] = [];
      for (const e of calEvents) {
        items.push({
          id: `event-${e.id}`,
          kind: 'event',
          title: String(e.title ?? ''),
          date: String(e.date ?? ''),
          time: e.startTime ? String(e.startTime) : null,
          meta: e.description ? String(e.description) : null,
          eventType: e.type ? String(e.type) : undefined,
        });
      }
      for (const ex of exams) {
        if (ex.status === 'cancelled') continue;
        items.push({
          id: `exam-${ex.id}`,
          kind: 'exam',
          title: String(ex.name ?? 'Exam'),
          date: String(ex.date ?? ''),
          time: ex.startTime ? String(ex.startTime) : null,
          meta: [ex.className, ex.room].filter((x) => x != null && String(x).trim()).join(' · ') || null,
        });
      }
      for (const post of posts) {
        const publishedAt = post.publishedAt ? String(post.publishedAt) : null;
        if (!publishedAt || publishedAt.slice(0, 10) < since) continue;
        items.push({
          id: `post-${post.id}`,
          kind: 'announcement',
          title: String(post.title ?? ''),
          date: publishedAt.slice(0, 10),
          time: null,
          meta: post.excerpt ? String(post.excerpt) : null,
        });
      }

      // Events/exams are future-dated (soonest first); announcements are
      // past-dated (most recent first) — sorting the whole set ascending would
      // bury "what's coming up" under old news, so the two halves sort
      // separately and upcoming leads.
      const key = (x: DashboardUpcomingEvent) => `${x.date}T${x.time ?? '00:00'}`;
      const upcoming = items.filter((x) => x.date >= from).sort((a, b) => key(a).localeCompare(key(b)));
      const past = items.filter((x) => x.date < from).sort((a, b) => key(b).localeCompare(key(a)));
      // A fresh object literal (not a named-type variable) satisfies the RPC
      // handler's Record<string, unknown> return type — see getAnalytics above.
      return { events: [...upcoming, ...past].slice(0, limit) as DashboardUpcomingEvent[] };
    });
  },
};

export default analytics;

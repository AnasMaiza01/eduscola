import { PluginModule, PluginRegistration, PluginExecutionContext, AnalyticsResponse } from '@eduscola/contracts';

/**
 * Analytics — cross-platform roll-up computed entirely over the bus (each list
 * is tenant-scoped, so isolation is automatic). Imports no other plugin and
 * touches no DB. Every source is best-effort: a missing/disabled plugin yields
 * an empty slice rather than failing the whole report.
 */

async function listFrom(ctx: PluginExecutionContext, plugin: string, op: string, key: string): Promise<any[]> {
  try {
    const res = await ctx.request(plugin, op, 1, {});
    if (res.ok) return ((res.payload as Record<string, unknown>)[key] as Array<Record<string, unknown>>) ?? [];
  } catch {
    /* ignore */
  }
  return [];
}

/** Bucket rows into { month: 'YYYY-MM', ... } sorted ascending. */
function byMonth<T>(rows: T[], dateOf: (r: T) => string | null | undefined, reduce: (acc: number, r: T) => number): Array<{ month: string; count: number }> {
  const m = new Map<string, number>();
  for (const r of rows) {
    const d = dateOf(r);
    if (!d) continue;
    const month = String(d).slice(0, 7);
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
    rpc: [{ operation: 'getAnalytics', version: 1 }],
    entitlement: 'analytics',
    migrations: [], // owns no data — pure aggregation over the bus
  },

  register(reg: PluginRegistration): void {
    reg.onRequest('getAnalytics', 1, async (_payload, ctx) => {
      const today = new Date().toISOString().slice(0, 10);

      const [students, teachers, courses, classes, payments, sessions, grades] = await Promise.all([
        listFrom(ctx, 'students', 'list', 'students'),
        listFrom(ctx, 'teachers', 'list', 'teachers'),
        listFrom(ctx, 'courses', 'list', 'courses'),
        listFrom(ctx, 'classes', 'list', 'classes'),
        listFrom(ctx, 'payments', 'list', 'payments'),
        listFrom(ctx, 'attendance', 'listSessions', 'sessions'),
        listFrom(ctx, 'grades', 'list', 'grades'),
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
  },
};

export default analytics;

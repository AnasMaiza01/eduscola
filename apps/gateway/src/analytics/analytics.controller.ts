import { Controller, Get, Header, InternalServerErrorException, Query, UseGuards } from '@nestjs/common';
import { EventBus, RequestContextService } from '@eduscola/bus';
import { AnalyticsResponse } from '@eduscola/contracts';
import { AuthGuard } from '../auth/auth.guard';
import { FeatureGuard } from '../auth/feature.guard';
import { Feature } from '../auth/feature.decorator';

/**
 * Analytics — GET /analytics (roll-up JSON) and GET /analytics/export?format=csv.
 * Enterprise-gated (@Feature('ai')). Forwards to the analytics plugin, which
 * aggregates over the bus.
 */
@Controller('analytics')
@UseGuards(AuthGuard, FeatureGuard)
@Feature('ai')
export class AnalyticsController {
  constructor(
    private readonly bus: EventBus,
    private readonly context: RequestContextService,
  ) {}

  /** `academicYearId` absent → the plugin resolves the active year (see getAnalytics). */
  private async fetch(academicYearId?: string): Promise<AnalyticsResponse> {
    const ctx = this.context.get();
    const res = await this.bus.request({
      targetPlugin: 'analytics',
      operation: 'getAnalytics',
      version: 1,
      tenantId: ctx.tenantId,
      source: 'gateway',
      correlationId: ctx.correlationId,
      payload: academicYearId ? { academicYearId } : {},
    });
    if (!res.ok) throw new InternalServerErrorException(res.error?.message ?? 'analytics failed');
    return (res.payload as { analytics: AnalyticsResponse }).analytics;
  }

  @Get()
  async get(@Query('academicYearId') academicYearId?: string) {
    return this.fetch(academicYearId); // AnalyticsResponse
  }

  @Get('export')
  @Header('Content-Type', 'text/csv; charset=utf-8')
  @Header('Content-Disposition', 'attachment; filename="analytics.csv"')
  async export(@Query('format') _format?: string, @Query('academicYearId') academicYearId?: string): Promise<string> {
    const a = await this.fetch(academicYearId);
    const rows: (string | number)[][] = [
      ['Section', 'Metric', 'Value'],
      ['Summary', 'Total students', a.summary.totalStudents],
      ['Summary', 'Total teachers', a.summary.totalTeachers],
      ['Summary', 'Total classes', a.summary.totalClasses],
      ['Summary', 'Total courses', a.summary.totalCourses],
      ['Summary', 'Total payments', a.summary.totalPayments],
      ['Summary', 'Overdue payments', a.summary.totalOverduePayments],
      ['Finance', 'Total collected (DT)', a.finance.totalCollected],
      ['Finance', 'Total due (DT)', a.finance.totalDue],
      ['Finance', 'Overdue count', a.finance.overdueCount],
      ['Attendance', 'Overall rate (%)', Math.round(a.attendance.overallRate * 100)],
      ['Grades', 'Average grade', a.grades.averageGrade],
      ['Grades', 'A (16-20)', a.grades.distribution.A],
      ['Grades', 'B (14-16)', a.grades.distribution.B],
      ['Grades', 'C (12-14)', a.grades.distribution.C],
      ['Grades', 'D (10-12)', a.grades.distribution.D],
      ['Grades', 'F (<10)', a.grades.distribution.F],
      ...a.attendance.byClass.map((c) => ['Attendance by class', c.className, `${Math.round(c.rate * 100)}%`]),
    ];
    return rows.map((r) => r.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(',')).join('\n') + '\n';
  }
}

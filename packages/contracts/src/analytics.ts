import { z } from 'zod';

/**
 * Analytics contracts. One aggregate call rolls up counts, trends, attendance,
 * grades and finance across the platform — computed over the bus by the
 * analytics plugin (no cross-plugin DB access). Enterprise-gated (@Feature('ai')).
 */

export const GetAnalyticsSchema = z.object({
  from: z.string().optional(),
  to: z.string().optional(),
});
export type GetAnalyticsDto = z.infer<typeof GetAnalyticsSchema>;

export interface AnalyticsResponse {
  summary: {
    totalStudents: number;
    totalTeachers: number;
    totalClasses: number;
    totalCourses: number;
    totalPayments: number;
    totalOverduePayments: number;
  };
  trends: {
    studentsOverTime: Array<{ month: string; count: number }>;
    paymentsOverTime: Array<{ month: string; amount: number }>;
  };
  attendance: {
    overallRate: number; // 0..1
    byClass: Array<{ className: string; rate: number }>;
  };
  grades: {
    averageGrade: number;
    distribution: { A: number; B: number; C: number; D: number; F: number };
  };
  finance: {
    totalCollected: number;
    totalDue: number;
    overdueCount: number;
  };
}

// ---------------------------------------------------------------------------
// Dashboard widgets — same "aggregate over the bus, best-effort per source"
// shape as AnalyticsResponse above, but scoped to what the home dashboard
// needs (and NOT enterprise-gated: the Tableau de bord is every tier's home
// page, so these two ops stay reachable without @Feature('ai')).
// ---------------------------------------------------------------------------

export const GetDashboardStatsSchema = z.object({
  academicYearId: z.string().min(1).optional(),
});
export type GetDashboardStatsDto = z.infer<typeof GetDashboardStatsSchema>;

export interface DashboardStatsResponse {
  enrolments: {
    total: number;
    byProgram: Array<{ programId: string; programName: string; count: number }>;
  };
  /** Pass = grade value >= 10/20, the same cutoff AnalyticsResponse.grades uses for its F band. */
  successRate: {
    totalGrades: number;
    passed: number;
    rate: number; // 0..1
  };
  nationality: Array<{ nationality: string; count: number }>;
}

export const GetDashboardUpcomingEventsSchema = z.object({
  academicYearId: z.string().min(1).optional(),
  days: z.number().int().positive().max(365).optional(), // horizon, default 30
  limit: z.number().int().positive().max(100).optional(), // default 10
});
export type GetDashboardUpcomingEventsDto = z.infer<typeof GetDashboardUpcomingEventsSchema>;

/** One merged, sortable row for the dashboard's "University Calendar" widget. */
export interface DashboardUpcomingEvent {
  id: string;
  kind: 'event' | 'exam' | 'announcement';
  title: string;
  date: string; // YYYY-MM-DD
  time: string | null; // HH:MM
  meta: string | null; // short secondary line (room/class, event type label, excerpt…)
  /** The scheduling calendar-event type ('holiday'|'exam'|'break'|'event'), only when kind==='event'. */
  eventType?: string;
}
export interface DashboardUpcomingEventsResponse {
  events: DashboardUpcomingEvent[];
}

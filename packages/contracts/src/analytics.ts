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

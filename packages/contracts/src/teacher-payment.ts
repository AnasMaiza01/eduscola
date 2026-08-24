import { z } from 'zod';
import { blankToUndefined } from './zod-optional-id';

/**
 * Teacher Payments contracts — teacher honoraria (offline payment recording).
 *
 * Two aggregates:
 *  - RATE: a teacher's hourly rate, effective from a date (history is kept).
 *  - PAYMENT: a recorded honorarium for a teacher over a period, with the total
 *    teaching hours and the computed amount.
 *
 * The amount can be auto-computed: totalHours (summed from the Classes plugin
 * over the bus) × the teacher's current ratePerHour. teacherId is a cross-plugin
 * reference stored as a plain string (NO DB FK); teacherName is resolved at read
 * time over the bus. Dates are 'YYYY-MM-DD' strings.
 *
 * Isolation is by SCHEMA: rows live in t_<tenant>.teacher_payments__rate and
 * t_<tenant>.teacher_payments__payment.
 */

/** Teacher payments are simply owed or settled (no partial). */
export const TEACHER_PAYMENT_STATUSES = ['unpaid', 'paid'] as const;
export type TeacherPaymentStatus = (typeof TEACHER_PAYMENT_STATUSES)[number];

/** How a teacher honorarium is paid out. */
export const TEACHER_PAYMENT_METHODS = ['cash', 'cheque', 'bank_transfer'] as const;
export type TeacherPaymentMethod = (typeof TEACHER_PAYMENT_METHODS)[number];

// --- rates ------------------------------------------------------------------

export const CreateTeacherRateSchema = z.object({
  teacherId: z.string().min(1),
  ratePerHour: z.number().positive(), // must be > 0
  effectiveDate: z.string().min(1),
});
export type CreateTeacherRateDto = z.infer<typeof CreateTeacherRateSchema>;

export const UpdateTeacherRateSchema = z
  .object({
    ratePerHour: z.number().positive().optional(),
    effectiveDate: z.string().min(1).optional(),
  })
  .refine((v) => Object.values(v).some((x) => x !== undefined), { message: 'at least one field is required' });
export type UpdateTeacherRateDto = z.infer<typeof UpdateTeacherRateSchema>;

export interface TeacherRateResponse {
  id: string;
  teacherId: string;
  teacherName: string | null;
  ratePerHour: number;
  effectiveDate: string;
  createdAt: string;
  updatedAt: string;
}

export const GetCurrentRateSchema = z.object({ teacherId: z.string().min(1) });
export type GetCurrentRateDto = z.infer<typeof GetCurrentRateSchema>;

// --- calculation ------------------------------------------------------------

export const CalculatePaymentSchema = z
  .object({
    teacherId: z.string().min(1),
    periodStart: z.string().min(1),
    periodEnd: z.string().min(1),
  })
  .refine((v) => v.periodStart < v.periodEnd, { message: 'periodStart must be before periodEnd', path: ['periodEnd'] });
export type CalculatePaymentDto = z.infer<typeof CalculatePaymentSchema>;

/** Result of calculateForPeriod: hours from Classes × the teacher's current rate. */
export interface CalculatePaymentResponse {
  teacherId: string;
  periodStart: string;
  periodEnd: string;
  totalHours: number;
  ratePerHour: number;
  amount: number;
}

// --- payments ---------------------------------------------------------------

export const CreateTeacherPaymentSchema = blankToUndefined(
  z
  .object({
    teacherId: z.string().min(1),
    amount: z.number().positive(),
    periodStart: z.string().min(1),
    periodEnd: z.string().min(1),
    totalHours: z.number().nonnegative(),
    description: z.string().min(1).optional(),
    status: z.enum(TEACHER_PAYMENT_STATUSES).default('unpaid'),
    paymentMethod: z.enum(TEACHER_PAYMENT_METHODS).default('cash'),
    /** The hourly rate SNAPSHOT this payslip was built on (kept for the record). */
    ratePerHour: z.number().positive().optional(),
    /**
     * Withheld from `amount` (social charges, tax, an advance being recovered).
     * `amount` stays the GROSS figure so the payslip can show gross, deductions
     * and net — storing net there instead would lose the gross irrecoverably.
     */
    deductions: z.number().nonnegative().default(0),
    /** Optional explicit invoice number; when omitted one is generated server-side. */
    invoiceNumber: z.string().min(1).optional(),
    academicYearId: z.string().min(1).optional(), // scheduling__academic_year id
  })
  .refine((v) => v.periodStart < v.periodEnd, { message: 'periodStart must be before periodEnd', path: ['periodEnd'] }),
);
export type CreateTeacherPaymentDto = z.infer<typeof CreateTeacherPaymentSchema>;

export const UpdateTeacherPaymentSchema = z
  .object({
    teacherId: z.string().min(1).optional(),
    amount: z.number().positive().optional(),
    periodStart: z.string().min(1).optional(),
    periodEnd: z.string().min(1).optional(),
    totalHours: z.number().nonnegative().optional(),
    description: z.string().min(1).nullable().optional(),
    status: z.enum(TEACHER_PAYMENT_STATUSES).optional(),
    paymentMethod: z.enum(TEACHER_PAYMENT_METHODS).optional(),
    ratePerHour: z.number().positive().optional(),
    deductions: z.number().nonnegative().optional(),
    invoiceNumber: z.string().min(1).optional(),
    paymentDate: z.string().min(1).nullable().optional(),
  })
  .refine((v) => Object.values(v).some((x) => x !== undefined), { message: 'at least one field is required' })
  .refine((v) => v.periodStart === undefined || v.periodEnd === undefined || v.periodStart < v.periodEnd, {
    message: 'periodStart must be before periodEnd',
    path: ['periodEnd'],
  });
export type UpdateTeacherPaymentDto = z.infer<typeof UpdateTeacherPaymentSchema>;

/** Mark a teacher payment settled. paymentDate defaults to today server-side. */
export const MarkTeacherPaymentSchema = z.object({
  paymentId: z.string().min(1),
  paymentDate: z.string().min(1).optional(),
});
export type MarkTeacherPaymentDto = z.infer<typeof MarkTeacherPaymentSchema>;

export interface TeacherPaymentResponse {
  id: string;
  teacherId: string;
  teacherName: string | null;
  amount: number;
  periodStart: string;
  periodEnd: string;
  totalHours: number;
  description: string | null;
  status: TeacherPaymentStatus;
  paymentMethod: TeacherPaymentMethod;
  /** The hourly rate this payslip was computed from (snapshot, may be null for legacy rows). */
  ratePerHour: number | null;
  /** Withheld from `amount` (which is GROSS). 0 on legacy rows. */
  deductions: number;
  /** `amount - deductions`, computed on read — never stored, so it cannot drift. */
  netAmount: number;
  /** Unique payslip/invoice number (auto-generated `TP-YYYY-######` unless provided). */
  invoiceNumber: string | null;
  paymentDate: string | null;
  /** Null while live; set on soft-delete. Soft-deleted rows are hidden everywhere. */
  deletedAt: string | null;
  academicYearId: string | null;
  createdAt: string;
  updatedAt: string;
}

/** All unpaid payments for the tenant. */
export const GetPendingPaymentsSchema = z.object({}).passthrough();
export type GetPendingPaymentsDto = z.infer<typeof GetPendingPaymentsSchema>;

export const GetTeacherPaymentsByPeriodSchema = z.object({
  teacherId: z.string().min(1),
  from: z.string().min(1),
  to: z.string().min(1),
  academicYearId: z.string().min(1).optional(),
});
export type GetTeacherPaymentsByPeriodDto = z.infer<typeof GetTeacherPaymentsByPeriodSchema>;

/** Summary for the whole tenant, or scoped to one teacher when teacherId is given. */
export const GetTeacherPaymentSummarySchema = z.object({ teacherId: z.string().min(1).optional(), academicYearId: z.string().min(1).optional() });
export type GetTeacherPaymentSummaryDto = z.infer<typeof GetTeacherPaymentSummarySchema>;

export interface TeacherPaymentSummaryResponse {
  totalUnpaid: number;
  totalPaid: number;
  pendingCount: number;
}

// --- fee configurations -------------------------------------------------
//
// A reusable, NAMED pay-rate template (iteam parity, database-parity-report.md
// §C.3) — distinct from the per-teacher rate history above. An Admin defines
// e.g. "Vacataire — Doctorat" once (hourly, a rate, optionally matched by
// qualification/teacherType) and reuses it across many teachers, instead of
// setting each teacher's rate individually.

export const FEE_CALCULATION_TYPES = ['hourly', 'monthly', 'fixed'] as const;
export type FeeCalculationType = (typeof FEE_CALCULATION_TYPES)[number];

export const CreateTeacherFeeConfigurationSchema = z
  .object({
    name: z.string().min(1),
    description: z.string().min(1).optional(),
    calculationType: z.enum(FEE_CALCULATION_TYPES).default('hourly'),
    qualification: z.string().min(1).optional(),
    teacherType: z.string().min(1).optional(),
    hourlyRate: z.number().positive().optional(),
    monthlySalary: z.number().positive().optional(),
    fixedAmount: z.number().positive().optional(),
    academicYearId: z.string().min(1).optional(),
    isActive: z.boolean().default(true),
  })
  .refine(
    (v) =>
      (v.calculationType === 'hourly' && v.hourlyRate != null) ||
      (v.calculationType === 'monthly' && v.monthlySalary != null) ||
      (v.calculationType === 'fixed' && v.fixedAmount != null),
    { message: 'the rate matching calculationType (hourlyRate / monthlySalary / fixedAmount) is required' },
  );
export type CreateTeacherFeeConfigurationDto = z.infer<typeof CreateTeacherFeeConfigurationSchema>;

export const UpdateTeacherFeeConfigurationSchema = z
  .object({
    name: z.string().min(1).optional(),
    description: z.string().min(1).nullable().optional(),
    calculationType: z.enum(FEE_CALCULATION_TYPES).optional(),
    qualification: z.string().min(1).nullable().optional(),
    teacherType: z.string().min(1).nullable().optional(),
    hourlyRate: z.number().positive().nullable().optional(),
    monthlySalary: z.number().positive().nullable().optional(),
    fixedAmount: z.number().positive().nullable().optional(),
    academicYearId: z.string().min(1).nullable().optional(),
    isActive: z.boolean().optional(),
  })
  .refine((v) => Object.values(v).some((x) => x !== undefined), { message: 'at least one field is required' });
export type UpdateTeacherFeeConfigurationDto = z.infer<typeof UpdateTeacherFeeConfigurationSchema>;

export interface TeacherFeeConfigurationResponse {
  id: string;
  name: string;
  description: string | null;
  calculationType: FeeCalculationType;
  qualification: string | null;
  teacherType: string | null;
  hourlyRate: number | null;
  monthlySalary: number | null;
  fixedAmount: number | null;
  academicYearId: string | null;
  isActive: boolean;
  deletedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

import { z } from 'zod';

/**
 * Student payment contracts — OFFLINE payment tracking (no gateway integration).
 * A manager records payments manually (cash / transfer / cheque); students view
 * their history. A payment belongs to a student (cross-plugin reference stored as
 * a plain string — NO DB FK; studentName is resolved at read time over the bus),
 * has an amount, a due date, and a status. `dueDate`/`paymentDate` are
 * 'YYYY-MM-DD' strings.
 *
 * Isolation is by SCHEMA: rows live in t_<tenant>.payments__payment.
 */

/** unpaid = owed; paid = fully settled; partial = partially settled (still owes). */
export const PAYMENT_STATUSES = ['unpaid', 'paid', 'partial'] as const;
export type PaymentStatus = (typeof PAYMENT_STATUSES)[number];

/** What a payment line is for — drives the income breakdown in the cash report. */
export const PAYMENT_FEE_TYPES = ['tuition', 'registration', 'examination', 'transport', 'other'] as const;
export type PaymentFeeType = (typeof PAYMENT_FEE_TYPES)[number];

export const CreatePaymentSchema = z.object({
  studentId: z.string().min(1),
  amount: z.number().positive(), // amount must be > 0
  dueDate: z.string().min(1),
  description: z.string().min(1).optional(),
  status: z.enum(PAYMENT_STATUSES).default('unpaid'),
  feeType: z.enum(PAYMENT_FEE_TYPES).default('tuition'),
  academicYearId: z.string().min(1).optional(), // scheduling__academic_year id
});
export type CreatePaymentDto = z.infer<typeof CreatePaymentSchema>;

/** Partial update — at least one field. description/paymentDate may be nulled to clear. */
export const UpdatePaymentSchema = z
  .object({
    studentId: z.string().min(1).optional(),
    amount: z.number().positive().optional(),
    dueDate: z.string().min(1).optional(),
    description: z.string().min(1).nullable().optional(),
    status: z.enum(PAYMENT_STATUSES).optional(),
    feeType: z.enum(PAYMENT_FEE_TYPES).optional(),
    paymentDate: z.string().min(1).nullable().optional(),
  })
  .refine((v) => Object.values(v).some((x) => x !== undefined), { message: 'at least one field is required' });
export type UpdatePaymentDto = z.infer<typeof UpdatePaymentSchema>;

/** Mark a payment settled (or partially). paymentDate defaults to today server-side. */
export const MarkPaymentSchema = z.object({
  paymentId: z.string().min(1),
  status: z.enum(['paid', 'partial']).default('paid'),
  paymentDate: z.string().min(1).optional(),
});
export type MarkPaymentDto = z.infer<typeof MarkPaymentSchema>;

export const GetPaymentsByStudentSchema = z.object({
  studentId: z.string().min(1),
  academicYearId: z.string().min(1).optional(),
});
export type GetPaymentsByStudentDto = z.infer<typeof GetPaymentsByStudentSchema>;

/** All overdue payments (status <> 'paid' AND dueDate < today) for the tenant. */
export const GetOverduePaymentsSchema = z.object({}).passthrough();
export type GetOverduePaymentsDto = z.infer<typeof GetOverduePaymentsSchema>;

/** Summary for the whole tenant, or scoped to one student when studentId is given. */
export const GetPaymentSummarySchema = z.object({ studentId: z.string().min(1).optional(), academicYearId: z.string().min(1).optional() });
export type GetPaymentSummaryDto = z.infer<typeof GetPaymentSummarySchema>;

/** Income/expense cash report over a date range (defaults to the current month). */
export const GetPaymentReportSchema = z.object({
  from: z.string().min(1).optional(),
  to: z.string().min(1).optional(),
  academicYearId: z.string().min(1).optional(),
});
export type GetPaymentReportDto = z.infer<typeof GetPaymentReportSchema>;

/** A payment as returned by the plugin, with studentName resolved via the bus. */
export interface PaymentResponse {
  id: string;
  studentId: string;
  studentName: string | null;
  amount: number;
  dueDate: string;
  status: PaymentStatus;
  paymentDate: string | null;
  description: string | null;
  feeType: PaymentFeeType;
  /** The scheduling__academic_year this payment belongs to (null when un-scoped). */
  academicYearId: string | null;
  createdAt: string;
  updatedAt: string;
}

/**
 * Financial roll-up. totalDue = Σ amount of not-fully-paid payments;
 * totalPaid = Σ amount of paid payments; overdueCount = count of not-paid
 * payments whose dueDate is in the past.
 */
export interface PaymentSummaryResponse {
  totalDue: number;
  totalPaid: number;
  overdueCount: number;
}

/**
 * Cash report. Payments plugin tracks student fees only (no expense ledger), so
 * the report is INCOME: cash collected per day over the range, plus a per-fee-
 * type breakdown of what was collected. expenseTotal is always 0 — reserved for
 * a future expense ledger rather than omitted, so the shape does not change.
 */
export interface PaymentReportResponse {
  from: string | null;
  to: string | null;
  incomeTotal: number;
  expenseTotal: number;
  byDate: Array<{ date: string; collected: number; count: number }>;
  byFeeType: Array<{ feeType: PaymentFeeType; collected: number; count: number }>;
}

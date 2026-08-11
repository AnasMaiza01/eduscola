import { z } from 'zod';
import { ExpenseCategory } from './cash';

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

/**
 * unpaid = owed; paid = fully settled; partial = partially settled (still owes);
 * overdue = a deliberate explicit flag a manager can set (the overdue VIEW is
 * derived: status <> 'paid' AND due_date < today, which covers overdue too).
 */
export const PAYMENT_STATUSES = ['unpaid', 'paid', 'partial', 'overdue'] as const;
export type PaymentStatus = (typeof PAYMENT_STATUSES)[number];

/** What a payment line is for — drives the income breakdown in the cash report. */
export const PAYMENT_FEE_TYPES = ['tuition', 'registration', 'examination', 'transport', 'other'] as const;
export type PaymentFeeType = (typeof PAYMENT_FEE_TYPES)[number];

/** How a payment was (or will be) settled. `reference` holds a bank-transfer ref. */
export const PAYMENT_METHODS = ['cash', 'cheque', 'bank_transfer', 'versement', 'western_union', 'card'] as const;
export type PaymentMethod = (typeof PAYMENT_METHODS)[number];

export const CreatePaymentSchema = z.object({
  studentId: z.string().min(1),
  amount: z.number().positive(), // amount must be > 0
  dueDate: z.string().min(1),
  description: z.string().min(1).optional(),
  status: z.enum(PAYMENT_STATUSES).default('unpaid'),
  feeType: z.enum(PAYMENT_FEE_TYPES).default('tuition'),
  paymentMethod: z.enum(PAYMENT_METHODS).default('cash'),
  /** Free-text reference (bank transfer id, cheque number, ...). */
  reference: z.string().min(1).optional(),
  /** Optional explicit invoice number; when omitted one is generated server-side. */
  invoiceNumber: z.string().min(1).optional(),
  academicYearId: z.string().min(1).optional(), // scheduling__academic_year id
});
export type CreatePaymentDto = z.infer<typeof CreatePaymentSchema>;

/** Partial update — at least one field. description/paymentDate/reference may be nulled to clear. */
export const UpdatePaymentSchema = z
  .object({
    studentId: z.string().min(1).optional(),
    amount: z.number().positive().optional(),
    dueDate: z.string().min(1).optional(),
    description: z.string().min(1).nullable().optional(),
    status: z.enum(PAYMENT_STATUSES).optional(),
    feeType: z.enum(PAYMENT_FEE_TYPES).optional(),
    paymentMethod: z.enum(PAYMENT_METHODS).optional(),
    reference: z.string().min(1).nullable().optional(),
    invoiceNumber: z.string().min(1).optional(),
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
  paymentMethod: PaymentMethod;
  /** Unique invoice number (auto-generated `INV-YYYY-######` unless provided). */
  invoiceNumber: string | null;
  /** Free-text reference (bank transfer id, cheque number, ...). */
  reference: string | null;
  /** Null while live; set on soft-delete. Soft-deleted rows are hidden everywhere. */
  deletedAt: string | null;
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
 * Cash report — the full picture the GATEWAY assembles for GET /payments/report.
 * The payments plugin contributes the INCOME half (collected fees per day over
 * the range + a per-fee-type breakdown); the cash plugin contributes the
 * DÉCAISSEMENT half (paid expenses per day + per category). The gateway merges
 * them so one byDate row drives a per-day net cash-flow table.
 */
export interface PaymentReportResponse {
  from: string | null;
  to: string | null;
  incomeTotal: number;
  expenseTotal: number;
  /** incomeTotal − expenseTotal — what the school keeps over the range. */
  netTotal: number;
  /** One row per day (union of collection + payment days), ascending. */
  byDate: Array<{ date: string; collected: number; count: number; spent: number; expenseCount: number }>;
  byFeeType: Array<{ fee_type: PaymentFeeType; collected: number; count: number }>;
  byExpenseCategory: Array<{ category: ExpenseCategory; spent: number; count: number }>;
}

// --- scholarships & balance ---------------------------------------------------

/**
 * A scholarship is a discount on what a student owes for an academic year. It
 * lives in the PAYMENTS plugin (a new table here, never the students plugin's
 * row): ownership of the money field stays with the module that tracks money.
 */
export const SetScholarshipSchema = z.object({
  studentId: z.string().min(1),
  /** The discount amount (>= 0; 0 clears the discount). */
  amount: z.number().nonnegative(),
  /** Optional: the year it applies to (defaults to the tenant's active year). */
  academicYearId: z.string().min(1).optional(),
  description: z.string().min(1).optional(),
});
export type SetScholarshipDto = z.infer<typeof SetScholarshipSchema>;

export const GetScholarshipSchema = z.object({
  studentId: z.string().min(1),
  academicYearId: z.string().min(1).optional(),
});
export type GetScholarshipDto = z.infer<typeof GetScholarshipSchema>;

export const ListScholarshipsSchema = z.object({
  studentId: z.string().min(1).optional(),
  academicYearId: z.string().min(1).optional(),
});
export type ListScholarshipsDto = z.infer<typeof ListScholarshipsSchema>;

export const DeleteScholarshipSchema = z.object({
  studentId: z.string().min(1),
  academicYearId: z.string().min(1).optional(),
});
export type DeleteScholarshipDto = z.infer<typeof DeleteScholarshipSchema>;

export interface ScholarshipResponse {
  id: string;
  studentId: string;
  amount: number;
  academicYearId: string | null;
  description: string | null;
  createdAt: string;
  updatedAt: string;
}

/** Student balance: what they owe, what they paid, their scholarship discount. */
export const GetStudentBalanceSchema = z.object({
  studentId: z.string().min(1),
  academicYearId: z.string().min(1).optional(),
});
export type GetStudentBalanceDto = z.infer<typeof GetStudentBalanceSchema>;

export interface StudentBalanceResponse {
  studentId: string;
  /** The year this balance covers (null when not scoped to one). */
  academicYearId: string | null;
  /** Σ amount of not-fully-paid payments (before the scholarship discount). */
  totalDue: number;
  /** Σ amount of fully-paid payments. */
  totalPaid: number;
  /** The scholarship discount applied to this student (per year when scoped). */
  scholarship: number;
  /** Outstanding after the discount — what the family actually still owes. */
  balance: number;
  overdueCount: number;
}

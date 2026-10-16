import { z } from 'zod';

/**
 * `salaries` and `rent` are the two largest lines in a school's real expense
 * ledger and were missing, so both were being filed under `other` — which made
 * the per-category report useless for exactly the figures a director looks at
 * first. The column is plain TEXT, so extending this list needs no migration;
 * existing rows are untouched.
 */
export const EXPENSE_CATEGORIES = ['salaries', 'rent', 'supplies', 'utilities', 'maintenance', 'travel', 'equipment', 'services', 'other'] as const;
export type ExpenseCategory = (typeof EXPENSE_CATEGORIES)[number];

export const EXPENSE_STATUSES = ['pending', 'approved', 'paid', 'rejected'] as const;
export type ExpenseStatus = (typeof EXPENSE_STATUSES)[number];

export const TRANSACTION_TYPES = ['credit', 'debit'] as const;
export type TransactionType = (typeof TRANSACTION_TYPES)[number];

export const CreateExpenseSchema = z.object({
  description: z.string().min(1),
  amount: z.number().positive(),
  category: z.enum(EXPENSE_CATEGORIES).default('other'),
  notes: z.string().optional(),
});
export type CreateExpenseDto = z.infer<typeof CreateExpenseSchema>;

export const UpdateExpenseSchema = z.object({
  description: z.string().min(1).optional(),
  amount: z.number().positive().optional(),
  category: z.enum(EXPENSE_CATEGORIES).optional(),
  notes: z.string().nullable().optional(),
});
export type UpdateExpenseDto = z.infer<typeof UpdateExpenseSchema>;

/**
 * Cash-flow report of PAID expenses (décaissements) over a date range. Only
 * expenses whose status is 'paid' leave the cash register, so that is the only
 * status counted, on the day the money actually left (paid_at).
 */
export const GetExpenseReportSchema = z.object({
  from: z.string().min(1).optional(),
  to: z.string().min(1).optional(),
});
export type GetExpenseReportDto = z.infer<typeof GetExpenseReportSchema>;

export const CreateTransactionSchema = z.object({
  type: z.enum(TRANSACTION_TYPES),
  amount: z.number().positive(),
  description: z.string().min(1),
  category: z.string().optional(),
  referenceType: z.string().optional(),
  referenceId: z.string().optional(),
});
export type CreateTransactionDto = z.infer<typeof CreateTransactionSchema>;

export const CreateInstallmentPlanSchema = z.object({
  label: z.string().min(1),
  /** Required for a free-form plan; ignored (recomputed) when the student-sheet fields are sent. */
  totalAmount: z.number().positive().optional(),
  installmentCount: z.number().int().positive(),
  startDate: z.string().min(1),
  description: z.string().optional(),
  // "Fiche de paiement Étudiant" (feedback #490): the plan belongs to a student and
  // is priced from the filière's fee templates. Ids are plain TEXT (payments plugin,
  // resolved over the bus by the UI); amounts are the template amounts at the time.
  studentId: z.string().min(1).optional(),
  enrolmentFeeId: z.string().min(1).optional(),
  enrolmentAmount: z.number().min(0).optional(),
  tuitionFeeId: z.string().min(1).optional(),
  tuitionAmount: z.number().min(0).optional(),
  scholarshipPercent: z.number().min(0).max(100).optional(),
});
export type CreateInstallmentPlanDto = z.infer<typeof CreateInstallmentPlanSchema>;

export interface ExpenseResponse {
  id: string;
  description: string;
  amount: number;
  category: ExpenseCategory;
  status: ExpenseStatus;
  paidAt: string | null;
  paidBy: string | null;
  notes: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ExpenseSummaryResponse {
  pending: number;
  approved: number;
  paid: number;
  rejected: number;
  totalPending: number;
  totalApproved: number;
  totalPaid: number;
}

export interface ExpenseReportResponse {
  from: string | null;
  to: string | null;
  expenseTotal: number;
  /** Paid expenses grouped by the day they were paid. */
  byDate: Array<{ date: string; spent: number; count: number }>;
  /** Paid expenses grouped by category (drives the décaissement breakdown). */
  byCategory: Array<{ category: ExpenseCategory; spent: number; count: number }>;
}

export interface TransactionResponse {
  id: string;
  type: TransactionType;
  amount: number;
  description: string;
  category: string | null;
  referenceType: string | null;
  referenceId: string | null;
  balanceAfter: number;
  createdAt: string;
}

export interface BalanceResponse {
  balance: number;
  lastUpdated: string;
}

export interface PeriodSummaryResponse {
  credits: number;
  debits: number;
  net: number;
  count: number;
}

export interface InstallmentPlanResponse {
  id: string;
  label: string;
  totalAmount: number;
  installmentCount: number;
  startDate: string;
  description: string | null;
  studentId: string | null;
  enrolmentFeeId: string | null;
  enrolmentAmount: number | null;
  tuitionFeeId: string | null;
  tuitionAmount: number | null;
  scholarshipPercent: number | null;
  /** tuitionAmount after the scholarship %; null when no tuition fee is on the sheet. */
  tuitionNetAmount: number | null;
  createdAt: string;
  updatedAt: string;
  installments: InstallmentResponse[];
}

export interface InstallmentResponse {
  id: string;
  planId: string;
  amount: number;
  dueDate: string;
  paidAt: string | null;
  notes: string | null;
  createdAt: string;
  updatedAt: string;
}

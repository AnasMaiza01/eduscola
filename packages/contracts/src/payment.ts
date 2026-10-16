import { z } from 'zod';
import { blankToUndefined } from './zod-optional-id';
import { optionalId } from './zod-optional-id';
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
 * derived: status <> 'paid' AND due_date < today, which covers overdue too);
 * cancelled = the fee was waived/voided — excluded from due/overdue totals
 * everywhere (never charged, so it must never look unpaid).
 */
export const PAYMENT_STATUSES = ['unpaid', 'paid', 'partial', 'overdue', 'cancelled'] as const;
export type PaymentStatus = (typeof PAYMENT_STATUSES)[number];

/** What a payment line is for — drives the income breakdown in the cash report. */
export const PAYMENT_FEE_TYPES = ['tuition', 'registration', 'examination', 'transport', 'lab', 'library', 'other'] as const;
export type PaymentFeeType = (typeof PAYMENT_FEE_TYPES)[number];

/** How a payment was (or will be) settled. `reference` holds a bank-transfer ref. */
/** Règlement: money received from the student (Encaissement) or paid back out to them (Décaissement). */
export const PAYMENT_DIRECTIONS = ['in', 'out'] as const;
export type PaymentDirection = (typeof PAYMENT_DIRECTIONS)[number];
/** Currencies a payment can be taken in (feedback #498). `amount` is always the DT value; totals never mix currencies. */
export const PAYMENT_CURRENCIES = ['TND', 'EUR', 'USD'] as const;
export type PaymentCurrency = (typeof PAYMENT_CURRENCIES)[number];
export const PAYMENT_METHODS = ['cash', 'cheque', 'bank_transfer', 'versement', 'western_union', 'mobile_money', 'card'] as const;
export type PaymentMethod = (typeof PAYMENT_METHODS)[number];

/**
 * Values for the CUSTOM `{{placeholders}}` of the school's own document
 * template (a token the platform has no data for — `{{cashierName}}`, …).
 * Keyed by token name; the gateway merges them into the document data with the
 * LOWEST precedence, so a custom value can never shadow a platform field.
 */
export const TemplateFieldsSchema = z.record(z.string().regex(/^[A-Za-z][A-Za-z0-9_]{0,63}$/), z.string().max(500));
export type TemplateFields = z.infer<typeof TemplateFieldsSchema>;

export const CreatePaymentSchema = blankToUndefined(
  z.object({
  studentId: z.string().min(1),
  amount: z.number().positive(), // amount must be > 0
  dueDate: z.string().min(1),
  description: z.string().min(1).optional(),
  status: z.enum(PAYMENT_STATUSES).default('unpaid'),
  feeType: z.enum(PAYMENT_FEE_TYPES).default('tuition'),
  paymentMethod: z.enum(PAYMENT_METHODS).default('cash'),
  /** Encaissement ('in', default) or Décaissement ('out', a refund paid back to the student). */
  direction: z.enum(PAYMENT_DIRECTIONS).default('in'),
  /**
   * Foreign-currency payment (feedback #498): `originalAmount` in `currency` at `exchangeRate`
   * (DT per 1 unit). The server derives `amount` (the DT value every roll-up uses) from the two,
   * so a client cannot send a total that disagrees with them.
   */
  currency: z.enum(PAYMENT_CURRENCIES).default('TND'),
  originalAmount: z.number().positive().optional(),
  exchangeRate: z.number().positive().optional(),
  /**
   * Record the payment in the same step (feedback #501): a receipt for the full amount
   * is created with `paymentMethod`, which settles the charge through the normal path.
   * A Décaissement is always settled.
   */
  settle: z.boolean().optional(),
  /** Free-text reference (bank transfer id, cheque number, ...). */
  reference: z.string().min(1).optional(),
  /** Optional explicit invoice number; when omitted one is generated server-side. */
  invoiceNumber: z.string().min(1).optional(),
  academicYearId: z.string().min(1).optional(), // scheduling__academic_year id
  templateFields: TemplateFieldsSchema.optional(),
}),
);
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
    // Re-pin a charge to an academic year (same precedent as UpdateProgramSchema):
    // rows created before the year selector existed carry no year and are
    // invisible on every year-scoped list until they are tagged.
    academicYearId: z.string().min(1).optional(),
    templateFields: TemplateFieldsSchema.optional(),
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
  /** Currency the payment was taken in; `amount` is always its DT value. */
  currency: PaymentCurrency;
  /** Amount in `currency` (null for DT). */
  originalAmount: number | null;
  /** DT per 1 unit of `currency` (null for DT). */
  exchangeRate: number | null;
  /** 'in' = Encaissement, 'out' = Décaissement (refund). */
  direction: PaymentDirection;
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
  /** Values for the template's custom placeholders (see TemplateFieldsSchema). */
  templateFields: Record<string, string>;
  createdAt: string;
  updatedAt: string;
}

/**
 * Financial roll-up. totalDue = Σ amount of not-fully-paid payments;
 * totalPaid = Σ amount of paid payments; overdueCount = count of not-paid
 * payments whose dueDate is in the past.
 */
export interface PaymentSummaryResponse {
  /** Σ of the UNSETTLED part of every live charge, net of its receipts. */
  totalDue: number;
  /** Σ amount of charges whose status reached 'paid'. */
  totalPaid: number;
  /** Σ receipts recorded — money actually collected. See ReceiptResponse. */
  totalReceived: number;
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

// --- fee templates --------------------------------------------------------

/**
 * A fee template is a reusable catalogue entry (name + fee type + amount,
 * optionally scoped to a program/year) that an Admin can ASSIGN to one or more
 * students, which creates one `payments__payment` row per student — a fee
 * template is a stamp, not a new kind of financial record. There is
 * deliberately no separate "student fee" table: a payment row already carries
 * amount/dueDate/status/feeType, which is exactly what an assigned fee needs.
 */
/**
 * `level` narrows a template to one YEAR of a programme: tuition genuinely
 * differs between a 1st- and a 3rd-year student on the same filière, so
 * programId alone cannot key the real price list. Omitted = every level.
 * `amountEur` is a SEPARATELY QUOTED price for international students, not a
 * conversion of `amount` — deriving it would drift with the exchange rate.
 * Both are optional, so every existing caller keeps working unchanged.
 */
export const CreateFeeTemplateSchema = blankToUndefined(
  z.object({
  name: z.string().min(1),
  feeType: z.enum(PAYMENT_FEE_TYPES).default('tuition'),
  amount: z.number().positive(),
  programId: optionalId(),
  academicYearId: optionalId(),
  isRequired: z.boolean().default(true),
  level: optionalId(),
  amountEur: z.number().nonnegative().optional(),
}),
);
export type CreateFeeTemplateDto = z.infer<typeof CreateFeeTemplateSchema>;

export const UpdateFeeTemplateSchema = z
  .object({
    name: z.string().min(1).optional(),
    feeType: z.enum(PAYMENT_FEE_TYPES).optional(),
    amount: z.number().positive().optional(),
    programId: z.string().min(1).nullable().optional(),
    academicYearId: z.string().min(1).nullable().optional(),
    isRequired: z.boolean().optional(),
    level: z.string().min(1).nullable().optional(),
    amountEur: z.number().nonnegative().nullable().optional(),
  })
  .refine((v) => Object.values(v).some((x) => x !== undefined), { message: 'at least one field is required' });
export type UpdateFeeTemplateDto = z.infer<typeof UpdateFeeTemplateSchema>;

export const ListFeeTemplatesSchema = z.object({ programId: z.string().min(1).optional() });
export type ListFeeTemplatesDto = z.infer<typeof ListFeeTemplatesSchema>;

/** Assign a template to one or more students — creates one payment row each. */
export const AssignFeeTemplateSchema = z.object({
  templateId: z.string().min(1),
  studentIds: z.array(z.string().min(1)).min(1),
  dueDate: z.string().min(1),
  academicYearId: z.string().min(1).optional(),
});
export type AssignFeeTemplateDto = z.infer<typeof AssignFeeTemplateSchema>;

export interface FeeTemplateResponse {
  id: string;
  name: string;
  feeType: PaymentFeeType;
  amount: number;
  programId: string | null;
  programName: string | null;
  academicYearId: string | null;
  isRequired: boolean;
  /** Which year of the programme this price applies to; null = all levels. */
  level: string | null;
  /** Quoted euro price for international students; null when not priced in EUR. */
  amountEur: number | null;
  createdAt: string;
  updatedAt: string;
}

export interface AssignFeeTemplateResponse {
  created: number;
  paymentIds: string[];
}

// --- scholarships & balance ---------------------------------------------------

/**
 * Broad category — drives the Bourses tab's filter and the award description.
 *
 * `full` is the one type with BEHAVIOUR attached: it clears the student's whole
 * outstanding balance, ignoring `amount`. Before the balance maths understood
 * award types, a "full" award discounted only whatever flat `amount` happened to
 * be stored on it, which is not what anyone means by a full scholarship. No live
 * tenant held a scholarship row when this changed, so no existing balance moved.
 */
export const SCHOLARSHIP_TYPES = ['full', 'partial', 'merit', 'need', 'external', 'other'] as const;
export type ScholarshipType = (typeof SCHOLARSHIP_TYPES)[number];

/** Only an `active` award is netted off a balance; `inactive` keeps the record. */
export const SCHOLARSHIP_STATUSES = ['active', 'inactive'] as const;
export type ScholarshipStatus = (typeof SCHOLARSHIP_STATUSES)[number];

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
  type: z.enum(SCHOLARSHIP_TYPES).optional(),
  /** Who grants it, when external (e.g. a foundation or government program). */
  provider: z.string().min(1).nullable().optional(),
  startDate: z.string().min(1).nullable().optional(),
  endDate: z.string().min(1).nullable().optional(),
  /**
   * A percentage award (0–100) instead of a flat amount. When set it WINS over
   * `amount` at balance time, because the fees it discounts are not known when
   * the award is granted — "50% of tuition" has to be resolved against whatever
   * the student is actually charged, and re-deriving a flat figure at grant time
   * would silently go stale the moment a fee is added.
   */
  percentage: z.number().min(0).max(100).nullable().optional(),
  /** `inactive` suspends the discount without destroying the award record. */
  status: z.enum(SCHOLARSHIP_STATUSES).optional(),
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
  type: ScholarshipType;
  provider: string | null;
  startDate: string | null;
  endDate: string | null;
  /** 0–100 when the award is proportional; null when it is a flat `amount`. */
  percentage: number | null;
  status: ScholarshipStatus;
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
  /**
   * Σ receipts recorded against this student's charges (`payments__receipt`).
   * Distinct from `totalPaid`, which counts the FULL amount of charges whose
   * status reached 'paid' — on a part-settled charge the two differ, and this
   * is the one that reflects money actually in the till.
   */
  totalReceived: number;
}

// --- receipts (money actually received) -----------------------------------

/**
 * A RECEIPT is one act of payment: cash handed over, a transfer that landed, a
 * cheque cleared. It points at the CHARGE it settles (`payments__payment`, the
 * row a fee-template assignment stamps out) and is the half of the model that
 * did not exist before: `status = 'partial'` on a charge recorded that a fee was
 * part-settled but never HOW MUCH, so no report could say what the school had
 * actually collected, and `getSummary` still counted a 90%-settled fee as fully
 * due.
 *
 * The charge's `status` and `payment_date` are DERIVED from its receipts —
 * never set by hand once a receipt exists — so the two can never disagree.
 * Several receipts may settle one charge (an instalment plan paid over months);
 * a receipt never spans two charges, because splitting one transfer across fees
 * is an allocation decision a human has to make explicitly, one receipt each.
 */
export const CreateReceiptSchema = blankToUndefined(
  z.object({
    /** The charge being settled. */
    paymentId: z.string().min(1),
    amount: z.number().positive(),
    /** Defaults to today, server-side — never from the client's clock. */
    receivedOn: z.string().min(1).optional(),
    method: z.enum(PAYMENT_METHODS).default('cash'),
    /** Bank-transfer id, cheque number, mobile-money confirmation, … */
    reference: z.string().min(1).optional(),
    note: z.string().min(1).optional(),
  }),
);
export type CreateReceiptDto = z.infer<typeof CreateReceiptSchema>;

export const ListReceiptsSchema = z.object({
  paymentId: z.string().min(1).optional(),
  studentId: z.string().min(1).optional(),
  method: z.enum(PAYMENT_METHODS).optional(),
  from: z.string().min(1).optional(),
  to: z.string().min(1).optional(),
});
export type ListReceiptsDto = z.infer<typeof ListReceiptsSchema>;

export const DeleteReceiptSchema = z.object({ id: z.string().min(1) });
export type DeleteReceiptDto = z.infer<typeof DeleteReceiptSchema>;

export interface ReceiptResponse {
  id: string;
  paymentId: string;
  studentId: string;
  studentName: string | null;
  amount: number;
  receivedOn: string;
  method: PaymentMethod;
  reference: string | null;
  note: string | null;
  /** Unique, sequential per tenant: `REC-YYYY-######`. */
  receiptNumber: string;
  /** Direction of the charge this receipt settles — 'out' for a refund. */
  direction?: PaymentDirection;
  createdAt: string;
}

/** What one charge looks like once its receipts are taken into account. */
export interface PaymentSettlementResponse {
  paymentId: string;
  amount: number;
  amountPaid: number;
  remaining: number;
  status: PaymentStatus;
  receipts: ReceiptResponse[];
}

// --- invoices -------------------------------------------------------------

export const INVOICE_STATUSES = ['draft', 'sent', 'paid', 'cancelled'] as const;
export type InvoiceStatus = (typeof INVOICE_STATUSES)[number];

/**
 * A multi-line invoice — the bill a school hands a family, listing several
 * charges on one document ("tuition 3000 + lab 200 + library 50"). The existing
 * `payments__payment.invoice_number` is NOT this: it numbers a single charge,
 * so it can never render more than one line, which is why a real invoice entity
 * is needed rather than another column.
 *
 * Line items may each REFERENCE a charge (`paymentId`), which is what lets
 * "mark this invoice paid" settle the underlying charges instead of just
 * recolouring a badge. A free-text line with no `paymentId` is allowed (a
 * one-off item that was never stamped out as a charge) and simply settles
 * nothing.
 */
export const InvoiceItemSchema = z.object({
  description: z.string().min(1),
  amount: z.number(),
  /** Optional link to the charge this line bills. */
  paymentId: z.string().min(1).nullable().optional(),
});
export type InvoiceItemDto = z.infer<typeof InvoiceItemSchema>;

export const CreateInvoiceSchema = blankToUndefined(
  z.object({
    studentId: z.string().min(1),
    items: z.array(InvoiceItemSchema).min(1, 'an invoice needs at least one line'),
    issuedOn: z.string().min(1).optional(),
    dueDate: z.string().min(1).optional(),
    status: z.enum(INVOICE_STATUSES).default('draft'),
    notes: z.string().min(1).optional(),
  }),
);
export type CreateInvoiceDto = z.infer<typeof CreateInvoiceSchema>;

export const UpdateInvoiceSchema = z
  .object({
    items: z.array(InvoiceItemSchema).min(1).optional(),
    dueDate: z.string().min(1).nullable().optional(),
    status: z.enum(INVOICE_STATUSES).optional(),
    notes: z.string().min(1).nullable().optional(),
  })
  .refine((v) => Object.values(v).some((x) => x !== undefined), { message: 'at least one field is required' });
export type UpdateInvoiceDto = z.infer<typeof UpdateInvoiceSchema>;

export const ListInvoicesSchema = z.object({
  studentId: z.string().min(1).optional(),
  status: z.enum(INVOICE_STATUSES).optional(),
});
export type ListInvoicesDto = z.infer<typeof ListInvoicesSchema>;

export interface InvoiceItemResponse {
  id: string;
  description: string;
  amount: number;
  paymentId: string | null;
}

export interface InvoiceResponse {
  id: string;
  studentId: string;
  studentName: string | null;
  /** Unique, sequential per tenant: `FAC-YYYY-######`. */
  invoiceNumber: string;
  items: InvoiceItemResponse[];
  total: number;
  issuedOn: string;
  dueDate: string | null;
  status: InvoiceStatus;
  notes: string | null;
  createdAt: string;
  updatedAt: string;
}

import { db } from '../db/database.js';
import { round3 } from './helpers.js';

export interface StudentRow {
  id: string;
  code: string;
  firstName: string;
  lastName: string;
  [k: string]: unknown;
}

export function getStudent(studentId: string): StudentRow | undefined {
  return db.prepare('SELECT * FROM students WHERE id = ?').get(studentId) as StudentRow | undefined;
}

export function studentFullName(s: StudentRow): string {
  return `${s.firstName} ${s.lastName}`;
}

export function syncFeeStatus(feeId: string): void {
  const fee = db.prepare('SELECT * FROM student_fees WHERE id = ?').get(feeId) as
    | { id: string; amount: number; dueDate: string; status: string }
    | undefined;
  if (!fee) return;
  const paid = db
    .prepare("SELECT COALESCE(SUM(amount),0) AS s FROM payments WHERE studentFeeId = ? AND status = 'completed'")
    .get(feeId) as { s: number };
  let status = 'pending';
  if (paid.s >= fee.amount) status = 'paid';
  else if (fee.dueDate && fee.dueDate < new Date().toISOString().slice(0, 10)) status = 'overdue';
  db.prepare('UPDATE student_fees SET status = ?, updatedAt = ? WHERE id = ?').run(
    status,
    new Date().toISOString(),
    feeId,
  );
}

export interface FeeBreakdown {
  feeId: string;
  feeName: string;
  amount: number;
  paid: number;
  remaining: number;
  dueDate: string;
  status: string;
}

export function studentBalance(studentId: string): {
  fees: FeeBreakdown[];
  feesTotal: number;
  allocatedPaid: number;
  unallocatedPayments: number;
  scholarshipDiscount: number;
  outstanding: number;
} {
  const fees = db
    .prepare(
      `SELECT sf.id AS feeId, ft.name AS feeName, sf.amount, sf.dueDate, sf.status,
              COALESCE((SELECT SUM(p.amount) FROM payments p WHERE p.studentFeeId = sf.id AND p.status='completed'),0) AS paid
       FROM student_fees sf JOIN fee_templates ft ON ft.id = sf.feeTemplateId
       WHERE sf.studentId = ? AND sf.status IN ('pending','overdue')`,
    )
    .all(studentId) as unknown as FeeBreakdown[];
  for (const f of fees) f.remaining = round3(Math.max(0, f.amount - f.paid));
  const feesTotal = round3(fees.reduce((s, f) => s + f.remaining, 0));
  const allocatedPaid = round3(fees.reduce((s, f) => s + Math.min(f.paid, f.amount), 0));

  const unalloc = db
    .prepare(
      "SELECT COALESCE(SUM(amount),0) AS s FROM payments WHERE studentId=? AND studentFeeId IS NULL AND status='completed'",
    )
    .get(studentId) as { s: number };

  const schs = db
    .prepare("SELECT * FROM scholarships WHERE studentId=? AND status='active'")
    .all(studentId) as Array<{ type: string; amount: number; percentage: number | null }>;
  let discount = 0;
  for (const s of schs) {
    if (s.type === 'full') discount += feesTotal;
    else if (s.percentage) discount += (s.percentage / 100) * feesTotal;
    else discount += s.amount;
  }
  discount = round3(Math.min(discount, feesTotal));
  const unallocatedPayments = round3(unalloc.s);
  const outstanding = round3(Math.max(0, feesTotal - unallocatedPayments - discount));
  return { fees, feesTotal, allocatedPaid, unallocatedPayments, scholarshipDiscount: discount, outstanding };
}

export function totalOutstanding(): number {
  const rows = db.prepare('SELECT id FROM students').all() as Array<{ id: string }>;
  return round3(rows.reduce((s, r) => s + studentBalance(r.id).outstanding, 0));
}

import { Router } from 'express';
import { db } from '../db/database.js';
import { HttpError, nextNumber, nowIso, requireFields, todayIso, uid, wrap } from '../lib/helpers.js';
import { getStudent, syncFeeStatus } from '../lib/finance.js';
import { renderReceipt } from '../documents.js';

export const paymentsRouter = Router();

const METHODS = ['cash', 'bank_transfer', 'check', 'western_union', 'mobile_money', 'online'];

paymentsRouter.get(
  '/',
  wrap((req, res) => {
    const where: string[] = [];
    const args: unknown[] = [];
    for (const col of ['studentId', 'method', 'status'] as const) {
      if (req.query[col]) {
        where.push(`p.${col} = ?`);
        args.push(req.query[col]);
      }
    }
    if (req.query.from) {
      where.push("substr(p.date,1,10) >= ?");
      args.push(req.query.from);
    }
    if (req.query.to) {
      where.push("substr(p.date,1,10) <= ?");
      args.push(req.query.to);
    }
    res.json(
      db
        .prepare(
          `SELECT p.*, s.firstName || ' ' || s.lastName AS studentName, s.code AS studentCode,
                  sf.id IS NOT NULL AS allocated
           FROM payments p JOIN students s ON s.id=p.studentId
           LEFT JOIN student_fees sf ON sf.id = p.studentFeeId
           ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
           ORDER BY p.date DESC, p.createdAt DESC`,
        )
        .all(...(args as never[])),
    );
  }),
);

function validateMethod(m: unknown): string {
  const method = String(m ?? 'cash');
  if (!METHODS.includes(method)) throw new HttpError(400, `mode de paiement invalide : ${method}`);
  return method;
}

paymentsRouter.post(
  '/',
  wrap((req, res) => {
    requireFields(req.body as Record<string, unknown>, ['studentId', 'amount']);
    const { studentId } = req.body as { studentId: string };
    if (!getStudent(studentId)) throw new HttpError(404, 'étudiant introuvable');
    const amount = Number(req.body.amount);
    if (!(amount > 0)) throw new HttpError(400, 'le montant doit être positif');
    const studentFeeId = req.body.studentFeeId ? String(req.body.studentFeeId) : null;
    if (studentFeeId && !db.prepare('SELECT id FROM student_fees WHERE id=?').get(studentFeeId)) {
      throw new HttpError(404, 'frais étudiant introuvable');
    }
    const date = String(req.body.date ?? todayIso());
    const row = {
      id: uid(),
      studentId,
      studentFeeId,
      amount,
      method: validateMethod(req.body.method),
      reference: String(req.body.reference ?? ''),
      date,
      status: String(req.body.status ?? 'completed'),
      receiptNumber: nextNumber('REC', 'payments', 'receiptNumber'),
      createdAt: nowIso(),
      updatedAt: nowIso(),
    };
    db.prepare(
      `INSERT INTO payments (id,studentId,studentFeeId,amount,method,reference,date,status,receiptNumber,createdAt,updatedAt)
       VALUES (@id,@studentId,@studentFeeId,@amount,@method,@reference,@date,@status,@receiptNumber,@createdAt,@updatedAt)`,
    ).run(row);
    if (studentFeeId) syncFeeStatus(studentFeeId);
    res.status(201).json(row);
  }),
);

paymentsRouter.put(
  '/:id',
  wrap((req, res) => {
    const existing = db.prepare('SELECT * FROM payments WHERE id=?').get(req.params.id) as
      | Record<string, unknown>
      | undefined;
    if (!existing) throw new HttpError(404, 'paiement introuvable');
    const merged = { ...existing, ...(req.body as Record<string, unknown>) };
    const row = {
      studentId: String(merged.studentId ?? ''),
      studentFeeId: merged.studentFeeId == null ? null : String(merged.studentFeeId),
      amount: Number(merged.amount),
      method: validateMethod(merged.method),
      reference: String(merged.reference ?? ''),
      date: String(merged.date ?? ''),
      status: String(merged.status ?? 'completed'),
      receiptNumber: String(merged.receiptNumber ?? ''),
      createdAt: String(merged.createdAt ?? ''),
      updatedAt: nowIso(),
    };
    db.prepare(
      `UPDATE payments SET studentId=@studentId,studentFeeId=@studentFeeId,amount=@amount,method=@method,
       reference=@reference,date=@date,status=@status,receiptNumber=@receiptNumber,createdAt=@createdAt,
       updatedAt=@updatedAt WHERE id=@id`,
    ).run({ ...row, id: req.params.id });
    for (const feeId of [existing.studentFeeId, row.studentFeeId]) {
      if (feeId) syncFeeStatus(String(feeId));
    }
    res.json(db.prepare('SELECT * FROM payments WHERE id=?').get(req.params.id));
  }),
);

paymentsRouter.delete(
  '/:id',
  wrap((req, res) => {
    const existing = db.prepare('SELECT * FROM payments WHERE id=?').get(req.params.id) as
      | { studentFeeId?: string }
      | undefined;
    if (!existing) throw new HttpError(404, 'paiement introuvable');
    db.prepare('DELETE FROM payments WHERE id=?').run(req.params.id);
    if (existing.studentFeeId) syncFeeStatus(existing.studentFeeId);
    res.json({ ok: true });
  }),
);

paymentsRouter.get(
  '/:id/receipt',
  wrap((req, res) => {
    const p = db
      .prepare(
        `SELECT p.*, s.firstName || ' ' || s.lastName AS studentName, s.code AS studentCode
         FROM payments p JOIN students s ON s.id=p.studentId WHERE p.id=?`,
      )
      .get(req.params.id) as
      | {
          receiptNumber: string;
          studentName: string;
          studentCode: string;
          amount: number;
          method: string;
          reference: string;
          date: string;
          studentFeeId: string | null;
        }
      | undefined;
    if (!p) throw new HttpError(404, 'paiement introuvable');
    let motive = 'Acompte sur scolarité';
    if (p.studentFeeId) {
      const f = db
        .prepare('SELECT ft.name FROM student_fees sf JOIN fee_templates ft ON ft.id=sf.feeTemplateId WHERE sf.id=?')
        .get(p.studentFeeId) as { name: string } | undefined;
      if (f) motive = f.name;
    }
    const buffer = renderReceipt({
      receiptNumber: p.receiptNumber,
      studentCode: p.studentCode,
      studentName: p.studentName,
      motive,
      amount: p.amount,
      method: p.method,
      reference: p.reference,
      date: p.date.slice(0, 10),
    });
    res
      .set({
        'Content-Type': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        'Content-Disposition': `attachment; filename="${p.receiptNumber}.docx"`,
      })
      .send(buffer);
  }),
);

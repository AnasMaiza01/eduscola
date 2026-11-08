import { Router } from 'express';
import { db } from '../db/database.js';
import { HttpError, nowIso, requireFields, uid, wrap } from '../lib/helpers.js';
import { syncFeeStatus, getStudent } from '../lib/finance.js';

export const studentFeesRouter = Router();

const SELECT = `
  SELECT sf.*, ft.name AS feeName, ft.type AS feeType,
         s.firstName || ' ' || s.lastName AS studentName, s.code AS studentCode,
         COALESCE((SELECT SUM(p.amount) FROM payments p WHERE p.studentFeeId = sf.id AND p.status='completed'),0) AS paid
  FROM student_fees sf
  JOIN fee_templates ft ON ft.id = sf.feeTemplateId
  JOIN students s ON s.id = sf.studentId`;

studentFeesRouter.get(
  '/',
  wrap((req, res) => {
    const where: string[] = [];
    const args: unknown[] = [];
    for (const col of ['studentId', 'status', 'academicYearId'] as const) {
      if (req.query[col]) {
        where.push(`sf.${col} = ?`);
        args.push(req.query[col]);
      }
    }
    res.json(
      db
        .prepare(`${SELECT}${where.length ? ' WHERE ' + where.join(' AND ') : ''} ORDER BY sf.createdAt DESC`)
        .all(...(args as never[])),
    );
  }),
);

studentFeesRouter.post(
  '/',
  wrap((req, res) => {
    requireFields(req.body as Record<string, unknown>, ['studentId', 'feeTemplateId']);
    const { studentId, feeTemplateId } = req.body as { studentId: string; feeTemplateId: string };
    if (!getStudent(studentId)) throw new HttpError(404, 'étudiant introuvable');
    const tpl = db.prepare('SELECT * FROM fee_templates WHERE id=?').get(feeTemplateId) as
      | { id: string; amount: number }
      | undefined;
    if (!tpl) throw new HttpError(404, 'modèle de frais introuvable');
    const amount = req.body.amount != null ? Number(req.body.amount) : tpl.amount;
    const row = {
      id: uid(),
      studentId,
      feeTemplateId,
      academicYearId: String(req.body.academicYearId ?? ''),
      amount,
      dueDate: String(req.body.dueDate ?? ''),
      status: 'pending',
      createdAt: nowIso(),
      updatedAt: nowIso(),
    };
    db.prepare(
      `INSERT INTO student_fees (id,studentId,feeTemplateId,academicYearId,amount,dueDate,status,createdAt,updatedAt)
       VALUES (@id,@studentId,@feeTemplateId,@academicYearId,@amount,@dueDate,@status,@createdAt,@updatedAt)`,
    ).run(row);
    syncFeeStatus(row.id);
    res.status(201).json(db.prepare(`${SELECT} WHERE sf.id=?`).get(row.id));
  }),
);

studentFeesRouter.put(
  '/:id',
  wrap((req, res) => {
    const existing = db.prepare('SELECT * FROM student_fees WHERE id=?').get(req.params.id) as
      | Record<string, unknown>
      | undefined;
    if (!existing) throw new HttpError(404, 'affectation introuvable');
    const merged = { ...existing, ...(req.body as Record<string, unknown>) };
    const row = {
      studentId: String(merged.studentId ?? ''),
      feeTemplateId: String(merged.feeTemplateId ?? ''),
      academicYearId: String(merged.academicYearId ?? ''),
      amount: Number(merged.amount),
      dueDate: String(merged.dueDate ?? ''),
      status: String(merged.status ?? 'pending'),
      updatedAt: nowIso(),
    };
    db.prepare(
      `UPDATE student_fees SET studentId=@studentId,feeTemplateId=@feeTemplateId,academicYearId=@academicYearId,
       amount=@amount,dueDate=@dueDate,status=@status,updatedAt=@updatedAt WHERE id=@id`,
    ).run({ ...row, id: req.params.id });
    if (req.body.status === undefined) syncFeeStatus(String(req.params.id));
    res.json(db.prepare(`${SELECT} WHERE sf.id=?`).get(req.params.id));
  }),
);

studentFeesRouter.delete(
  '/:id',
  wrap((req, res) => {
    const info = db.prepare('DELETE FROM student_fees WHERE id=?').run(req.params.id);
    if (info.changes === 0) throw new HttpError(404, 'affectation introuvable');
    res.json({ ok: true });
  }),
);

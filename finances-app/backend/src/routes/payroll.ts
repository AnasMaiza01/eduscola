import { Router } from 'express';
import { db } from '../db/database.js';
import { HttpError, nowIso, requireFields, round3, todayIso, uid, wrap } from '../lib/helpers.js';
import { renderPayslip } from '../documents.js';
import { quoteSqlIdentifier } from '../lib/sql-identifiers.js';

export const payrollRouter = Router();

const TEACHER_SELECT = `
  SELECT tp.*, t.firstName || ' ' || t.lastName AS teacherName, t.specialization
  FROM teacher_payrolls tp JOIN teachers t ON t.id = tp.teacherId`;

payrollRouter.get(
  '/',
  wrap((req, res) => {
    const where: string[] = [];
    const args: unknown[] = [];
    for (const col of ['teacherId', 'status'] as const) {
      if (req.query[col]) {
        where.push(`tp.${col} = ?`);
        args.push(req.query[col]);
      }
    }
    res.json(
      db
        .prepare(`${TEACHER_SELECT}${where.length ? ' WHERE ' + where.join(' AND ') : ''} ORDER BY tp.periodStart DESC`)
        .all(...(args as never[])),
    );
  }),
);

function compute(body: Record<string, unknown>, existing?: Record<string, unknown>) {
  const merged = { ...(existing ?? {}), ...body } as Record<string, unknown>;
  requireFields(merged as Record<string, unknown>, ['teacherId', 'periodStart', 'periodEnd', 'hoursWorked']);
  const teacherId = String(merged.teacherId);
  const teacher = db.prepare('SELECT * FROM teachers WHERE id=?').get(teacherId) as
    | { id: string; hourlyRate: number }
    | undefined;
  if (!teacher) throw new HttpError(404, 'enseignant introuvable');
  const hoursWorked = Number(merged.hoursWorked);
  if (!(hoursWorked > 0)) throw new HttpError(400, 'heures invalides');
  const hourlyRate = merged.hourlyRate != null && merged.hourlyRate !== '' ? Number(merged.hourlyRate) : teacher.hourlyRate;
  const grossPay = round3(hoursWorked * hourlyRate);
  const deductions = merged.deductions != null && merged.deductions !== '' ? Number(merged.deductions) : 0;
  return {
    teacherId,
    periodStart: String(merged.periodStart),
    periodEnd: String(merged.periodEnd),
    hoursWorked,
    hourlyRate: round3(hourlyRate),
    grossPay,
    deductions: round3(deductions),
    netPay: round3(grossPay - deductions),
    status: String(merged.status ?? existing?.status ?? 'pending'),
  };
}

payrollRouter.get(
  '/teachers',
  wrap((_req, res) => {
    res.json(db.prepare('SELECT * FROM teachers ORDER BY firstName').all());
  }),
);

function teacherBody(body: Record<string, unknown>) {
  requireFields(body as Record<string, unknown>, ['firstName', 'lastName']);
  return {
    firstName: String(body.firstName),
    lastName: String(body.lastName),
    email: String(body.email ?? ''),
    specialization: String(body.specialization ?? ''),
    hireDate: String(body.hireDate ?? todayIso()),
    status: String(body.status ?? 'active'),
    hourlyRate: Number(body.hourlyRate) || 0,
  };
}

payrollRouter.post(
  '/teachers',
  wrap((req, res) => {
    const data = teacherBody(req.body);
    const row = { id: uid(), ...data, createdAt: nowIso(), updatedAt: nowIso() };
    db.prepare(
      `INSERT INTO teachers (id,firstName,lastName,email,specialization,hireDate,status,hourlyRate,createdAt,updatedAt)
       VALUES (@id,@firstName,@lastName,@email,@specialization,@hireDate,@status,@hourlyRate,@createdAt,@updatedAt)`,
    ).run(row);
    res.status(201).json(row);
  }),
);

payrollRouter.put(
  '/teachers/:id',
  wrap((req, res) => {
    const existing = db.prepare('SELECT * FROM teachers WHERE id=?').get(req.params.id);
    if (!existing) throw new HttpError(404, 'enseignant introuvable');
    const row = { ...(existing as Record<string, unknown>), ...teacherBody({ ...(existing as Record<string, unknown>), ...(req.body as Record<string, unknown>) }), updatedAt: nowIso() };
    const keys = Object.keys(row);
    db.prepare(`UPDATE teachers SET ${keys.map((k) => `${quoteSqlIdentifier(k)}=@${k}`).join(',')} WHERE id=@id`).run({ ...row, id: req.params.id });
    res.json(db.prepare('SELECT * FROM teachers WHERE id=?').get(req.params.id));
  }),
);

payrollRouter.delete(
  '/teachers/:id',
  wrap((req, res) => {
    const info = db.prepare('DELETE FROM teachers WHERE id=?').run(req.params.id);
    if (info.changes === 0) throw new HttpError(404, 'enseignant introuvable');
    res.json({ ok: true });
  }),
);

payrollRouter.post(
  '/',
  wrap((req, res) => {
    const data = compute(req.body as Record<string, unknown>);
    const row = { id: uid(), ...data, createdAt: nowIso(), updatedAt: nowIso() };
    const keys = Object.keys(row);
    db.prepare(
      `INSERT INTO teacher_payrolls (${keys.map(quoteSqlIdentifier).join(',')}) VALUES (${keys.map((k) => `@${k}`).join(',')})`,
    ).run(row);
    res.status(201).json(db.prepare(`${TEACHER_SELECT} WHERE tp.id=?`).get(row.id));
  }),
);

payrollRouter.put(
  '/:id',
  wrap((req, res) => {
    const existing = db.prepare('SELECT * FROM teacher_payrolls WHERE id=?').get(req.params.id) as
      | Record<string, unknown>
      | undefined;
    if (!existing) throw new HttpError(404, 'ligne de paie introuvable');
    const data = compute(req.body as Record<string, unknown>, existing);
    const row = { ...data, updatedAt: nowIso() };
    const keys = Object.keys(row);
    db.prepare(`UPDATE teacher_payrolls SET ${keys.map((k) => `${quoteSqlIdentifier(k)}=@${k}`).join(',')} WHERE id=@id`).run({
      ...row,
      id: req.params.id,
    });
    res.json(db.prepare(`${TEACHER_SELECT} WHERE tp.id=?`).get(req.params.id));
  }),
);

payrollRouter.delete(
  '/:id',
  wrap((req, res) => {
    const info = db.prepare('DELETE FROM teacher_payrolls WHERE id=?').run(req.params.id);
    if (info.changes === 0) throw new HttpError(404, 'ligne de paie introuvable');
    res.json({ ok: true });
  }),
);

payrollRouter.get(
  '/:id/payslip',
  wrap((req, res) => {
    const p = db.prepare(`${TEACHER_SELECT} WHERE tp.id=?`).get(req.params.id) as
      | {
          teacherName: string;
          specialization: string;
          periodStart: string;
          periodEnd: string;
          hoursWorked: number;
          hourlyRate: number;
          grossPay: number;
          deductions: number;
          netPay: number;
        }
      | undefined;
    if (!p) throw new HttpError(404, 'ligne de paie introuvable');
    const buffer = renderPayslip({
      teacherName: p.teacherName,
      specialization: p.specialization,
      periodStart: p.periodStart.slice(0, 10),
      periodEnd: p.periodEnd.slice(0, 10),
      hoursWorked: p.hoursWorked,
      hourlyRate: p.hourlyRate,
      grossPay: p.grossPay,
      deductions: p.deductions,
      netPay: p.netPay,
      issuedDate: new Date().toISOString().slice(0, 10),
    });
    res
      .set({
        'Content-Type': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        'Content-Disposition': `attachment; filename="bulletin-${p.teacherName.replace(/\s+/g, '-')}-${p.periodStart.slice(0, 10)}.docx"`,
      })
      .send(buffer);
  }),
);

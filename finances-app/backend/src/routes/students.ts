import { Router } from 'express';
import { db } from '../db/database.js';
import { HttpError, listQuery, nowIso, requireFields, uid, wrap } from '../lib/helpers.js';
import { getStudent, studentBalance, studentFullName, type StudentRow } from '../lib/finance.js';

export const studentsRouter = Router();

studentsRouter.get(
  '/',
  wrap((req, res) => {
    let rows = listQuery('students', req, { filterCols: ['status'] });
    const q = String(req.query.q ?? '').toLowerCase();
    if (q) {
      rows = rows.filter((r) =>
        `${r.firstName} ${r.lastName} ${r.code}`.toLowerCase().includes(q),
      );
    }
    res.json(rows.map((r) => ({ ...r, fullName: studentFullName(r as StudentRow), outstanding: studentBalance(String(r.id)).outstanding })));
  }),
);

studentsRouter.get(
  '/:id/balance',
  wrap((req, res) => {
    const s = getStudent(req.params.id);
    if (!s) throw new HttpError(404, 'étudiant introuvable');
    res.json({ student: { ...s, fullName: studentFullName(s) }, ...studentBalance(s.id) });
  }),
);

function readBody(body: Record<string, unknown>) {
  requireFields(body as Record<string, unknown>, ['firstName', 'lastName']);
  return {
    firstName: String(body.firstName),
    lastName: String(body.lastName),
    email: String(body.email ?? ''),
    programId: String(body.programId ?? ''),
    classId: String(body.classId ?? ''),
    academicYearId: String(body.academicYearId ?? ''),
    status: String(body.status ?? 'active'),
  };
}

studentsRouter.post(
  '/',
  wrap((req, res) => {
    const data = readBody(req.body);
    const code =
      req.body.code ? String(req.body.code) :
      `ETU-${String((db.prepare('SELECT COUNT(*) AS c FROM students').get() as { c: number }).c + 1).padStart(4, '0')}`;
    const row = { id: uid(), code, ...data, createdAt: nowIso(), updatedAt: nowIso() };
    db.prepare(
      `INSERT INTO students (id,code,firstName,lastName,email,programId,classId,academicYearId,status,createdAt,updatedAt)
       VALUES (@id,@code,@firstName,@lastName,@email,@programId,@classId,@academicYearId,@status,@createdAt,@updatedAt)`,
    ).run(row);
    res.status(201).json(row);
  }),
);

studentsRouter.put(
  '/:id',
  wrap((req, res) => {
    const existing = db.prepare('SELECT * FROM students WHERE id=?').get(req.params.id) as
      | Record<string, unknown>
      | undefined;
    if (!existing) throw new HttpError(404, 'étudiant introuvable');
    const row = { ...readBody({ ...existing, ...(req.body as Record<string, unknown>) }), updatedAt: nowIso() };
    db.prepare(
      `UPDATE students SET firstName=@firstName,lastName=@lastName,email=@email,programId=@programId,
       classId=@classId,academicYearId=@academicYearId,status=@status,updatedAt=@updatedAt WHERE id=@id`,
    ).run({ ...row, id: req.params.id });
    res.json(db.prepare('SELECT * FROM students WHERE id=?').get(req.params.id));
  }),
);

studentsRouter.delete(
  '/:id',
  wrap((req, res) => {
    const info = db.prepare('DELETE FROM students WHERE id=?').run(req.params.id);
    if (info.changes === 0) throw new HttpError(404, 'étudiant introuvable');
    res.json({ ok: true });
  }),
);

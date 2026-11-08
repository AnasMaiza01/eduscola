import { Router } from 'express';
import { db } from '../db/database.js';
import { HttpError, nowIso, requireFields, round3, todayIso, uid, wrap } from '../lib/helpers.js';
import { getStudent } from '../lib/finance.js';
import { renderInvoice } from '../documents.js';

export const invoicesRouter = Router();

const SELECT = `
  SELECT i.*, s.firstName || ' ' || s.lastName AS studentName, s.code AS studentCode
  FROM invoices i JOIN students s ON s.id = i.studentId`;

function readItems(raw: unknown): Array<{ description: string; amount: number }> {
  if (!Array.isArray(raw) || raw.length === 0) throw new HttpError(400, 'au moins une ligne est requise');
  return raw.map((it, i) => {
    const o = it as Record<string, unknown>;
    const amount = Number(o.amount);
    if (!(amount > 0)) throw new HttpError(400, `montant invalide ligne ${i + 1}`);
    return { description: String(o.description ?? `Article ${i + 1}`), amount: round3(amount) };
  });
}

invoicesRouter.get(
  '/',
  wrap((req, res) => {
    const where: string[] = [];
    const args: unknown[] = [];
    for (const col of ['studentId', 'status'] as const) {
      if (req.query[col]) {
        where.push(`i.${col} = ?`);
        args.push(req.query[col]);
      }
    }
    res.json(
      db
        .prepare(`${SELECT}${where.length ? ' WHERE ' + where.join(' AND ') : ''} ORDER BY i.issuedDate DESC`)
        .all(...(args as never[])),
    );
  }),
);

invoicesRouter.post(
  '/',
  wrap((req, res) => {
    requireFields(req.body as Record<string, unknown>, ['studentId']);
    const { studentId } = req.body as { studentId: string };
    if (!getStudent(studentId)) throw new HttpError(404, 'étudiant introuvable');
    const items = readItems(req.body.items);
    const total = round3(items.reduce((s, i) => s + i.amount, 0));
    const row = {
      id: uid(),
      studentId,
      invoiceNumber: `INV-${new Date().getFullYear()}-${String((db.prepare('SELECT COUNT(*) AS c FROM invoices').get() as { c: number }).c + 1).padStart(4, '0')}`,
      items: JSON.stringify(items),
      total,
      issuedDate: String(req.body.issuedDate ?? todayIso()),
      dueDate: String(req.body.dueDate ?? ''),
      status: String(req.body.status ?? 'draft'),
      createdAt: nowIso(),
      updatedAt: nowIso(),
    };
    db.prepare(
      `INSERT INTO invoices (id,studentId,invoiceNumber,items,total,issuedDate,dueDate,status,createdAt,updatedAt)
       VALUES (@id,@studentId,@invoiceNumber,@items,@total,@issuedDate,@dueDate,@status,@createdAt,@updatedAt)`,
    ).run(row);
    res.status(201).json(db.prepare(`${SELECT} WHERE i.id=?`).get(row.id));
  }),
);

invoicesRouter.put(
  '/:id',
  wrap((req, res) => {
    const existing = db.prepare('SELECT * FROM invoices WHERE id=?').get(req.params.id) as
      | Record<string, unknown>
      | undefined;
    if (!existing) throw new HttpError(404, 'facture introuvable');
    const merged = { ...existing, ...(req.body as Record<string, unknown>) } as Record<string, unknown>;
    if (req.body.items !== undefined) {
      const items = readItems(req.body.items);
      merged.items = JSON.stringify(items);
      merged.total = round3(items.reduce((s, i) => s + i.amount, 0));
    }
    const row = {
      studentId: String(merged.studentId ?? ''),
      items: String(merged.items),
      total: Number(merged.total),
      issuedDate: String(merged.issuedDate ?? ''),
      dueDate: String(merged.dueDate ?? ''),
      status: String(merged.status ?? 'draft'),
      updatedAt: nowIso(),
    };
    db.prepare(
      `UPDATE invoices SET studentId=@studentId,items=@items,total=@total,issuedDate=@issuedDate,
       dueDate=@dueDate,status=@status,updatedAt=@updatedAt WHERE id=@id`,
    ).run({ ...row, id: req.params.id });
    res.json(db.prepare(`${SELECT} WHERE i.id=?`).get(req.params.id));
  }),
);

invoicesRouter.delete(
  '/:id',
  wrap((req, res) => {
    const info = db.prepare('DELETE FROM invoices WHERE id=?').run(req.params.id);
    if (info.changes === 0) throw new HttpError(404, 'facture introuvable');
    res.json({ ok: true });
  }),
);

invoicesRouter.get(
  '/:id/pdf',
  wrap((req, res) => {
    const inv = db
      .prepare(`${SELECT} WHERE i.id=?`)
      .get(req.params.id) as
      | { invoiceNumber: string; studentName: string; studentCode: string; issuedDate: string; dueDate: string; status: string; items: string; total: number }
      | undefined;
    if (!inv) throw new HttpError(404, 'facture introuvable');
    const buffer = renderInvoice({
      invoiceNumber: inv.invoiceNumber,
      studentName: inv.studentName,
      studentCode: inv.studentCode,
      issuedDate: inv.issuedDate.slice(0, 10),
      dueDate: (inv.dueDate || '').slice(0, 10),
      status: inv.status,
      items: JSON.parse(inv.items) as Array<{ description: string; amount: number }>,
      total: inv.total,
    });
    res
      .set({
        'Content-Type': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        'Content-Disposition': `attachment; filename="${inv.invoiceNumber}.docx"`,
      })
      .send(buffer);
  }),
);

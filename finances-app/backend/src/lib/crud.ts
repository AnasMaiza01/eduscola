import { Router } from 'express';
import type { Request } from 'express';
import { db } from '../db/database.js';
import { HttpError, nowIso, requireFields, uid } from './helpers.js';
import { quoteSqlIdentifier, quoteSqlOrder, quoteSqlPath } from './sql-identifiers.js';

export interface CrudOptions {
  required: string[];
  /** transform/validate body into DB row fields */
  map: (body: Record<string, unknown>, existing?: Record<string, unknown>) => Record<string, unknown>;
}

export function crudRouter(
  table: string,
  opts: CrudOptions,
  listOpts: (req: Request) => { filterCols?: string[]; dateCol?: string; order?: string } = () => ({}),
) {
  const router = Router();
  const tableName = quoteSqlIdentifier(table);

  router.get('/', (req, res) => {
    const o = listOpts(req);
    const where: string[] = [];
    const args: unknown[] = [];
    for (const col of o.filterCols ?? []) {
      const v = req.query[col];
      if (v !== undefined && v !== '') {
        where.push(`${quoteSqlPath(col)} = ?`);
        args.push(v);
      }
    }
    if (o.dateCol && req.query.from) {
      where.push(`substr(${quoteSqlPath(o.dateCol)},1,10) >= ?`);
      args.push(req.query.from);
    }
    if (o.dateCol && req.query.to) {
      where.push(`substr(${quoteSqlPath(o.dateCol)},1,10) <= ?`);
      args.push(req.query.to);
    }
    res.json(
      db
        .prepare(
          `SELECT * FROM ${tableName}${where.length ? ' WHERE ' + where.join(' AND ') : ''} ORDER BY ${quoteSqlOrder(o.order ?? 'createdAt DESC')}`,
        )
        .all(...(args as never[])),
    );
  });

  router.get('/:id', (req, res) => {
    const row = db.prepare(`SELECT * FROM ${tableName} WHERE id=?`).get(req.params.id);
    if (!row) throw new HttpError(404, 'introuvable');
    res.json(row);
  });

  router.post('/', (req, res) => {
    const body = req.body as Record<string, unknown>;
    requireFields(body, opts.required);
    const mapped = opts.map(body);
    const row = { id: uid(), ...mapped, createdAt: nowIso(), updatedAt: nowIso() };
    const keys = Object.keys(row);
    db.prepare(
      `INSERT INTO ${tableName} (${keys.map(quoteSqlIdentifier).join(',')}) VALUES (${keys.map((k) => `@${k}`).join(',')})`,
    ).run(...([row] as never[]));
    res.status(201).json(row);
  });

  router.put('/:id', (req, res) => {
    const existing = db.prepare(`SELECT * FROM ${tableName} WHERE id=?`).get(req.params.id) as
      | Record<string, unknown>
      | undefined;
    if (!existing) throw new HttpError(404, 'introuvable');
    const merged = opts.map({ ...existing, ...(req.body as Record<string, unknown>) }, existing);
    delete merged.id;
    delete merged.createdAt;
    const row = { ...merged, updatedAt: nowIso() };
    const keys = Object.keys(row);
    db.prepare(`UPDATE ${tableName} SET ${keys.map((k) => `${quoteSqlIdentifier(k)}=@${k}`).join(',')} WHERE id=@id`).run({
      ...row,
      id: req.params.id,
    });
    res.json(db.prepare(`SELECT * FROM ${tableName} WHERE id=?`).get(req.params.id));
  });

  router.delete('/:id', (req, res) => {
    const info = db.prepare(`DELETE FROM ${tableName} WHERE id=?`).run(req.params.id);
    if (info.changes === 0) throw new HttpError(404, 'introuvable');
    res.json({ ok: true });
  });

  return router;
}

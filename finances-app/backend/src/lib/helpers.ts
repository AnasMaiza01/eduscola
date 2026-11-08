import type { Request, Response, NextFunction } from 'express';
import { db } from '../db/database.js';
import { quoteSqlIdentifier, quoteSqlOrder, quoteSqlPath } from './sql-identifiers.js';

export const uid = () => crypto.randomUUID();
export const nowIso = () => new Date().toISOString();
export const todayIso = () => new Date().toISOString().slice(0, 10);

export function round3(n: number): number {
  return Math.round(n * 1000) / 1000;
}

export function fmtMoney(n: number): string {
  return `${n.toLocaleString('fr-FR', { minimumFractionDigits: 3, maximumFractionDigits: 3 })} DT`;
}

export function nextNumber(prefix: string, table: string, column: string): string {
  const year = new Date().getFullYear();
  const row = db.prepare(`SELECT COUNT(*) AS c FROM ${quoteSqlIdentifier(table)}`).get() as { c: number };
  return `${prefix}-${year}-${String(row.c + 1).padStart(4, '0')}`;
}

export function stripKeys(obj: Record<string, unknown>, keys: string[]): Record<string, unknown> {
  const out = { ...obj };
  for (const k of keys) delete out[k];
  return out;
}

export class HttpError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

export const wrap =
  (fn: (req: Request, res: Response) => unknown) =>
  (req: Request, res: Response, next: NextFunction) => {
    Promise.resolve(fn(req, res)).catch(next);
  };

export function requireFields(body: Record<string, unknown>, fields: string[]): void {
  const missing = fields.filter((f) => body[f] === undefined || body[f] === null || body[f] === '');
  if (missing.length) throw new HttpError(400, `champs requis manquants : ${missing.join(', ')}`);
}

/** Generic list with optional exact-match filters and date range on a column. */
export function listQuery(
  table: string,
  req: Request,
  opts: { filterCols?: string[]; dateCol?: string; order?: string } = {},
): Record<string, unknown>[] {
  const { filterCols = [], dateCol, order = 'createdAt DESC' } = opts;
  const where: string[] = [];
  const args: unknown[] = [];
  for (const col of filterCols) {
    const v = req.query[col];
    if (v !== undefined && v !== '') {
      where.push(`${quoteSqlPath(col)} = ?`);
      args.push(v);
    }
  }
  if (dateCol) {
    if (req.query.from) {
      where.push(`substr(${quoteSqlPath(dateCol)},1,10) >= ?`);
      args.push(req.query.from);
    }
    if (req.query.to) {
      where.push(`substr(${quoteSqlPath(dateCol)},1,10) <= ?`);
      args.push(req.query.to);
    }
  }
  const sql = `SELECT * FROM ${quoteSqlIdentifier(table)}${where.length ? ' WHERE ' + where.join(' AND ') : ''} ORDER BY ${quoteSqlOrder(order)}`;
  return db.prepare(sql).all(...(args as never[])) as Record<string, unknown>[];
}

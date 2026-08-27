import { Router } from 'express';
import type { Request } from 'express';
import { db } from '../db/database.js';
import { round3, todayIso, wrap } from '../lib/helpers.js';
import { totalOutstanding } from '../lib/finance.js';

export const reportsRouter = Router();

function range(req: Request): { from: string; to: string } {
  return {
    from: String(req.query.from ?? '0000-01-01'),
    to: String(req.query.to ?? '9999-12-31'),
  };
}

reportsRouter.get(
  '/income',
  wrap((req: Request, res) => {
    const where: string[] = [];
    const args: unknown[] = [];
    if (req.query.method) {
      where.push('p.method = ?');
      args.push(req.query.method);
    }
    if (req.query.studentId) {
      where.push('p.studentId = ?');
      args.push(req.query.studentId);
    }
    const { from, to } = range(req);
    where.push('substr(p.date,1,10) BETWEEN ? AND ?');
    args.push(from, to);
    const rows = db
      .prepare(
        `SELECT p.*, s.firstName || ' ' || s.lastName AS studentName, s.code AS studentCode
         FROM payments p JOIN students s ON s.id=p.studentId WHERE ${where.join(' AND ')}
         ORDER BY p.date DESC`,
      )
      .all(...(args as never[]));
    const total = round3(rows.reduce((s: number, r: any) => s + r.amount, 0));
    const byMethod: Record<string, number> = {};
    const byDate: Record<string, number> = {};
    for (const r of rows as Array<{ method: string; date: string; amount: number }>) {
      byMethod[r.method] = round3((byMethod[r.method] ?? 0) + r.amount);
      const d = r.date.slice(0, 10);
      byDate[d] = round3((byDate[d] ?? 0) + r.amount);
    }
    res.json({ total, count: rows.length, byMethod, byDate, rows });
  }),
);

reportsRouter.get(
  '/expenses',
  wrap((req: Request, res) => {
    const where: string[] = [];
    const args: unknown[] = [];
    if (req.query.category) {
      where.push('category = ?');
      args.push(req.query.category);
    }
    const { from, to } = range(req);
    where.push('substr(date,1,10) BETWEEN ? AND ?');
    args.push(from, to);
    const rows = db
      .prepare(`SELECT * FROM expenses WHERE ${where.join(' AND ')} ORDER BY date DESC`)
      .all(...(args as never[]));
    const total = round3((rows as Array<{ amount: number }>).reduce((s, r) => s + r.amount, 0));
    const byCategory: Record<string, number> = {};
    const byDate: Record<string, number> = {};
    for (const r of rows as Array<{ category: string; date: string; amount: number }>) {
      byCategory[r.category] = round3((byCategory[r.category] ?? 0) + r.amount);
      const d = r.date.slice(0, 10);
      byDate[d] = round3((byDate[d] ?? 0) + r.amount);
    }
    res.json({ total, count: rows.length, byCategory, byDate, rows });
  }),
);

reportsRouter.get(
  '/summary',
  wrap((req: Request, res) => {
    const { from, to } = range(req);
    const incomeRow = db
      .prepare("SELECT COALESCE(SUM(amount),0) AS s, COUNT(*) AS c FROM payments WHERE status='completed' AND substr(date,1,10) BETWEEN ? AND ?")
      .get(from, to) as { s: number; c: number };
    const expenseRow = db
      .prepare('SELECT COALESCE(SUM(amount),0) AS s, COUNT(*) AS c FROM expenses WHERE substr(date,1,10) BETWEEN ? AND ?')
      .get(from, to) as { s: number; c: number };
    const counts = {
      students: (db.prepare('SELECT COUNT(*) AS c FROM students').get() as { c: number }).c,
      teachers: (db.prepare("SELECT COUNT(*) AS c FROM teachers").get() as { c: number }).c,
      activeScholarships: (db.prepare("SELECT COUNT(*) AS c FROM scholarships WHERE status='active'").get() as { c: number }).c,
    };
    const recentPayments = db
      .prepare(
        `SELECT p.id, p.amount, p.date, p.receiptNumber, s.firstName || ' ' || s.lastName AS label
         FROM payments p JOIN students s ON s.id=p.studentId ORDER BY p.date DESC, p.createdAt DESC LIMIT 8`,
      )
      .all() as Array<Record<string, unknown>>;
    const recentExpenses = db
      .prepare('SELECT id, amount, date, description AS label FROM expenses ORDER BY date DESC, createdAt DESC LIMIT 8')
      .all() as Array<Record<string, unknown>>;
    const recent: Array<Record<string, unknown>> = [
      ...recentPayments.map((r) => ({ ...r, kind: 'payment' }) as Record<string, unknown>),
      ...recentExpenses.map((r) => ({ ...r, kind: 'expense' }) as Record<string, unknown>),
    ]
      .sort((a, b) => String(b.date).localeCompare(String(a.date)))
      .slice(0, 8);

    res.json({
      period: { from: from === '0000-01-01' ? null : from, to: to === '9999-12-31' ? todayIso() : to },
      income: round3(incomeRow.s),
      incomeCount: incomeRow.c,
      expenses: round3(expenseRow.s),
      expensesCount: expenseRow.c,
      net: round3(incomeRow.s - expenseRow.s),
      outstanding: totalOutstanding(),
      ...counts,
      recentTransactions: recent,
    });
  }),
);

import { Router } from 'express';
import { crudRouter } from '../lib/crud.js';

export const expensesRouter = Router();

expensesRouter.use(
  '/',
  crudRouter(
    'expenses',
    {
      required: ['description', 'amount'],
      map: (b) => ({
        category: String(b.category ?? 'other'),
        description: String(b.description),
        amount: Number(b.amount) || 0,
        date: String(b.date ?? new Date().toISOString().slice(0, 10)),
        paymentMethod: String(b.paymentMethod ?? 'cash'),
        reference: String(b.reference ?? ''),
        receiptUrl: String(b.receiptUrl ?? ''),
      }),
    },
    () => ({ filterCols: ['category', 'paymentMethod'], dateCol: 'date', order: 'date DESC' }),
  ),
);

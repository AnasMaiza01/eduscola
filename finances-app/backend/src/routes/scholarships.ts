import { Router } from 'express';
import { crudRouter } from '../lib/crud.js';

export const scholarshipsRouter = Router();

scholarshipsRouter.use(
  '/',
  crudRouter(
    'scholarships',
    {
      required: ['studentId', 'type'],
      map: (b) => {
        const type = String(b.type);
        const percentage = type === 'partial' || type === 'merit' || type === 'need'
          ? Number(b.percentage ?? 0)
          : null;
        return {
          studentId: String(b.studentId),
          type,
          amount: percentage ? 0 : Number(b.amount ?? 0),
          percentage: percentage ?? (b.percentage != null ? Number(b.percentage) : null),
          startDate: String(b.startDate ?? new Date().toISOString().slice(0, 10)),
          endDate: String(b.endDate ?? ''),
          provider: String(b.provider ?? ''),
          status: String(b.status ?? 'active'),
        };
      },
    },
    () => ({ filterCols: ['studentId', 'type', 'status'], order: 'createdAt DESC' }),
  ),
);

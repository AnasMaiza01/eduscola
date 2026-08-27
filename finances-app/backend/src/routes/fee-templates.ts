import { Router } from 'express';
import { crudRouter } from '../lib/crud.js';

export const feeTemplatesRouter = crudRouter(
  'fee_templates',
  {
    required: ['name', 'amount'],
    map: (b) => ({
      name: String(b.name),
      type: String(b.type ?? 'other'),
      amount: Number(b.amount) || 0,
      programId: String(b.programId ?? ''),
      semester: String(b.semester ?? ''),
      isRequired: b.isRequired ? 1 : 0,
    }),
  },
  () => ({ order: 'createdAt DESC' }),
);

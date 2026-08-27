import express from 'express';
import cors from 'cors';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { existsSync } from 'node:fs';
import { HttpError, wrap } from './lib/helpers.js';
import { ensureTemplates } from './documents.js';
import { seedIfEmpty } from './db/seed.js';
import { studentsRouter } from './routes/students.js';
import { feeTemplatesRouter } from './routes/fee-templates.js';
import { studentFeesRouter } from './routes/student-fees.js';
import { paymentsRouter } from './routes/payments.js';
import { invoicesRouter } from './routes/invoices.js';
import { scholarshipsRouter } from './routes/scholarships.js';
import { expensesRouter } from './routes/expenses.js';
import { payrollRouter } from './routes/payroll.js';
import { reportsRouter } from './routes/reports.js';
import { templatesRouter } from './routes/templates.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const app = express();
app.use(cors());
app.use(express.json());

app.use('/api/students', studentsRouter);
app.use('/api/fee-templates', feeTemplatesRouter);
app.use('/api/student-fees', studentFeesRouter);
app.use('/api/payments', paymentsRouter);
app.use('/api/invoices', invoicesRouter);
app.use('/api/scholarships', scholarshipsRouter);
app.use('/api/expenses', expensesRouter);
app.use('/api/payroll', payrollRouter);
app.use('/api/reports', reportsRouter);
app.use('/api/templates', templatesRouter);

app.get('/api/health', (_req, res) => res.json({ ok: true }));

app.use(
  '/api',
  wrap(() => {
    throw new HttpError(404, 'route inconnue');
  }),
);

app.use(express.static(path.join(HERE, '..', '..', 'frontend', 'dist')));

app.use((err: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  if (err instanceof HttpError) {
    res.status(err.status).json({ error: err.message });
    return;
  }
  console.error(err);
  res.status(500).json({ error: 'erreur interne' });
});

ensureTemplates();
if (seedIfEmpty()) console.log('demo data seeded');
else console.log('existing database found');

const PORT = Number(process.env.PORT ?? 3002);
app.listen(PORT, () => {
  console.log(`finances API listening on http://localhost:${PORT}`);
});

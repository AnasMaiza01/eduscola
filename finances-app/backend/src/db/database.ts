import { DatabaseSync } from 'node:sqlite';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { mkdirSync } from 'node:fs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const DATA_DIR = path.join(HERE, '..', '..', 'data');
mkdirSync(DATA_DIR, { recursive: true });

export const db = new DatabaseSync(path.join(DATA_DIR, 'finances.db'));
db.exec('PRAGMA journal_mode = WAL;');
db.exec('PRAGMA foreign_keys = ON;');

db.exec(`
CREATE TABLE IF NOT EXISTS students (
  id TEXT PRIMARY KEY,
  code TEXT UNIQUE NOT NULL,
  firstName TEXT NOT NULL,
  lastName TEXT NOT NULL,
  email TEXT DEFAULT '',
  programId TEXT DEFAULT '',
  classId TEXT DEFAULT '',
  academicYearId TEXT DEFAULT '',
  status TEXT NOT NULL DEFAULT 'active',
  createdAt TEXT NOT NULL,
  updatedAt TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS teachers (
  id TEXT PRIMARY KEY,
  firstName TEXT NOT NULL,
  lastName TEXT NOT NULL,
  email TEXT DEFAULT '',
  specialization TEXT DEFAULT '',
  hireDate TEXT DEFAULT '',
  status TEXT NOT NULL DEFAULT 'active',
  hourlyRate REAL NOT NULL DEFAULT 0,
  createdAt TEXT NOT NULL,
  updatedAt TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS fee_templates (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  type TEXT NOT NULL DEFAULT 'other',
  amount REAL NOT NULL,
  programId TEXT DEFAULT '',
  semester TEXT DEFAULT '',
  isRequired INTEGER NOT NULL DEFAULT 0,
  createdAt TEXT NOT NULL,
  updatedAt TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS student_fees (
  id TEXT PRIMARY KEY,
  studentId TEXT NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  feeTemplateId TEXT NOT NULL REFERENCES fee_templates(id),
  academicYearId TEXT DEFAULT '',
  amount REAL NOT NULL,
  dueDate TEXT DEFAULT '',
  status TEXT NOT NULL DEFAULT 'pending',
  createdAt TEXT NOT NULL,
  updatedAt TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS payments (
  id TEXT PRIMARY KEY,
  studentId TEXT NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  studentFeeId TEXT REFERENCES student_fees(id),
  amount REAL NOT NULL,
  method TEXT NOT NULL DEFAULT 'cash',
  reference TEXT DEFAULT '',
  date TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'completed',
  receiptNumber TEXT DEFAULT '',
  createdAt TEXT NOT NULL,
  updatedAt TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS invoices (
  id TEXT PRIMARY KEY,
  studentId TEXT NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  invoiceNumber TEXT UNIQUE NOT NULL,
  items TEXT NOT NULL DEFAULT '[]',
  total REAL NOT NULL DEFAULT 0,
  issuedDate TEXT NOT NULL,
  dueDate TEXT DEFAULT '',
  status TEXT NOT NULL DEFAULT 'draft',
  pdfUrl TEXT DEFAULT '',
  createdAt TEXT NOT NULL,
  updatedAt TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS scholarships (
  id TEXT PRIMARY KEY,
  studentId TEXT NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  type TEXT NOT NULL DEFAULT 'partial',
  amount REAL NOT NULL DEFAULT 0,
  percentage REAL,
  startDate TEXT NOT NULL,
  endDate TEXT DEFAULT '',
  provider TEXT DEFAULT '',
  status TEXT NOT NULL DEFAULT 'active',
  createdAt TEXT NOT NULL,
  updatedAt TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS expenses (
  id TEXT PRIMARY KEY,
  category TEXT NOT NULL DEFAULT 'other',
  description TEXT NOT NULL,
  amount REAL NOT NULL,
  date TEXT NOT NULL,
  paymentMethod TEXT NOT NULL DEFAULT 'cash',
  reference TEXT DEFAULT '',
  receiptUrl TEXT DEFAULT '',
  createdAt TEXT NOT NULL,
  updatedAt TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS teacher_payrolls (
  id TEXT PRIMARY KEY,
  teacherId TEXT NOT NULL REFERENCES teachers(id) ON DELETE CASCADE,
  periodStart TEXT NOT NULL,
  periodEnd TEXT NOT NULL,
  hoursWorked REAL NOT NULL DEFAULT 0,
  hourlyRate REAL NOT NULL DEFAULT 0,
  grossPay REAL NOT NULL DEFAULT 0,
  deductions REAL NOT NULL DEFAULT 0,
  netPay REAL NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'pending',
  payslipUrl TEXT DEFAULT '',
  createdAt TEXT NOT NULL,
  updatedAt TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS app_settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
`);

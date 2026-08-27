export interface Student {
  id: string;
  code: string;
  firstName: string;
  lastName: string;
  fullName?: string;
  email: string;
  programId: string;
  classId: string;
  academicYearId: string;
  status: string;
  outstanding?: number;
  createdAt: string;
  updatedAt: string;
}

export interface Teacher {
  id: string;
  firstName: string;
  lastName: string;
  email: string;
  specialization: string;
  hireDate: string;
  status: string;
  hourlyRate: number;
  createdAt: string;
  updatedAt: string;
}

export interface FeeTemplate {
  id: string;
  name: string;
  type: string;
  amount: number;
  programId: string;
  semester: string;
  isRequired: number;
  createdAt: string;
  updatedAt: string;
}

export interface StudentFee {
  id: string;
  studentId: string;
  feeTemplateId: string;
  academicYearId: string;
  amount: number;
  dueDate: string;
  status: string;
  feeName?: string;
  feeType?: string;
  studentName?: string;
  studentCode?: string;
  paid?: number;
  createdAt: string;
  updatedAt: string;
}

export interface Payment {
  id: string;
  studentId: string;
  studentFeeId: string | null;
  amount: number;
  method: string;
  reference: string;
  date: string;
  status: string;
  receiptNumber: string;
  studentName?: string;
  studentCode?: string;
  allocated?: number;
  createdAt: string;
  updatedAt: string;
}

export interface InvoiceItem {
  description: string;
  amount: number;
}

export interface Invoice {
  id: string;
  studentId: string;
  invoiceNumber: string;
  items: InvoiceItem[] | string;
  total: number;
  issuedDate: string;
  dueDate: string;
  status: string;
  pdfUrl?: string;
  studentName?: string;
  studentCode?: string;
  createdAt: string;
  updatedAt: string;
}

export interface Scholarship {
  id: string;
  studentId: string;
  type: string;
  amount: number;
  percentage: number | null;
  startDate: string;
  endDate: string;
  provider: string;
  status: string;
  createdAt: string;
  updatedAt: string;
}

export interface Expense {
  id: string;
  category: string;
  description: string;
  amount: number;
  date: string;
  paymentMethod: string;
  reference: string;
  receiptUrl: string;
  createdAt: string;
  updatedAt: string;
}

export interface TeacherPayroll {
  id: string;
  teacherId: string;
  periodStart: string;
  periodEnd: string;
  hoursWorked: number;
  hourlyRate: number;
  grossPay: number;
  deductions: number;
  netPay: number;
  status: string;
  payslipUrl: string;
  teacherName?: string;
  specialization?: string;
  createdAt: string;
  updatedAt: string;
}

export interface FeeBreakdown {
  feeId: string;
  feeName: string;
  amount: number;
  paid: number;
  remaining: number;
  dueDate: string;
  status: string;
}

export interface Balance {
  student: Student;
  fees: FeeBreakdown[];
  feesTotal: number;
  allocatedPaid: number;
  unallocatedPayments: number;
  scholarshipDiscount: number;
  outstanding: number;
}

export interface IncomeReport {
  total: number;
  count: number;
  byMethod: Record<string, number>;
  byDate: Record<string, number>;
  rows: Array<Payment & { studentName: string; studentCode: string }>;
}

export interface ExpenseReport {
  total: number;
  count: number;
  byCategory: Record<string, number>;
  byDate: Record<string, number>;
  rows: Expense[];
}

export interface SummaryReport {
  period: { from: string | null; to: string };
  income: number;
  incomeCount: number;
  expenses: number;
  expensesCount: number;
  net: number;
  outstanding: number;
  students: number;
  teachers: number;
  activeScholarships: number;
  recentTransactions: Array<{ id: string; amount: number; date: string; label: string; kind: 'payment' | 'expense'; receiptNumber?: string }>;
}

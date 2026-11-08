import { db } from './database.js';
import { quoteSqlIdentifier } from '../lib/sql-identifiers.js';

const now = () => new Date().toISOString();
const uid = () => crypto.randomUUID();

function insert(table: string, row: Record<string, unknown>) {
  const keys = Object.keys(row);
  db.prepare(
    `INSERT INTO ${quoteSqlIdentifier(table)} (${keys.map(quoteSqlIdentifier).join(',')}) VALUES (${keys.map(() => '?').join(',')})`,
  ).run(...(keys.map((k) => row[k]) as never[]));
}

export function seedIfEmpty(): boolean {
  const count = db.prepare('SELECT COUNT(*) AS c FROM students').get() as { c: number };
  if (count.c > 0) return false;
  const t = now();
  const year = '2025/2026';

  const feeIds: Record<string, string> = {};
  for (const f of [
    { name: "Frais d'inscription", type: 'registration', amount: 400, isRequired: 1 },
    { name: 'Scolarité S1', type: 'tuition', amount: 1800, isRequired: 1 },
    { name: 'Scolarité S2', type: 'tuition', amount: 1800, isRequired: 1 },
    { name: 'Frais de laboratoire', type: 'lab', amount: 150, isRequired: 0 },
    { name: 'Bibliothèque', type: 'library', amount: 60, isRequired: 0 },
  ]) {
    const id = uid();
    feeIds[f.name] = id;
    insert('fee_templates', { id, ...f, programId: '', semester: '', createdAt: t, updatedAt: t });
  }

  const students = [
    { code: 'ETU-0001', firstName: 'Mohamed', lastName: 'Ben Ali', email: 'm.benali@ex.tn' },
    { code: 'ETU-0002', firstName: 'Amina', lastName: 'Trabelsi', email: 'a.trabelsi@ex.tn' },
    { code: 'ETU-0003', firstName: 'Youssef', lastName: 'Gharbi', email: 'y.gharbi@ex.tn' },
  ];
  const studentIds: string[] = [];
  for (const s of students) {
    const id = uid();
    studentIds.push(id);
    insert('students', { id, ...s, programId: 'ING-INFO', classId: 'A1', academicYearId: year, status: 'active', createdAt: t, updatedAt: t });
    for (const [name, due] of [
      ["Frais d'inscription", `${year.slice(0, 4)}-09-15`],
      ['Scolarité S1', `${year.slice(0, 4)}-11-30`],
      ['Scolarité S2', `${Number(year.slice(0, 4)) + 1}-03-31`],
    ] as Array<[string, string]>) {
      insert('student_fees', {
        id: uid(),
        studentId: id,
        feeTemplateId: feeIds[name],
        academicYearId: year,
        amount: (db.prepare('SELECT amount FROM fee_templates WHERE id=?').get(feeIds[name]) as { amount: number }).amount,
        dueDate: due,
        status: 'pending',
        createdAt: t,
        updatedAt: t,
      });
    }
  }

  const pay = (sid: string, amount: number, method: string, ref: string, date: string, n: number) => {
    insert('payments', {
      id: uid(), studentId: sid, studentFeeId: null, amount, method,
      reference: ref, date, status: 'completed',
      receiptNumber: `REC-${date.slice(0, 4)}-${String(n).padStart(4, '0')}`,
      createdAt: t, updatedAt: t,
    });
  };
  pay(studentIds[0], 400, 'bank_transfer', 'VIR-10231', `${year.slice(0, 4)}-09-10`, 1);
  pay(studentIds[0], 900, 'cash', '', `${year.slice(0, 4)}-10-05`, 2);
  pay(studentIds[1], 400, 'check', 'CHQ-008756', `${year.slice(0, 4)}-09-12`, 3);

  insert('scholarships', {
    id: uid(), studentId: studentIds[1], type: 'merit', amount: 0, percentage: 20,
    startDate: `${year.slice(0, 4)}-09-01`, endDate: '', provider: '',
    status: 'active', createdAt: t, updatedAt: t,
  });

  for (const e of [
    { category: 'salaries', description: 'Salaires administration', amount: 4200, date: `${year.slice(0, 4)}-10-31`, paymentMethod: 'bank_transfer', reference: '' },
    { category: 'supplies', description: 'Fournitures informatiques', amount: 780.5, date: `${year.slice(0, 4)}-10-12`, paymentMethod: 'cash', reference: '' },
    { category: 'utilities', description: 'Facture STEG octobre', amount: 1320, date: `${year.slice(0, 4)}-11-05`, paymentMethod: 'bank_transfer', reference: 'STEG-4412' },
  ]) {
    insert('expenses', { id: uid(), ...e, receiptUrl: '', createdAt: t, updatedAt: t });
  }

  const teachers = [
    { firstName: 'Salma', lastName: 'Chaabane', specialization: 'Réseaux', hourlyRate: 45 },
    { firstName: 'Karim', lastName: 'Jelassi', specialization: 'Développement Web', hourlyRate: 40 },
  ];
  for (const tc of teachers) {
    insert('teachers', {
      id: uid(), ...tc, email: '', hireDate: `${year.slice(0, 4)}-09-01`,
      status: 'active', createdAt: t, updatedAt: t,
    });
  }
  return true;
}

import { db } from '../db/database.js';
import { fmtMoney, HttpError } from './helpers.js';
import { getStudent, studentBalance, studentFullName } from './finance.js';

/**
 * Flat field dictionaries used to render arbitrary user templates.
 * Keys are the French placeholder names; unmatched fields stay untouched.
 */

export type Entity = 'payment' | 'invoice' | 'payroll' | 'student';

function paymentData(id: string): Record<string, string> {
  const p = db
    .prepare(
      `SELECT p.*, s.firstName || ' ' || s.lastName AS studentName, s.code AS studentCode
       FROM payments p JOIN students s ON s.id = p.studentId WHERE p.id = ?`,
    )
    .get(id) as
    | {
        receiptNumber: string;
        studentName: string;
        studentCode: string;
        amount: number;
        method: string;
        reference: string;
        date: string;
        status: string;
        studentFeeId: string | null;
      }
    | undefined;
  if (!p) throw new HttpError(404, 'paiement introuvable');
  let motif = 'Acompte sur scolarité';
  if (p.studentFeeId) {
    const f = db
      .prepare(
        'SELECT ft.name FROM student_fees sf JOIN fee_templates ft ON ft.id = sf.feeTemplateId WHERE sf.id = ?',
      )
      .get(p.studentFeeId) as { name: string } | undefined;
    if (f) motif = f.name;
  }
  return {
    'Numéro de reçu': p.receiptNumber,
    'Nom complet': p.studentName,
    'Code étudiant': p.studentCode,
    Motif: motif,
    Montant: fmtMoney(p.amount),
    'Mode de règlement': p.method,
    Référence: p.reference || '—',
    Date: p.date.slice(0, 10),
    'Statut paiement': p.status,
  };
}

function invoiceData(id: string): Record<string, string> {
  const inv = db
    .prepare(
      `SELECT i.*, s.firstName || ' ' || s.lastName AS studentName, s.code AS studentCode
       FROM invoices i JOIN students s ON s.id = i.studentId WHERE i.id = ?`,
    )
    .get(id) as
    | {
        invoiceNumber: string;
        studentName: string;
        studentCode: string;
        items: string;
        total: number;
        issuedDate: string;
        dueDate: string;
        status: string;
      }
    | undefined;
  if (!inv) throw new HttpError(404, 'facture introuvable');
  const items = JSON.parse(inv.items || '[]') as Array<{ description: string; amount: number }>;
  const data: Record<string, string> = {
    'Numéro facture': inv.invoiceNumber,
    'Nom étudiant': inv.studentName,
    'Code étudiant': inv.studentCode,
    "Date d'émission": inv.issuedDate.slice(0, 10),
    Échéance: (inv.dueDate || '').slice(0, 10) || '—',
    Statut: inv.status,
    Total: fmtMoney(inv.total),
  };
  for (let i = 0; i < 6; i++) {
    data[`Article ${i + 1}`] = items[i] ? `${i + 1}. ${items[i].description}` : '';
    data[`Montant ${i + 1}`] = items[i] ? fmtMoney(items[i].amount) : '';
  }
  return data;
}

function payslipData(id: string): Record<string, string> {
  const row = db
    .prepare(
      `SELECT tp.*, t.firstName || ' ' || t.lastName AS teacherName, t.specialization
       FROM teacher_payrolls tp JOIN teachers t ON t.id = tp.teacherId WHERE tp.id = ?`,
    )
    .get(id) as
    | {
        teacherName: string;
        specialization: string;
        periodStart: string;
        periodEnd: string;
        hoursWorked: number;
        hourlyRate: number;
        grossPay: number;
        deductions: number;
        netPay: number;
      }
    | undefined;
  if (!row) throw new HttpError(404, 'ligne de paie introuvable');
  return {
    'Nom enseignant': row.teacherName,
    Spécialité: row.specialization || '—',
    'Début période': row.periodStart.slice(0, 10),
    'Fin période': row.periodEnd.slice(0, 10),
    Heures: String(row.hoursWorked),
    'Taux horaire': fmtMoney(row.hourlyRate),
    'Salaire brut': fmtMoney(row.grossPay),
    Déductions: fmtMoney(row.deductions),
    'Salaire net': fmtMoney(row.netPay),
    "Date d'émission": new Date().toISOString().slice(0, 10),
  };
}

function studentData(id: string): Record<string, string> {
  const s = getStudent(id);
  if (!s) throw new HttpError(404, 'étudiant introuvable');
  const bal = studentBalance(id);
  const str = (v: unknown) => (v === null || v === undefined || v === '' ? '—' : String(v));
  return {
    'Nom complet': studentFullName(s),
    'Code étudiant': s.code,
    Prénom: str(s.firstName),
    Nom: str(s.lastName),
    Email: str(s.email),
    Programme: str(s.programId),
    Classe: str(s.classId),
    'Année académique': str(s.academicYearId),
    'Statut étudiant': str(s.status),
    'Frais restants': fmtMoney(bal.feesTotal),
    'Acomptes non affectés': fmtMoney(bal.unallocatedPayments),
    'Réduction bourses': fmtMoney(bal.scholarshipDiscount),
    'Reste à payer': fmtMoney(bal.outstanding),
  };
}

export function entityDocData(entity: Entity, id: string): Record<string, string> {
  switch (entity) {
    case 'payment':
      return paymentData(id);
    case 'invoice':
      return invoiceData(id);
    case 'payroll':
      return payslipData(id);
    case 'student':
      return studentData(id);
  }
}

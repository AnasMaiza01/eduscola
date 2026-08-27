import PizZip from 'pizzip';
import { TemplateRenderer } from '@eduscola/doc-gen';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fmtMoney } from './lib/helpers.js';
import { db } from './db/database.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const TEMPLATES_DIR = path.join(HERE, '..', '..', 'templates');
mkdirSync(TEMPLATES_DIR, { recursive: true });

export const renderer = new TemplateRenderer();

export type DocType = 'receipt' | 'invoice' | 'payslip';

const DEFAULT_TEMPLATE: Record<DocType, string> = {
  receipt: 'RECU_PAIEMENT.docx',
  invoice: 'FACTURE.docx',
  payslip: 'BULLETIN_PAIE.docx',
};

/** Template file used for a document type — user-selectable via app_settings. */
export function activeTemplateName(docType: DocType): string {
  const row = db.prepare('SELECT value FROM app_settings WHERE key = ?').get(`template.${docType}`) as
    | { value: string }
    | undefined;
  return row?.value || DEFAULT_TEMPLATE[docType];
}

interface Line {
  text: string;
  size?: number;
  bold?: boolean;
  center?: boolean;
  spaceAfter?: number;
}

function esc(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function runXml(text: string, size: number, bold: boolean): string {
  return (
    `<w:r><w:rPr>${bold ? '<w:b/>' : ''}<w:sz w:val="${size * 2}"/></w:rPr>` +
    `<w:t xml:space="preserve">${esc(text)}</w:t></w:r>`
  );
}

function lineXml(l: Line): string {
  const size = l.size ?? 11;
  const jc = l.center ? '<w:jc w:val="center"/>' : '';
  return `<w:p><w:pPr><w:spacing w:after="${l.spaceAfter ?? 120}"/>${jc}</w:pPr>${runXml(l.text, size, l.bold ?? false)}</w:p>`;
}

export function buildDocx(lines: Line[]): Buffer {
  const body = lines.map(lineXml).join('');
  const document = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${body}
<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1134" w:right="1134" w:bottom="1134" w:left="1134"/></w:sectPr></w:body></w:document>`;
  const zip = new PizZip();
  zip.file(
    '[Content_Types].xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>`,
  );
  zip.file(
    '_rels/.rels',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`,
  );
  zip.file('word/document.xml', document);
  return zip.generate({ type: 'nodebuffer', compression: 'DEFLATE' });
}

export function ensureTemplates(): void {
  const itemLines = Array.from({ length: 6 }, (_, i) => ({
    text: `[……Article ${i + 1}……]        [……Montant ${i + 1}……]`,
    size: 11,
    spaceAfter: 60,
  }));

  const templates: Record<string, () => Buffer> = {
    'RECU_PAIEMENT.docx': () =>
      buildDocx([
        { text: "REÇU DE PAIEMENT N° [……Numéro de reçu……]", size: 16, bold: true, center: true },
        { text: '', size: 8 },
        { text: "Reçu de : [……Nom complet……] ([……Code étudiant……])", size: 12 },
        { text: "Motif : [……Motif……]", size: 12 },
        { text: "Montant : [……Montant……]", size: 14, bold: true },
        { text: "Mode de règlement : [……Mode de règlement……]", size: 12 },
        { text: "Référence : [……Référence……]", size: 12 },
        { text: "Date : [……Date……]", size: 12 },
        { text: '', size: 10 },
        { text: 'Signature et cachet : ______________________', size: 11 },
      ]),
    'FACTURE.docx': () =>
      buildDocx([
        { text: "FACTURE N° [……Numéro facture……]", size: 16, bold: true, center: true },
        { text: '', size: 8 },
        { text: "Étudiant : [……Nom étudiant……] ([……Code étudiant……])", size: 12 },
        { text: "Date d'émission : [……Date émission……]    Échéance : [……Échéance……]", size: 11 },
        { text: "Statut : [……Statut……]", size: 11 },
        { text: '', size: 8 },
        ...itemLines,
        { text: '', size: 6 },
        { text: "TOTAL : [……Total……]", size: 14, bold: true },
        { text: '', size: 10 },
        { text: "Merci de votre confiance.", size: 11, center: true },
      ]),
    'BULLETIN_PAIE.docx': () =>
      buildDocx([
        { text: "BULLETIN DE PAIE", size: 16, bold: true, center: true },
        { text: "Période du [……Début période……] au [……Fin période……]", size: 11, center: true },
        { text: '', size: 8 },
        { text: "Enseignant : [……Nom enseignant……]", size: 12 },
        { text: "Spécialité : [……Spécialité……]", size: 12 },
        { text: "Heures travaillées : [……Heures……]", size: 12 },
        { text: "Taux horaire : [……Taux horaire……]", size: 12 },
        { text: "Salaire brut : [……Salaire brut……]", size: 12 },
        { text: "Déductions : [……Déductions……]", size: 12 },
        { text: "NET À PAYER : [……Salaire net……]", size: 14, bold: true },
        { text: '', size: 10 },
        { text: "Fait le [……Date émission……]", size: 11 },
        { text: 'Signature : ______________________', size: 11 },
      ]),
  };

  for (const [name, build] of Object.entries(templates)) {
    const p = path.join(TEMPLATES_DIR, name);
    if (!existsSync(p)) writeFileSync(p, build());
  }
}

export function renderTemplate(templateName: string, data: Record<string, unknown>): Buffer {
  ensureTemplates();
  const tpl = readFileSync(path.join(TEMPLATES_DIR, templateName));
  const result = renderer.renderBuffer(tpl, data);
  if (result.warnings.length) console.warn(`[${templateName}]`, result.warnings);
  return result.buffer;
}

export interface ReceiptData {
  receiptNumber: string;
  studentCode: string;
  studentName: string;
  motive: string;
  amount: number;
  method: string;
  reference: string;
  date: string;
}

export function renderReceipt(d: ReceiptData, templateName?: string): Buffer {
  return renderTemplate(templateName ?? activeTemplateName('receipt'), {
    'Numéro de reçu': d.receiptNumber,
    'Nom complet': d.studentName,
    'Code étudiant': d.studentCode,
    Motif: d.motive,
    Montant: fmtMoney(d.amount),
    'Mode de règlement': d.method,
    Référence: d.reference || '—',
    Date: d.date,
  });
}

export interface InvoiceRenderData {
  invoiceNumber: string;
  studentName: string;
  studentCode: string;
  issuedDate: string;
  dueDate: string;
  status: string;
  items: Array<{ description: string; amount: number }>;
  total: number;
}

export function renderInvoice(d: InvoiceRenderData, templateName?: string): Buffer {
  const data: Record<string, string> = {
    'Numéro facture': d.invoiceNumber,
    'Nom étudiant': d.studentName,
    'Code étudiant': d.studentCode,
    "Date d'émission": d.issuedDate,
    Échéance: d.dueDate || '—',
    Statut: d.status,
  };
  for (let i = 0; i < 6; i++) {
    const it = d.items[i];
    data[`Article ${i + 1}`] = it ? `${i + 1}. ${it.description}` : '';
    data[`Montant ${i + 1}`] = it ? fmtMoney(it.amount) : '';
  }
  data['Total'] = fmtMoney(d.total);
  return renderTemplate(templateName ?? activeTemplateName('invoice'), data);
}

export interface PayslipData {
  teacherName: string;
  specialization: string;
  periodStart: string;
  periodEnd: string;
  hoursWorked: number;
  hourlyRate: number;
  grossPay: number;
  deductions: number;
  netPay: number;
  issuedDate: string;
}

export function renderPayslip(d: PayslipData, templateName?: string): Buffer {
  return renderTemplate(templateName ?? activeTemplateName('payslip'), {
    'Début période': d.periodStart,
    'Fin période': d.periodEnd,
    'Nom enseignant': d.teacherName,
    Spécialité: d.specialization || '—',
    Heures: String(d.hoursWorked),
    'Taux horaire': fmtMoney(d.hourlyRate),
    'Salaire brut': fmtMoney(d.grossPay),
    Déductions: fmtMoney(d.deductions),
    'Salaire net': fmtMoney(d.netPay),
    "Date d'émission": d.issuedDate,
  });
}

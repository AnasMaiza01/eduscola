import { Injectable } from '@nestjs/common';
import PDFDocument from 'pdfkit';
import * as QRCode from 'qrcode';
import { InternshipDocumentKind } from '@eduscola/contracts';

/**
 * Server-side PDF rendering (pdfkit) — enrollment certificates, success
 * attestations, transcripts, payment receipts and attendance reports
 * (iteam/Audexy parity: their backend renders the same five documents).
 * Pure presentation: the controller gathers the data over the bus and this
 * service turns it into bytes. Lives in the GATEWAY because plugins may only
 * depend on @eduscola/contracts.
 */

export interface PdfSchoolHeader {
  schoolName: string;
  /** `tenants.logo_url` — a data: URI (never a file path or external URL, see branding.controller.ts), or null/absent for a tenant with no logo. */
  logoDataUri?: string | null;
}

/**
 * The logo to put on a generated document, respecting the Admin's toggle
 * (`tenants.show_logo_on_documents`, default true — see branding.controller.ts
 * and packages/contracts/src/branding.ts). Shared by every call site that
 * builds a `PdfSchoolHeader` (documents/internships/scheduling controllers)
 * and by the template render path (documents.controller.ts's tryTemplateOverride),
 * so the toggle governs the builtin PDFKit layout and a school's own uploaded
 * template identically — one setting, every generated document.
 */
export function logoDataUriFor(tenant: { logo_url?: string | null; show_logo_on_documents?: boolean } | null | undefined): string | null {
  if (!tenant || tenant.show_logo_on_documents === false) return null;
  return tenant.logo_url ?? null;
}

const LOGO_MAX_WIDTH = 160; // pt (~5.6cm) — bigger letterhead, still clear of the centered title block
const LOGO_MAX_HEIGHT = 70; // pt (~2.5cm)
const LOGO_GAP = 10; // pt of breathing room before the centered title block

@Injectable()
export class PdfService {
  /**
   * Draws the tenant logo top-left, if `logoDataUri` is a well-formed data:
   * URI. Never throws: a missing or malformed logo must not break document
   * generation (an official attestation with no letterhead beats a 500).
   * Returns the y-coordinate the rest of the header should resume from, or
   * `null` if nothing was drawn (leaves the caller's default layout as-is).
   */
  private drawLogo(doc: PDFKit.PDFDocument, dataUri?: string | null): number | null {
    if (!dataUri) return null;
    const match = /^data:image\/(?:png|jpe?g);base64,([a-zA-Z0-9+/=]+)$/.exec(dataUri);
    if (!match) return null;
    try {
      const bytes = Buffer.from(match[1], 'base64');
      const top = doc.page.margins.top;
      doc.image(bytes, doc.page.margins.left, top, { fit: [LOGO_MAX_WIDTH, LOGO_MAX_HEIGHT] });
      return top + LOGO_MAX_HEIGHT + LOGO_GAP;
    } catch {
      return null;
    }
  }

  /**
   * `topRightDate` prints the date in the top-right corner, level with the logo; `nameOnlyWithoutLogo`
   * drops the school name when the logo is printed, since the logo already names the school
   * (both for the grade sheet, feedback #545).
   */
  private start(
    header: PdfSchoolHeader,
    title: string,
    opts: { landscape?: boolean; topRightDate?: string; nameOnlyWithoutLogo?: boolean; margin?: number } = {},
  ): { doc: PDFKit.PDFDocument; done: Promise<Buffer> } {
    const doc = new PDFDocument({ size: 'A4', margin: opts.margin ?? 56, ...(opts.landscape ? { layout: 'landscape' as const } : {}) });
    const chunks: Buffer[] = [];
    const done = new Promise<Buffer>((resolve, reject) => {
      doc.on('data', (c: Buffer) => chunks.push(c));
      doc.on('end', () => resolve(Buffer.concat(chunks)));
      doc.on('error', reject);
    });

    const resumeY = this.drawLogo(doc, header.logoDataUri);
    if (opts.topRightDate) {
      const left = doc.page.margins.left;
      doc.fontSize(10).font('Helvetica').text(opts.topRightDate, left, doc.page.margins.top, { width: doc.page.width - left - doc.page.margins.right, align: 'right' });
      doc.moveDown(0.6);
    }
    if (resumeY !== null) doc.y = resumeY;
    if (!(opts.nameOnlyWithoutLogo && resumeY !== null)) {
      doc.fontSize(18).font('Helvetica-Bold').text(header.schoolName, { align: 'center' });
      doc.moveDown(1.2);
    }
    doc.fillColor('#000000').fontSize(15).font('Helvetica-Bold').text(title, { align: 'center', underline: true });
    doc.moveDown(1.2);
    doc.font('Helvetica').fontSize(11);
    return { doc, done };
  }

  private footer(doc: PDFKit.PDFDocument): void {
    // The same date format as the body (« 24 novembre 2026 »), not an ISO date beside it (QA T6).
    const today = PdfService.frDate(new Date().toISOString().slice(0, 10));
    doc.moveDown(2);
    doc.fontSize(10).fillColor('#666666');
    doc.text(`Fait le ${today}`, { align: 'right' });
    doc.moveDown(2);
    doc.fillColor('#000000').fontSize(11).text('Signature et cachet de l’établissement', { align: 'right' });
  }

  async enrollmentCertificate(header: PdfSchoolHeader, student: { name: string; email?: string | null; id: string; programName?: string | null }): Promise<Buffer> {
    const { doc, done } = this.start(header, "CERTIFICAT DE SCOLARITÉ / ENROLLMENT CERTIFICATE");
    doc.text(
      `Nous, soussignés, certifions que l'étudiant(e) ${student.name} (n° ${student.id})` +
        ` est régulièrement inscrit(e) dans notre établissement${student.programName ? ` en ${student.programName}` : ''}` +
        ` pour l'année académique en cours.`,
      { align: 'justify', lineGap: 4 },
    );
    doc.moveDown(1);
    doc.text('Ce certificat est délivré à l’intéressé(e) pour servir et valoir ce que de droit.', { align: 'justify', lineGap: 4 });
    this.footer(doc);
    doc.end();
    return done;
  }

  async successAttestation(header: PdfSchoolHeader, student: { name: string; id: string }, overallAverage: number | null): Promise<Buffer> {
    const { doc, done } = this.start(header, "ATTESTATION DE RÉUSSITE / SUCCESS ATTESTATION");
    doc.text(
      `Nous attestons que l'étudiant(e) ${student.name} (n° ${student.id}) a satisfait aux exigences ` +
        `de son cursus${overallAverage !== null ? ` avec une moyenne générale de ${overallAverage.toFixed(2)}/20` : ''}.`,
      { align: 'justify', lineGap: 4 },
    );
    doc.moveDown(1);
    doc.text('Cette attestation est délivrée pour servir et valoir ce que de droit.', { align: 'justify', lineGap: 4 });
    this.footer(doc);
    doc.end();
    return done;
  }

  async transcript(
    header: PdfSchoolHeader,
    data: {
      student: { name?: string | null; id?: string };
      classes: Array<{ className?: string | null; courseName?: string | null; average?: number | null; coefficientSum?: number }>;
      overallAverage: number | null;
      totalCredits?: number;
      generatedAt?: string;
    },
  ): Promise<Buffer> {
    const { doc, done } = this.start(header, 'RELEVÉ DE NOTES / ACADEMIC TRANSCRIPT');
    doc.text(`Étudiant(e) : ${data.student?.name ?? '—'}`);
    if (data.generatedAt) doc.text(`Généré le : ${String(data.generatedAt).slice(0, 10)}`);
    doc.moveDown(1);

    // Simple two-column table: class/course | average
    const left = doc.page.margins.left;
    const width = doc.page.width - left - doc.page.margins.right;
    doc.font('Helvetica-Bold');
    doc.text('Matière / Classe', left, doc.y, { continued: true, width: width * 0.7 });
    doc.text('Moyenne', { align: 'right' });
    doc.moveTo(left, doc.y + 2).lineTo(left + width, doc.y + 2).strokeColor('#999999').stroke();
    doc.moveDown(0.5);
    doc.font('Helvetica');
    for (const c of data.classes ?? []) {
      const label = [c.className, c.courseName].filter(Boolean).join(' — ') || '—';
      doc.text(label, left, doc.y, { continued: true, width: width * 0.7 });
      doc.text(c.average !== null && c.average !== undefined ? `${Number(c.average).toFixed(2)}/20` : '—', { align: 'right' });
      doc.moveDown(0.2);
    }
    doc.moveDown(0.6);
    doc.moveTo(left, doc.y).lineTo(left + width, doc.y).strokeColor('#999999').stroke();
    doc.moveDown(0.5);
    doc.font('Helvetica-Bold');
    doc.text(`Moyenne générale : ${data.overallAverage !== null && data.overallAverage !== undefined ? `${Number(data.overallAverage).toFixed(2)}/20` : '—'}`);
    if (data.totalCredits !== undefined) doc.text(`Crédits cumulés : ${data.totalCredits}`);
    this.footer(doc);
    doc.end();
    return done;
  }

  /**
   * Per-student grade report: one row per class with the component averages
   * (CC / TP / Exam / Rattrapage) and the weighted FINAL average. Unlike the
   * transcript (which re-prints a stored snapshot) this is computed live from
   * the grades plugin's averages endpoint, so it always reflects the current
   * weights and retakes.
   */
  async gradeReport(
    header: PdfSchoolHeader,
    data: {
      student: { name?: string | null; id?: string };
      perClass: Array<{
        className?: string | null;
        courseName?: string | null;
        semester?: string | null;
        ccAverage?: number | null;
        tpAverage?: number | null;
        examAverage?: number | null;
        rattrapageAverage?: number | null;
        finalAverage?: number | null;
        formula?: string;
      }>;
      semesterAverage: number | null;
      overallAverage: number | null;
      semester?: string | null;
    },
  ): Promise<Buffer> {
    const { doc, done } = this.start(header, "BULLETIN DE NOTES / GRADE REPORT");
    doc.text(`Étudiant(e) : ${data.student?.name ?? '—'}`);
    if (data.semester) doc.text(`Semestre : ${data.semester}`);
    doc.moveDown(0.8);

    const rows: string[][] = (data.perClass ?? []).map((c) => [
      [c.className, c.courseName].filter(Boolean).join(' — ') || '—',
      c.semester ?? '—',
      PdfService.fmt(c.ccAverage),
      PdfService.fmt(c.tpAverage),
      PdfService.fmt(c.examAverage),
      PdfService.fmt(c.rattrapageAverage),
      PdfService.fmt(c.finalAverage),
    ]);
    doc.font('Helvetica-Bold').fontSize(11).text('Résultats par matière');
    doc.moveDown(0.3);
    this.table(
      doc,
      [
        { label: 'Matière', width: 0.34 },
        { label: 'Sem.', width: 0.1, align: 'center' },
        { label: 'CC', width: 0.12, align: 'center' },
        { label: 'TP', width: 0.12, align: 'center' },
        { label: 'Examen', width: 0.12, align: 'center' },
        { label: 'Rattrapage', width: 0.1, align: 'center' },
        { label: 'Moy.', width: 0.1, align: 'center' },
      ],
      rows,
      { minRowsBeforeBreak: 3 },
    );
    doc.moveDown(0.6);
    doc.font('Helvetica-Bold').fontSize(11);
    doc.text(`Moyenne du semestre : ${PdfService.fmt(data.semesterAverage)}/20`);
    doc.text(`Moyenne générale : ${PdfService.fmt(data.overallAverage)}/20`);
    this.footer(doc);
    doc.end();
    return done;
  }

  async paymentReceipt(
    header: PdfSchoolHeader,
    payment: { id: string; amount: number; status: string; paymentDate?: string | null; dueDate?: string; description?: string | null },
    studentName: string | null,
  ): Promise<Buffer> {
    const { doc, done } = this.start(header, 'REÇU DE PAIEMENT / PAYMENT RECEIPT');
    doc.text(`Reçu n° : ${payment.id}`);
    doc.text(`Étudiant(e) : ${studentName ?? '—'}`);
    if (payment.description) doc.text(`Objet : ${payment.description}`);
    doc.moveDown(0.6);
    doc.font('Helvetica-Bold').fontSize(13).text(`Montant : ${Number(payment.amount).toFixed(2)} DT`);
    doc.font('Helvetica').fontSize(11);
    doc.moveDown(0.4);
    doc.text(`Statut : ${payment.status}`);
    if (payment.paymentDate) doc.text(`Date de paiement : ${payment.paymentDate}`);
    if (payment.dueDate) doc.text(`Échéance : ${payment.dueDate}`);
    this.footer(doc);
    doc.end();
    return done;
  }

  /**
   * Attestation de paiement — certifies that a student has SETTLED their
   * tuition for the academic year (distinct from a receipt, which proves one
   * particular payment). The controller only calls this once it has verified
   * the student's balance is actually clear (see PDF_KIND_FEATURE /
   * `payment-certificate` in documents.controller.ts) — this method never
   * decides that on its own, it only renders what it's told. Content mirrors
   * `templates/Document_PAIEMENT.docx` (identity block + settlement
   * statement); it does not literally reuse that file — it has no
   * MERGEFIELD/placeholder to bind to (hand-typed dotted blanks only) — so the
   * wording is re-authored here with live data, per the note in
   * scripts/import-iteam-templates.mjs. Deliberately does not name a
   * signatory (no "Le Directeur / Dr X"): that is one specific tenant's
   * director, not a fact this multi-tenant generator can assert for everyone.
   */
  async paymentCertificate(
    header: PdfSchoolHeader,
    student: {
      name: string;
      firstName?: string | null;
      lastName?: string | null;
      id: string;
      dateOfBirth?: string | null;
      placeOfBirth?: string | null;
      nationality?: string | null;
      cin?: string | null;
      programLabel?: string | null;
    },
    academicYear: string | null,
  ): Promise<Buffer> {
    const { doc, done } = this.start(header, 'ATTESTATION DE PAIEMENT');
    doc.text("Nous, soussignés, certifions que l'étudiant(e) :");
    doc.moveDown(0.4);
    if (student.lastName || student.firstName) {
      doc.text(`Nom : ${student.lastName ?? '—'}`);
      doc.text(`Prénom : ${student.firstName ?? '—'}`);
    } else {
      doc.text(`Nom et prénom : ${student.name}`);
    }
    if (student.dateOfBirth) doc.text(`Né(e) le : ${student.dateOfBirth}${student.placeOfBirth ? ` à ${student.placeOfBirth}` : ''}`);
    if (student.nationality) doc.text(`De nationalité : ${student.nationality}`);
    if (student.cin) doc.text(`Titulaire du CIN N° : ${student.cin}`);
    doc.moveDown(0.6);
    doc.text(
      `Est inscrit(e) en ${student.programLabel ?? "notre établissement"}, s'est acquitté(e) du paiement de ses frais d'études ` +
        `au titre de l'année universitaire ${academicYear ?? 'en cours'}.`,
      { align: 'justify', lineGap: 4 },
    );
    doc.moveDown(1);
    doc.text('Cette attestation est délivrée à l’intéressé(e), pour servir et valoir ce que de droit.', { align: 'justify', lineGap: 4 });
    this.footer(doc);
    doc.end();
    return done;
  }

  /**
   * Fiche de paiement étudiant (feedback #503): what the student owes and when — each payment
   * sheet (enrolment fee, tuition fee, scholarship, total) with its instalment schedule and what
   * has been paid. Built from the cash plans; amounts are DT.
   */
  async paymentSheet(
    header: PdfSchoolHeader,
    student: { name: string; id: string; programLabel?: string | null },
    academicYear: string | null,
    plans: Array<{
      label: string;
      enrolmentAmount: number | null;
      tuitionAmount: number | null;
      tuitionNetAmount: number | null;
      scholarshipPercent: number | null;
      totalAmount: number;
      startDate: string;
      installments: Array<{ dueDate: string; amount: number; paidAt: string | null }>;
    }>,
  ): Promise<Buffer> {
    const { doc, done } = this.start(header, 'FICHE DE PAIEMENT');
    const dt = (n: number) => `${Number(n).toFixed(2)} DT`;
    doc.text(`Étudiant(e) : ${student.name}`);
    if (student.programLabel) doc.text(`Filière : ${student.programLabel}`);
    doc.text(`Année universitaire : ${academicYear ?? 'en cours'}`);
    for (const plan of plans) {
      doc.moveDown(0.8);
      doc.font('Helvetica-Bold').text(plan.label);
      doc.font('Helvetica');
      if (plan.enrolmentAmount != null) doc.text(`Frais d'inscription : ${dt(plan.enrolmentAmount)}`);
      if (plan.tuitionAmount != null) doc.text(`Frais de scolarité : ${dt(plan.tuitionAmount)}`);
      if (plan.tuitionNetAmount != null && plan.scholarshipPercent) {
        doc.text(`Bourse : ${plan.scholarshipPercent} % — scolarité après bourse : ${dt(plan.tuitionNetAmount)}`);
      }
      doc.font('Helvetica-Bold').text(`Total à payer : ${dt(plan.totalAmount)}`);
      doc.font('Helvetica');
      doc.moveDown(0.3);
      plan.installments.forEach((i, k) => {
        doc.text(`${k + 1}. ${i.dueDate} — ${dt(i.amount)} — ${i.paidAt ? `payée le ${i.paidAt.slice(0, 10)}` : 'à payer'}`);
      });
      const paid = plan.installments.filter((i) => i.paidAt).reduce((sum, i) => sum + Number(i.amount), 0);
      doc.text(`Réglé : ${dt(paid)} — Reste à payer : ${dt(Math.max(plan.totalAmount - paid, 0))}`);
    }
    this.footer(doc);
    doc.end();
    return done;
  }

  /**
   * Student fee INVOICE — the bill the school hands the family (distinct from
   * the receipt, which proves a payment was received). Carries the unique
   * invoice number, payment method and optional bank-transfer reference.
   */
  async paymentInvoice(
    header: PdfSchoolHeader,
    payment: {
      id: string;
      invoiceNumber?: string | null;
      amount: number;
      status: string;
      paymentMethod?: string;
      reference?: string | null;
      paymentDate?: string | null;
      dueDate?: string;
      description?: string | null;
    },
    studentName: string | null,
  ): Promise<Buffer> {
    const { doc, done } = this.start(header, 'FACTURE / INVOICE');
    doc.text(`Facture n° : ${payment.invoiceNumber ?? payment.id}`);
    doc.text(`Étudiant(e) : ${studentName ?? '—'}`);
    if (payment.description) doc.text(`Objet : ${payment.description}`);
    doc.moveDown(0.6);
    doc.font('Helvetica-Bold').fontSize(13).text(`Montant : ${Number(payment.amount).toFixed(2)} DT`);
    doc.font('Helvetica').fontSize(11);
    doc.moveDown(0.4);
    doc.text(`Moyen de paiement : ${PdfService.methodLabel(payment.paymentMethod)}`);
    if (payment.reference) doc.text(`Référence : ${payment.reference}`);
    doc.text(`Statut : ${payment.status}`);
    if (payment.paymentDate) doc.text(`Date de paiement : ${payment.paymentDate}`);
    if (payment.dueDate) doc.text(`Échéance : ${payment.dueDate}`);
    this.footer(doc);
    doc.end();
    return done;
  }

  /**
   * Multi-line invoice — the `payments__invoice` entity, which bills several
   * charges on one document. Distinct from `paymentInvoice` above, which
   * renders ONE charge and therefore has no line table at all; both are kept
   * because the single-charge document is what `invoice_number` on a payment
   * row has always produced and existing links still point at it.
   */
  async studentInvoice(
    header: PdfSchoolHeader,
    invoice: {
      invoiceNumber: string;
      studentName: string | null;
      issuedOn: string;
      dueDate?: string | null;
      status: string;
      notes?: string | null;
      items: Array<{ description: string; amount: number }>;
      total: number;
    },
  ): Promise<Buffer> {
    const { doc, done } = this.start(header, 'FACTURE');
    doc.text(`Facture n° : ${invoice.invoiceNumber}`);
    doc.text(`Étudiant(e) : ${invoice.studentName ?? '—'}`);
    doc.text(`Date d'émission : ${invoice.issuedOn}`);
    if (invoice.dueDate) doc.text(`Échéance : ${invoice.dueDate}`);
    doc.moveDown(0.8);

    // Two columns: designation left, amount right-aligned on the same baseline.
    const left = doc.page.margins.left;
    const right = doc.page.width - doc.page.margins.right;
    const amountWidth = 110;
    doc.font('Helvetica-Bold').fontSize(10);
    let y = doc.y;
    doc.text('Désignation', left, y);
    doc.text('Montant', right - amountWidth, y, { width: amountWidth, align: 'right' });
    doc.moveTo(left, doc.y + 2).lineTo(right, doc.y + 2).strokeColor('#cccccc').stroke();
    doc.moveDown(0.5);

    doc.font('Helvetica').fontSize(11);
    for (const item of invoice.items) {
      y = doc.y;
      doc.text(item.description, left, y, { width: right - left - amountWidth - 12 });
      doc.text(`${Number(item.amount).toFixed(2)} DT`, right - amountWidth, y, { width: amountWidth, align: 'right' });
      doc.moveDown(0.2);
    }

    doc.moveDown(0.4);
    doc.moveTo(left, doc.y).lineTo(right, doc.y).strokeColor('#cccccc').stroke();
    doc.moveDown(0.5);
    y = doc.y;
    doc.font('Helvetica-Bold').fontSize(12);
    doc.text('Total', left, y);
    doc.text(`${Number(invoice.total).toFixed(2)} DT`, right - amountWidth, y, { width: amountWidth, align: 'right' });
    doc.font('Helvetica').fontSize(11);
    doc.moveDown(1);
    doc.text(`Statut : ${invoice.status}`, left);
    if (invoice.notes) {
      doc.moveDown(0.4);
      doc.text(invoice.notes, { align: 'justify', lineGap: 3 });
    }
    this.footer(doc);
    doc.end();
    return done;
  }

  /**
   * Teacher payslip — honorarium invoice with the period, hours and the hourly
   * rate SNAPSHOT the amount was computed from.
   */
  async teacherPaymentInvoice(
    header: PdfSchoolHeader,
    payment: {
      id: string;
      invoiceNumber?: string | null;
      amount: number;
      periodStart?: string;
      periodEnd?: string;
      totalHours?: number;
      ratePerHour?: number | null;
      deductions?: number;
      netAmount?: number;
      status: string;
      paymentMethod?: string;
      description?: string | null;
    },
    teacherName: string | null,
  ): Promise<Buffer> {
    const { doc, done } = this.start(header, 'FICHE DE PAIE / TEACHER PAYSLIP');
    doc.text(`N° : ${payment.invoiceNumber ?? payment.id}`);
    doc.text(`Enseignant(e) : ${teacherName ?? '—'}`);
    if (payment.description) doc.text(`Objet : ${payment.description}`);
    if (payment.periodStart && payment.periodEnd) doc.text(`Période : ${payment.periodStart} → ${payment.periodEnd}`);
    doc.moveDown(0.5);
    doc.text(`Heures : ${Number(payment.totalHours ?? 0).toFixed(2)}`);
    if (payment.ratePerHour != null) doc.text(`Taux horaire : ${Number(payment.ratePerHour).toFixed(2)} DT/h`);
    doc.moveDown(0.3);
    // Gross / deductions / net. `amount` is always the GROSS figure; net is
    // derived, never stored, so the two cannot drift apart. The deductions line
    // is omitted entirely when there are none rather than printing "0.00 DT",
    // which reads like a withholding that happened to be zero.
    const deductions = Number(payment.deductions ?? 0);
    doc.text(`Montant brut : ${Number(payment.amount).toFixed(2)} DT`);
    if (deductions > 0) doc.text(`Retenues : ${deductions.toFixed(2)} DT`);
    doc.font('Helvetica-Bold').fontSize(13).text(
      `Net à payer : ${Number(payment.netAmount ?? Number(payment.amount) - deductions).toFixed(2)} DT`,
    );
    doc.font('Helvetica').fontSize(11);
    doc.moveDown(0.4);
    doc.text(`Moyen de paiement : ${PdfService.methodLabel(payment.paymentMethod)}`);
    doc.text(`Statut : ${payment.status}`);
    this.footer(doc);
    doc.end();
    return done;
  }

  async attendanceReport(
    header: PdfSchoolHeader,
    studentName: string | null,
    sessions: Array<{ date?: string; className?: string | null; status?: string }>,
  ): Promise<Buffer> {
    const { doc, done } = this.start(header, "RELEVÉ D'ASSIDUITÉ / ATTENDANCE REPORT");
    doc.text(`Étudiant(e) : ${studentName ?? '—'}`);
    const absences = sessions.filter((s) => s.status === 'absent');
    doc.text(`Séances enregistrées : ${sessions.length} — Absences : ${absences.length}`);
    doc.moveDown(0.8);
    const left = doc.page.margins.left;
    const width = doc.page.width - left - doc.page.margins.right;
    doc.font('Helvetica-Bold');
    doc.text('Date', left, doc.y, { continued: true, width: width * 0.3 });
    doc.text('Classe', { continued: true, width: width * 0.45 });
    doc.text('Statut', { align: 'right' });
    doc.moveTo(left, doc.y + 2).lineTo(left + width, doc.y + 2).strokeColor('#999999').stroke();
    doc.moveDown(0.5);
    doc.font('Helvetica');
    for (const s of sessions) {
      doc.text(String(s.date ?? '—'), left, doc.y, { continued: true, width: width * 0.3 });
      doc.text(String(s.className ?? '—'), { continued: true, width: width * 0.45 });
      doc.text(String(s.status ?? '—'), { align: 'right' });
      doc.moveDown(0.2);
    }
    this.footer(doc);
    doc.end();
    return done;
  }

  // ===========================================================================
  // Deliberation printables (PV, émargement, lauréat, rattrapage)
  //
  // These are physical artefacts a Tunisian university files and signs, so they
  // are laid out as real ruled tables with repeating headers rather than the
  // free-flowing text used by the certificates above. A jury sheet that silently
  // truncated at the bottom of page 1 would be worse than useless.
  // ===========================================================================

  /** A ruled, paginated table. Widths are fractions of the content width and must sum to 1. */
  private table(
    doc: PDFKit.PDFDocument,
    columns: Array<{ label: string; width: number; align?: 'left' | 'right' | 'center'; vertical?: boolean }>,
    rows: string[][],
    opts: { rowHeight?: number; minRowsBeforeBreak?: number; fontSize?: number; pad?: number } = {},
  ): void {
    const left = doc.page.margins.left;
    const fontSize = opts.fontSize ?? 9.5;
    const pad = opts.pad ?? 3; // horizontal cell padding; a wide table (the semester PV) shrinks both
    const total = doc.page.width - left - doc.page.margins.right;
    const rowHeight = opts.rowHeight ?? 18;
    const bottom = doc.page.height - doc.page.margins.bottom - 40; // leave room for the footer

    // A row is as tall as its tallest cell: a label or a name that wraps gets the room it needs
    // instead of running over the next row (feedback #547 — the portrait grade sheet wraps both).
    // A one-line row keeps the fixed height, so tables that never wrap look as they always did.
    doc.fontSize(fontSize); // heightOfString measures with the current font
    const heightOf = (cells: string[]) => {
      const tallest = Math.max(...columns.map((c, i) => doc.heightOfString(cells[i] ?? '', { width: c.width * total - pad * 2 })));
      return tallest > doc.currentLineHeight(true) * 1.5 ? Math.max(rowHeight, tallest + 8) : rowHeight;
    };

    const drawHeader = () => {
      doc.font('Helvetica-Bold').fontSize(fontSize);
      let x = left;
      const y = doc.y;
      // A `vertical` label (a subject name over a 25-pt grade column) reads bottom-to-top and sets the
      // header's height. A name longer than the cap wraps onto a second line at a word boundary — the PV
      // no longer carries a legend, so a name cut with an ellipsis would be unrecoverable (#580); only
      // what still overflows two lines is cut.
      const maxVertical = 130;
      const maxLines = 2;
      const ellipsize = (label: string) => {
        let l = label;
        while (l.length > 1 && doc.widthOfString(l) > maxVertical) l = `${l.slice(0, -2).trimEnd()}…`;
        return l;
      };
      const verticalLines = (label: string): string[] => {
        const lines: string[] = [];
        let rest = label.trim();
        while (rest && lines.length < maxLines - 1 && doc.widthOfString(rest) > maxVertical) {
          const words = rest.split(/\s+/);
          let take = 0;
          while (take < words.length && doc.widthOfString(words.slice(0, take + 1).join(' ')) <= maxVertical) take++;
          if (take === 0 || take === words.length) break; // one over-long word: ellipsize it below
          lines.push(words.slice(0, take).join(' '));
          rest = words.slice(take).join(' ');
        }
        lines.push(ellipsize(rest));
        return lines;
      };
      const lineHeight = fontSize * 1.15;
      const vertical = columns.map((c) => (c.vertical ? verticalLines(c.label) : null));
      const verticalHeight = Math.max(0, ...vertical.map((ls) => (ls === null ? 0 : Math.max(...ls.map((l) => doc.widthOfString(l))) + 10)));
      const height = Math.max(heightOf(columns.map((c) => (c.vertical ? '' : c.label))), verticalHeight);
      doc.save().rect(left, y, total, height + 1).fill('#eaf0f6').restore();
      columns.forEach((c, i) => {
        const v = vertical[i];
        if (v !== null) {
          doc.save();
          doc.translate(x + (c.width * total) / 2, y + height - 6);
          doc.rotate(-90);
          // Lines stack left to right on the page, the block centred on the column.
          v.forEach((line, k) => doc.text(line, 0, (k - v.length / 2) * lineHeight + (lineHeight - fontSize) / 2, { lineBreak: false }));
          doc.restore();
        } else {
          doc.text(c.label, x + pad, y + 4, { width: c.width * total - pad * 2, align: c.align ?? 'left' });
        }
        x += c.width * total;
      });
      const lineY = y + height - 2;
      doc.moveTo(left, lineY).lineTo(left + total, lineY).lineWidth(1).strokeColor('#64748b').stroke();
      doc.y = lineY + 3;
      doc.font('Helvetica').fontSize(fontSize);
    };

    drawHeader();
    for (const [rowIndex, row] of rows.entries()) {
      const height = heightOf(row);
      if (doc.y + height > bottom) {
        doc.addPage();
        drawHeader();
      }
      const y = doc.y;
      if (rowIndex % 2 === 1) {
        doc.save().rect(left, y, total, height + 1).fill('#f8fafc').restore();
      }
      let x = left;
      columns.forEach((c, i) => {
        doc.text(row[i] ?? '', x + pad, y + 4, { width: c.width * total - pad * 2, align: c.align ?? 'left' });
        if (i > 0) {
          doc.moveTo(x, y).lineTo(x, y + height).lineWidth(0.25).strokeColor('#e2e8f0').stroke();
        }
        x += c.width * total;
      });
      const lineY = y + height - 2;
      doc.moveTo(left, lineY).lineTo(left + total, lineY).lineWidth(0.4).strokeColor('#cbd5e1').stroke();
      doc.y = lineY + 3;
    }
    doc.strokeColor('#000000');
  }

  /** Shared identification block: class, course, teacher, date. */
  private classBlock(
    doc: PDFKit.PDFDocument,
    meta: { className?: string | null; courseName?: string | null; teacherName?: string | null; date?: string | null },
    opts: { withDate?: boolean; omitEmptyCourse?: boolean } = {},
  ): void {
    doc.fontSize(11).font('Helvetica');
    doc.text(`Classe / Groupe : ${meta.className ?? '—'}`);
    // A class-level document (PV, laureates, resit list) of a cohort covers the whole year, not one
    // subject: "Matière / Module : —" / "Enseignant(e) : —" there is noise (feedback #682). A class
    // that does carry a course and teacher still prints them.
    if (!opts.omitEmptyCourse || meta.courseName) doc.text(`Matière / Module : ${meta.courseName ?? '—'}`);
    if (!opts.omitEmptyCourse || meta.teacherName) doc.text(`Enseignant(e) : ${meta.teacherName ?? '—'}`);
    if (opts.withDate !== false) doc.text(`Date : ${meta.date ?? new Date().toISOString().slice(0, 10)}`);
    doc.moveDown(0.8);
  }

  /** Jury signature lines — the reason a PV exists on paper at all. */
  private jurySignatures(doc: PDFKit.PDFDocument): void {
    const left = doc.page.margins.left;
    const total = doc.page.width - left - doc.page.margins.right;
    // Keep the block whole: a signature line orphaned onto its own page is not
    // a valid document.
    if (doc.y + 110 > doc.page.height - doc.page.margins.bottom) doc.addPage();
    doc.moveDown(1.5);
    doc.fontSize(10).font('Helvetica-Bold').text('Membres du jury', left, doc.y);
    doc.moveDown(1.2);
    const roles = ['Président(e) du jury', 'Membre', 'Membre'];
    const colW = total / roles.length;
    const y = doc.y;
    roles.forEach((role, i) => {
      const x = left + i * colW;
      doc.moveTo(x, y + 26).lineTo(x + colW - 18, y + 26).lineWidth(0.6).strokeColor('#333333').stroke();
      doc.font('Helvetica').fontSize(9).fillColor('#444444').text(role, x, y + 30, { width: colW - 18 });
    });
    doc.fillColor('#000000');
    doc.y = y + 48;
  }

  /** A coefficient / ECTS count: whole numbers bare, decimals trimmed ("2.5"). */
  private static fmtNum(n: number): string {
    return String(Math.round(Number(n) * 100) / 100);
  }

  private static fmt(n: number | null | undefined): string {
    return n === null || n === undefined ? '—' : `${Number(n).toFixed(2)}`;
  }

  private static methodLabel(method?: string): string {
    if (!method) return '—';
    const labels: Record<string, string> = {
      cash: 'Espèces',
      cheque: 'Chèque',
      card: 'Carte',
      bank_transfer: 'Virement bancaire',
      versement: 'Versement',
      western_union: 'Western Union',
    };
    return labels[method] ?? method;
  }

  // --------------------------------------------------- internship paperwork --
  // The nine internship document templates (M2 — iteam/Audexy parity): every
  // official French stage document an intern needs, rendered with the real
  // internship + student + school data. Pure presentation: the controller
  // gathers the data over the bus (internships.getById → students / programs /
  // classes) and this service turns it into bytes.

  /** Render one of the nine internship documents for a stage. */
  async internshipDocument(
    header: PdfSchoolHeader,
    kind: InternshipDocumentKind,
    data: InternshipPdfData,
  ): Promise<Buffer> {
    switch (kind) {
      case 'convention': return this.internshipConvention(header, data);
      case 'demande': return this.internshipDemande(header, data);
      case 'attestation-assurance': return this.internshipInsurance(header, data);
      case 'livret': return this.internshipLivret(header, data);
      case 'journal': return this.internshipJournal(header, data);
      case 'fiche-evaluation': return this.internshipEvaluationForm(header, data);
      case 'autorisation-pfe': return this.internshipPfeAuthorization(header, data);
      case 'charte': return this.internshipCharter(header, data);
      case 'cahier-charges': return this.internshipSpecifications(header, data);
      default: throw new Error(`unknown internship document kind: ${kind}`);
    }
  }

  /**
   * Lettre d'affectation — issued ONCE when every required document of a PFE
   * dossier is validated, then stored locked (the bytes never change).
   */
  async internshipAssignmentLetter(header: PdfSchoolHeader, d: InternshipLetterData): Promise<Buffer> {
    // French title for a French letter (QA T6: bilingual title over a French-only body).
    const { doc, done } = this.start(header, 'LETTRE D’AFFECTATION');
    doc.font('Helvetica').fontSize(10).fillColor('#444444')
      .text(`Réf. : STG-${d.reference}${d.version && d.version > 1 ? ` (version ${d.version})` : ''}`, { align: 'right' });
    if (d.issuedOn) doc.text(`Le ${PdfService.frDate(d.issuedOn)}`, { align: 'right' });
    doc.fillColor('#000000').moveDown(0.8).fontSize(11);
    doc.text(`À l’attention de : ${d.company}${d.companySupervisorName ? ` — ${d.companySupervisorName}${d.companySupervisorPosition ? `, ${d.companySupervisorPosition}` : ''}` : ''}`);
    doc.moveDown(0.8);
    doc.text(`Objet : affectation de ${d.studentName} en stage (${d.typeLabel ?? 'stage'})`);
    doc.moveDown(0.8);
    doc.text('Madame, Monsieur,');
    doc.moveDown(0.4);
    doc.text(
      `${header.schoolName} a le plaisir de vous confirmer l’affectation de ${d.studentName}` +
        `${d.programName ? `, inscrit(e) en ${d.programName}` : ''}${d.speciality ? `, spécialité ${d.speciality}` : ''},` +
        ` au sein de ${d.company} pour un stage portant sur « ${d.subject} », du ${PdfService.frDate(d.startDate)} au ${PdfService.frDate(d.endDate)}.`,
    );
    doc.moveDown(0.4);
    doc.text('Les documents administratifs du dossier (demande, convention et pièces requises) ont été vérifiés et validés par l’établissement.');
    if (d.academicSupervisorName) {
      doc.moveDown(0.4);
      doc.text(`L’encadrement académique est assuré par ${d.academicSupervisorName}.`);
    }
    doc.moveDown(0.4);
    doc.text('Nous vous remercions de l’accueil réservé à notre étudiant(e) et vous prions d’agréer, Madame, Monsieur, l’expression de nos salutations distinguées.');
    this.signatureColumns(doc, [{ title: d.signatoryTitle || 'La Direction', role: d.signatoryName || header.schoolName }]);
    this.footer(doc);
    doc.end();
    return done;
  }

  /** Procès-verbal de soutenance: the jury's lines, the final grade, and the lock stamp. */
  async internshipJuryPv(header: PdfSchoolHeader, d: InternshipPvData): Promise<Buffer> {
    const { doc, done } = this.start(header, 'PROCÈS-VERBAL DE SOUTENANCE');
    doc.font('Helvetica').fontSize(11);
    doc.text(`Étudiant(e) : ${d.studentName}`);
    if (d.programName) doc.text(`Programme : ${d.programName}`);
    if (d.speciality) doc.text(`Spécialité : ${d.speciality}`);
    doc.text(`Entreprise : ${d.company}`);
    doc.text(`Sujet : ${d.subject}`);
    doc.text(`Soutenance : ${d.defenseDate ? PdfService.frDate(d.defenseDate.slice(0, 10)) : '…'}${d.defenseLocation ? ` — ${d.defenseLocation}` : ''}`);
    doc.moveDown(0.8);
    const roleLabel: Record<string, string> = { president: 'Président(e)', rapporteur: 'Rapporteur', member: 'Membre' };
    doc.font('Helvetica-Bold').text('Composition du jury et notes');
    doc.moveDown(0.3);
    for (const r of d.rows) {
      const tech = r.technicalGrade != null ? ` (note technique ${r.technicalGrade.toFixed(2)} / 20)` : '';
      doc.font('Helvetica-Bold').fontSize(10.5).text(`${roleLabel[r.role] ?? r.role} — ${r.name ?? '…'} : ${r.grade === null ? '—' : `${r.grade.toFixed(2)} / 20`}${tech}`);
      if (r.comment) doc.font('Helvetica').fontSize(10).fillColor('#333333').text(r.comment, { indent: 14 });
      doc.fillColor('#000000').moveDown(0.3);
    }
    doc.moveDown(0.6);
    if (d.technicalGrade != null) doc.font('Helvetica-Bold').fontSize(11).text(`Note technique (moyenne du jury) : ${d.technicalGrade.toFixed(2)} / 20`);
    doc.font('Helvetica-Bold').fontSize(12).text(`Note finale${d.gradeMode === 'median' ? ' (médiane des notes du jury)' : ' (moyenne des notes du jury)'} : ${d.finalGrade === null ? '—' : `${d.finalGrade.toFixed(2)} / 20`}`);
    doc.font('Helvetica').fontSize(9.5).fillColor('#444444').moveDown(0.4);
    doc.text(d.lockedAt ? `Procès-verbal validé et verrouillé le ${PdfService.frDate(d.lockedAt.slice(0, 10))}.` : 'PROJET — procès-verbal non encore validé par l’administration.');
    doc.fillColor('#000000');
    this.signatureColumns(doc, d.rows.slice(0, 3).map((r) => ({ title: roleLabel[r.role] ?? r.role, role: r.name ?? '' })));
    this.footer(doc);
    doc.end();
    return done;
  }

  /** Shared identification block for every internship document. */
  private internshipBlock(doc: PDFKit.PDFDocument, d: InternshipPdfData): void {
    doc.font('Helvetica').fontSize(11);
    doc.text(`Étudiant(e) : ${d.studentName}`);
    doc.text(`Programme : ${d.programName ?? '—'}`);
    if (d.className) doc.text(`Classe / Groupe : ${d.className}`);
    doc.text(`Entreprise : ${d.company}`);
    doc.text(`Sujet du stage : ${d.subject}`);
    if (d.supervisorTeacherName) doc.text(`Maître de stage / Encadrant(e) : ${d.supervisorTeacherName}`);
    doc.text(`Période : du ${PdfService.frDate(d.startDate)} au ${PdfService.frDate(d.endDate)}`);
    if (d.compensation !== null && d.compensation !== undefined) {
      doc.text(`Gratification : ${d.compensation.toLocaleString('fr-FR')} / mois`);
    }
    doc.moveDown(0.8);
  }

  /** Three (or fewer) signature blocks laid out side by side. */
  private signatureColumns(doc: PDFKit.PDFDocument, cols: Array<{ title: string; role: string }>): void {
    const left = doc.page.margins.left;
    const total = doc.page.width - left - doc.page.margins.right;
    // Keep the block whole: a signature line orphaned onto its own page is not
    // a valid agreement.
    if (doc.y + 110 > doc.page.height - doc.page.margins.bottom) doc.addPage();
    doc.moveDown(1.5);
    const colW = total / cols.length;
    const y = doc.y;
    cols.forEach((c, i) => {
      const x = left + i * colW;
      doc.moveTo(x, y + 26).lineTo(x + colW - 18, y + 26).lineWidth(0.6).strokeColor('#333333').stroke();
      doc.font('Helvetica-Bold').fontSize(10).fillColor('#000000').text(c.title, x, y + 30, { width: colW - 18 });
      doc.font('Helvetica').fontSize(8.5).fillColor('#444444').text(c.role, x, y + 48, { width: colW - 18 });
    });
    doc.fillColor('#000000');
    doc.y = y + 66;
  }

  private async internshipConvention(header: PdfSchoolHeader, d: InternshipPdfData): Promise<Buffer> {
    const { doc, done } = this.start(header, 'CONVENTION DE STAGE / INTERNSHIP AGREEMENT');
    doc.font('Helvetica').fontSize(11);
    doc.text('Entre les soussignés :');
    doc.moveDown(0.4);
    doc.text(`• L’« Établissement » : ${header.schoolName}, représenté(e) par son/sa responsable.`);
    doc.text(`• L’« Entreprise » : ${d.company}, organisme d’accueil du stage.`);
    doc.text(`• Le/la « Stagiaire » : ${d.studentName}, étudiant(e) en ${d.programName ?? '…'}${d.className ? `, classe ${d.className}` : ''}.`);
    doc.moveDown(0.9);
    const article = (title: string, body: string) => {
      doc.font('Helvetica-Bold').fontSize(11).text(title);
      doc.font('Helvetica').text(body);
      doc.moveDown(0.5);
    };
    article(
      'Article 1 — Objet du stage',
      `La présente convention organise un stage portant sur « ${d.subject} » qui se déroulera au sein de l’Entreprise du ${PdfService.frDate(d.startDate)} au ${PdfService.frDate(d.endDate)}.`,
    );
    article(
      'Article 2 — Encadrement',
      `Le/la Stagiaire est encadré(e) par ${d.supervisorTeacherName ?? 'un(e) maître de stage désigné(e) par l’Entreprise'}, qui assure l’accueil, le suivi et l’évaluation de son travail.`,
    );
    article(
      'Article 3 — Gratification',
      d.compensation !== null && d.compensation !== undefined
        ? `Le/la Stagiaire perçoit une gratification mensuelle de ${d.compensation.toLocaleString('fr-FR')} versée par l’Entreprise.`
        : 'Le présent stage n’est pas rémunéré.',
    );
    article(
      'Article 4 — Assurance',
      'Pendant toute la durée du stage, le/la Stagiaire bénéficie de la couverture de responsabilité civile souscrite par l’Établissement, ainsi que de la couverture des accidents du travail prévue par la réglementation en vigueur.',
    );
    article(
      'Article 5 — Confidentialité',
      'Le/la Stagiaire s’engage à respecter la confidentialité des informations dont il/elle aura connaissance dans le cadre du stage et à restituer à l’Entreprise tout document mis à sa disposition à l’issue du stage.',
    );
    article(
      'Article 6 — Évaluation',
      'À l’issue du stage, le/la Stagiaire remet un rapport de stage ; l’Entreprise renseigne la fiche d’évaluation remise par l’Établissement.',
    );
    article(
      'Article 7 — Durée et modalités',
      `Le stage s’étend du ${PdfService.frDate(d.startDate)} au ${PdfService.frDate(d.endDate)}. Toute modification fait l’objet d’un avenant écrit à la présente convention.`,
    );
    this.signatureColumns(doc, [
      { title: 'L’Établissement', role: 'Signature et cachet' },
      { title: 'L’Entreprise', role: 'Organisme d’accueil' },
      { title: 'Le/la Stagiaire', role: d.studentName },
    ]);
    this.footer(doc);
    doc.end();
    return done;
  }

  private async internshipDemande(header: PdfSchoolHeader, d: InternshipPdfData): Promise<Buffer> {
    const { doc, done } = this.start(header, 'DEMANDE DE STAGE / INTERNSHIP REQUEST');
    doc.font('Helvetica').fontSize(11);
    doc.text(d.studentName, { align: 'right' });
    doc.text(`${d.programName ?? 'Étudiant(e)'} — ${header.schoolName}`, { align: 'right' });
    if (d.email) doc.text(d.email, { align: 'right' });
    doc.moveDown(1.2);
    doc.text(`À l’attention de : ${d.company}`);
    doc.moveDown(0.6);
    doc.text(`Objet : Demande de stage du ${PdfService.frDate(d.startDate)} au ${PdfService.frDate(d.endDate)}`);
    doc.moveDown(1);
    doc.text('Madame, Monsieur,');
    doc.moveDown(0.4);
    doc.text(`Je soussigné(e) ${d.studentName}, étudiant(e) en ${d.programName ?? '…'}${d.className ? `, classe ${d.className}` : ''}, à ${header.schoolName}, sollicite un stage au sein de votre entreprise dans le cadre de ma formation.`);
    doc.moveDown(0.4);
    doc.text(`Je souhaiterais développer des compétences pratiques dans le domaine : « ${d.subject} ».`);
    doc.moveDown(0.4);
    doc.text(`La période envisagée s’étend du ${PdfService.frDate(d.startDate)} au ${PdfService.frDate(d.endDate)}.`);
    doc.moveDown(0.4);
    doc.text('Je reste à votre disposition pour tout complément d’information et vous prie d’agréer, Madame, Monsieur, l’expression de ma considération distinguée.');
    doc.moveDown(1.2);
    doc.text(`Fait le ${PdfService.frDate(new Date().toISOString().slice(0, 10))}`, { align: 'right' });
    doc.moveDown(1.5);
    doc.moveTo(doc.page.margins.left, doc.y).lineTo(doc.page.margins.left + 180, doc.y).lineWidth(0.6).strokeColor('#333333').stroke();
    doc.moveDown(0.4);
    doc.text('Signature du/de la stagiaire', { align: 'left' });
    this.footer(doc);
    doc.end();
    return done;
  }

  private async internshipInsurance(header: PdfSchoolHeader, d: InternshipPdfData): Promise<Buffer> {
    const { doc, done } = this.start(header, 'ATTESTATION D’ASSURANCE / INSURANCE CERTIFICATE');
    doc.font('Helvetica').fontSize(11);
    doc.text(`L’Établissement ${header.schoolName} certifie que :`);
    doc.moveDown(0.6);
    doc.font('Helvetica-Bold').text(`${d.studentName}, étudiant(e) en ${d.programName ?? '…'}${d.className ? `, classe ${d.className}` : ''},`);
    doc.font('Helvetica').text('est couvert(e) par une assurance responsabilité civile pour toute la durée de son stage dans les conditions suivantes :');
    doc.moveDown(0.6);
    doc.text(`• Organisme d’accueil : ${d.company}`);
    doc.text(`• Sujet du stage : ${d.subject}`);
    doc.text(`• Période : du ${PdfService.frDate(d.startDate)} au ${PdfService.frDate(d.endDate)}`);
    doc.moveDown(1);
    doc.text('La présente attestation est délivrée pour servir et valoir ce que de droit.');
    this.signatureColumns(doc, [{ title: 'L’Établissement', role: 'Signature et cachet' }]);
    this.footer(doc);
    doc.end();
    return done;
  }

  private async internshipLivret(header: PdfSchoolHeader, d: InternshipPdfData): Promise<Buffer> {
    const { doc, done } = this.start(header, 'LIVRET DE STAGE / INTERNSHIP BOOKLET');
    doc.font('Helvetica').fontSize(11);
    doc.text('Ce livret rassemble les informations essentielles du stage et sert de support au suivi pédagogique et à l’évaluation. Il accompagne le stagiaire pendant toute la durée de la période en entreprise.');
    doc.moveDown(0.8);
    this.internshipBlock(doc, d);
    const section = (title: string, body: string) => {
      doc.font('Helvetica-Bold').fontSize(11).text(title);
      doc.font('Helvetica').text(body);
      doc.moveDown(0.5);
    };
    section('Objectifs du stage', d.description || `Acquérir une expérience professionnelle dans le domaine « ${d.subject} » et découvrir le fonctionnement de ${d.company}.`);
    section(
      'Modalités pratiques',
      [
        `Durée : du ${PdfService.frDate(d.startDate)} au ${PdfService.frDate(d.endDate)}`,
        d.compensation !== null && d.compensation !== undefined ? `Gratification : ${d.compensation.toLocaleString('fr-FR')} / mois` : 'Stage non rémunéré',
        d.supervisorTeacherName ? `Encadrement : ${d.supervisorTeacherName}` : 'Encadrement : assuré par l’entreprise et l’Établissement',
      ].join('\n'),
    );
    section('Appréciation du/de la maître de stage', '');
    for (let i = 0; i < 6; i++) doc.moveDown(1.2);
    section('Appréciation de l’Établissement', '');
    for (let i = 0; i < 4; i++) doc.moveDown(1.2);
    this.signatureColumns(doc, [
      { title: 'Le/la Stagiaire', role: d.studentName },
      { title: 'Le/la maître de stage', role: d.company },
      { title: 'L’Établissement', role: 'Signature et cachet' },
    ]);
    this.footer(doc);
    doc.end();
    return done;
  }

  private async internshipJournal(header: PdfSchoolHeader, d: InternshipPdfData): Promise<Buffer> {
    const { doc, done } = this.start(header, 'JOURNAL DE STAGE / INTERNSHIP LOGBOOK');
    doc.font('Helvetica').fontSize(11);
    doc.text('Le/la Stagiaire consigne chaque jour les activités réalisées ainsi que ses observations. Ce journal est annexé au rapport de stage.');
    doc.moveDown(0.6);
    this.internshipBlock(doc, d);
    this.table(
      doc,
      [
        { label: 'Date', width: 0.18 },
        { label: 'Activités réalisées', width: 0.52 },
        { label: 'Observations', width: 0.3 },
      ],
      Array.from({ length: 28 }, () => ['', '', '']),
      { rowHeight: 22, minRowsBeforeBreak: 4 },
    );
    this.footer(doc);
    doc.end();
    return done;
  }

  private async internshipEvaluationForm(header: PdfSchoolHeader, d: InternshipPdfData): Promise<Buffer> {
    const { doc, done } = this.start(header, 'FICHE D’ÉVALUATION ENTREPRISE / COMPANY EVALUATION FORM');
    doc.font('Helvetica').fontSize(11);
    this.internshipBlock(doc, d);
    doc.text('Le/la maître de stage attribue une note sur 20 à chacun des critères suivants :');
    doc.moveDown(0.4);
    this.table(
      doc,
      [
        { label: 'Critère', width: 0.72 },
        { label: 'Note / 20', width: 0.28, align: 'center' },
      ],
      [
        ['Adaptation au poste de travail', ''],
        ['Compétences techniques', ''],
        ['Qualité du travail fourni', ''],
        ['Initiative et autonomie', ''],
        ['Esprit d’équipe et relationnel', ''],
        ['Ponctualité et assiduité', ''],
        ['Communication écrite et orale', ''],
      ],
      { rowHeight: 22, minRowsBeforeBreak: 4 },
    );
    doc.moveDown(0.8);
    doc.font('Helvetica-Bold').fontSize(11).text('Appréciation générale');
    doc.font('Helvetica').fontSize(11).text('');
    for (let i = 0; i < 5; i++) doc.moveDown(1);
    if (d.evaluationGrade !== null && d.evaluationGrade !== undefined) {
      doc.font('Helvetica-Bold').fontSize(12).text(`Note finale : ${PdfService.fmt(d.evaluationGrade)} / 20`);
      doc.moveDown(0.6);
    }
    this.signatureColumns(doc, [
      { title: 'Le/la maître de stage', role: d.company },
      { title: 'Le/la Stagiaire', role: d.studentName },
    ]);
    this.footer(doc);
    doc.end();
    return done;
  }

  /**
   * Feedback #632: the document the internship office uses is the authorization to FILE the
   * PFE report for the defence (« autorisation de dépôt »), given by the supervisors once the
   * work is ready — not a request to start the project.
   */
  private async internshipPfeAuthorization(header: PdfSchoolHeader, d: InternshipPdfData): Promise<Buffer> {
    const { doc, done } = this.start(header, 'AUTORISATION DE DÉPÔT DU RAPPORT DE PFE / PFE REPORT SUBMISSION AUTHORIZATION');
    doc.font('Helvetica').fontSize(11);
    doc.text(`Nous soussignés, encadrants du projet de fin d’études de ${d.studentName}, étudiant(e) en ${d.programName ?? '…'}${d.className ? `, classe ${d.className}` : ''} à ${header.schoolName}, autorisons le dépôt de son rapport de PFE en vue de la soutenance.`);
    doc.moveDown(0.8);
    this.internshipBlock(doc, d);
    doc.font('Helvetica-Bold').fontSize(11).text('Sujet du projet');
    doc.font('Helvetica').text(d.subject);
    doc.moveDown(0.8);
    doc.text('Les encadrants attestent que le travail réalisé et le rapport sont en état d’être présentés devant le jury.');
    this.signatureColumns(doc, [
      { title: 'L’encadrant(e) académique', role: d.supervisorTeacherName ?? 'Nom, date et signature' },
      { title: 'L’encadrant(e) professionnel(le)', role: `${d.company} — cachet` },
      { title: 'Le service des stages', role: 'Visa' },
    ]);
    this.footer(doc);
    doc.end();
    return done;
  }

  private async internshipCharter(header: PdfSchoolHeader, d: InternshipPdfData): Promise<Buffer> {
    const { doc, done } = this.start(header, 'CHARTE DE STAGE / INTERNSHIP CHARTER');
    doc.font('Helvetica').fontSize(11);
    doc.text(`Le/la Stagiaire ${d.studentName} s’engage, pendant toute la durée du stage effectué au sein de ${d.company} (du ${PdfService.frDate(d.startDate)} au ${PdfService.frDate(d.endDate)}), à respecter les règles suivantes :`);
    doc.moveDown(0.7);
    const rules = [
      'Respecter le règlement intérieur et les consignes de sécurité de l’entreprise d’accueil.',
      'Observer une stricte confidentialité sur les informations et documents de l’entreprise.',
      'Respecter les horaires fixés par l’entreprise et informer le/la maître de stage de toute absence.',
      'Adopter une tenue et un comportement conformes à l’éthique et aux usages de l’entreprise.',
      'Utiliser le matériel mis à disposition uniquement dans le cadre du stage.',
      'Signaler immédiatement à l’Établissement tout incident ou toute difficulté rencontré(e) en entreprise.',
      'Rendre compte régulièrement de l’avancement de son travail au/à la maître de stage.',
      'Remettre son rapport de stage dans les délais impartis par l’Établissement.',
    ];
    rules.forEach((r, i) => {
      doc.text(`${i + 1}. ${r}`);
      doc.moveDown(0.3);
    });
    doc.moveDown(0.5);
    doc.text('Le/la Stagiaire atteste avoir pris connaissance de la présente charte et s’engage à la respecter.');
    this.signatureColumns(doc, [
      { title: 'Le/la Stagiaire', role: d.studentName },
      { title: 'L’Entreprise', role: d.company },
      { title: 'L’Établissement', role: 'Signature et cachet' },
    ]);
    this.footer(doc);
    doc.end();
    return done;
  }

  private async internshipSpecifications(header: PdfSchoolHeader, d: InternshipPdfData): Promise<Buffer> {
    const { doc, done } = this.start(header, 'CAHIER DES CHARGES DU STAGE / INTERNSHIP SPECIFICATIONS');
    doc.font('Helvetica').fontSize(11);
    this.internshipBlock(doc, d);
    const section = (title: string, body: string) => {
      doc.font('Helvetica-Bold').fontSize(11).text(title);
      doc.font('Helvetica').text(body);
      doc.moveDown(0.5);
    };
    section('Objet', d.subject);
    section('Contexte', d.description || 'À définir avec l’entreprise d’accueil.');
    section('Objectifs', [
      `Découvrir le fonctionnement de l’entreprise ${d.company}.`,
      `Développer des compétences pratiques dans le domaine « ${d.subject} ».`,
      'Réaliser les missions confiées par le/la maître de stage.',
      'Produire un rapport de stage conforme aux attentes de l’Établissement.',
    ].join('\n'));
    section('Durée et lieu', `du ${PdfService.frDate(d.startDate)} au ${PdfService.frDate(d.endDate)} — ${d.company}`);
    section('Encadrement', d.supervisorTeacherName ?? 'désigné(e) par l’Établissement et/ou l’entreprise');
    section('Livrables', [
      'Rapport de stage remis à l’Établissement.',
      'Fiche d’évaluation renseignée par le/la maître de stage.',
      'Journal de stage (selon les modalités de l’Établissement).',
    ].join('\n'));
    doc.moveDown(0.4);
    doc.text('Le présent cahier des charges est approuvé par les parties.');
    this.signatureColumns(doc, [
      { title: 'Le/la Stagiaire', role: d.studentName },
      { title: 'L’Entreprise', role: d.company },
      { title: 'L’Établissement', role: 'Signature et cachet' },
    ]);
    this.footer(doc);
    doc.end();
    return done;
  }

  /** '2025-09-01' → '1er septembre 2025'. */
  private static frDate(d?: string | null): string {
    if (!d) return '…';
    const [y, m, day] = d.split('-');
    if (!y || !m || !day) return d;
    const months = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'];
    const mon = months[Number(m) - 1] ?? d;
    return Number(day) === 1 ? `1er ${mon} ${y}` : `${Number(day)} ${mon} ${y}`;
  }

  private static readonly DECISION_LABEL: Record<string, string> = {
    admis: 'Admis',
    rattrapage: 'Rattrapage',
    ajourne: 'Ajourné',
    admis_credit: 'Admis avec crédit',
    redoublant: 'Redoublant',
  };

  /**
   * PV (procès-verbal) — the official signed results summary for a class.
   * Every student on the roster appears, including ungraded ones: a PV that
   * silently omitted a student would misrepresent the jury's record.
   */
  async deliberationPv(
    header: PdfSchoolHeader,
    meta: { className?: string | null; courseName?: string | null; teacherName?: string | null },
    data: {
      results: Array<{
        studentName: string | null;
        studentId: string;
        ccAverage: number | null;
        examAverage: number | null;
        finalAverage: number | null;
        decision: string | null;
        mention: string | null;
        rank?: number | null;
        creditsOwed?: number;
        creditsCapitalized?: number;
        creditsValidated?: number;
        moduleAverages?: Record<string, number | null>;
        semesters?: Array<{ semester: number; unitAverages: Record<string, number | null>; average: number | null }>;
        yearAverage?: number | null;
      }>;
      summary?: { total: number; admis: number; rattrapage: number; ajourne: number; admisCredit?: number; redoublant?: number; ungraded: number; classAverage: number | null };
      /** Engineering jury rules (and the session they were computed for); absent = the standard rule. */
      rules?: string;
      session?: string;
      /** The study year the PV is broken down by UE → module, per semester (landscape layout); absent = the flat PV. */
      year?: {
        studyYear: number;
        credits: number;
        semester?: number;
        semesters: Array<{
          semester: number;
          credits: number;
          units: Array<{
            name: string;
            coefficient: number;
            credits: number;
            modules: Array<{ moduleId: string; code: string; name: string; coefficient: number | null; credits: number }>;
          }>;
        }>;
      };
    },
  ): Promise<Buffer> {
    const semesters = (data.year?.semesters ?? []).filter((x) => x.units.some((u) => u.modules.length));
    const year = data.year && semesters.length ? data.year : null;
    const sessionTitle = data.rules === 'ingenieur' ? (data.session === 'rattrapage' ? ' — SESSION DE RATTRAPAGE' : ' — SESSION PRINCIPALE') : '';
    const { doc, done } = this.start(header, `PROCÈS-VERBAL DE DÉLIBÉRATION${sessionTitle}`, year ? { landscape: true, margin: 28 } : {});
    this.classBlock(doc, meta, { omitEmptyCourse: true });
    const decisionOf = (r: (typeof data.results)[number]) => (r.decision ? PdfService.DECISION_LABEL[r.decision] ?? r.decision : '—');

    if (year && data.rules === 'ingenieur' && data.year?.semester === undefined) {
      const sessionLabel = data.session === 'rattrapage' ? 'SESSION DE RATTRAPAGE' : 'SESSION PRINCIPALE';
      doc.font('Helvetica-Bold').fontSize(11).text(
        `${year.studyYear}${year.studyYear === 1 ? 'ère' : 'ème'} année — ${sessionLabel}`,
      );
      doc.font('Helvetica').fontSize(9);
      doc.text(`Semestres couverts : ${semesters.map((sem) => `Semestre ${sem.semester}`).join(' · ')}`);
      doc.moveDown(0.5);

      const gradeColumnCount = semesters.reduce(
        (sum, sem) => sum + sem.units.reduce((n, unit) => n + unit.modules.length + 1, 0),
        0,
      );
      const rankWidth = 0.035;
      const studentWidth = 0.13;
      const averageWidth = 0.05;
      const decisionWidth = 0.085;
      const mentionWidth = 0.07;
      const creditsWidth = 0.065;
      const fixedWidth = rankWidth + studentWidth + averageWidth + decisionWidth + mentionWidth + creditsWidth;
      const gradeWidth = (1 - fixedWidth) / Math.max(gradeColumnCount, 1);
      const columns: Array<{ label: string; width: number; align?: 'left' | 'right' | 'center'; vertical?: boolean }> = [
        { label: 'Rang', width: rankWidth, align: 'right' },
        { label: 'Étudiant(e)', width: studentWidth },
        ...semesters.flatMap((sem) =>
          sem.units.flatMap((unit) => [
            ...unit.modules.map((mod) => ({
              label: `S${sem.semester} · ${mod.name}`,
              width: gradeWidth,
              align: 'right' as const,
              vertical: true,
            })),
            {
              label: `S${sem.semester} · Moy. UE ${unit.name}`,
              width: gradeWidth,
              align: 'right' as const,
              vertical: true,
            },
          ]),
        ),
        { label: 'Moyenne générale', width: averageWidth, align: 'center' },
        { label: 'Décision', width: decisionWidth },
        { label: 'Mention', width: mentionWidth },
        { label: 'ECTS non validés', width: creditsWidth, align: 'right' },
      ];
      const rows = (data.results ?? []).map((r) => [
        String(r.rank ?? '—'),
        r.studentName ?? `#${r.studentId}`,
        ...semesters.flatMap((sem) => {
          const studentSemester = r.semesters?.find((item) => item.semester === sem.semester);
          return sem.units.flatMap((unit) => [
            ...unit.modules.map((mod) => PdfService.fmt(r.moduleAverages?.[mod.moduleId])),
            PdfService.fmt(studentSemester?.unitAverages[unit.name]),
          ]);
        }),
        PdfService.fmt(r.finalAverage),
        decisionOf(r),
        r.mention ?? '—',
        String(r.creditsOwed ?? '—'),
      ]);
      this.table(doc, columns, rows, {
        fontSize: gradeColumnCount > 30 ? 5 : gradeColumnCount > 18 ? 6 : 7,
        pad: 1,
        rowHeight: 15,
      });
      doc.x = doc.page.margins.left;
      doc.moveDown(0.8);

      const summary = data.summary;
      if (summary) {
        doc.fontSize(9).font('Helvetica-Bold').text('Synthèse');
        doc.font('Helvetica').fontSize(9);
        const counts = [
          `Admis : ${summary.admis}`,
          ...(data.session === 'rattrapage'
            ? [`Admis avec crédit : ${summary.admisCredit ?? 0}`, `Redoublants : ${summary.redoublant ?? 0}`]
            : []),
          `Ajournés : ${summary.ajourne}`,
        ];
        doc.text(`Inscrits : ${summary.total}    ${counts.join('    ')}    Non notés : ${summary.ungraded}`);
        doc.text(`Moyenne de la classe : ${PdfService.fmt(summary.classAverage)}/20`);
      }
      this.jurySignatures(doc);
    } else if (!year) {
      const columns: Array<{ label: string; width: number; align?: 'left' | 'right' | 'center' }> = [
        { label: 'Rang', width: 0.06, align: 'right' },
        { label: 'Étudiant(e)', width: 0.34 },
        { label: 'CC', width: 0.1, align: 'right' },
        { label: 'Examen', width: 0.11, align: 'right' },
        { label: 'Moyenne', width: 0.12, align: 'right' },
        { label: 'Décision', width: 0.14 },
        { label: 'Mention', width: 0.13 },
      ];
      // Every student on the roster appears, including ungraded ones.
      const rows = (data.results ?? []).map((r) => [
        String(r.rank ?? '—'), r.studentName ?? `#${r.studentId}`, PdfService.fmt(r.ccAverage), PdfService.fmt(r.examAverage), PdfService.fmt(r.finalAverage), decisionOf(r), r.mention ?? '—',
      ]);
      this.table(doc, columns, rows);
      doc.x = doc.page.margins.left; // the table leaves the cursor in its last column
    } else {
      // A whole year does not fit one A4 width (24 modules + 12 UEs on the iTeam programme), so each
      // semester is its own table, the final average and the decision closing the last one. No
      // per-semester average column: the PV carries the final average only (feedback #570).
      // Columns carry the subject's own name, written vertically (feedback #569: the school reads the
      // subjects, not M1…Mn codes); UE headers carry their coefficient and ECTS.
      const yearLabel = year.studyYear === 1 ? '1ère année' : `${year.studyYear}ème année`;
      semesters.forEach((sem, si) => {
        const last = si === semesters.length - 1;
        if (si > 0) doc.addPage();
        doc.fontSize(11).font('Helvetica-Bold').text(`${yearLabel} · Semestre ${sem.semester} · ${PdfService.fmtNum(sem.credits)} ECTS`);
        doc.font('Helvetica');
        doc.moveDown(0.5);
        // Keep the result/credit columns narrow so the curriculum columns share the remaining width.
        const gradeCols = sem.units.reduce((c, unit) => c + unit.modules.length + 1, 0);
        const creditColumns = data.rules === 'ingenieur'
          ? [{ label: 'ECTS non validés', width: 0.075 }]
          : [{ label: 'ECTS capitalisés', width: 0.075 }, { label: 'ECTS UE validés', width: 0.075 }];
        const rankWidth = 0.045;
        const studentWidth = 0.14;
        const averageWidth = 0.05;
        const decisionWidth = 0.075;
        const mentionWidth = 0.07;
        const fixedWidth = rankWidth + studentWidth + (last ? averageWidth + decisionWidth + mentionWidth + creditColumns.reduce((sum, c) => sum + c.width, 0) : 0);
        const gradeW = (1 - fixedWidth) / Math.max(gradeCols, 1);
        const columns: Array<{ label: string; width: number; align?: 'left' | 'right' | 'center' }> = [
          { label: 'Rang', width: rankWidth, align: 'right' },
          { label: 'Étudiant(e)', width: studentWidth },
          ...sem.units.flatMap((unit) => [
            ...unit.modules.map((mod) => ({ label: mod.name, width: gradeW, align: 'right' as const, vertical: true })),
            { label: `Moy. UE — ${unit.name}`, width: gradeW, align: 'right' as const, vertical: true },
          ]),
          ...(last
            ? [
                { label: 'Moyenne générale', width: averageWidth, align: 'center' as const },
                { label: 'Décision', width: decisionWidth },
                { label: 'Mention', width: mentionWidth },
                ...creditColumns,
              ]
            : []),
        ];
        // Every student on the roster appears, including ungraded ones.
        const rows = (data.results ?? []).map((r) => {
          const mine = r.semesters?.find((x) => x.semester === sem.semester);
          return [
            String(r.rank ?? '—'),
            r.studentName ?? `#${r.studentId}`,
            ...sem.units.flatMap((unit) => [
              ...unit.modules.map((mod) => PdfService.fmt(r.moduleAverages?.[mod.moduleId])),
              PdfService.fmt(mine?.unitAverages[unit.name]),
            ]),
            ...(last
              ? [
                  PdfService.fmt(r.finalAverage),
                  decisionOf(r),
                  r.mention ?? '—',
                  ...(data.rules === 'ingenieur'
                    ? [String(r.creditsOwed ?? '—')]
                    : [String(r.creditsCapitalized ?? '—'), String(r.creditsValidated ?? '—')]),
                ]
              : []),
          ];
        });
        this.table(doc, columns, rows, { fontSize: gradeCols > 18 ? 6.5 : 7.5, pad: 1.5, rowHeight: 15 });
        doc.x = doc.page.margins.left; // the table leaves the cursor in its last column
        doc.moveDown(0.8);
      });

      doc.font('Helvetica').fontSize(9);
      doc.fillColor('#555555').text('Moy. = moyenne finale, sur laquelle la décision est prise. Moyennes d\'UE et moyenne finale pondérées par les coefficients des modules notés.');
      doc.fillColor('#000000');
    }

    const s = data.summary;
    if (s) {
      doc.moveDown(0.8);
      doc.fontSize(10).font('Helvetica-Bold').text('Synthèse');
      doc.font('Helvetica').fontSize(10);
      const counts = data.rules === 'ingenieur'
        ? [`Admis : ${s.admis}`, ...(data.session === 'rattrapage' ? [`Admis avec crédit : ${s.admisCredit ?? 0}`, `Redoublants : ${s.redoublant ?? 0}`] : []), `Ajournés : ${s.ajourne}`]
        : [`Admis : ${s.admis}`, `Rattrapage : ${s.rattrapage}`, `Ajournés : ${s.ajourne}`];
      doc.text(`Inscrits : ${s.total}    ${counts.join('    ')}    Non notés : ${s.ungraded}`);
      doc.text(`Moyenne de la classe : ${PdfService.fmt(s.classAverage)}/20`);
    }
    this.jurySignatures(doc);
    doc.end();
    return done;
  }

  /**
   * Émargement — the signature sheet students sign at the exam.
   *
   * Driven by the EXAM SEATING plan, not the class roster: the sheet must list
   * who is actually assigned to sit the exam, in seat order, so an invigilator
   * can walk the room. The signature column is intentionally left blank.
   */
  async deliberationEmargement(
    header: PdfSchoolHeader,
    meta: { className?: string | null; courseName?: string | null; examName?: string | null; room?: string | null; date?: string | null },
    seating: Array<{ seatNumber: number; studentName: string | null; studentId: string }>,
  ): Promise<Buffer> {
    const { doc, done } = this.start(header, "LISTE D'ÉMARGEMENT");
    doc.fontSize(11).font('Helvetica');
    doc.text(`Classe / Groupe : ${meta.className ?? '—'}`);
    doc.text(`Matière / Module : ${meta.courseName ?? '—'}`);
    doc.text(`Épreuve : ${meta.examName ?? '—'}`);
    doc.text(`Salle : ${meta.room ?? '—'}`);
    doc.text(`Date : ${meta.date ?? new Date().toISOString().slice(0, 10)}`);
    doc.moveDown(0.8);

    const rows = seating.map((s) => [String(s.seatNumber), s.studentName ?? `#${s.studentId}`, '']);
    this.table(
      doc,
      [
        { label: 'Place', width: 0.1, align: 'right' },
        { label: 'Étudiant(e)', width: 0.45 },
        { label: 'Signature', width: 0.45 },
      ],
      rows,
      { rowHeight: 26 }, // taller: a person has to sign inside it
    );

    doc.moveDown(1);
    doc.fontSize(10).font('Helvetica').text(`Nombre d'étudiants convoqués : ${seating.length}`);
    doc.moveDown(1.5);
    doc.fontSize(10).text('Surveillant(e) — nom et signature :', { continued: false });
    doc.moveDown(1.5);
    doc.end();
    return done;
  }

  /** Lauréat — students who passed (moyenne ≥ 10/20), with mention. */
  async deliberationLaureat(
    header: PdfSchoolHeader,
    meta: { className?: string | null; courseName?: string | null; teacherName?: string | null },
    passed: Array<{ studentName: string | null; studentId: string; finalAverage: number | null; mention: string | null }>,
  ): Promise<Buffer> {
    const { doc, done } = this.start(header, 'LISTE DES LAURÉATS');
    this.classBlock(doc, meta, { omitEmptyCourse: true });
    if (!passed.length) {
      doc.fontSize(11).text('Aucun étudiant admis pour cette session.');
    } else {
      this.table(
        doc,
        [
          { label: 'N°', width: 0.08, align: 'right' },
          { label: 'Étudiant(e)', width: 0.52 },
          { label: 'Moyenne', width: 0.18, align: 'right' },
          { label: 'Mention', width: 0.22 },
        ],
        passed.map((r, i) => [String(i + 1), r.studentName ?? `#${r.studentId}`, `${PdfService.fmt(r.finalAverage)}/20`, r.mention ?? '—']),
      );
      doc.moveDown(0.8);
      doc.fontSize(10).font('Helvetica-Bold').text(`Total admis : ${passed.length}`);
    }
    this.jurySignatures(doc);
    doc.end();
    return done;
  }

  /** Rattrapage — students summoned to the resit session. */
  async deliberationRattrapage(
    header: PdfSchoolHeader,
    meta: { className?: string | null; courseName?: string | null; teacherName?: string | null },
    resit: Array<{ studentName: string | null; studentId: string; finalAverage: number | null }>,
  ): Promise<Buffer> {
    const { doc, done } = this.start(header, 'LISTE DES ÉTUDIANTS EN RATTRAPAGE');
    this.classBlock(doc, meta, { omitEmptyCourse: true });
    if (!resit.length) {
      doc.fontSize(11).text('Aucun étudiant en rattrapage pour cette session.');
    } else {
      this.table(
        doc,
        [
          { label: 'N°', width: 0.08, align: 'right' },
          { label: 'Étudiant(e)', width: 0.62 },
          { label: 'Moyenne', width: 0.3, align: 'right' },
        ],
        resit.map((r, i) => [String(i + 1), r.studentName ?? `#${r.studentId}`, `${PdfService.fmt(r.finalAverage)}/20`]),
      );
      doc.moveDown(0.8);
      doc.fontSize(10).font('Helvetica-Bold').text(`Total convoqués au rattrapage : ${resit.length}`);
    }
    this.jurySignatures(doc);
    doc.end();
    return done;
  }

  // ===========================================================================
  // Additional administrative documents (student card, exam convocation,
  // per-subject grade sheet, module sheet) — closed after the deliberation
  // printables so the shared table/jury helpers above are in scope.
  // ===========================================================================

  /** Carte d'étudiant — a bordered identity card, not a prose letter. */
  async studentCard(
    header: PdfSchoolHeader,
    data: {
      name: string;
      id: string;
      programName?: string | null;
      className?: string | null;
      academicYear?: string | null;
      cin?: string | null;
      photoBase64?: string | null;
      dateOfBirth?: string | null;
      email?: string | null;
    },
  ): Promise<Buffer> {
    const doc = new PDFDocument({ size: 'A4', margin: 56 });
    const chunks: Buffer[] = [];
    const done = new Promise<Buffer>((resolve, reject) => {
      doc.on('data', (c: Buffer) => chunks.push(c));
      doc.on('end', () => resolve(Buffer.concat(chunks)));
      doc.on('error', reject);
    });

    doc.fontSize(16).font('Helvetica-Bold').text(header.schoolName, { align: 'center' });
    doc.moveDown(0.3);
    doc.fontSize(10).font('Helvetica').fillColor('#666666').text('CARTE D’ÉTUDIANT / STUDENT ID CARD', { align: 'center' });
    doc.moveDown(1);

    // Bordered card box
    const left = doc.page.margins.left;
    const width = doc.page.width - left - doc.page.margins.right;
    const boxTop = doc.y;
    doc.roundedRect(left, boxTop, width, 220, 6).strokeColor('#333333').lineWidth(1).stroke();
    doc.strokeColor('#000000');

    // Photo block (or a marked blank)
    if (data.photoBase64) {
      try {
        doc.rect(left + 20, boxTop + 18, 80, 100).fill('#eeeeee');
        doc.image(Buffer.from(data.photoBase64, 'base64'), left + 20, boxTop + 18, { width: 80, height: 100 });
      } catch {
        doc.rect(left + 20, boxTop + 18, 80, 100).stroke();
        doc.fontSize(7).fillColor('#666666').text('photo', left + 20, boxTop + 60, { width: 80, align: 'center' });
        doc.fillColor('#000000');
      }
    } else {
      doc.rect(left + 20, boxTop + 18, 80, 100).stroke();
      doc.fontSize(7).fillColor('#666666').text('photo', left + 20, boxTop + 60, { width: 80, align: 'center' });
      doc.fillColor('#000000');
    }

    const fieldX = left + 120;
    doc.fontSize(11).font('Helvetica-Bold');
    doc.text(data.name, fieldX, boxTop + 22, { width: width - 140 });
    doc.font('Helvetica').fontSize(10);
    let y = boxTop + 44;
    const line = (label: string, value: string | null | undefined) => {
      if (value) {
        doc.font('Helvetica-Bold').text(label, fieldX, y);
        doc.font('Helvetica').text(` : ${value}`, fieldX + doc.widthOfString(label) + 2, y, { width: width - 140 - doc.widthOfString(label) - 6 });
        y += 20;
      }
    };
    line('N° d’étudiant', data.id);
    line('CIN / Passeport', data.cin);
    line('Date de naissance', data.dateOfBirth);
    line('Filière / Programme', data.programName);
    line('Classe / Groupe', data.className);
    line('Année académique', data.academicYear);
    line('Email', data.email);

    // QR code: a compact identity payload (no PII beyond what the printed card
    // already shows) so the card can be scanned to confirm id/name/CIN match.
    try {
      const qrText = `EduScola|${data.id}|${data.name}|${data.cin ?? ''}`;
      const qr = await QRCode.toBuffer(qrText, { width: 90, margin: 0 });
      doc.image(qr, left + width - 110, boxTop + 18, { width: 90, height: 90 });
    } catch {
      /* best-effort — a card without a QR code is still a valid card */
    }

    doc.moveDown(2.5);
    doc.fontSize(10).fillColor('#444444').text('Carte valable pour l’année académique en cours.', left, doc.y);
    doc.moveDown(1.5);
    doc.fillColor('#000000').fontSize(11).text('Signature et cachet de l’établissement', { align: 'right' });
    doc.end();
    return done;
  }

  /** Convocation d'accès aux DS/Examens — who, what, when, where, which seat. */
  async examConvocation(
    header: PdfSchoolHeader,
    data: {
      studentName: string;
      studentId: string;
      examName?: string | null;
      courseName?: string | null;
      className?: string | null;
      date?: string | null;
      startTime?: string | null;
      endTime?: string | null;
      room?: string | null;
      seatNumber?: number | null;
      invigilatorNames?: string[];
    },
  ): Promise<Buffer> {
    const { doc, done } = this.start(header, "CONVOCATION AUX EXAMENS / EXAM CONVOCATION");
    doc.text(`Étudiant(e) : ${data.studentName} (n° ${data.studentId})`);
    if (data.className) doc.text(`Classe / Groupe : ${data.className}`);
    doc.moveDown(0.8);
    doc.font('Helvetica-Bold').fontSize(12).text('Épreuve');
    doc.font('Helvetica').fontSize(11);
    if (data.examName) doc.text(`  ${data.examName}`);
    if (data.courseName) doc.text(`  Matière / Module : ${data.courseName}`);
    doc.moveDown(0.6);
    doc.font('Helvetica-Bold').fontSize(12).text('Horaire et lieu');
    doc.font('Helvetica').fontSize(11);
    if (data.date) doc.text(`  Date : ${data.date}`);
    if (data.startTime) doc.text(`  Heure : ${data.startTime}${data.endTime ? ` – ${data.endTime}` : ''}`);
    if (data.room) doc.text(`  Salle : ${data.room}`);
    if (data.seatNumber) doc.text(`  Place : n° ${data.seatNumber}`);
    if (data.invigilatorNames?.length) doc.text(`  Surveillance : ${data.invigilatorNames.join(', ')}`);
    doc.moveDown(1);
    doc.fontSize(10).fillColor('#444444').text(
      "L'étudiant(e) est prié(e) de se présenter 15 minutes avant le début de l'épreuve, muni(e) de sa carte d'étudiant et d'une pièce d'identité. Tout retard de plus de 30 minutes entraîne le refus d'accès à l'épreuve.",
      { align: 'justify', lineGap: 3 },
    );
    doc.moveDown(1.5);
    doc.fillColor('#000000').fontSize(11).text('Signature du responsable :', { continued: false });
    doc.moveDown(1.8);
    doc.end();
    return done;
  }

  /**
   * Fiche de notes par matière — the per-subject grade sheet for a whole class.
   * Class-level (every student's marks), so it is authorised with assertClass.
   * No decisions/mentions: that belongs to the PV. This sheet is the raw marks
   * ledger a subject teacher signs off.
   */
  async classGradeSheet(
    header: PdfSchoolHeader,
    meta: {
      className?: string | null;
      courseName?: string | null;
      teacherName?: string | null;
      weights?: { cc: number; tp: number; ds: number; exam: number } | null;
      /**
       * 'CC' = Contrôle Continu: CC and DS only — no exam, retake or principal average (feedback #549).
       * 'P' = Projet: one mark, which is the average.
       */
      regime?: 'MX' | 'CC' | 'P' | null;
    },
    rows: Array<{
      studentName: string | null;
      studentId: string;
      cc: number | null;
      ds: number | null;
      exam: number | null;
      principale: number | null;
      rattrapage: number | null;
      final: number | null;
    }>,
  ): Promise<Buffer> {
    // Portrait (feedback #547 — it was landscape for the six mark columns, #511). Date top right,
    // no school name beside the logo, a plain title (feedback #545).
    const { doc, done } = this.start(header, 'Fiche De Notes', {
      topRightDate: `Date : ${new Date().toISOString().slice(0, 10)}`,
      nameOnlyWithoutLogo: true,
    });
    this.classBlock(doc, meta, { withDate: false });
    const w = meta.weights;
    if (meta.regime === 'P') {
      doc.fontSize(10).text('Régime : projet · Formule de calcul : note de projet 100 %');
    } else if (w) {
      const parts = [`CC ${w.cc} %`, w.tp ? `TP ${w.tp} %` : null, w.ds ? `DS ${w.ds} %` : null, w.exam ? `Examen ${w.exam} %` : null].filter(Boolean);
      doc.fontSize(10).text(`${meta.regime === 'CC' ? 'Régime : contrôle continu · ' : ''}Formule de calcul : ${parts.join(' · ')}`);
    }
    doc.moveDown(0.4);
    if (meta.regime === 'P') {
      this.table(
        doc,
        [
          { label: 'N°', width: 0.05, align: 'right' },
          { label: 'Étudiant(e)', width: 0.75 },
          { label: 'Note de projet', width: 0.2, align: 'right' },
        ],
        (rows ?? []).map((r, i) => [String(i + 1), r.studentName ?? `#${r.studentId}`, PdfService.fmt(r.final)]),
      );
    } else if (meta.regime === 'CC') {
      this.table(
        doc,
        [
          { label: 'N°', width: 0.05, align: 'right' },
          { label: 'Étudiant(e)', width: 0.5 },
          { label: 'Note CC', width: 0.15, align: 'right' },
          { label: 'Note DS', width: 0.15, align: 'right' },
          { label: 'Moyenne', width: 0.15, align: 'right' },
        ],
        (rows ?? []).map((r, i) => [String(i + 1), r.studentName ?? `#${r.studentId}`, PdfService.fmt(r.cc), PdfService.fmt(r.ds), PdfService.fmt(r.final)]),
      );
    } else {
      this.table(
        doc,
        [
          { label: 'N°', width: 0.05, align: 'right' },
          { label: 'Étudiant(e)', width: 0.29 },
          { label: 'Note CC', width: 0.1, align: 'right' },
          { label: 'Note DS', width: 0.1, align: 'right' },
          { label: 'Note examens', width: 0.11, align: 'right' },
          { label: 'Moy. principale', width: 0.11, align: 'right' },
          { label: 'Note rattrapage', width: 0.12, align: 'right' },
          { label: 'Moy. finale', width: 0.12, align: 'right' },
        ],
        (rows ?? []).map((r, i) => [
          String(i + 1),
          r.studentName ?? `#${r.studentId}`,
          PdfService.fmt(r.cc),
          PdfService.fmt(r.ds),
          PdfService.fmt(r.exam),
          PdfService.fmt(r.principale),
          PdfService.fmt(r.rattrapage),
          PdfService.fmt(r.final),
        ]),
      );
    }
    doc.moveDown(1);
    // The table leaves the cursor at its last column; anchor the signature line to the left margin.
    doc.fontSize(10).font('Helvetica').text('Cachet et signature de l’enseignant(e) :', doc.page.margins.left, doc.y, { continued: false });
    doc.moveDown(1.8);
    doc.end();
    return done;
  }

  /** Fiche matière — the pedagogical sheet describing a module. */
  async moduleSheet(
    header: PdfSchoolHeader,
    data: {
      name?: string | null;
      code?: string | null;
      programName?: string | null;
      semester?: string | null;
      credits?: number | null;
      coefficient?: number | null;
      heuresCours?: number | null;
      heuresTd?: number | null;
      heuresTp?: number | null;
      regime?: string | null;
      prerequisites?: string;
      description?: string | null;
      gradeFormula?: string | null;
    },
  ): Promise<Buffer> {
    const { doc, done } = this.start(header, "FICHE MATIÈRE / MODULE SHEET");
    doc.text(`Module : ${data.name ?? '—'}${data.code ? ` (${data.code})` : ''}`);
    if (data.programName) doc.text(`Filière / Programme : ${data.programName}`);
    if (data.semester) doc.text(`Semestre : ${data.semester}`);
    if (data.gradeFormula) doc.text(`Formule de calcul : ${data.gradeFormula}`);
    doc.moveDown(0.8);
    doc.font('Helvetica-Bold').fontSize(12).text('Caractéristiques');
    doc.font('Helvetica').fontSize(11);
    if (data.credits != null) doc.text(`  Crédits : ${data.credits}`);
    if (data.coefficient != null) doc.text(`  Coefficient : ${data.coefficient}`);
    if (data.regime) doc.text(`  Régime : ${data.regime}`);
    const hours = [data.heuresCours != null ? `Cours : ${data.heuresCours}h` : null, data.heuresTd != null ? `TD : ${data.heuresTd}h` : null, data.heuresTp != null ? `TP : ${data.heuresTp}h` : null].filter(Boolean);
    if (hours.length) doc.text(`  Horaires : ${hours.join('  ·  ')}`);
    if (data.prerequisites) doc.text(`  Prérequis : ${data.prerequisites}`);
    doc.moveDown(0.8);
    if (data.description) {
      doc.font('Helvetica-Bold').fontSize(12).text('Objectifs / Contenu');
      doc.font('Helvetica').fontSize(11);
      doc.text(data.description, { align: 'justify', lineGap: 3 });
    }
    this.footer(doc);
    doc.end();
    return done;
  }

  /**
   * Fiche matière (course-level) — the pedagogical profile of one COURSE:
   * hours/regime plus objectives, learning outcomes, teaching methods and
   * bibliography. Distinct from moduleSheet (the UE-level sheet, which has no
   * room for these narrative fields) — a module can hold several courses, each
   * with its own profile.
   */
  async courseSheet(
    header: PdfSchoolHeader,
    data: {
      name: string;
      code?: string | null;
      moduleName?: string | null;
      programName?: string | null;
      teacherName?: string | null;
      semester?: string | null;
      level?: string | null;
      credits?: number | null;
      coefficient?: number | null;
      heuresCours?: number | null;
      heuresTp?: number | null;
      heuresProjet?: number | null;
      heuresTravailPersonnel?: number | null;
      regime?: string | null;
      description?: string | null;
      objectives?: string | null;
      learningOutcomes?: string | null;
      teachingMethods?: string | null;
      bibliography?: string | null;
    },
  ): Promise<Buffer> {
    const { doc, done } = this.start(header, 'FICHE MATIÈRE / COURSE SHEET');
    doc.text(`Matière : ${data.name}${data.code ? ` (${data.code})` : ''}`);
    if (data.moduleName) doc.text(`Module (UE) : ${data.moduleName}`);
    if (data.programName) doc.text(`Filière / Programme : ${data.programName}`);
    // "Enseignant(s)" — a course may be co-taught, and teacherName is then a
    // comma-separated list rather than one name.
    if (data.teacherName) doc.text(`Enseignant(s) : ${data.teacherName}`);
    if (data.semester || data.level) doc.text(`${data.level ? `Niveau : ${data.level}` : ''}${data.level && data.semester ? '  ·  ' : ''}${data.semester ? `Semestre : ${data.semester}` : ''}`);
    doc.moveDown(0.8);
    doc.font('Helvetica-Bold').fontSize(12).text('Caractéristiques');
    doc.font('Helvetica').fontSize(11);
    if (data.credits != null) doc.text(`  Crédits : ${data.credits}`);
    if (data.coefficient != null) doc.text(`  Coefficient : ${data.coefficient}`);
    if (data.regime) doc.text(`  Régime : ${data.regime}`);
    const hours = [
      data.heuresCours != null ? `Cours : ${data.heuresCours}h` : null,
      data.heuresTp != null ? `TP : ${data.heuresTp}h` : null,
      data.heuresProjet != null ? `Projet : ${data.heuresProjet}h` : null,
      data.heuresTravailPersonnel != null ? `Travail personnel : ${data.heuresTravailPersonnel}h` : null,
    ].filter(Boolean);
    if (hours.length) doc.text(`  Horaires : ${hours.join('  ·  ')}`);
    const section = (title: string, body: string | null | undefined) => {
      if (!body) return;
      doc.moveDown(0.8);
      doc.font('Helvetica-Bold').fontSize(12).text(title);
      doc.font('Helvetica').fontSize(11).text(body, { align: 'justify', lineGap: 3 });
    };
    section('Description', data.description);
    section('Objectifs', data.objectives);
    section('Acquis d’apprentissage', data.learningOutcomes);
    section('Méthodes pédagogiques', data.teachingMethods);
    section('Bibliographie', data.bibliography);
    this.footer(doc);
    doc.end();
    return done;
  }

  /** Printable weekly timetable — one row per slot, grouped by day. */
  async timetableGrid(
    header: PdfSchoolHeader,
    title: string,
    days: string[],
    slots: Array<{
      dayOfWeek: number;
      startTime: string;
      endTime: string;
      className?: string | null;
      courseName?: string | null;
      teacherName?: string | null;
      roomName?: string | null;
      scheduleType?: string | null;
    }>,
  ): Promise<Buffer> {
    const { doc, done } = this.start(header, title);
    const sorted = [...slots].sort((a, b) => a.dayOfWeek - b.dayOfWeek || a.startTime.localeCompare(b.startTime));
    if (!sorted.length) {
      doc.fontSize(11).text('Aucun cours planifié.');
    } else {
      let lastDay = -1;
      for (const s of sorted) {
        if (s.dayOfWeek !== lastDay) {
          lastDay = s.dayOfWeek;
          doc.moveDown(0.6);
          doc.fontSize(12).font('Helvetica-Bold').text(days[s.dayOfWeek] ?? `Jour ${s.dayOfWeek}`);
          doc.moveDown(0.2);
          doc.font('Helvetica').fontSize(10);
        }
        const kind = s.scheduleType && s.scheduleType !== 'regular' ? ` [${s.scheduleType}]` : '';
        const line = `${s.startTime}–${s.endTime}  ${s.className ?? ''}${s.courseName ? `  ·  ${s.courseName}` : ''}${s.teacherName ? `  ·  ${s.teacherName}` : ''}${s.roomName ? `  (${s.roomName})` : ''}${kind}`;
        doc.text(line);
      }
    }
    this.footer(doc);
    doc.end();
    return done;
  }
}

/** Data needed to render any internship document (gateway assembles it over the bus). */
export interface InternshipLetterData {
  reference: string;
  studentName: string;
  programName?: string | null;
  speciality?: string | null;
  typeLabel?: string | null;
  company: string;
  companySupervisorName?: string | null;
  companySupervisorPosition?: string | null;
  academicSupervisorName?: string | null;
  subject: string;
  startDate: string;
  endDate: string;
  /** Date printed on the letter (YYYY-MM-DD). */
  issuedOn?: string | null;
  /** Signatory from the school's settings; empty = "La Direction". */
  signatoryName?: string | null;
  signatoryTitle?: string | null;
  /** > 1 when the letter was regenerated after a document was replaced. */
  version?: number | null;
}

export interface InternshipPvData {
  studentName: string;
  programName?: string | null;
  speciality?: string | null;
  company: string;
  subject: string;
  defenseDate?: string | null;
  defenseLocation?: string | null;
  rows: Array<{ role: string; name: string | null; grade: number | null; comment: string | null; technicalGrade?: number | null }>;
  finalGrade: number | null;
  technicalGrade?: number | null;
  gradeMode?: string | null;
  lockedAt?: string | null;
}

export interface InternshipPdfData {
  studentName: string;
  studentId: string;
  programName?: string | null;
  className?: string | null;
  email?: string | null;
  supervisorTeacherName?: string | null;
  company: string;
  subject: string;
  description?: string | null;
  startDate: string;
  endDate: string;
  compensation?: number | null;
  evaluationGrade?: number | null;
}

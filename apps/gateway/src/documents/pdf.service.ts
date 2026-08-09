import { Injectable } from '@nestjs/common';
import PDFDocument from 'pdfkit';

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
  tenantId: string;
}

@Injectable()
export class PdfService {
  private start(header: PdfSchoolHeader, title: string): { doc: PDFKit.PDFDocument; done: Promise<Buffer> } {
    const doc = new PDFDocument({ size: 'A4', margin: 56 });
    const chunks: Buffer[] = [];
    const done = new Promise<Buffer>((resolve, reject) => {
      doc.on('data', (c: Buffer) => chunks.push(c));
      doc.on('end', () => resolve(Buffer.concat(chunks)));
      doc.on('error', reject);
    });

    doc.fontSize(18).font('Helvetica-Bold').text(header.schoolName, { align: 'center' });
    doc.moveDown(0.3);
    doc.fontSize(10).font('Helvetica').fillColor('#666666').text(`Établissement — ${header.tenantId}`, { align: 'center' });
    doc.moveDown(1.2);
    doc.fillColor('#000000').fontSize(15).font('Helvetica-Bold').text(title, { align: 'center', underline: true });
    doc.moveDown(1.2);
    doc.font('Helvetica').fontSize(11);
    return { doc, done };
  }

  private footer(doc: PDFKit.PDFDocument): void {
    const today = new Date().toISOString().slice(0, 10);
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
    doc.font('Helvetica-Bold').fontSize(13).text(`Montant : ${Number(payment.amount).toFixed(2)} DT`);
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
    columns: Array<{ label: string; width: number; align?: 'left' | 'right' | 'center' }>,
    rows: string[][],
    opts: { rowHeight?: number; minRowsBeforeBreak?: number } = {},
  ): void {
    const left = doc.page.margins.left;
    const total = doc.page.width - left - doc.page.margins.right;
    const rowHeight = opts.rowHeight ?? 18;
    const bottom = doc.page.height - doc.page.margins.bottom - 40; // leave room for the footer

    const drawHeader = () => {
      doc.font('Helvetica-Bold').fontSize(9.5);
      let x = left;
      const y = doc.y;
      columns.forEach((c) => {
        doc.text(c.label, x + 3, y + 4, { width: c.width * total - 6, align: c.align ?? 'left' });
        x += c.width * total;
      });
      const lineY = y + rowHeight - 2;
      doc.moveTo(left, lineY).lineTo(left + total, lineY).lineWidth(1).strokeColor('#333333').stroke();
      doc.y = lineY + 3;
      doc.font('Helvetica').fontSize(9.5);
    };

    drawHeader();
    for (const row of rows) {
      if (doc.y + rowHeight > bottom) {
        doc.addPage();
        drawHeader();
      }
      const y = doc.y;
      let x = left;
      columns.forEach((c, i) => {
        doc.text(row[i] ?? '', x + 3, y + 4, { width: c.width * total - 6, align: c.align ?? 'left', ellipsis: true, lineBreak: false });
        x += c.width * total;
      });
      const lineY = y + rowHeight - 2;
      doc.moveTo(left, lineY).lineTo(left + total, lineY).lineWidth(0.4).strokeColor('#cccccc').stroke();
      doc.y = lineY + 3;
    }
    doc.strokeColor('#000000');
  }

  /** Shared identification block: class, course, teacher, date. */
  private classBlock(
    doc: PDFKit.PDFDocument,
    meta: { className?: string | null; courseName?: string | null; teacherName?: string | null; date?: string | null },
  ): void {
    doc.fontSize(11).font('Helvetica');
    doc.text(`Classe / Groupe : ${meta.className ?? '—'}`);
    doc.text(`Matière / Module : ${meta.courseName ?? '—'}`);
    doc.text(`Enseignant(e) : ${meta.teacherName ?? '—'}`);
    doc.text(`Date : ${meta.date ?? new Date().toISOString().slice(0, 10)}`);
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

  private static fmt(n: number | null | undefined): string {
    return n === null || n === undefined ? '—' : `${Number(n).toFixed(2)}`;
  }

  private static methodLabel(method?: string): string {
    if (!method) return '—';
    const labels: Record<string, string> = {
      cash: 'Espèces',
      check: 'Chèque',
      transfer: 'Virement',
      card: 'Carte',
      bank_transfer: 'Virement bancaire',
    };
    return labels[method] ?? method;
  }

  private static readonly DECISION_LABEL: Record<string, string> = {
    admis: 'Admis',
    rattrapage: 'Rattrapage',
    ajourne: 'Ajourné',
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
      results: Array<{ studentName: string | null; studentId: string; ccAverage: number | null; examAverage: number | null; finalAverage: number | null; decision: string | null; mention: string | null }>;
      summary?: { total: number; admis: number; rattrapage: number; ajourne: number; ungraded: number; classAverage: number | null };
    },
  ): Promise<Buffer> {
    const { doc, done } = this.start(header, 'PROCÈS-VERBAL DE DÉLIBÉRATION');
    this.classBlock(doc, meta);

    const rows = (data.results ?? []).map((r, i) => [
      String(i + 1),
      r.studentName ?? `#${r.studentId}`,
      PdfService.fmt(r.ccAverage),
      PdfService.fmt(r.examAverage),
      PdfService.fmt(r.finalAverage),
      r.decision ? PdfService.DECISION_LABEL[r.decision] ?? r.decision : '—',
      r.mention ?? '—',
    ]);
    this.table(
      doc,
      [
        { label: 'N°', width: 0.06, align: 'right' },
        { label: 'Étudiant(e)', width: 0.34 },
        { label: 'CC', width: 0.1, align: 'right' },
        { label: 'Examen', width: 0.11, align: 'right' },
        { label: 'Moyenne', width: 0.12, align: 'right' },
        { label: 'Décision', width: 0.14 },
        { label: 'Mention', width: 0.13 },
      ],
      rows,
    );

    const s = data.summary;
    if (s) {
      doc.moveDown(0.8);
      doc.fontSize(10).font('Helvetica-Bold').text('Synthèse');
      doc.font('Helvetica').fontSize(10);
      doc.text(`Inscrits : ${s.total}    Admis : ${s.admis}    Rattrapage : ${s.rattrapage}    Ajournés : ${s.ajourne}    Non notés : ${s.ungraded}`);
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
    this.classBlock(doc, meta);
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
    this.classBlock(doc, meta);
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

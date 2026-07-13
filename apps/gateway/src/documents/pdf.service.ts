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
}

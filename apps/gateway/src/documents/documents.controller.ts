import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  InternalServerErrorException,
  Logger,
  NotFoundException,
  Param,
  Patch,
  Post,
  Query,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import { EventBus, RequestContextService } from '@eduscola/bus';
import {
  compareStudentNames,
  DOCUMENT_PDF_KINDS,
  DOCUMENT_TEMPLATE_KINDS,
  DocumentTemplateKind,
  EnrolledStudent,
  formatTemplatePlaceholder,
  isStoredStudentPhoto,
  studentDisplayName,
  StudentNameOrder,
} from '@eduscola/contracts';
import { AuthGuard } from '../auth/auth.guard';
import { FeatureGuard } from '../auth/feature.guard';
import { Feature } from '../auth/feature.decorator';
import { RolesGuard } from '../auth/roles.guard';
import { Roles } from '../auth/roles.decorator';
import { ScopeService } from '../scope/scope.service';
import { CoreClient } from '../core-client.service';
import { PdfService, logoDataUriFor } from './pdf.service';
import { TemplateRenderer } from './template-renderer.service';
import { GeneratedDocumentTemplateService } from './generated-document-template.service';

/**
 * Documents — document-type catalogue + student document requests (workflow in
 * the Documents plugin) and SERVER-SIDE PDF GENERATION: the controller gathers
 * data over the bus (students, transcripts, payments, attendance) and streams
 * a pdfkit-rendered document. Static routes (types, requests, pdf/:kind,
 * student/:id) are declared BEFORE dynamic :id routes.
 *
 * `documents` is an ENTERPRISE feature. The gate is per-handler rather than on
 * the controller because `pdf/:kind` does not belong to this module — see
 * PDF_KIND_FEATURE below for why it is checked against a different feature per
 * kind instead.
 */
/**
 * Which subscription feature owns the DATA each PDF kind renders.
 *
 * `GET /documents/pdf/:kind` deliberately carries no `@Feature('documents')`:
 * it is not the Documents module, it is a renderer for other modules' records —
 * gating it on the enterprise `documents` key would take payment receipts away
 * from a starter tenant that pays for `student-payments`, and transcripts away
 * from a professional one. It was, however, the one route where an enterprise
 * feature leaked: `teacher-payslip` renders payroll (`teacher-payments`) and any
 * authenticated caller on any tier could fetch one. So each kind is checked
 * against the feature whose plugin supplies its data, using the same
 * core.checkFeature call (and the same 403 message) FeatureGuard uses.
 *
 * A kind absent from this map is NOT tier-gated. That is the four
 * `deliberation-*` printables: deliberation is core platform on every tier (it
 * has no FEATURES_MAP key at all), so inventing one here would be a pricing
 * decision, not an enforcement fix.
 *
 * Only the TIER is checked, never the role: the role axis belongs to
 * FeatureGuard, and these routes are reached by Teachers, Managers and scoped
 * Students whose role grants deliberately do not list every key above.
 * Row-level authorisation is unchanged — ScopeService still runs per kind.
 */
/** Which layout produced a `pdf/:kind` response — surfaced as `X-Document-Source`. */
type TemplateOutcome = { source: 'builtin' | 'template' };

/**
 * Token classification for `GET /documents/template-fields/:kind` — kept next
 * to the token builders (`identityTokens` / `paymentTokens` / `payslipTokens`)
 * that actually produce these keys. When a builder gains a key, add it here or
 * the form will wrongly offer it as a "custom" text input.
 */
const COMMON_AUTO_TOKENS = ['printDate', 'schoolName', 'academicYear'];
const IDENTITY_AUTO_TOKENS = [
  'studentName', 'firstName', 'lastName', 'studentCode', 'dateOfBirth', 'placeOfBirth', 'nationality', 'cin', 'passport', 'programLabel',
];
const PAYMENT_AUTO_TOKENS = [...IDENTITY_AUTO_TOKENS, 'receiptNumber', 'invoiceNumber', 'paymentDate', 'remainingTuition', 'remainingRegistration', 'status'];
const KIND_AUTO_TOKENS: Record<string, string[]> = {
  'enrollment-certificate': IDENTITY_AUTO_TOKENS,
  'success-attestation': [...IDENTITY_AUTO_TOKENS, 'overallAverage'],
  transcript: [...IDENTITY_AUTO_TOKENS, 'overallAverage', 'totalCredits'],
  'attendance-report': [...IDENTITY_AUTO_TOKENS, 'sessionCount', 'presentCount', 'attendanceRate'],
  'grade-report': [...IDENTITY_AUTO_TOKENS, 'semesterAverage', 'overallAverage', 'semester'],
  'payment-certificate': PAYMENT_AUTO_TOKENS,
  'payment-receipt': PAYMENT_AUTO_TOKENS,
  invoice: PAYMENT_AUTO_TOKENS,
  'teacher-payslip': ['teacherName', 'invoiceNumber', 'periodStart', 'periodEnd', 'totalHours', 'ratePerHour', 'grossAmount', 'deductions', 'netAmount', 'paymentMethod', 'status', 'description'],
  'student-card': ['name', 'id', 'programName', 'className', 'cin', 'dateOfBirth', 'email'],
};
/** Tokens that come from a standard input of the charge form, by pdf kind. */
const PAYMENT_INPUT_TOKENS: Record<string, string> = {
  amount: 'amount',
  feeType: 'feeType',
  dueDate: 'dueDate',
  description: 'description',
  paymentMethod: 'paymentMethod',
  reference: 'reference',
};
const KIND_INPUT_TOKENS: Record<string, Record<string, string>> = {
  'payment-receipt': PAYMENT_INPUT_TOKENS,
  'payment-certificate': PAYMENT_INPUT_TOKENS,
  invoice: PAYMENT_INPUT_TOKENS,
};
const STUDENT_REQUEST_PDF_KINDS = new Set([
  'enrollment-certificate',
  'success-attestation',
  'transcript',
  'payment-certificate',
  'attendance-report',
  'student-card',
]);
const MAX_EDITED_REQUEST_PDF_BYTES = 3 * 1024 * 1024;

/** Sanitised copy of a charge's stored custom-token values (defensive: the column is free JSON). */
function customTokens(raw: unknown): Record<string, string> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (/^[A-Za-z][A-Za-z0-9_]{0,63}$/.test(k) && (typeof v === 'string' || typeof v === 'number')) out[k] = String(v).slice(0, 500);
  }
  return out;
}

function templateTokenExists(data: Record<string, unknown>, rawToken: string): boolean {
  const token = rawToken.trim();
  if (token === '.' || token.startsWith('@')) return true;
  const path = token.replace(/^(?:[#/^!]|(\.\.\/))+/, '').split('.').filter(Boolean);
  let values: unknown[] = [data];
  for (const part of path) {
    const next: unknown[] = [];
    for (const value of values) {
      const candidates = Array.isArray(value) ? value : [value];
      for (const candidate of candidates) {
        if (candidate && typeof candidate === 'object' && part in candidate) {
          next.push((candidate as Record<string, unknown>)[part]);
        }
      }
    }
    if (!next.length) {
      const hasNestedKey = (value: unknown): boolean => {
        if (Array.isArray(value)) return value.some(hasNestedKey);
        if (!value || typeof value !== 'object') return false;
        const record = value as Record<string, unknown>;
        return part in record || Object.values(record).some(hasNestedKey);
      };
      return hasNestedKey(data);
    }
    values = next;
  }
  return path.length > 0;
}

const PDF_KIND_FEATURE: Record<string, string> = {
  'enrollment-certificate': 'students',
  'student-card': 'students',
  'success-attestation': 'transcripts',
  transcript: 'transcripts',
  'payment-receipt': 'student-payments',
  'payment-certificate': 'student-payments',
  'payment-sheet': 'cash',
  invoice: 'student-payments',
  'student-invoice': 'student-payments',
  'teacher-payslip': 'teacher-payments',
  'attendance-report': 'attendance',
  'grade-report': 'grades',
  'class-grade-sheet': 'grades',
  'exam-convocation': 'exams',
  'module-sheet': 'modules',
  'course-sheet': 'courses',
};

/**
 * French labels for the payment enums, used ONLY when filling a school's own
 * uploaded template. The stored values are English slugs (`bank_transfer`,
 * `tuition`) and these documents are French — a receipt reading "Mode de
 * règlement : bank_transfer" is a defect. An unmapped value falls through to
 * the raw slug rather than being blanked: showing the truth beats hiding it.
 */
const PAYMENT_METHOD_LABELS: Record<string, string> = {
  cash: 'Espèces',
  cheque: 'Chèque',
  bank_transfer: 'Virement bancaire',
  versement: 'Versement',
  western_union: 'Western Union',
  mobile_money: 'Paiement mobile',
  card: 'Carte bancaire',
};

const FEE_TYPE_LABELS: Record<string, string> = {
  tuition: 'scolarité',
  registration: 'inscription',
  examination: 'examen',
  transport: 'transport',
  lab: 'laboratoire',
  library: 'bibliothèque',
  other: 'divers',
};

@Controller('documents')
@UseGuards(AuthGuard, FeatureGuard)
export class DocumentsController {
  private readonly logger = new Logger(DocumentsController.name);

  constructor(
    private readonly bus: EventBus,
    private readonly context: RequestContextService,
    private readonly scope: ScopeService,
    private readonly core: CoreClient,
    private readonly pdf: PdfService,
    private readonly renderer: TemplateRenderer,
    private readonly generatedTemplates: GeneratedDocumentTemplateService,
  ) {}

  private async call(targetPlugin: string, operation: string, payload: Record<string, unknown>) {
    const ctx = this.context.get();
    const res = await this.bus.request({
      targetPlugin,
      operation,
      version: 1,
      tenantId: ctx.tenantId,
      source: 'gateway',
      correlationId: ctx.correlationId,
      payload,
    });
    if (!res.ok) this.fail(res.error?.message ?? `${operation} failed`);
    return res.payload as any;
  }

  private fail(msg: string): never {
    if (msg.includes('not found')) throw new NotFoundException(msg);
    if (msg.includes('already')) throw new BadRequestException(msg);
    if (msg.includes('failed') && !msg.includes('required') && !msg.includes('invalid')) throw new InternalServerErrorException(msg);
    throw new BadRequestException(msg);
  }

  /**
   * If an active, template-bearing document type is linked to this pdf_kind,
   * render THAT instead of the hardcoded PdfService layout. `data` must
   * already be the fully assembled, already-authorized value dict for this
   * request (built the same way the hardcoded renderer's arguments are) —
   * this never fetches its own data, so it inherits whatever scope checks
   * already ran above it in the switch. Returns null ONLY when the kind has no
   * template configured (the ordinary state for most tenants) — every call
   * site then falls back to its existing PdfService call, exactly as if this
   * method didn't exist.
   *
   * A template that EXISTS and fails to render is a hard 400, never a silent
   * fallback (feedback #408): the school explicitly attached/selected that
   * file, and quietly substituting the generic built-in layout produced
   * non-conforming official documents with nothing but a server-side warning
   * to say so. The error names the file and the reason so the admin can fix
   * the template (or detach it to deliberately return to the built-in layout).
   *
   * A template carrying a placeholder this kind has no mapping for still only
   * WARNS (it renders empty — a data-mapping gap, not a broken file), and a
   * key that IS mapped but resolves to an empty string does not even warn: a
   * cash payment has no bank reference, and reporting that as a defect on
   * every receipt would bury the real mapping bugs in noise.
   */
  private async tryTemplateOverride(
    pdfKind: string,
    data: Record<string, unknown>,
    logoDataUri: string | null | undefined,
    outcome?: TemplateOutcome,
  ): Promise<Buffer | null> {
    const generatedKind = DOCUMENT_TEMPLATE_KINDS.find((kind) => kind === pdfKind);
    if (generatedKind) {
      const generated = await this.generatedTemplates.render(generatedKind, data, logoDataUri);
      if (generated) {
        if (outcome) outcome.source = 'template';
        return generated.buffer;
      }
    }

    let type: any = null;
    try {
      ({ type } = await this.call('documents', 'getTypeByPdfKind', { pdfKind }));
    } catch (err) {
      this.logger.warn(`template lookup failed for pdf kind "${pdfKind}": ${(err as Error).message}`);
      return null;
    }
    if (!type || (!type.fileType && !type.editorTemplate)) return null;

    const unmapped = ((type.placeholders ?? []) as string[]).filter((p) => !templateTokenExists(data, p));
    if (unmapped.length) {
      this.logger.warn(
        `template "${type.templateFilename}" (type ${type.id}, kind "${pdfKind}") uses placeholders this document has no mapping for: ` +
          `${unmapped.join(', ')} — they render empty. Either map them in renderPdf or remove them from the template.`,
      );
    }
    try {
      const rendered = type.editorTemplate
        ? await this.renderer.renderEditorTemplate(type.editorTemplate, data, logoDataUri)
        : type.fileType === 'docx'
          ? await this.renderer.renderDocxTemplate(Buffer.from(type.templateDataBase64, 'base64'), data, logoDataUri)
          : await this.renderer.renderPdfFormTemplate(Buffer.from(type.templateDataBase64, 'base64'), data, logoDataUri);
      if (outcome) outcome.source = 'template';
      return rendered;
    } catch (err) {
      this.logger.warn(
        `template "${type.templateFilename ?? type.name}" (type ${type.id}, kind "${pdfKind}") failed to render: ${(err as Error).message}`,
      );
      // NO silent fallback (feedback #408): the admin attached this template, so
      // handing out the generic built-in layout instead would misrepresent an
      // official document. Fail loudly with an actionable message.
      throw new BadRequestException(
        `Le modèle sélectionné (« ${type.templateFilename ?? type.name ?? `type ${type.id}`} ») n'a pas pu être généré : ` +
          `${(err as Error).message}. Vérifiez que le modèle est valide et que ses espaces réservés {token} existent pour ce document, ` +
          `ou retirez le modèle de ce type de document pour revenir à la mise en page intégrée.`,
      );
    }
  }

  /**
   * The identity block the three attestations share (inscription, présence,
   * paiement) — name, civil status, "Niveau + Filière + Spécialité", academic
   * year. Every cross-plugin lookup is best-effort: a missing class or program
   * leaves that part of the label out rather than failing a document the
   * caller is entitled to. Takes the FULL student record (students.get), not
   * the narrow `list` row, because CIN and date of birth only exist there.
   */
  private async identityTokens(student: any, header: { schoolName: string }): Promise<Record<string, string>> {
    const { class: cls } = student.class_id
      ? await this.call('classes', 'getById', { id: String(student.class_id) }).catch(() => ({ class: null }))
      : { class: null };
    const { program } = student.program_id
      ? await this.call('programs', 'getById', { id: String(student.program_id) }).catch(() => ({ program: null }))
      : { program: null };
    const programLabel = [(program as any)?.name, (cls as any)?.name, student.specialization].filter(Boolean).join(' — ');
    // The academic-year feature was removed in 1d64d7a and restored in Phase 36
    // (scheduling.getYear is back), so this can now resolve the student's real
    // year instead of leaving the token empty. Best-effort like every other
    // cross-plugin lookup here: a student with no year, or a year that no
    // longer exists, leaves the token blank rather than failing the document
    // — and it is never derived from today's date, which would print a
    // fabricated year on a legal attestation.
    const { year } = student.academic_year_id
      ? await this.call('scheduling', 'getYear', { id: String(student.academic_year_id) }).catch(() => ({ year: null }))
      : { year: null };
    return {
      studentName: student.name ?? '',
      firstName: student.first_name ?? '',
      lastName: student.last_name ?? '',
      // students__student has no separate matricule column — the row id IS the
      // student code everywhere else in the app, so the receipt quotes the same one.
      studentCode: String(student.id ?? ''),
      dateOfBirth: student.date_of_birth ?? '',
      placeOfBirth: student.place_of_birth ?? '',
      nationality: student.nationality ?? '',
      cin: student.cin ?? '',
      programLabel,
      academicYear: (year as any)?.name ?? '',
      // The date the document is issued — the templates' "Tunis le, ……" line,
      // which their own placeholder text calls Date_Impression.
      printDate: new Date().toISOString().slice(0, 10),
      schoolName: header.schoolName,
    };
  }

  /**
   * Template data must stay compatible with both flat placeholders and nested
   * student access (`{student.name}`, `{student.firstName}`, …). The school
   * template engine and the legacy built-in layout read different shapes, so we
   * mirror the same identity values into both places instead of letting one side
   * silently come out blank. This is the root cause behind the transcript/grade-report
   * documents rendering empty even though the underlying record exists.
   */
  private mergeStudentTemplateIdentity<T extends Record<string, unknown>>(
    data: T,
    student: any,
    identity: Record<string, string>,
    extra: Record<string, unknown> = {},
  ): Record<string, unknown> {
    const studentId = String(student?.id ?? identity.studentCode ?? data.studentId ?? data.student_id ?? '');
    const name = data.studentName ?? student?.name ?? identity.studentName ?? '';
    const firstName = data.firstName ?? student?.first_name ?? identity.firstName ?? '';
    const lastName = data.lastName ?? student?.last_name ?? identity.lastName ?? '';
    const email = data.email ?? student?.email ?? (typeof (data.student as any)?.email === 'string' ? (data.student as any).email : undefined) ?? '';
    const fullName = String(data.fullName ?? student?.fullName ?? (name || [firstName, lastName].filter(Boolean).join(' ').trim()) ?? '').trim();
    const studentCode = String(data.studentCode ?? data.student_code ?? studentId ?? '');
    const dateOfBirth = String(data.dateOfBirth ?? data.date_of_birth ?? student?.date_of_birth ?? identity.dateOfBirth ?? '').trim();
    const placeOfBirth = String(data.placeOfBirth ?? data.place_of_birth ?? student?.place_of_birth ?? identity.placeOfBirth ?? '').trim();
    const nationality = String(data.nationality ?? student?.nationality ?? identity.nationality ?? '').trim();
    const cin = String(data.cin ?? student?.cin ?? identity.cin ?? '').trim();
    const passport = String(data.passport ?? student?.passport ?? '').trim();
    const programLabel = String(data.programLabel ?? data.program_label ?? identity.programLabel ?? '').trim();
    const academicYear = String(data.academicYear ?? data.academic_year ?? identity.academicYear ?? '').trim();
    const studentRec = {
      ...((typeof (data as any).student === 'object' && (data as any).student && !Array.isArray((data as any).student)) ? (data as any).student : {}),
      id: studentId,
      name,
      fullName,
      full_name: fullName,
      email,
      firstName,
      first_name: firstName,
      lastName,
      last_name: lastName,
      studentCode,
      student_code: studentCode,
      studentName: name,
      student_name: name,
      dateOfBirth,
      date_of_birth: dateOfBirth,
      placeOfBirth,
      place_of_birth: placeOfBirth,
      nationality,
      cin,
      passport,
      programLabel,
      program_label: programLabel,
      academicYear,
      academic_year: academicYear,
    };
    return {
      ...data,
      ...identity,
      ...extra,
      student: studentRec,
      studentId,
      student_id: studentId,
      studentCode: studentRec.studentCode,
      student_code: studentRec.studentCode,
      studentName: name,
      student_name: name,
      fullName,
      full_name: fullName,
      firstName,
      first_name: firstName,
      lastName,
      last_name: lastName,
      name,
      email,
      dateOfBirth: studentRec.dateOfBirth,
      date_of_birth: studentRec.dateOfBirth,
      placeOfBirth: studentRec.placeOfBirth,
      place_of_birth: studentRec.placeOfBirth,
      nationality: studentRec.nationality,
      cin: studentRec.cin,
      passport: studentRec.passport,
      programLabel: studentRec.programLabel,
      program_label: studentRec.programLabel,
      academicYear: studentRec.academicYear,
      academic_year: studentRec.academicYear,
    };
  }

  /**
   * The token dict for a document about ONE payment — shared by `payment-receipt`
   * (proof a fee was settled) and `invoice` (the bill for it). Both render the
   * same underlying record, so they must fill identically; two copies of this
   * drifted apart is exactly how one kind ends up honouring a school's template
   * while the other quietly does not.
   */
  private async paymentTokens(payment: any, header: { schoolName: string }): Promise<Record<string, string>> {
    const studentRef = String(payment.studentId ?? payment.student_id);
    const payer = await this.call('students', 'get', { id: studentRef })
      .then((r: any) => r.student)
      .catch(() => null);
    // "Reste à payer" per fee type, using the SAME rule payments.getSummary uses
    // for totalDue (everything not paid and not cancelled) so the two figures can
    // never disagree. Best-effort: an unreachable payments plugin leaves the
    // lines blank rather than printing a wrong balance.
    const { payments: siblings } = await this.call('payments', 'getByStudent', { studentId: studentRef }).catch(() => ({
      payments: [],
    }));
    const outstanding = (feeType: string) =>
      ((siblings as any[]) ?? [])
        .filter((p) => p.feeType === feeType && p.status !== 'paid' && p.status !== 'cancelled')
        .reduce((sum, p) => sum + Number(p.amount ?? 0), 0)
        .toFixed(2);
    return {
      // The school's own extra tokens FIRST (lowest precedence): a custom
      // {cashierName} fills its slot, but can never shadow a platform field.
      ...customTokens(payment.templateFields),
      ...(payer
        ? await this.identityTokens(payer, header)
        : { schoolName: header.schoolName, printDate: new Date().toISOString().slice(0, 10) }),
      // The payment's own resolved name wins over the student record's: it is
      // what the payments module shows next to this row.
      studentName: payment.studentName ?? payer?.name ?? '',
      amount: Number(payment.amount).toFixed(2),
      // The number staff quote is the invoice number the app assigns
      // (INV-YYYY-######); the row id is only a fallback for legacy rows
      // imported before invoice numbering existed.
      receiptNumber: String(payment.invoiceNumber ?? payment.id),
      invoiceNumber: String(payment.invoiceNumber ?? payment.id),
      paymentDate: payment.paymentDate ?? '',
      paymentMethod: PAYMENT_METHOD_LABELS[payment.paymentMethod] ?? payment.paymentMethod ?? '',
      reference: payment.reference ?? '',
      feeType: FEE_TYPE_LABELS[payment.feeType] ?? payment.feeType ?? '',
      remainingTuition: outstanding('tuition'),
      remainingRegistration: outstanding('registration'),
      dueDate: payment.dueDate ?? '',
      status: payment.status ?? '',
      description: payment.description ?? '',
      schoolName: header.schoolName,
    };
  }

  /**
   * The token dict for a teacher payslip — mirrors `PdfService.teacherPaymentInvoice`'s
   * fields (gross/deductions/net) so a school's own payslip template fills exactly what
   * the built-in layout would print. `netAmount` is derived the same way the PDF service
   * derives it (never stored, so the two can't drift apart).
   */
  private payslipTokens(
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
    header: { schoolName: string },
  ): Record<string, string> {
    const gross = Number(payment.amount ?? 0);
    const deductions = Number(payment.deductions ?? 0);
    return {
      teacherName: teacherName ?? '',
      invoiceNumber: String(payment.invoiceNumber ?? payment.id),
      periodStart: payment.periodStart ?? '',
      periodEnd: payment.periodEnd ?? '',
      totalHours: Number(payment.totalHours ?? 0).toFixed(2),
      ratePerHour: payment.ratePerHour != null ? Number(payment.ratePerHour).toFixed(2) : '',
      grossAmount: gross.toFixed(2),
      deductions: deductions.toFixed(2),
      netAmount: Number(payment.netAmount ?? gross - deductions).toFixed(2),
      paymentMethod: PAYMENT_METHOD_LABELS[payment.paymentMethod ?? ''] ?? payment.paymentMethod ?? '',
      status: payment.status ?? '',
      description: payment.description ?? '',
      schoolName: header.schoolName,
      printDate: new Date().toISOString().slice(0, 10),
    };
  }

  /** Full student record (CIN / date of birth / place of birth), or the narrow list row if `get` is unavailable. */
  private async fullStudent(id: string, fallback: () => Promise<any>): Promise<any> {
    const { student } = await this.call('students', 'get', { id }).catch(() => ({ student: null }));
    return student ?? (await fallback());
  }

  // -------------------------------------------------- template fields ------
  /**
   * What the selected template of a pdf kind needs, token by token — so a form
   * can GENERATE its fields from the school's own document instead of
   * hard-coding them. Each `{placeholder}` extracted at upload is classified:
   *  - `auto`   — the platform fills it (student name, receipt number, print
   *               date, balances…); nothing to type.
   *  - `input`  — it comes from a standard input the form already has
   *               (amount, fee type, method, reference…), named in `input`.
   *  - `custom` — the platform has NO data for it ({cashierName}); the form
   *               renders a text input and the value travels in
   *               `templateFields` on the charge. Only a plain identifier
   *               can be custom (that is all `TemplateFieldsSchema` stores):
   *               a dotted path (`{student.cin}`) reads platform data, so it
   *               is `auto`. Loop markers never reach this list (extraction
   *               drops them) — a `{#items}` is structure, not a field.
   *  - `unmapped` — a free-text name (`{Nom et Prénom}`, `{CIN/Pass}`) the
   *               platform has no data for and that cannot be stored as a
   *               custom value: it renders empty. Listed so the form can say
   *               so; it must never be offered as a text input (the charge
   *               would 400 on the key).
   * Answers `template: null` when the kind has no template (built-in layout).
   */
  @Feature('documents')
  @Get('template-fields/:kind')
  async templateFields(@Param('kind') kind: string) {
    const { type } = await this.call('documents', 'getTypeByPdfKind', { pdfKind: kind }).catch(() => ({ type: null }));
    if (!type) return { template: null, fields: [] };
    const auto = new Set<string>([...COMMON_AUTO_TOKENS, ...(KIND_AUTO_TOKENS[kind] ?? [])]);
    const inputs = KIND_INPUT_TOKENS[kind] ?? {};
    const fields = ((type.placeholders as string[]) ?? [])
      // Rows stored before loop markers were filtered out at extraction.
      .filter((token) => !/^[#^/]/.test(token))
      .map((token) => {
        if (inputs[token]) return { token, source: 'input' as const, input: inputs[token] };
        if (auto.has(token)) return { token, source: 'auto' as const };
        if (/^[A-Za-z][A-Za-z0-9_]{0,63}$/.test(token)) return { token, source: 'custom' as const };
        if (/^[A-Za-z_]\w*(?:\.[A-Za-z_]\w*)+$/.test(token)) return { token, source: 'auto' as const };
        return { token, source: 'unmapped' as const };
      });
    return { template: { id: String(type.id), name: type.name, filename: type.templateFilename ?? null }, fields };
  }

  @Feature('documents')
  @Get('editor-placeholders/:kind')
  editorPlaceholders(@Param('kind') kind: string) {
    if (!(DOCUMENT_PDF_KINDS as readonly string[]).includes(kind)) {
      throw new BadRequestException('unsupported document PDF kind');
    }
    const tokens = new Set([
      ...(kind === 'student-card' ? [] : COMMON_AUTO_TOKENS),
      ...(KIND_AUTO_TOKENS[kind] ?? []),
      ...Object.keys(KIND_INPUT_TOKENS[kind] ?? {}),
    ]);
    return { placeholders: [...tokens].map(formatTemplatePlaceholder) };
  }

  // ------------------------------------------------------------ types ------
  @Feature('documents')
  @Get('types')
  listTypes() {
    return this.call('documents', 'listTypes', {}); // { types }
  }

  @UseGuards(RolesGuard)
  @Roles('Admin', 'Manager')
  @Feature('documents')
  @Get('generated-templates')
  async listGeneratedTemplates() {
    const [{ templates: stored }, { types }] = await Promise.all([
      this.call('documents', 'listGeneratedTemplates', {}),
      this.call('documents', 'listTypes', {}),
    ]);
    const templatesByKind = new Map((stored ?? []).map((template: any) => [template.kind, template]));
    const legacyTypes = (types ?? []).filter((type: any) =>
      type.pdfKind &&
      type.isActive &&
      (type.editorTemplate || (type.fileType && (type.placeholders?.length || type.isDefaultForFinance))),
    );
    return {
      templates: DOCUMENT_TEMPLATE_KINDS.map((kind) => ({
        kind,
        template: templatesByKind.get(kind) ?? null,
        legacyType:
          legacyTypes.find((type: any) => type.pdfKind === kind && type.isDefaultForFinance) ??
          legacyTypes.find((type: any) => type.pdfKind === kind) ??
          null,
      })),
    };
  }

  private documentTemplateKind(value: string): DocumentTemplateKind {
    const kind = DOCUMENT_TEMPLATE_KINDS.find((candidate) => candidate === value);
    if (!kind) throw new BadRequestException(`unknown generated document kind: ${value}`);
    return kind;
  }

  /** Upload the tenant-wide template for one generated PDF kind. */
  @UseGuards(RolesGuard)
  @Roles('Admin')
  @Feature('documents')
  @Post('generated-templates/:kind')
  async uploadGeneratedTemplate(@Param('kind') rawKind: string, @Body() body: Record<string, unknown>) {
    const kind = this.documentTemplateKind(rawKind);
    const originalName = String(body?.originalName ?? '').trim();
    const data = String(body?.dataBase64 ?? '').replace(/\s+/g, '');
    if (!originalName || !data) throw new BadRequestException('originalName and dataBase64 are required');
    const buf = Buffer.from(data, 'base64');
    if (!buf.length) throw new BadRequestException('data does not contain any file bytes');
    if (buf.length > this.MAX_TEMPLATE_BYTES) throw new BadRequestException('file is larger than 5MB');
    const ext = originalName.toLowerCase().split('.').pop();
    if (ext !== 'docx' && ext !== 'pdf') throw new BadRequestException('template must be a .docx or .pdf file');
    let placeholders: string[];
    try {
      placeholders = await this.renderer.extractPlaceholders(buf, ext);
    } catch (error) {
      throw new BadRequestException(`could not inspect template: ${(error as Error).message}`);
    }
    if (!placeholders.length) {
      throw new BadRequestException('template must contain at least one {placeholder} or named PDF form field');
    }
    return this.call('documents', 'uploadGeneratedTemplate', {
      kind,
      originalName,
      ...(typeof body?.mimeType === 'string' && body.mimeType.trim() ? { mimeType: body.mimeType.trim() } : {}),
      data,
      placeholders,
    });
  }

  @UseGuards(RolesGuard)
  @Roles('Admin', 'Manager')
  @Feature('documents')
  @Get('generated-templates/:kind/file')
  async downloadGeneratedTemplate(@Param('kind') rawKind: string, @Res() res: any) {
    const kind = this.documentTemplateKind(rawKind);
    const { template } = await this.call('documents', 'getGeneratedTemplate', { kind });
    if (!template) throw new NotFoundException('generated document template not found');
    res.setHeader('Content-Type', template.mimeType ?? 'application/octet-stream');
    res.setHeader('Content-Disposition', `attachment; filename="${String(template.filename).replace(/[^\w.\- ]/g, '')}"`);
    res.end(Buffer.from(template.dataBase64, 'base64'));
  }

  @UseGuards(RolesGuard)
  @Roles('Admin')
  @Feature('documents')
  @Delete('generated-templates/:kind')
  deleteGeneratedTemplate(@Param('kind') rawKind: string) {
    return this.call('documents', 'deleteGeneratedTemplate', { kind: this.documentTemplateKind(rawKind) });
  }

  @UseGuards(RolesGuard)
  @Roles('Admin')
  @Feature('documents')
  @Post('types')
  createType(@Body() body: Record<string, unknown>) {
    return this.call('documents', 'createType', body);
  }

  @UseGuards(RolesGuard)
  @Roles('Admin')
  @Feature('documents')
  @Patch('types/:id')
  updateType(@Param('id') id: string, @Body() body: Record<string, unknown>) {
    return this.call('documents', 'updateType', { ...body, id });
  }

  @UseGuards(RolesGuard)
  @Roles('Admin')
  @Feature('documents')
  @Delete('types/:id')
  deleteType(@Param('id') id: string) {
    return this.call('documents', 'deleteType', { id });
  }

  /** Which template wins when several types share a finance pdf_kind (Finances page picker). */
  @UseGuards(RolesGuard)
  @Roles('Admin')
  @Feature('documents')
  @Patch('types/:id/finance-default')
  setFinanceDefault(@Param('id') id: string, @Body() body: { value?: boolean }) {
    return this.call('documents', 'setDefaultForFinance', { id, value: !!body.value });
  }

  // A type's OWN uploaded template file (e.g. the school's own "attestation"
  // letterhead) — store-and-attach only, same 5MB cap as student document
  // uploads. Mirrored in the plugin.
  private readonly MAX_TEMPLATE_BYTES = 5 * 1024 * 1024;

  /** Body is { originalName, mimeType?, dataBase64 } — raw bytes travel base64. */
  @UseGuards(RolesGuard)
  @Roles('Admin')
  @Feature('documents')
  @Post('types/:id/template')
  async uploadTypeTemplate(@Param('id') id: string, @Body() body: Record<string, unknown>) {
    const originalName = String(body?.originalName ?? '').trim();
    const data = String(body?.dataBase64 ?? '').replace(/\s+/g, '');
    if (!originalName || !data) throw new BadRequestException('originalName and dataBase64 are required');
    const buf = Buffer.from(data, 'base64');
    if (!buf.length) throw new BadRequestException('data does not contain any file bytes');
    if (buf.length > this.MAX_TEMPLATE_BYTES) throw new BadRequestException('file is larger than 5MB');
    // The plugin only stores bytes — parsing the file to find its {token}s
    // (docx) or AcroForm field names (pdf) needs docxtemplater/pdf-lib, which
    // live gateway-side. A file that is not .docx/.pdf, or a .pdf without
    // form fields, just gets an empty list — honest, not an error; it is
    // still stored for reference. A .docx whose merge fields are MALFORMED
    // (an unclosed `{`, a `{#loop}` never closed) is refused here, with the
    // reason: accepting it used to mean every later render of that kind
    // failed with a 400 the admin only discovered when staff printed.
    const ext = originalName.toLowerCase().split('.').pop();
    const fileType = ext === 'docx' || ext === 'pdf' ? ext : null;
    let placeholders: string[] = [];
    if (fileType) {
      try {
        placeholders = await this.renderer.extractPlaceholders(buf, fileType);
      } catch (error) {
        throw new BadRequestException(`could not inspect template: ${(error as Error).message}`);
      }
    }
    return this.call('documents', 'uploadTypeTemplate', {
      id,
      originalName,
      ...(typeof body?.mimeType === 'string' && body.mimeType.trim() ? { mimeType: body.mimeType.trim() } : {}),
      data,
      placeholders,
    }); // { type }
  }

  /** Download a type's template file — open to any authenticated caller,
   *  matching GET /documents/types (unrestricted reads, Admin-only writes). */
  @Feature('documents')
  @Get('types/:id/template')
  async downloadTypeTemplate(@Param('id') id: string, @Res() res: any) {
    const { template } = await this.call('documents', 'getTypeTemplateFile', { id });
    res.setHeader('Content-Type', template.mimeType ?? 'application/octet-stream');
    res.setHeader('Content-Disposition', `attachment; filename="${String(template.filename ?? 'template').replace(/[^\w.\- ]/g, '')}"`);
    res.end(Buffer.from(template.dataBase64, 'base64'));
  }

  @UseGuards(RolesGuard)
  @Roles('Admin')
  @Feature('documents')
  @Delete('types/:id/template')
  deleteTypeTemplate(@Param('id') id: string) {
    return this.call('documents', 'deleteTypeTemplate', { id }); // { type }
  }

  /**
   * Render the template with SAMPLE data (each known placeholder/field filled
   * with its own bracketed name, e.g. `{studentName}` → `[studentName]`) —
   * lets an Admin verify extraction + rendering right after uploading,
   * without touching any real student record.
   */
  @UseGuards(RolesGuard)
  @Roles('Admin')
  @Feature('documents')
  @Post('types/:id/preview')
  async previewTypeTemplate(@Param('id') id: string, @Res() res: any) {
    const { types } = await this.call('documents', 'listTypes', {});
    const t = ((types ?? []) as any[]).find((x) => String(x.id) === String(id));
    if (!t) throw new NotFoundException('document type not found');
    if (!t.fileType) throw new BadRequestException('this type has no template file attached');
    const { template } = await this.call('documents', 'getTypeTemplateFile', { id });
    const buf = Buffer.from(template.dataBase64, 'base64');
    const sample: Record<string, string> = {};
    for (const ph of (t.placeholders ?? []) as string[]) sample[ph] = `[${ph}]`;
    let pdf: Buffer;
    try {
      pdf = t.fileType === 'docx' ? await this.renderer.renderDocxTemplate(buf, sample) : await this.renderer.renderPdfFormTemplate(buf, sample);
    } catch (err) {
      throw new BadRequestException(`preview render failed: ${(err as Error).message}`);
    }
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename="preview-${id}.pdf"`);
    res.end(pdf);
  }

  // --------------------------------------------------------- requests ------
  @Feature('documents')
  @Get('requests')
  async listRequests(@Query('status') status?: string, @Query('studentId') studentId?: string) {
    const scope = await this.scope.resolve();
    if (studentId) this.scope.assertStudent(scope, studentId);
    const res = await this.call('documents', 'listRequests', { ...(status ? { status } : {}), ...(studentId ? { studentId } : {}) });
    // A scoped caller sees only their own / their children's / their roster's
    // requests — these carry PII (certificates, attestations), so filter hard.
    return { requests: this.scope.filterByStudent(scope, (res?.requests ?? []) as any[], 'studentId') };
  }

  @Feature('documents')
  @Post('requests')
  async request(@Body() body: Record<string, unknown>) {
    const ctx = this.context.get();
    if (ctx.role !== 'Admin' && ctx.role !== 'Manager') {
      // A student may request a document for THEMSELVES (self-service); anyone
      // else's studentId requires staff reach.
      this.scope.assertStudent(await this.scope.resolve(), (body as { studentId?: unknown })?.studentId);
    }
    return this.call('documents', 'request', body);
  }

  /**
   * Create (or reuse) a student document request for a type, mark it ready, and
   * optionally send it to the student as an internal message with a document
   * attachment. Admin/Manager action: generate from template and deliver.
   */
  @UseGuards(RolesGuard)
  @Roles('Admin', 'Manager')
  @Feature('documents')
  @Post('requests/send')
  async generateAndSend(@Body() body: Record<string, unknown>, @Req() req: any) {
    const studentId = String(body?.studentId ?? '').trim();
    const typeId = String(body?.typeId ?? '').trim();
    if (!studentId || !typeId) throw new BadRequestException('studentId and typeId are required');
    const sendMessage = body?.sendMessage !== false;
    const notes = typeof body?.notes === 'string' && body.notes.trim() ? body.notes.trim() : undefined;

    const { types } = await this.call('documents', 'listTypes', {});
    const type = ((types ?? []) as any[]).find((t) => String(t.id) === String(typeId));
    if (!type) throw new NotFoundException('document type not found');
    if (!type.pdfKind || !STUDENT_REQUEST_PDF_KINDS.has(String(type.pdfKind))) {
      throw new BadRequestException('this document type cannot be generated as a student PDF');
    }

    const { requests } = await this.call('documents', 'getByStudent', { studentId });
    let request = ((requests ?? []) as any[]).find((r) => String(r.typeId) === String(typeId) && !r.archivedAt);
    if (!request) {
      ({ request } = await this.call('documents', 'request', { studentId, typeId, ...(notes ? { notes } : {}) }));
    } else if (notes && notes !== request.notes) {
      // notes are immutable after create in current workflow; ignore
    }
    if (request.status === 'requested') {
      ({ request } = await this.call('documents', 'updateStatus', { id: String(request.id), status: 'ready' }));
    } else if (request.status === 'rejected') {
      throw new BadRequestException('document request was rejected; create or restore a request before sending');
    }

    let message: any = null;
    if (sendMessage) {
      const recipientEmail = String(request.studentEmail ?? '').trim().toLowerCase();
      if (!recipientEmail) throw new BadRequestException('this student has no email address to send the document to');
      const subject = typeof body?.subject === 'string' && body.subject.trim() ? body.subject.trim() : String(type.name ?? 'Document');
      const text =
        typeof body?.message === 'string' && body.message.trim()
          ? body.message.trim()
          : `A document is available for you: ${type.name}.`;
      const senderEmail = String(req?.user?.email ?? '').trim().toLowerCase();
      if (!senderEmail) throw new BadRequestException('missing sender identity');
      ({ message } = await this.call('messages', 'send', {
        senderEmail,
        senderName: typeof body?.senderName === 'string' ? body.senderName : null,
        recipientEmail,
        recipientName: request.studentName ?? null,
        subject,
        body: text,
        attachments: [
          {
            kind: 'document-request',
            requestId: String(request.id),
            name: `${String(type.name ?? 'document').replace(/[^\w.\- ]+/g, '_') || 'document'}.pdf`,
            type: 'application/pdf',
          },
        ],
      }));
    }

    return { request, message };
  }

  @Feature('documents')
  @Get('requests/student/:studentId')
  async byStudent(@Param('studentId') studentId: string) {
    this.scope.assertStudent(await this.scope.resolve(), studentId);
    return this.call('documents', 'getByStudent', { studentId }); // { requests }
  }

  /** Download a generated PDF for the owning student once staff marks it ready. */
  @Feature('documents')
  @Get('requests/:id/download')
  async downloadRequestPdf(@Param('id') id: string, @Res() res: any) {
    const { request } = await this.call('documents', 'getRequestById', { id });
    if (!request) throw new NotFoundException('document request not found');
    this.scope.assertStudent(await this.scope.resolve(), request.studentId);
    if (request.archivedAt) throw new NotFoundException('document request not found');
    if (request.status !== 'ready' && request.status !== 'delivered') throw new BadRequestException('document request is not ready');
    if (request.editedDocumentFilename) {
      const edited = await this.call('documents', 'getEditedRequestPdf', { id });
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `attachment; filename="document-request-${id}.pdf"`);
      res.end(Buffer.from(edited.dataBase64, 'base64'));
      return;
    }
    if (!request.pdfKind || !STUDENT_REQUEST_PDF_KINDS.has(request.pdfKind)) {
      throw new BadRequestException('document type has no student-generatable PDF');
    }
    return this.renderPdf(
      request.pdfKind,
      String(request.studentId),
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      res,
    );
  }

  /** Staff can attach a corrected PDF before sending the request to the student. */
  @UseGuards(RolesGuard)
  @Roles('Admin', 'Manager')
  @Feature('documents')
  @Post('requests/:id/edited-pdf')
  async uploadEditedRequestPdf(@Param('id') id: string, @Body() body: Record<string, unknown>) {
    const filename = typeof body?.filename === 'string' ? body.filename.trim() : '';
    const data = typeof body?.dataBase64 === 'string' ? body.dataBase64.replace(/\s+/g, '') : '';
    if (!filename || !data) throw new BadRequestException('filename and dataBase64 are required');
    const buffer = Buffer.from(data, 'base64');
    if (!buffer.length || buffer.toString('base64') !== data || buffer.subarray(0, 5).toString('ascii') !== '%PDF-') {
      throw new BadRequestException('a valid PDF file is required');
    }
    if (buffer.length > MAX_EDITED_REQUEST_PDF_BYTES) {
      throw new BadRequestException('the edited PDF must be no larger than 3MB');
    }
    return this.call('documents', 'uploadEditedRequestPdf', {
      id,
      filename,
      data: buffer.toString('base64'),
    });
  }

  /** Download the current staff-edited version so it can be revised again. */
  @UseGuards(RolesGuard)
  @Roles('Admin', 'Manager')
  @Feature('documents')
  @Get('requests/:id/edited-pdf')
  async downloadEditedRequestPdf(@Param('id') id: string, @Res() res: any) {
    const { request } = await this.call('documents', 'getRequestById', { id });
    if (!request || request.archivedAt) throw new NotFoundException('document request not found');
    const edited = await this.call('documents', 'getEditedRequestPdf', { id });
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="${String(edited.filename).replace(/[^\w.\- ]/g, '')}"`,
    );
    res.end(Buffer.from(edited.dataBase64, 'base64'));
  }

  /** The archive — delivered/rejected requests an Admin moved out of the active ledger. */
  @UseGuards(RolesGuard)
  @Roles('Admin')
  @Feature('documents')
  @Get('requests/archive')
  listArchived() {
    return this.call('documents', 'listArchived', {});
  }

  @Feature('documents')
  @Get('requests/:id')
  async getRequest(@Param('id') id: string) {
    const res = await this.call('documents', 'getRequestById', { id });
    this.scope.assertStudent(await this.scope.resolve(), res?.request?.studentId);
    return res; // { request }
  }

  @UseGuards(RolesGuard)
  @Roles('Admin', 'Manager')
  @Feature('documents')
  @Patch('requests/:id/status')
  updateStatus(@Param('id') id: string, @Body() body: { status?: string }) {
    return this.call('documents', 'updateStatus', { id, status: body?.status });
  }

  // ------------------------------------------------------- request archive --
  /** Archive a delivered/rejected request (kept as the school's record, hidden from active lists). */
  @UseGuards(RolesGuard)
  @Roles('Admin')
  @Feature('documents')
  @Post('requests/:id/archive')
  archiveRequest(@Param('id') id: string) {
    return this.call('documents', 'archive', { id });
  }

  /** Restore an archived request to the active ledger. */
  @UseGuards(RolesGuard)
  @Roles('Admin')
  @Feature('documents')
  @Post('requests/:id/restore')
  restoreRequest(@Param('id') id: string) {
    return this.call('documents', 'restore', { id });
  }

  // ---------------------------------------------- student document storage ---
  /** 5MB cap — a scanned CIN or BAC certificate fits comfortably; a multi-MB
   *  base64 payload through the JSONB outbox does not. Mirrored in the plugin. */
  private readonly MAX_STUDENT_DOC_BYTES = 5 * 1024 * 1024;

  /** Metadata for every file a student uploaded (no bytes). */
  @Feature('documents')
  @Get('student/:studentId/files')
  async listStudentFiles(@Param('studentId') studentId: string) {
    this.scope.assertStudent(await this.scope.resolve(), studentId);
    return this.call('documents', 'listStudentDocuments', { studentId }); // { documents }
  }

  /** Upload a file (photo, CIN/passport scan, BAC certificate, ...). Body is
   *  { category, originalName, mimeType?, dataBase64 } — raw bytes travel
   *  base64 (the bus outbox is JSONB). */
  @Feature('documents')
  @Post('student/:studentId/files')
  async uploadStudentFile(@Param('studentId') studentId: string, @Body() body: Record<string, unknown>) {
    this.scope.assertStudent(await this.scope.resolve(), studentId);
    const category = String(body?.category ?? '').trim();
    const originalName = String(body?.originalName ?? '').trim();
    const data = String(body?.dataBase64 ?? '').replace(/\s+/g, '');
    if (!category || !originalName || !data) {
      throw new BadRequestException('category, originalName and dataBase64 are required');
    }
    if (!['photo', 'cin', 'bac_certificate', 'transcript', 'certificate', 'visa', 'other'].includes(category)) {
      throw new BadRequestException('invalid category');
    }
    const buf = Buffer.from(data, 'base64');
    if (!buf.length) throw new BadRequestException('data does not contain any file bytes');
    if (buf.length > this.MAX_STUDENT_DOC_BYTES) throw new BadRequestException('file is larger than 5MB');
    return this.call('documents', 'uploadStudentDocument', {
      studentId,
      category,
      originalName,
      ...(typeof body?.mimeType === 'string' && body.mimeType.trim() ? { mimeType: body.mimeType.trim() } : {}),
      data,
    }); // { document }
  }

  /** Download a file. Fetches the row first so the OWNER is authorise-checked
   *  (the file's bytes never cross a scope-unchecked path). */
  @Feature('documents')
  @Get('student/files/:id')
  async downloadStudentFile(@Param('id') id: string, @Res() res: any) {
    const { document } = await this.call('documents', 'getStudentDocumentFile', { id });
    this.scope.assertStudent(await this.scope.resolve(), document.studentId);
    res.setHeader('Content-Type', document.mimeType ?? 'application/octet-stream');
    res.setHeader('Content-Disposition', `attachment; filename="${document.originalName.replace(/[^\w.\- ]/g, '')}"`);
    res.end(Buffer.from(document.dataBase64, 'base64'));
  }

  /** Remove a stored file. Deleting a record is a staff action — mirror the
   *  document-request write gate (Admin/Manager). */
  @UseGuards(RolesGuard)
  @Roles('Admin')
  @Feature('documents')
  @Delete('student/files/:id')
  deleteStudentFile(@Param('id') id: string) {
    return this.call('documents', 'deleteStudentDocument', { id });
  }

  /** Class identification for a printable header (course/teacher resolved by the plugin). */
  private async classMeta(classId: string): Promise<{ className: string | null; courseName: string | null; teacherName: string | null }> {
    const { class: cls } = await this.call('classes', 'getById', { id: classId });
    if (!cls) throw new NotFoundException('class not found');
    return {
      className: cls.name ?? null,
      // A cohort carries no course or teacher and returns '' for them — render
      // an em dash rather than an empty label on an official document.
      courseName: cls.course_name || null,
      teacherName: cls.teacher_name || null,
    };
  }

  /**
   * Compute the deliberation for a class, for the printables.
   *
   * Uses `compute` (live) rather than the newest saved snapshot on purpose: the
   * jury prints these WHILE deliberating, and a stale snapshot would produce a
   * PV that disagrees with the screen the jury is looking at. `save`/`validatePV`
   * remain the way to freeze an official record.
   */
  private async deliberationFor(
    classId: string | undefined,
    pdfScope: Awaited<ReturnType<ScopeService['resolve']>>,
    pick: { studyYear?: string; semester?: string; session?: string } = {},
    nameOrder: StudentNameOrder = 'last',
  ) {
    if (!classId) throw new BadRequestException('classId is required');
    this.scope.assertClass(pdfScope, classId);
    const meta = await this.classMeta(classId);
    // What the PV is broken down by: ?studyYear=&semester= is one semester (the page's selector);
    // studyYear alone or a session alone covers the whole year.
    const studyYear = Number(pick.studyYear);
    const semester = Number(pick.semester);
    const year = Number.isInteger(studyYear) && studyYear > 0
      ? { studyYear, ...(Number.isInteger(semester) && semester > 0 ? { semester } : {}) }
      : {};
    // Sessions compute the annual result; only the engineering rules vary the selected marks.
    const session = { session: pick.session === 'rattrapage' ? 'rattrapage' : 'principale' };
    const { deliberation } = await this.call('deliberation', 'compute', { classId, ...year, ...session });
    // The school's name order (feedback #562): the PV, lauréats and résit lists read like Saisie des notes.
    const data = deliberation as any;
    const named = (r: any) => ({ name: r.studentName ?? null, first_name: r.firstName ?? null, last_name: r.lastName ?? null });
    data.results = ((data.results ?? []) as any[])
      .slice()
      .sort((a, b) => compareStudentNames(named(a), named(b), nameOrder))
      .map((r) => ({ ...r, studentName: studentDisplayName(named(r), nameOrder) }));
    return { data, meta };
  }

  // ---------------------------------------------------------- PDFs ---------
  /**
   * Render a document as PDF.
   *
   * Student-level kinds (?studentId=, authorised with assertStudent):
   *   enrollment-certificate, success-attestation, transcript (?transcriptId=),
   *   payment-receipt (?paymentId=), payment-certificate (?studentId=, refuses
   *   unless the student's balance is actually clear), attendance-report,
   *   grade-report (?semester=, computed live from the grades plugin),
   *   student-card (carte d'étudiant), exam-convocation (?examId=).
   *
   * Class-level kinds (?classId=, authorised with assertClass — these list
   * every student's marks, so they need class AUTHORITY, not membership):
   *   class-grade-sheet (fiche de notes par matière), deliberation-pv,
   *   deliberation-laureat, deliberation-rattrapage,
   *   deliberation-emargement (?examId=, defaults to the class's latest exam).
   *
   * Module-level kind (?moduleId=, curriculum data — no student PII, any
   * authenticated caller): module-sheet (fiche matière).
   */
  @Get('pdf/:kind')
  async renderPdf(
    @Param('kind') kind: string,
    @Query('studentId') studentId: string | undefined,
    @Query('paymentId') paymentId: string | undefined,
    @Query('invoiceId') invoiceId: string | undefined,
    @Query('transcriptId') transcriptId: string | undefined,
    @Query('classId') classId: string | undefined,
    @Query('examId') examId: string | undefined,
    @Query('semester') semester: string | undefined,
    @Query('moduleId') moduleId: string | undefined,
    @Query('courseId') courseId: string | undefined,
    @Query('academicYearId') academicYearId: string | undefined,
    @Query('studyYear') studyYear: string | undefined,
    @Query('session') session: string | undefined,
    @Res() res: any,
  ) {
    const ctx = this.context.get();
    // Tier gate FIRST — before any data is fetched — so a tenant without the
    // owning module never sees its records (see PDF_KIND_FEATURE).
    const kindFeature = PDF_KIND_FEATURE[kind];
    if (kindFeature && !(await this.core.checkFeature(ctx.tenantId, kindFeature))) {
      throw new ForbiddenException('Upgrade your subscription to access this feature');
    }
    const tenant = await this.core.getTenantBranding(ctx.tenantId).catch(() => null);
    const header = { schoolName: (tenant as any)?.name ?? ctx.tenantId, logoDataUri: logoDataUriFor(tenant) };

    // EVERY pdf kind renders one student's record (certificate, transcript,
    // receipt, attendance). Authorise BEFORE rendering: this endpoint used to
    // accept any studentId from any authenticated caller.
    const pdfScope = await this.scope.resolve();
    if (studentId) this.scope.assertStudent(pdfScope, studentId);

    const findStudent = async (): Promise<{
      id: string;
      name: string;
      first_name?: string | null;
      last_name?: string | null;
      email?: string | null;
      programName?: string | null;
      program_id?: string | null;
      class_id?: string | null;
      cin?: string | null;
      date_of_birth?: string | null;
    }> => {
      if (!studentId) throw new BadRequestException('studentId is required');
      const { students } = await this.call('students', 'list', {});
      const s = ((students as any[]) ?? []).find((x) => String(x.id) === String(studentId));
      if (!s) throw new NotFoundException('student not found');
      return s;
    };

    // Which layout actually produced the bytes — reported on the response so a
    // template that silently fell back is visible to the caller, not only in a
    // server log nobody reads (feedback #404: "the attestations don't match").
    const outcome: TemplateOutcome = { source: 'builtin' };
    let buffer: Buffer;
    let filename: string;
    switch (kind) {
      case 'enrollment-certificate': {
        const s = await findStudent();
        buffer =
          (await this.tryTemplateOverride('enrollment-certificate', await this.identityTokens(await this.fullStudent(String(s.id), async () => s), header), header.logoDataUri, outcome)) ??
          (await this.pdf.enrollmentCertificate(header, s));
        filename = `certificat-scolarite-${s.id}.pdf`;
        break;
      }
      case 'success-attestation': {
        const s = await findStudent();
        // Latest transcript (if any) provides the overall average.
        const { transcripts } = await this.call('transcripts', 'list', { studentId: s.id });
        const latest = ((transcripts as any[]) ?? [])[0];
        const overallAverage = latest?.data?.overallAverage ?? null;
        // Same rule as the other attestations: a template the school linked to this kind wins
        // over the built-in layout (feedback #534 — this was the one identity document that
        // never looked for one).
        buffer =
          (await this.tryTemplateOverride('success-attestation', {
            ...(await this.identityTokens(await this.fullStudent(String(s.id), async () => s), header)),
            overallAverage: overallAverage == null ? '' : Number(overallAverage).toFixed(2),
          }, header.logoDataUri, outcome)) ??
          (await this.pdf.successAttestation(header, s, overallAverage));
        filename = `attestation-reussite-${s.id}.pdf`;
        break;
      }
      case 'transcript': {
        let transcript: any;
        let s: any;
        if (transcriptId) {
          transcript = (await this.call('transcripts', 'getById', { id: transcriptId })).transcript;
          if (!transcript) throw new NotFoundException('transcript not found');
          // Same gap as payment-receipt/invoice/teacher-payslip: keyed by
          // transcriptId, so the blanket studentId check above never ran.
          this.scope.assertStudent(pdfScope, transcript.studentId ?? transcript.student_id);
          s = await this.fullStudent(String(transcript.studentId ?? transcript.student_id), async () => ({
            id: String(transcript.studentId ?? transcript.student_id),
            name: transcript.data?.student?.name ?? null,
            first_name: transcript.data?.student?.firstName ?? null,
            last_name: transcript.data?.student?.lastName ?? null,
          }));
        } else {
          s = await findStudent();
          const { transcripts } = await this.call('transcripts', 'list', { studentId: s.id });
          transcript = ((transcripts as any[]) ?? [])[0];
          if (!transcript) throw new NotFoundException('no transcript generated for this student yet');
          s = await this.fullStudent(String(s.id), async () => ({
            id: String(s.id),
            name: s.name,
            first_name: s.first_name ?? null,
            last_name: s.last_name ?? null,
          }));
        }
        const identity = await this.identityTokens(s, header);
        const transcriptData = this.mergeStudentTemplateIdentity(
          {
            ...(transcript.data ?? {}),
            generatedAt: transcript.generatedAt,
          },
          s,
          identity,
        );
        buffer =
          (await this.tryTemplateOverride('transcript', transcriptData as Record<string, unknown>, header.logoDataUri, outcome)) ??
          (await this.pdf.transcript(header, transcriptData as any));
        filename = `releve-notes-${transcript.id}.pdf`;
        break;
      }
      case 'payment-receipt': {
        if (!paymentId) throw new BadRequestException('paymentId is required');
        const { payment } = await this.call('payments', 'getById', { id: paymentId });
        if (!payment) throw new NotFoundException('payment not found');
        // Keyed by paymentId, not studentId, so the blanket `if (studentId)`
        // check above never ran for this kind — a scoped caller could pull
        // ANY student's receipt by iterating paymentId. Mirror payments
        // .controller.ts's own getById: block teachers outright (this is
        // student money, not payroll) and require ownership of the payment's
        // student.
        this.scope.assertNoTeacherMoney(pdfScope);
        this.scope.assertStudent(pdfScope, payment.studentId ?? payment.student_id);
        buffer =
          (await this.tryTemplateOverride('payment-receipt', await this.paymentTokens(payment, header), header.logoDataUri, outcome)) ??
          (await this.pdf.paymentReceipt(header, payment, payment.studentName ?? null));
        filename = `recu-paiement-${payment.id}.pdf`;
        break;
      }
      /**
       * Attestation de paiement — unlike payment-receipt (one specific
       * payment), this attests the student's tuition is SETTLED overall, so
       * it is keyed by studentId (assertStudent already ran above) and
       * refuses rather than print a false claim when the balance isn't
       * actually clear — same honesty posture as deliberation-emargement
       * refusing without a seating plan.
       */
      case 'payment-certificate': {
        const { student: full } = studentId
          ? await this.call('students', 'get', { id: studentId }).catch(() => ({ student: null }))
          : { student: null };
        const s = (full as any) ?? (await findStudent());
        const { summary } = await this.call('payments', 'getSummary', { studentId: s.id }).catch(() => ({ summary: null }));
        const totalDue = (summary as any)?.totalDue ?? 0;
        const totalPaid = (summary as any)?.totalPaid ?? 0;
        if (totalPaid <= 0 || totalDue > 0) {
          throw new BadRequestException("cet étudiant n'a pas soldé ses frais de scolarité — aucune attestation de paiement ne peut être délivrée");
        }
        const tokens = await this.identityTokens(s, header);
        buffer =
          (await this.tryTemplateOverride('payment-certificate', tokens, header.logoDataUri, outcome)) ??
          (await this.pdf.paymentCertificate(
            header,
            {
              name: s.name,
              firstName: s.first_name ?? null,
              lastName: s.last_name ?? null,
              id: String(s.id),
              dateOfBirth: s.date_of_birth ?? null,
              placeOfBirth: s.place_of_birth ?? null,
              nationality: s.nationality ?? null,
              cin: s.cin ?? null,
              programLabel: tokens.programLabel || null,
            },
            tokens.academicYear || null,
          ));
        filename = `attestation-paiement-${s.id}.pdf`;
        break;
      }
      /**
       * Fiche de paiement étudiant (feedback #503) — the student's payment sheets (cash plans) and
       * their instalment schedules. Money data, so a teacher is refused like every other money kind;
       * a student or parent only reaches their own (assertStudent ran above). Refuses rather than
       * print an empty sheet when the student has none.
       */
      case 'payment-sheet': {
        if (!studentId) throw new BadRequestException('studentId is required');
        this.scope.assertNoTeacherMoney(pdfScope);
        const { student: full } = await this.call('students', 'get', { id: studentId }).catch(() => ({ student: null }));
        const s = (full as any) ?? (await findStudent());
        const { plans } = await this.call('cash', 'listPlans', {});
        const mine = ((plans as any[]) ?? []).filter((p) => String(p.studentId ?? '') === String(s.id));
        if (mine.length === 0) {
          throw new BadRequestException("aucune fiche de paiement n'existe pour cet étudiant");
        }
        const tokens = await this.identityTokens(s, header);
        const student = { name: s.name, id: String(s.id), programLabel: tokens.programLabel || null };
        const academicYear = tokens.academicYear || null;
        buffer =
          (await this.tryTemplateOverride(
            'payment-sheet',
            { student, academicYear, plans: mine },
            header.logoDataUri,
            outcome,
          )) ??
          (await this.pdf.paymentSheet(header, student, academicYear, mine));
        filename = `fiche-paiement-${s.id}.pdf`;
        break;
      }
      /**
       * Single-charge invoice. It renders the SAME payment as `payment-receipt`
       * (a bill before settlement rather than proof after it), so it fills from
       * the same token dict — a school that uploads a "Facture" template gets it
       * honoured here exactly as its receipt template is.
       *
       * This was the one payment kind with no template support at all, which is
       * what reached us as "the generated document isn't like the template":
       * it is the leftmost action on a payments row, so it is the one a user
       * reaches for first, and it silently produced the built-in layout while
       * every sibling kind honoured the school's own file.
       */
      case 'invoice': {
        if (!paymentId) throw new BadRequestException('paymentId is required');
        const { payment } = await this.call('payments', 'getById', { id: paymentId });
        if (!payment) throw new NotFoundException('payment not found');
        this.scope.assertNoTeacherMoney(pdfScope);
        this.scope.assertStudent(pdfScope, payment.studentId ?? payment.student_id);
        buffer =
          (await this.tryTemplateOverride('invoice', await this.paymentTokens(payment, header), header.logoDataUri, outcome)) ??
          (await this.pdf.paymentInvoice(header, payment, payment.studentName ?? null));
        filename = `facture-${payment.invoiceNumber ?? payment.id}.pdf`;
        break;
      }
      /**
       * The multi-line `payments__invoice` entity. Keyed by invoiceId, so the
       * blanket studentId check above never ran — authorise on the invoice's
       * OWN student, the same way the receipt path does.
       */
      case 'student-invoice': {
        if (!invoiceId) throw new BadRequestException('invoiceId is required');
        const { invoice } = await this.call('payments', 'getInvoiceById', { id: invoiceId });
        if (!invoice) throw new NotFoundException('invoice not found');
        this.scope.assertNoTeacherMoney(pdfScope);
        this.scope.assertStudent(pdfScope, invoice.studentId);
        buffer =
          (await this.tryTemplateOverride('student-invoice', invoice as unknown as Record<string, unknown>, header.logoDataUri, outcome)) ??
          (await this.pdf.studentInvoice(header, invoice));
        filename = `facture-${invoice.invoiceNumber}.pdf`;
        break;
      }
      case 'teacher-payslip': {
        if (!paymentId) throw new BadRequestException('paymentId is required');
        const { payment } = await this.call('teacher-payments', 'getById', { id: paymentId });
        if (!payment) throw new NotFoundException('payment not found');
        // Same gap as payment-receipt/invoice above, but for payroll: keyed by
        // paymentId, so it bypassed scoping entirely. assertTeacher denies
        // Student/Parent outright (kind mismatch) and restricts a Teacher to
        // their own payslip; Admin/Manager (unscoped) are unaffected.
        this.scope.assertTeacher(pdfScope, payment.teacherId ?? payment.teacher_id);
        let teacherName: string | null = null;
        if (payment.teacherId) {
          const { teachers } = await this.call('teachers', 'list', {});
          teacherName = ((teachers as any[]) ?? []).find((t) => String(t.id) === String(payment.teacherId))?.name ?? null;
        }
        buffer =
          (await this.tryTemplateOverride('teacher-payslip', this.payslipTokens(payment, teacherName, header), header.logoDataUri, outcome)) ??
          (await this.pdf.teacherPaymentInvoice(header, payment, teacherName));
        filename = `fiche-paie-${payment.invoiceNumber ?? payment.id}.pdf`;
        break;
      }
      case 'attendance-report': {
        const s = await findStudent();
        const { sessions } = await this.call('attendance', 'getByStudent', { studentId: s.id });
        const list = (sessions as any[]) ?? [];
        // The school's own "attestation de présence" is a statement that the
        // student attends regularly — it carries no session table, so the
        // template gets the identity block plus the attendance ratio, while
        // the built-in fallback keeps printing the full session list.
        const present = list.filter((x) => (x.status ?? x.state) === 'present').length;
        buffer =
          (await this.tryTemplateOverride('attendance-report', {
            ...(await this.identityTokens(await this.fullStudent(String(s.id), async () => s), header)),
            sessionCount: String(list.length),
            presentCount: String(present),
            attendanceRate: list.length ? `${Math.round((present / list.length) * 100)}%` : '',
          }, header.logoDataUri, outcome)) ?? (await this.pdf.attendanceReport(header, s.name, list));
        filename = `releve-assiduite-${s.id}.pdf`;
        break;
      }
      /**
       * Live grade report — computed from the grades plugin's averages endpoint
       * rather than a stored transcript snapshot. Student-level, so assertStudent.
       */
      case 'grade-report': {
        const s = await findStudent();
        const full = await this.fullStudent(String(s.id), async () => ({
          id: String(s.id),
          name: s.name,
          first_name: s.first_name ?? null,
          last_name: s.last_name ?? null,
        }));
        const { averages } = await this.call('grades', 'calculateAverages', {
          studentId: s.id,
          ...(semester ? { semester } : {}),
        });
        const identity = await this.identityTokens(full, header);
        const report = this.mergeStudentTemplateIdentity(
          {
            ...identity,
            student: { name: s.name, id: s.id },
            perClass: averages?.perClass ?? [],
            semesterAverage: averages?.semesterAverage ?? null,
            overallAverage: averages?.overallAverage ?? null,
            semester: semester ?? null,
          },
          full,
          identity,
        );
        buffer =
          (await this.tryTemplateOverride('grade-report', report as Record<string, unknown>, header.logoDataUri, outcome)) ??
          (await this.pdf.gradeReport(header, report as any));
        filename = `bulletin-notes-${s.id}.pdf`;
        break;
      }
      // ------------------------------------------------- additional printables
      /**
       * Carte d'étudiant — identity card for one student. Student-level, so
       * assertStudent (done above). Class/program names resolved over the bus.
       */
      case 'student-card': {
        // Identity document → use the FULL record (CIN, date of birth), not the
        // narrow `list` shape. `get` is Admin/Manager-gated; a scoped student
        // requesting their own card reaches it through this controller, which
        // has already assertStudent'd ownership. Best-effort on failure.
        const { student: full } = studentId
          ? await this.call('students', 'get', { id: studentId }).catch(() => ({ student: null }))
          : { student: null };
        const s = full ?? (await findStudent());
        const { class: cls } = s.class_id
          ? await this.call('classes', 'getById', { id: String(s.class_id) }).catch(() => ({ class: null }))
          : { class: null };
        const { program } = s.program_id
          ? await this.call('programs', 'getById', { id: String(s.program_id) }).catch(() => ({ program: null }))
          : { program: null };
        // Read the photo through its own op rather than off whichever student
        // shape we ended up with: `findStudent()` falls back to the narrow
        // `list` payload, which deliberately carries no photo, and `getPhoto`
        // is also the one place that knows a legacy `/uploads/...` path is not
        // an image (feeding one to pdfkit as base64 only reaches its catch).
        const { photo: studentPhoto } = await this.call('students', 'getPhoto', { id: String(s.id) })
          .catch(() => ({ photo: null }));
        const stored = (studentPhoto as { photo?: string | null } | null)?.photo ?? null;
        const photoBase64 = isStoredStudentPhoto(stored) ? stored.slice(stored.indexOf(',') + 1) : null;
        const card = {
          name: s.name,
          id: String(s.id),
          programName: (program as any)?.name ?? null,
          className: (cls as any)?.name ?? null,
          cin: s.cin ?? null,
          dateOfBirth: s.date_of_birth ?? null,
          email: s.email ?? null,
          photoBase64,
        };
        buffer =
          (await this.tryTemplateOverride('student-card', card, header.logoDataUri, outcome)) ??
          (await this.pdf.studentCard(header, card));
        filename = `carte-etudiant-${s.id}.pdf`;
        break;
      }
      /**
       * Convocation d'accès aux DS/Examens. Needs the exam AND the student
       * (studentId is assertStudent'd above; the exam's own authorisation is
       * assertOwnsExam, but rendering the convocation for one named student is
       * a student-level document). The seat comes from the seating plan.
       */
      case 'exam-convocation': {
        if (!studentId) throw new BadRequestException('studentId is required');
        if (!examId) throw new BadRequestException('examId is required');
        const s = await findStudent();
        const { exam } = await this.call('exams', 'getById', { id: examId });
        if (!exam) throw new NotFoundException('exam not found');
        // A convocation is for the exam's OWN class: a student must not pull a
        // convocation (with date/room) for an exam outside their class, nor for
        // a classmate's seat. Verify class membership over the bus.
        const { students } = await this.call('students', 'list', { classId: exam.classId });
        if (!((students as any[]) ?? []).some((x) => String(x.id) === String(s.id))) {
          throw new BadRequestException('this student does not belong to the exam class');
        }
        const { seating } = await this.call('exams', 'getSeating', { examId });
        const seat = ((seating as any[]) ?? []).find((x) => String(x.studentId) === String(s.id));
        const convocation = {
          studentName: s.name,
          studentId: String(s.id),
          examName: exam.name ?? null,
          courseName: exam.courseName ?? null,
          className: exam.className ?? null,
          date: exam.date ?? null,
          startTime: exam.startTime ?? null,
          endTime: exam.endTime ?? null,
          room: exam.roomName ?? exam.room ?? null,
          seatNumber: seat?.seatNumber ?? null,
          invigilatorNames: exam.invigilatorNames ?? [],
        };
        buffer =
          (await this.tryTemplateOverride('exam-convocation', convocation, header.logoDataUri, outcome)) ??
          (await this.pdf.examConvocation(header, convocation));
        filename = `convocation-${s.id}-${exam.id}.pdf`;
        break;
      }
      /**
       * Fiche de notes par matière — the per-subject grade sheet for a whole
       * class. CLASS-level (lists every student's marks) → assertClass. Reuses
       * the live deliberation computation as the data source.
       */
      case 'class-grade-sheet': {
        if (!classId) throw new BadRequestException('classId is required');
        this.scope.assertClass(pdfScope, classId);
        const meta = await this.classMeta(classId);
        // The complete sheet (feedback #511): CC, DS, exam, moyenne principale, retake, moyenne
        // finale — for one subject when ?courseId= is given, else every mark of the class. With
        // ?academicYearId= it is the same year-scoped sheet the Saisie des notes table shows (#526).
        const { sheet } = await this.call('grades', 'getSubjectSheet', {
          classId, ...(courseId ? { courseId } : {}), ...(academicYearId ? { academicYearId } : {}),
        });
        // For one subject, the teacher is the one assigned to THAT subject in this class — the
        // Saisie des notes header's — not the class's own legacy teacher_id (feedback #552).
        // No assignment → no name (an em dash), never another subject's teacher.
        let teacherName = meta.teacherName;
        if (courseId) {
          const { assignments } = (await this.call('classes', 'listCourseTeachers', { classId }).catch(() => ({ assignments: [] }))) as {
            assignments?: Array<{ courseId?: string | number; teacherName?: string | null }>;
          };
          teacherName = (assignments ?? []).find((a) => String(a.courseId) === String(courseId))?.teacherName ?? null;
        }
        // The school's name order (feedback #551): the same order and spelling as Saisie des notes.
        const nameOrder: StudentNameOrder = (tenant as { student_name_order?: string } | null)?.student_name_order === 'first' ? 'first' : 'last';
        // Best-effort: without the roster's name parts the sheet still prints, ordered by the name as entered.
        const rosterPayload = (await this.call('classes', 'getStudents', { id: classId }).catch(() => null)) as { students?: EnrolledStudent[] } | null;
        const roster = new Map((rosterPayload?.students ?? []).map((s) => [String(s.id), s]));
        const named = (r: any) => ({ ...(roster.get(String(r.studentId)) ?? {}), name: r.studentName ?? null });
        const sheetRows = ((((sheet as any)?.students ?? []) as any[]))
          .slice()
          .sort((a, b) => compareStudentNames(named(a), named(b), nameOrder))
          .map((r) => ({ ...r, studentName: studentDisplayName(named(r), nameOrder) }));
        const gradeSheet = {
          meta: {
            className: meta.className,
            courseName: (sheet as any)?.courseName ?? meta.courseName,
            teacherName,
            weights: (sheet as any)?.weights ?? null,
            regime: (sheet as any)?.regime ?? null,
          },
          rows: sheetRows.map((r) => ({
            studentName: r.studentName ?? null,
            studentId: String(r.studentId),
            cc: r.cc ?? null,
            ds: r.ds ?? null,
            exam: r.exam ?? null,
            principale: r.principale ?? null,
            rattrapage: r.rattrapage ?? null,
            final: r.final ?? null,
          })),
        };
        buffer =
          (await this.tryTemplateOverride('class-grade-sheet', gradeSheet, header.logoDataUri, outcome)) ??
          (await this.pdf.classGradeSheet(header, gradeSheet.meta, gradeSheet.rows));
        filename = `fiche-notes-${classId}${courseId ? `-${courseId}` : ''}.pdf`;
        break;
      }
      /**
       * Fiche matière — the module's pedagogical sheet. Curriculum data, no
       * student PII, so no scope assertion beyond authentication.
       */
      case 'module-sheet': {
        if (!moduleId) throw new BadRequestException('moduleId is required');
        const { module: mod } = await this.call('modules', 'getById', { id: moduleId });
        if (!mod) throw new NotFoundException('module not found');
        let formula: string | null = null;
        if (mod.programId) {
          const { program } = await this.call('programs', 'getById', { id: mod.programId }).catch(() => ({ program: null }));
          formula = (program as any)?.gradeFormula ?? null;
        }
        const moduleSheet = {
          name: mod.name ?? null,
          code: mod.code ?? null,
          programName: mod.programName ?? null,
          semester: mod.semester != null ? String(mod.semester) : null,
          credits: mod.credits ?? null,
          coefficient: mod.coefficient ?? null,
          heuresCours: mod.heuresCours ?? null,
          heuresTd: mod.heuresTd ?? null,
          heuresTp: mod.heuresTp ?? null,
          regime: mod.regime ?? null,
          prerequisites: (mod.prerequisites ?? []).join(', ') || undefined,
          description: mod.description ?? null,
          gradeFormula: formula,
        };
        buffer =
          (await this.tryTemplateOverride('module-sheet', moduleSheet, header.logoDataUri, outcome)) ??
          (await this.pdf.moduleSheet(header, moduleSheet));
        filename = `fiche-matiere-${mod.id}.pdf`;
        break;
      }
      /**
       * Fiche matière — the COURSE's pedagogical sheet (objectives/learning
       * outcomes/teaching methods/bibliography, none of which module-sheet has
       * room for). Curriculum data, no student PII, so no scope assertion
       * beyond authentication — same posture as module-sheet.
       */
      case 'course-sheet': {
        if (!courseId) throw new BadRequestException('courseId is required');
        const { course } = await this.call('courses', 'getById', { id: courseId });
        if (!course) throw new NotFoundException('course not found');
        const c = course as any;
        const courseSheet = {
          name: c.name,
          code: c.code ?? null,
          moduleName: c.module_name ?? null,
          programName: c.program_name ?? null,
          // A course may be co-taught: print every teacher, not just the first
          // (`teacher_name` is only the first of `teachers`). Falls back to the
          // singular field so a plugin build predating the set still renders.
          teacherName:
            ((c.teachers as { name?: string | null }[] | undefined) ?? [])
              .map((t) => t.name)
              .filter(Boolean)
              .join(', ') || (c.teacher_name ?? null),
          semester: c.semester ?? null,
          level: c.level ?? null,
          credits: c.credits ?? null,
          coefficient: c.coefficient ?? null,
          heuresCours: c.heures_cours ?? null,
          heuresTp: c.heures_tp ?? null,
          heuresProjet: c.heures_projet ?? null,
          heuresTravailPersonnel: c.heures_travail_personnel ?? null,
          regime: c.regime ?? null,
          description: c.description ?? null,
          objectives: c.objectives ?? null,
          learningOutcomes: c.learning_outcomes ?? null,
          teachingMethods: c.teaching_methods ?? null,
          bibliography: c.bibliography ?? null,
        };
        buffer =
          (await this.tryTemplateOverride('course-sheet', courseSheet, header.logoDataUri, outcome)) ??
          (await this.pdf.courseSheet(header, courseSheet));
        filename = `fiche-matiere-cours-${c.id}.pdf`;
        break;
      }
      // ------------------------------------------------ deliberation printables
      /**
       * The four jury documents. Unlike every kind above, these are CLASS-level
       * and list EVERY student's marks — so they are authorised with
       * `assertClass`, which demands class AUTHORITY. Admin/Manager and a
       * teacher of that class pass; a student or parent never does, even for
       * their own class, because the sheet carries their classmates' results.
       */
      case 'deliberation-pv':
      case 'deliberation-laureat':
      case 'deliberation-rattrapage': {
        // The resit convocation is always drawn from the first session's outcome.
        const pvNameOrder: StudentNameOrder = (tenant as { student_name_order?: string } | null)?.student_name_order === 'first' ? 'first' : 'last';
        const { data, meta } = await this.deliberationFor(classId, pdfScope, { studyYear, semester, session: kind === 'deliberation-rattrapage' ? 'principale' : session }, pvNameOrder);
        const results = (data.results ?? []) as any[];
        if (kind === 'deliberation-pv') {
          const pvResults = session === 'rattrapage'
            ? results.filter((r) => r.decision === 'ajourne')
            : results;
          const pvData = { results: pvResults, summary: data.summary, year: data.year, rules: data.rules, session: session ?? data.session };
          buffer =
            (await this.tryTemplateOverride('deliberation-pv', { meta, ...pvData }, header.logoDataUri, outcome)) ??
            (await this.pdf.deliberationPv(header, meta, pvData));
          filename = `pv-deliberation-${classId}.pdf`;
        } else if (kind === 'deliberation-laureat') {
          const laureates = results.filter((r) => r.decision === 'admis' || r.decision === 'admis_credit');
          buffer =
            (await this.tryTemplateOverride('deliberation-laureat', { meta, results: laureates }, header.logoDataUri, outcome)) ??
            (await this.pdf.deliberationLaureat(header, meta, laureates));
          filename = `laureats-${classId}.pdf`;
        } else {
          // 'rattrapage', NOT "everything under 10": a student below 8 is
          // `ajourne` and is NOT summoned to the resit. Summoning them would be
          // an administratively wrong document.
          // Engineering cycle: whoever did not validate the year in the first session sits the resit
          // (that is `ajourne` there, whatever the average); elsewhere only the 8–10 band does.
          const resitDecision = data.rules === 'ingenieur' ? 'ajourne' : 'rattrapage';
          const resitCandidates = results.filter((r) => r.decision === resitDecision);
          buffer =
            (await this.tryTemplateOverride('deliberation-rattrapage', { meta, results: resitCandidates }, header.logoDataUri, outcome)) ??
            (await this.pdf.deliberationRattrapage(header, meta, resitCandidates));
          filename = `rattrapage-${classId}.pdf`;
        }
        break;
      }
      case 'deliberation-emargement': {
        if (!classId) throw new BadRequestException('classId is required');
        this.scope.assertClass(pdfScope, classId);
        const cls = await this.classMeta(classId);
        // Seating is per EXAM, so resolve which exam: the caller's, or the
        // class's most recent.
        let exam: any;
        if (examId) {
          exam = (await this.call('exams', 'getById', { id: examId })).exam;
          if (!exam) throw new NotFoundException('exam not found');
          if (String(exam.classId ?? exam.class_id) !== String(classId)) {
            throw new BadRequestException('that exam does not belong to this class');
          }
        } else {
          const { exams } = await this.call('exams', 'getByClass', { classId });
          exam = ((exams as any[]) ?? [])[0]; // getByClass orders date DESC
          if (!exam) throw new NotFoundException('this class has no exam to build an émargement from');
        }
        const { seating } = await this.call('exams', 'getSeating', { examId: String(exam.id) });
        const seats = ((seating as any[]) ?? []).filter((s) => s.studentName !== undefined);
        // An empty sheet would defeat the point of sourcing this from seating:
        // it must reflect who is actually assigned to sit. Say so instead.
        if (!seats.length) {
          throw new BadRequestException('no seating plan generated for this exam yet — generate the seating first');
        }
        const emargementMeta = {
          className: cls.className,
          courseName: cls.courseName,
          examName: exam.name ?? null,
          room: exam.room ?? exam.roomName ?? null,
          date: exam.date ?? null,
        };
        buffer =
          (await this.tryTemplateOverride(
            'deliberation-emargement',
            { meta: emargementMeta, seats },
            header.logoDataUri,
            outcome,
          )) ??
          (await this.pdf.deliberationEmargement(header, emargementMeta, seats));
        filename = `emargement-${classId}-${exam.id}.pdf`;
        break;
      }
      default:
        throw new BadRequestException(`unknown pdf kind: ${kind}`);
    }

    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename="${filename}"`);
    res.setHeader('X-Document-Source', outcome.source);
    res.setHeader('Access-Control-Expose-Headers', 'X-Document-Source');
    res.end(buffer);
  }
}

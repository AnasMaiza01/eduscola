import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  InternalServerErrorException,
  NotFoundException,
  Param,
  Patch,
  Post,
  Query,
  Res,
  UseGuards,
} from '@nestjs/common';
import { EventBus, RequestContextService } from '@eduscola/bus';
import { AuthGuard } from '../auth/auth.guard';
import { FeatureGuard } from '../auth/feature.guard';
import { Feature } from '../auth/feature.decorator';
import { RolesGuard } from '../auth/roles.guard';
import { Roles } from '../auth/roles.decorator';
import { ScopeService } from '../scope/scope.service';
import { CoreClient } from '../core-client.service';
import { PdfService } from './pdf.service';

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
const PDF_KIND_FEATURE: Record<string, string> = {
  'enrollment-certificate': 'students',
  'student-card': 'students',
  'success-attestation': 'transcripts',
  transcript: 'transcripts',
  'payment-receipt': 'student-payments',
  invoice: 'student-payments',
  'teacher-payslip': 'teacher-payments',
  'attendance-report': 'attendance',
  'grade-report': 'grades',
  'class-grade-sheet': 'grades',
  'exam-convocation': 'exams',
  'module-sheet': 'modules',
  'course-sheet': 'courses',
};

@Controller('documents')
@UseGuards(AuthGuard, FeatureGuard)
export class DocumentsController {
  constructor(
    private readonly bus: EventBus,
    private readonly context: RequestContextService,
    private readonly scope: ScopeService,
    private readonly core: CoreClient,
    private readonly pdf: PdfService,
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

  // ------------------------------------------------------------ types ------
  @Feature('documents')
  @Get('types')
  listTypes() {
    return this.call('documents', 'listTypes', {}); // { types }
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

  // A type's OWN uploaded template file (e.g. the school's own "attestation"
  // letterhead) — store-and-attach only, same 5MB cap as student document
  // uploads. Mirrored in the plugin.
  private readonly MAX_TEMPLATE_BYTES = 5 * 1024 * 1024;

  /** Body is { originalName, mimeType?, dataBase64 } — raw bytes travel base64. */
  @UseGuards(RolesGuard)
  @Roles('Admin')
  @Feature('documents')
  @Post('types/:id/template')
  uploadTypeTemplate(@Param('id') id: string, @Body() body: Record<string, unknown>) {
    const originalName = String(body?.originalName ?? '').trim();
    const data = String(body?.dataBase64 ?? '').replace(/\s+/g, '');
    if (!originalName || !data) throw new BadRequestException('originalName and dataBase64 are required');
    const buf = Buffer.from(data, 'base64');
    if (!buf.length) throw new BadRequestException('data does not contain any file bytes');
    if (buf.length > this.MAX_TEMPLATE_BYTES) throw new BadRequestException('file is larger than 5MB');
    return this.call('documents', 'uploadTypeTemplate', {
      id,
      originalName,
      ...(typeof body?.mimeType === 'string' && body.mimeType.trim() ? { mimeType: body.mimeType.trim() } : {}),
      data,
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
    // A student may request a document for THEMSELVES (self-service); anyone
    // else's studentId requires staff reach.
    this.scope.assertStudent(await this.scope.resolve(), (body as { studentId?: unknown })?.studentId);
    return this.call('documents', 'request', body);
  }

  @Feature('documents')
  @Get('requests/student/:studentId')
  async byStudent(@Param('studentId') studentId: string) {
    this.scope.assertStudent(await this.scope.resolve(), studentId);
    return this.call('documents', 'getByStudent', { studentId }); // { requests }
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
  @Roles('Admin')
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
  private async deliberationFor(classId: string | undefined, pdfScope: Awaited<ReturnType<ScopeService['resolve']>>) {
    if (!classId) throw new BadRequestException('classId is required');
    this.scope.assertClass(pdfScope, classId);
    const meta = await this.classMeta(classId);
    const { deliberation } = await this.call('deliberation', 'compute', { classId });
    return { data: deliberation as any, meta };
  }

  // ---------------------------------------------------------- PDFs ---------
  /**
   * Render a document as PDF.
   *
   * Student-level kinds (?studentId=, authorised with assertStudent):
   *   enrollment-certificate, success-attestation, transcript (?transcriptId=),
   *   payment-receipt (?paymentId=), attendance-report, grade-report
   *   (?semester=, computed live from the grades plugin),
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
    @Query('transcriptId') transcriptId: string | undefined,
    @Query('classId') classId: string | undefined,
    @Query('examId') examId: string | undefined,
    @Query('semester') semester: string | undefined,
    @Query('moduleId') moduleId: string | undefined,
    @Query('courseId') courseId: string | undefined,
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
    const header = { schoolName: (tenant as any)?.name ?? ctx.tenantId };

    // EVERY pdf kind renders one student's record (certificate, transcript,
    // receipt, attendance). Authorise BEFORE rendering: this endpoint used to
    // accept any studentId from any authenticated caller.
    const pdfScope = await this.scope.resolve();
    if (studentId) this.scope.assertStudent(pdfScope, studentId);

    const findStudent = async (): Promise<{
      id: string;
      name: string;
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

    let buffer: Buffer;
    let filename: string;
    switch (kind) {
      case 'enrollment-certificate': {
        const s = await findStudent();
        buffer = await this.pdf.enrollmentCertificate(header, s);
        filename = `certificat-scolarite-${s.id}.pdf`;
        break;
      }
      case 'success-attestation': {
        const s = await findStudent();
        // Latest transcript (if any) provides the overall average.
        const { transcripts } = await this.call('transcripts', 'list', { studentId: s.id });
        const latest = ((transcripts as any[]) ?? [])[0];
        buffer = await this.pdf.successAttestation(header, s, latest?.data?.overallAverage ?? null);
        filename = `attestation-reussite-${s.id}.pdf`;
        break;
      }
      case 'transcript': {
        let transcript: any;
        if (transcriptId) {
          transcript = (await this.call('transcripts', 'getById', { id: transcriptId })).transcript;
          if (!transcript) throw new NotFoundException('transcript not found');
          // Same gap as payment-receipt/invoice/teacher-payslip: keyed by
          // transcriptId, so the blanket studentId check above never ran.
          this.scope.assertStudent(pdfScope, transcript.studentId ?? transcript.student_id);
        } else {
          const s = await findStudent();
          const { transcripts } = await this.call('transcripts', 'list', { studentId: s.id });
          transcript = ((transcripts as any[]) ?? [])[0];
          if (!transcript) throw new NotFoundException('no transcript generated for this student yet');
        }
        buffer = await this.pdf.transcript(header, { ...transcript.data, generatedAt: transcript.generatedAt });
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
        buffer = await this.pdf.paymentReceipt(header, payment, payment.studentName ?? null);
        filename = `recu-paiement-${payment.id}.pdf`;
        break;
      }
      case 'invoice': {
        if (!paymentId) throw new BadRequestException('paymentId is required');
        const { payment } = await this.call('payments', 'getById', { id: paymentId });
        if (!payment) throw new NotFoundException('payment not found');
        this.scope.assertNoTeacherMoney(pdfScope);
        this.scope.assertStudent(pdfScope, payment.studentId ?? payment.student_id);
        buffer = await this.pdf.paymentInvoice(header, payment, payment.studentName ?? null);
        filename = `facture-${payment.invoiceNumber ?? payment.id}.pdf`;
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
        buffer = await this.pdf.teacherPaymentInvoice(header, payment, teacherName);
        filename = `fiche-paie-${payment.invoiceNumber ?? payment.id}.pdf`;
        break;
      }
      case 'attendance-report': {
        const s = await findStudent();
        const { sessions } = await this.call('attendance', 'getByStudent', { studentId: s.id });
        buffer = await this.pdf.attendanceReport(header, s.name, (sessions as any[]) ?? []);
        filename = `releve-assiduite-${s.id}.pdf`;
        break;
      }
      /**
       * Live grade report — computed from the grades plugin's averages endpoint
       * rather than a stored transcript snapshot. Student-level, so assertStudent.
       */
      case 'grade-report': {
        const s = await findStudent();
        const { averages } = await this.call('grades', 'calculateAverages', {
          studentId: s.id,
          ...(semester ? { semester } : {}),
        });
        buffer = await this.pdf.gradeReport(header, {
          student: { name: s.name, id: s.id },
          perClass: averages?.perClass ?? [],
          semesterAverage: averages?.semesterAverage ?? null,
          overallAverage: averages?.overallAverage ?? null,
          semester: semester ?? null,
        });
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
        // `photo` may be stored as a raw base64 string OR a `data:image/...;base64,`
        // URI (never fetched here — an external URL is left as a blank photo box,
        // same as a missing photo; studentCard's own try/catch covers bad bytes).
        const photoRaw = typeof s.photo === 'string' ? s.photo.trim() : '';
        const photoBase64 = photoRaw && !/^https?:\/\//i.test(photoRaw)
          ? photoRaw.replace(/^data:image\/[a-zA-Z0-9.+-]+;base64,/, '')
          : null;
        buffer = await this.pdf.studentCard(header, {
          name: s.name,
          id: String(s.id),
          programName: (program as any)?.name ?? null,
          className: (cls as any)?.name ?? null,
          cin: s.cin ?? null,
          dateOfBirth: s.date_of_birth ?? null,
          email: s.email ?? null,
          photoBase64,
        });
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
        buffer = await this.pdf.examConvocation(header, {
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
        });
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
        const { deliberation } = await this.call('deliberation', 'compute', { classId });
        const results = ((deliberation as any)?.results ?? []) as any[];
        buffer = await this.pdf.classGradeSheet(
          header,
          {
            className: meta.className,
            courseName: meta.courseName,
            teacherName: meta.teacherName,
            gradeFormula: ((deliberation as any)?.results?.[0]?.gradeFormula ?? null) as string | null,
          },
          results.map((r: any) => ({
            studentName: r.studentName ?? null,
            studentId: String(r.studentId),
            ccAverage: r.ccAverage ?? null,
            tpAverage: r.tpAverage ?? null,
            examAverage: r.examAverage ?? null,
            rattrapageAverage: r.rattrapageAverage ?? null,
            finalAverage: r.finalAverage ?? null,
          })),
        );
        filename = `fiche-notes-${classId}.pdf`;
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
        buffer = await this.pdf.moduleSheet(header, {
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
        });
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
        buffer = await this.pdf.courseSheet(header, {
          name: c.name,
          code: c.code ?? null,
          moduleName: c.module_name ?? null,
          programName: c.program_name ?? null,
          teacherName: c.teacher_name ?? null,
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
        });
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
        const { data, meta } = await this.deliberationFor(classId, pdfScope);
        const results = (data.results ?? []) as any[];
        if (kind === 'deliberation-pv') {
          buffer = await this.pdf.deliberationPv(header, meta, { results, summary: data.summary });
          filename = `pv-deliberation-${classId}.pdf`;
        } else if (kind === 'deliberation-laureat') {
          buffer = await this.pdf.deliberationLaureat(header, meta, results.filter((r) => r.decision === 'admis'));
          filename = `laureats-${classId}.pdf`;
        } else {
          // 'rattrapage', NOT "everything under 10": a student below 8 is
          // `ajourne` and is NOT summoned to the resit. Summoning them would be
          // an administratively wrong document.
          buffer = await this.pdf.deliberationRattrapage(header, meta, results.filter((r) => r.decision === 'rattrapage'));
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
        buffer = await this.pdf.deliberationEmargement(
          header,
          { className: cls.className, courseName: cls.courseName, examName: exam.name ?? null, room: exam.room ?? exam.roomName ?? null, date: exam.date ?? null },
          seats,
        );
        filename = `emargement-${classId}-${exam.id}.pdf`;
        break;
      }
      default:
        throw new BadRequestException(`unknown pdf kind: ${kind}`);
    }

    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename="${filename}"`);
    res.end(buffer);
  }
}

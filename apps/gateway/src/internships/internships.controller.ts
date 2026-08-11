import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  InternalServerErrorException,
  NotFoundException,
  Param,
  Patch,
  Post,
  Put,
  Query,
  Res,
  UseGuards,
} from '@nestjs/common';
import { EventBus, RequestContextService } from '@eduscola/bus';
import { INTERNSHIP_DOCUMENT_KINDS } from '@eduscola/contracts';
import { AuthGuard } from '../auth/auth.guard';
import { ScopeService } from '../scope/scope.service';
import { CoreClient } from '../core-client.service';
import { PdfService } from '../documents/pdf.service';

/**
 * Internships administration — CRUD + report submission + evaluation. Thin
 * forwarder to the Internships plugin over the bus; student/teacher names are
 * resolved there. Static sub-routes (stats, student/:id, teacher/:id) are
 * declared BEFORE the dynamic :id so they win route matching.
 */
@Controller('internships')
@UseGuards(AuthGuard)
export class InternshipsController {
  constructor(
    private readonly bus: EventBus,
    private readonly context: RequestContextService,
    private readonly scope: ScopeService,
    private readonly core: CoreClient,
    private readonly pdf: PdfService,
  ) {}

  private async call(operation: string, payload: Record<string, unknown>) {
    const ctx = this.context.get();
    const res = await this.bus.request({
      targetPlugin: 'internships',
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
    if (msg.includes('failed') && !msg.includes('required') && !msg.includes('must be')) throw new InternalServerErrorException(msg);
    throw new BadRequestException(msg);
  }

  /** Cross-plugin RPC — `call` above only ever targets the internships plugin. */
  private async crossCall(targetPlugin: string, operation: string, payload: Record<string, unknown>) {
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
    return res.payload as any;
  }

  @Get()
  async list(@Query('status') status?: string) {
    const res = await this.call('list', status ? { status } : {});
    const scope = await this.scope.resolve();
    // A teacher sees the internships they SUPERVISE (not their whole roster's);
    // a student their own; a parent their children's.
    return { internships: this.scope.filterInternships(scope, ((res as any)?.internships ?? []) as any[]) };
  }

  @Get('stats')
  stats() {
    return this.call('getStats', {}); // { stats }
  }

  @Get('student/:studentId')
  async byStudent(@Param('studentId') studentId: string) {
    this.scope.assertStudent(await this.scope.resolve(), studentId);
    return this.call('getByStudent', { studentId }); // { internships }
  }

  @Get('teacher/:teacherId')
  async byTeacher(@Param('teacherId') teacherId: string) {
    this.scope.assertTeacher(await this.scope.resolve(), teacherId);
    return this.call('getByTeacher', { teacherId }); // { internships }
  }

  @Get(':id')
  async getById(@Param('id') id: string) {
    const res: any = await this.call('getById', { id });
    const scope = await this.scope.resolve();
    if (scope.scoped && !this.scope.ownsInternship(scope, res?.internship)) {
      throw new NotFoundException('internship not found');
    }
    return res; // { internship }
  }

  @Post()
  async create(@Body() body: Record<string, unknown>) {
    this.scope.assertNotScoped(await this.scope.resolve());
    return this.call('create', body);
  }

  @Patch(':id')
  async update(@Param('id') id: string, @Body() body: Record<string, unknown>) {
    await this.assertOwns(id);
    return this.call('update', { ...body, id });
  }

  @Delete(':id')
  async remove(@Param('id') id: string) {
    this.scope.assertNotScoped(await this.scope.resolve());
    return this.call('delete', { id });
  }

  /** Read-only roles are rejected; a supervising teacher is narrowed to their own rows. */
  private async assertOwns(id: string): Promise<void> {
    const scope = await this.scope.resolve();
    if (!scope.scoped) return;
    this.scope.assertMayWrite(scope);
    const res: any = await this.call('getById', { id });
    if (!this.scope.ownsInternship(scope, res?.internship)) throw new NotFoundException('internship not found');
  }

  @Post(':id/submit-report')
  submitReport(@Param('id') id: string) {
    return this.call('submitReport', { id });
  }

  @Post(':id/evaluate')
  evaluate(@Param('id') id: string, @Body() body: Record<string, unknown>) {
    return this.call('evaluate', { ...body, id });
  }

  /**
   * Render one of the nine internship paperwork templates (convention, demande,
   * attestation d'assurance, livret, journal, fiche d'évaluation, autorisation
   * PFE, charte, cahier des charges) as a PDF. Same ownership rule as getById:
   * a student may print their own, a parent their children's, a teacher the
   * stages they supervise, staff any stage.
   */
  @Get(':id/documents/:kind')
  async document(@Param('id') id: string, @Param('kind') kind: string, @Res() res: any) {
    if (!(INTERNSHIP_DOCUMENT_KINDS as readonly string[]).includes(kind)) {
      throw new BadRequestException(`unknown internship document kind: ${kind}`);
    }
    const rpc = await this.call('getById', { id });
    const internship = rpc?.internship;
    if (!internship) throw new NotFoundException('internship not found');
    const scope = await this.scope.resolve();
    if (scope.scoped && !this.scope.ownsInternship(scope, internship)) {
      throw new NotFoundException('internship not found');
    }

    // Student details over the bus: the internship row carries the display name
    // already; program/class names and the email need a look-up. `get` (full
    // record) is Admin/Manager-gated, so a scoped student asking for their own
    // document falls back to the narrow `list` shape — best-effort either way.
    let s: any = null;
    try {
      const full = await this.crossCall('students', 'get', { id: internship.studentId });
      s = full?.student ?? null;
    } catch {
      s = null;
    }
    if (!s) {
      const { students } = await this.crossCall('students', 'list', {});
      s = ((students as any[]) ?? []).find((x: any) => String(x.id) === String(internship.studentId)) ?? null;
    }
    let programName: string | null = null;
    let className: string | null = null;
    if (s?.program_id) {
      const { program } = await this.crossCall('programs', 'getById', { id: String(s.program_id) }).catch(() => ({ program: null }));
      programName = (program as any)?.name ?? null;
    }
    if (s?.class_id) {
      const { class: cls } = await this.crossCall('classes', 'getById', { id: String(s.class_id) }).catch(() => ({ class: null }));
      className = (cls as any)?.name ?? null;
    }

    const ctx = this.context.get();
    const tenant = await this.core.getTenantBranding(ctx.tenantId).catch(() => null);
    const header = { schoolName: (tenant as any)?.name ?? ctx.tenantId, tenantId: ctx.tenantId };

    const buffer = await this.pdf.internshipDocument(header, kind as any, {
      studentName: internship.studentName ?? '…',
      studentId: internship.studentId,
      programName,
      className,
      email: s?.email ?? null,
      supervisorTeacherName: internship.supervisorTeacherName,
      company: internship.company,
      subject: internship.subject,
      description: internship.description,
      startDate: internship.startDate,
      endDate: internship.endDate,
      compensation: internship.compensation,
      evaluationGrade: internship.evaluationGrade,
    });
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename="${kind}-${internship.id}.pdf"`);
    res.end(buffer);
  }

  /** List the uploaded paperwork of an internship (same ownership rule as getById). */
  @Get(':id/documents')
  async listDocuments(@Param('id') id: string) {
    const internship = await this.ownedInternship(id);
    return this.call('listDocuments', { internshipId: internship.id });
  }

  /** Upload an internship paperwork file (signed convention, insurance, ...). */
  @Post(':id/documents')
  async uploadDocument(@Param('id') id: string, @Body() body: { kind: string; filename: string; base64: string }) {
    const internship = await this.ownedInternship(id, { allowScopedWrite: true });
    const res = await this.call('attachDocument', {
      internshipId: internship.id,
      kind: body.kind,
      filename: body.filename,
      base64: body.base64,
    });
    return res.document;
  }

  /** Parent / student e-signature on an uploaded internship document. */
  @Post(':id/documents/:docId/sign')
  async signDocument(@Param('id') id: string, @Param('docId') docId: string, @Body() body: { signedBy?: string }) {
    await this.ownedInternship(id);
    const ctx = this.context.get();
    const fallback = ctx.role === 'Student' ? 'Élève' : ctx.role === 'Parent' ? 'Parent' : 'Équipe administrative';
    const signer = (body.signedBy && body.signedBy.trim()) ? body.signedBy.trim() : fallback;
    const res = await this.call('signDocument', { id: docId, signedBy: signer });
    return res.document;
  }

  /** Download an uploaded internship document file. */
  @Get('documents/:docId/file')
  async documentFile(@Param('docId') docId: string, @Res() res: any) {
    const { file, mime } = await this.call('getDocumentFile', { id: docId });
    if (!file) throw new NotFoundException('document file not found');
    const buf = Buffer.from(file as string, 'base64');
    res.setHeader('Content-Type', mime ?? 'application/octet-stream');
    res.setHeader('Content-Disposition', 'inline; filename="internship-document.bin"');
    res.end(buf);
  }

  /** Delete an uploaded internship document. */
  @Delete('documents/:docId')
  async deleteDocument(@Param('docId') docId: string) {
    const { internshipId } = await this.call('getDocumentInternship', { id: docId });
    if (!internshipId) throw new NotFoundException('document not found');
    const scope = await this.scope.resolve();
    this.scope.assertStudent(scope, internshipId);
    return this.call('deleteDocument', { id: docId });
  }

  /** Upload the written internship report (mémoire de stage). */
  @Put(':id/report')
  async uploadReport(@Param('id') id: string, @Body() body: { filename: string; base64: string }) {
    await this.ownedInternship(id);
    const res = await this.call('uploadReport', { id, filename: body.filename, base64: body.base64 });
    return res.internship;
  }

  /** Download the internship report file. */
  @Get(':id/report/file')
  async reportFile(@Param('id') id: string, @Res() res: any) {
    const internship = await this.ownedInternship(id);
    const { file, filename, mime } = await this.call('getReportFile', { id });
    if (!file) throw new NotFoundException('report not uploaded');
    const buf = Buffer.from(file as string, 'base64');
    res.setHeader('Content-Type', mime ?? 'application/octet-stream');
    res.setHeader('Content-Disposition', `inline; filename="${encodeURIComponent((filename as string) ?? `report-${internship.id}.pdf`)}"`);
    res.end(buf);
  }

  /**
   * Fetch an internship and enforce the getById ownership rule. When
   * allowScopedWrite is true, scoped callers (the student or their parent) are
   * also permitted — mirroring assertStudent on the student documents.
   */
  private async ownedInternship(id: string, opts: { allowScopedWrite?: boolean } = {}) {
    const res = await this.call('getById', { id });
    const internship = res?.internship;
    if (!internship) throw new NotFoundException('internship not found');
    if (opts.allowScopedWrite) {
      const scope = await this.scope.resolve();
      this.scope.assertStudent(scope, internship.studentId);
    } else {
      const scope = await this.scope.resolve();
      if (scope.scoped && !this.scope.ownsInternship(scope, internship)) {
        throw new NotFoundException('internship not found');
      }
    }
    return internship as any;
  }
}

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
import { DocumentTemplateKind, INTERNSHIP_DOCUMENT_KINDS } from '@eduscola/contracts';
import { AuthGuard } from '../auth/auth.guard';
import { FeatureGuard } from '../auth/feature.guard';
import { Feature } from '../auth/feature.decorator';
import { RolesGuard } from '../auth/roles.guard';
import { Roles } from '../auth/roles.decorator';
import { Public } from '../auth/public.decorator';
import { ScopeService } from '../scope/scope.service';
import { CoreClient } from '../core-client.service';
import { PdfService, logoDataUriFor } from '../documents/pdf.service';
import { GeneratedDocumentTemplateService } from '../documents/generated-document-template.service';

/**
 * Internships administration — CRUD + report submission + evaluation + logbook,
 * magic-link external access, and convention hydration. Thin forwarder to the
 * Internships plugin over the bus.
 */
@Controller('internships')
@UseGuards(AuthGuard, FeatureGuard)
@Feature('internships')
export class InternshipsController {
  constructor(
    private readonly bus: EventBus,
    private readonly context: RequestContextService,
    private readonly scope: ScopeService,
    private readonly core: CoreClient,
    private readonly pdf: PdfService,
    private readonly generatedTemplates: GeneratedDocumentTemplateService,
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
    if (msg.includes('invalid or expired') || msg.includes('already used') || msg.includes('purpose mismatch')) throw new BadRequestException(msg);
    if (msg.includes('failed') && !msg.includes('required') && !msg.includes('must be')) throw new InternalServerErrorException(msg);
    throw new BadRequestException(msg);
  }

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

  // --- Public external supervisor endpoints (must be before dynamic :id) ---
  @Public()
  @Get('external/access/:token')
  async externalAccess(@Param('token') token: string) {
    // Tenant context for public routes comes from resolver headers/subdomain.
    const res = await this.call('tokens.verifyAndExecute', { token, action: 'preview' });
    return res.preview;
  }

  @Public()
  @Post('external/evaluate/:token')
  async externalEvaluate(@Param('token') token: string, @Body() body: Record<string, unknown>) {
    // External final evaluation via magic token.
    return this.call('tokens.verifyAndExecute', {
      token,
      action: 'final_evaluation',
      evaluationGrade: body.evaluationGrade,
      validated: body.validated,
    });
  }

  @Public()
  @Post('external/access/:token/execute')
  async externalExecute(@Param('token') token: string, @Body() body: Record<string, unknown>) {
    // Generic token execution for convention signing or logbook review.
    const action = String(body.action ?? '');
    if (action === 'sign_convention') {
      return this.call('tokens.verifyAndExecute', { token, action, documentId: body.documentId, signedBy: body.signedBy });
    }
    if (action === 'review_logbook') {
      return this.call('tokens.verifyAndExecute', {
        token,
        action,
        entryId: body.entryId,
        status: body.status,
        supervisorFeedback: body.supervisorFeedback,
      });
    }
    if (action === 'final_evaluation') {
      return this.call('tokens.verifyAndExecute', { token, action, evaluationGrade: body.evaluationGrade, validated: body.validated });
    }
    throw new BadRequestException('unsupported external action');
  }

  @Get()
  async list(@Query('status') status?: string) {
    const res = await this.call('list', status ? { status } : {});
    const scope = await this.scope.resolve();
    return { internships: this.scope.filterInternships(scope, ((res as any)?.internships ?? []) as any[]) };
  }

  @Get('stats')
  stats() {
    return this.call('getStats', {});
  }

  @Get('student/:studentId')
  async byStudent(@Param('studentId') studentId: string) {
    this.scope.assertStudent(await this.scope.resolve(), studentId);
    return this.call('getByStudent', { studentId });
  }

  @Get('teacher/:teacherId')
  async byTeacher(@Param('teacherId') teacherId: string) {
    this.scope.assertTeacher(await this.scope.resolve(), teacherId);
    return this.call('getByTeacher', { teacherId });
  }

  @UseGuards(RolesGuard)
  @Roles('Admin', 'Manager')
  @Get('dashboard')
  dashboard() {
    return this.call('getDashboardStats', {});
  }

  // Companies
  @UseGuards(RolesGuard)
  @Roles('Admin', 'Manager')
  @Get('companies')
  listCompanies() { return this.call('listCompanies', {}); }
  @UseGuards(RolesGuard)
  @Roles('Admin', 'Manager')
  @Post('companies')
  createCompany(@Body() body: Record<string, unknown>) { return this.call('createCompany', { ...body }); }
  @UseGuards(RolesGuard)
  @Roles('Admin', 'Manager')
  @Patch('companies/:id')
  updateCompany(@Param('id') id: string, @Body() body: Record<string, unknown>) { return this.call('updateCompany', { ...body, id }); }
  @UseGuards(RolesGuard)
  @Roles('Admin', 'Manager')
  @Delete('companies/:id')
  deleteCompany(@Param('id') id: string) { return this.call('deleteCompany', { id }); }

  // Offers
  @Get('offers')
  async listOffers(@Query('status') status?: string) {
    const scope = await this.scope.resolve();
    const effectiveStatus = scope.scoped ? 'published' : status;
    return this.call('listOffers', effectiveStatus ? { status: effectiveStatus } : {});
  }
  @UseGuards(RolesGuard)
  @Roles('Admin', 'Manager')
  @Post('offers')
  createOffer(@Body() body: Record<string, unknown>) { return this.call('createOffer', { ...body }); }
  @UseGuards(RolesGuard)
  @Roles('Admin', 'Manager')
  @Patch('offers/:id')
  updateOffer(@Param('id') id: string, @Body() body: Record<string, unknown>) { return this.call('updateOffer', { ...body, id }); }
  @UseGuards(RolesGuard)
  @Roles('Admin', 'Manager')
  @Delete('offers/:id')
  deleteOffer(@Param('id') id: string) { return this.call('deleteOffer', { id }); }

  // Applications
  @Get('applications')
  async listApplications(@Query('studentId') studentId?: string, @Query('offerId') offerId?: string, @Query('status') status?: string) {
    const scope = await this.scope.resolve();
    if (scope.scoped) {
      if (studentId) this.scope.assertStudent(scope, studentId);
      const own = studentId ? [studentId] : [...scope.studentIds];
      const results = await Promise.all(own.map((sid) => this.call('getApplicationsByStudent', { studentId: sid })));
      return { applications: results.flatMap((r: any) => r?.applications ?? []) };
    }
    return this.call('listApplications', { ...(studentId ? { studentId } : {}), ...(offerId ? { offerId } : {}), ...(status ? { status } : {}) });
  }
  @Post('applications')
  async createApplication(@Body() body: Record<string, unknown>) {
    const scope = await this.scope.resolve();
    if (scope.scoped) this.scope.assertStudent(scope, body.studentId as string);
    return this.call('createApplication', { ...body });
  }
  @UseGuards(RolesGuard)
  @Roles('Admin', 'Manager')
  @Patch('applications/:id/status')
  updateApplicationStatus(@Param('id') id: string, @Body() body: Record<string, unknown>) {
    return this.call('updateApplicationStatus', { ...body, id });
  }

  // Logbook
  @Get(':id/logbook')
  async listLogbook(@Param('id') id: string) {
    await this.ownedInternship(id);
    return this.call('logbook.listEntries', { internshipId: id });
  }

  @Post(':id/logbook')
  async createLogbook(@Param('id') id: string, @Body() body: Record<string, unknown>) {
    const scope = await this.scope.resolve();
    const internship = await this.ownedInternship(id);
    // Student only and must own internship.
    if (scope.kind !== 'student') throw new BadRequestException('only the student can create logbook entries');
    this.scope.assertStudent(scope, internship.studentId);
    const studentId = String(body.studentId ?? internship.studentId);
    this.scope.assertStudent(scope, studentId);
    if (String(internship.studentId) !== studentId) throw new BadRequestException('student does not own this internship');
    return this.call('logbook.createEntry', { ...body, internshipId: id, studentId });
  }

  @Patch(':id/logbook/:entryId/review')
  async reviewLogbook(@Param('id') id: string, @Param('entryId') entryId: string, @Body() body: Record<string, unknown>) {
    const scope = await this.scope.resolve();
    const internship = await this.ownedInternship(id);
    const role = (this.context.get().role || '').toLowerCase();
    const isStaff = role === 'admin' || role === 'manager';
    if (!isStaff) {
      // Assigned teacher only.
      if (scope.kind !== 'teacher') throw new BadRequestException('only assigned teacher or admin can review logbook entries');
      this.scope.assertTeacher(scope, String(internship.supervisorTeacherId ?? ''));
      if (String(internship.supervisorTeacherId ?? '') !== String(scope.teacherId ?? '')) throw new BadRequestException('not assigned to this internship');
    }
    return this.call('logbook.reviewEntry', { ...body, entryId });
  }

  @Post(':id/magic-link')
  async generateMagicLink(@Param('id') id: string, @Body() body: Record<string, unknown>) {
    const scope = await this.scope.resolve();
    const internship = await this.ownedInternship(id);
    const role = (this.context.get().role || '').toLowerCase();
    const isStaff = role === 'admin' || role === 'manager';
    if (!isStaff) {
      if (scope.kind !== 'student') throw new BadRequestException('only admin or assigned student can generate a magic link');
      this.scope.assertStudent(scope, internship.studentId);
    }
    return this.call('tokens.generateMagicLink', { internshipId: id, email: body.email, purpose: body.purpose });
  }

  @Post(':id/convention/hydrate')
  async hydrateConvention(@Param('id') id: string) {
    await this.ownedInternship(id, { allowScopedWrite: true });
    return this.call('documents.hydrateConvention', { internshipId: id });
  }

  @Get(':id')
  async getById(@Param('id') id: string) {
    const res: any = await this.call('getById', { id });
    const scope = await this.scope.resolve();
    if (scope.scoped && !this.scope.ownsInternship(scope, res?.internship)) {
      throw new NotFoundException('internship not found');
    }
    return res;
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

  private async assertOwns(id: string): Promise<void> {
    const scope = await this.scope.resolve();
    if (!scope.scoped) return;
    this.scope.assertMayWrite(scope);
    const res: any = await this.call('getById', { id });
    if (!this.scope.ownsInternship(scope, res?.internship)) throw new NotFoundException('internship not found');
  }

  @Post(':id/submit-report')
  submitReport(@Param('id') id: string) { return this.call('submitReport', { id }); }

  @Post(':id/evaluate')
  evaluate(@Param('id') id: string, @Body() body: Record<string, unknown>) { return this.call('evaluate', { ...body, id }); }

  @UseGuards(RolesGuard)
  @Roles('Admin', 'Manager')
  @Post(':id/validate-supervisors')
  validateSupervisors(@Param('id') id: string) { return this.call('validateSupervisors', { id }); }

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

    let s: any = null;
    try {
      const full = await this.crossCall('students', 'get', { id: internship.studentId });
      s = full?.student ?? null;
    } catch { s = null; }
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
    const header = { schoolName: (tenant as any)?.name ?? ctx.tenantId, logoDataUri: logoDataUriFor(tenant as any) };

    const data = {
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
    };
    const generated = await this.generatedTemplates.render(`internship-${kind}` as DocumentTemplateKind, data, header.logoDataUri);
    const buffer = generated?.buffer ?? (await this.pdf.internshipDocument(header, kind as any, data));
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename="${kind}-${internship.id}.pdf"`);
    res.setHeader('X-Document-Source', generated ? 'template' : 'builtin');
    res.setHeader('Access-Control-Expose-Headers', 'X-Document-Source');
    res.end(buffer);
  }

  @Get(':id/documents')
  async listDocuments(@Param('id') id: string) {
    const internship = await this.ownedInternship(id);
    return this.call('listDocuments', { internshipId: internship.id });
  }

  @Post(':id/documents')
  async uploadDocument(@Param('id') id: string, @Body() body: { kind: string; filename: string; base64: string }) {
    const internship = await this.ownedInternship(id, { allowScopedWrite: true });
    const res = await this.call('attachDocument', { internshipId: internship.id, kind: body.kind, filename: body.filename, base64: body.base64 });
    return res.document;
  }

  @Post(':id/documents/:docId/sign')
  async signDocument(@Param('id') id: string, @Param('docId') docId: string, @Body() body: { signedBy?: string }) {
    await this.ownedInternship(id);
    const ctx = this.context.get();
    const fallback = ctx.role === 'Student' ? 'Élève' : ctx.role === 'Parent' ? 'Parent' : 'Équipe administrative';
    const signer = (body.signedBy && body.signedBy.trim()) ? body.signedBy.trim() : fallback;
    const res = await this.call('signDocument', { id: docId, signedBy: signer });
    return res.document;
  }

  @Get('documents/:docId/file')
  async documentFile(@Param('docId') docId: string, @Res() res: any) {
    const { file, mime } = await this.call('getDocumentFile', { id: docId });
    if (!file) throw new NotFoundException('document file not found');
    const buf = Buffer.from(file as string, 'base64');
    res.setHeader('Content-Type', mime ?? 'application/octet-stream');
    res.setHeader('Content-Disposition', 'inline; filename="internship-document.bin"');
    res.end(buf);
  }

  @Delete('documents/:docId')
  async deleteDocument(@Param('docId') docId: string) {
    const { internshipId } = await this.call('getDocumentInternship', { id: docId });
    if (!internshipId) throw new NotFoundException('document not found');
    const scope = await this.scope.resolve();
    this.scope.assertStudent(scope, internshipId);
    return this.call('deleteDocument', { id: docId });
  }

  @Put(':id/report')
  async uploadReport(@Param('id') id: string, @Body() body: { filename: string; base64: string }) {
    await this.ownedInternship(id);
    const res = await this.call('uploadReport', { id, filename: body.filename, base64: body.base64 });
    return res.internship;
  }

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

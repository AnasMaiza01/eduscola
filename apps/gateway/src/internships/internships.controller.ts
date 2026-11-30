import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  NotFoundException,
  Param,
  Patch,
  Post,
  Put,
  Query,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import { EventBus, RequestContextService } from '@eduscola/bus';
import {
  DocumentTemplateKind,
  INTERNSHIP_DOCUMENT_KINDS,
  INTERNSHIP_REVIEW_STATUSES,
  STUDENT_EDITABLE_STATUSES,
  STUDENT_INTERNSHIP_TRANSITIONS,
  STUDENT_ONLY_STATUSES,
} from '@eduscola/contracts';
import { AuthGuard } from '../auth/auth.guard';
import { FeatureGuard } from '../auth/feature.guard';
import { Feature } from '../auth/feature.decorator';
import { Public } from '../auth/public.decorator';
import { CallerScope, ScopeService } from '../scope/scope.service';
import { CoreClient } from '../core-client.service';
import { PdfService, logoDataUriFor } from '../documents/pdf.service';
import { GeneratedDocumentTemplateService } from '../documents/generated-document-template.service';
import { resolvePublicTenant } from '../public/public-tenant';
import { downloadHeaders, validateUpload } from './upload-safety';
import { InternshipsAccess } from './internships-access.service';
import { assertStaffMayChangeFiles, staffPatchUnderReview, underReview } from './review-only';
import { InternshipsPfeService } from './internships-pfe.service';
import { InternshipsEnabledGuard } from './internships-enabled.guard';
import { STAGES_MANAGEMENT_PERMISSIONS } from '@eduscola/contracts';
import { StagesCan, StagesPermissionGuard } from './stages-policy.service';
import { assertUploadAllowed, scanUpload } from './upload-guard';
import { randomUUID } from 'crypto';

/** Formats accepted for internship paperwork / the final report. */
const DOCUMENT_FORMATS = ['pdf', 'png', 'jpg', 'docx', 'xlsx'] as const;
const REPORT_FORMATS = ['pdf', 'docx'] as const;

/** What a student may edit on their own request, by group. Anything not listed is staff-only. */
const STUDENT_CORE_FIELDS = ['typeId', 'company', 'companyId', 'subject', 'description', 'skills', 'startDate', 'endDate', 'compensation'] as const;
const STUDENT_SUPERVISOR_FIELDS = [
  'professionalSupervisorName', 'professionalSupervisorFirstName', 'professionalSupervisorLastName', 'professionalSupervisorEmail', 'professionalSupervisorPhone',
] as const;
/** The company-side contact may still be completed until the stage is over. */
const STUDENT_SUPERVISOR_EDITABLE = new Set([
  'draft', 'returned', 'submitted', 'under_review', 'approved', 'agreement_pending', 'ready', 'planned', 'in-progress', 'rejected',
]);

/**
 * Internships — thin forwarder to the Internships plugin over the bus, and the
 * place where WHO may do WHAT is decided.
 *
 * The plugin trusts the gateway, so every mutating route below names its callers
 * explicitly: staff (Admin/Manager/any unscoped role), the student who owns the
 * stage, or the teacher assigned to it. Granting a role the `internships` write
 * permission therefore never widens what it can reach: the permission only lets a
 * request get as far as these checks. The acting user is stamped from the verified
 * session into the status history — never read from the request body.
 */
@Controller('internships')
@UseGuards(AuthGuard, FeatureGuard, InternshipsEnabledGuard, StagesPermissionGuard)
@Feature('internships')
export class InternshipsController {
  constructor(
    private readonly bus: EventBus,
    private readonly context: RequestContextService,
    private readonly scope: ScopeService,
    private readonly core: CoreClient,
    private readonly pdf: PdfService,
    private readonly generatedTemplates: GeneratedDocumentTemplateService,
    private readonly access: InternshipsAccess,
    private readonly pfe: InternshipsPfeService,
  ) {}

  private call(operation: string, payload: Record<string, unknown>) {
    return this.access.call(operation, payload);
  }

  private fail(msg: string): never {
    return this.access.fail(msg);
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

  /**
   * The magic-link routes are PUBLIC: there is no session, so the ambient request
   * context does not exist and `call()` would throw. The tenant comes from the
   * subdomain / X-Tenant-Code exactly like every other public controller, and the
   * only thing the token authorises is the operation it was minted for (the plugin
   * checks purpose, expiry and single use).
   */
  private async callPublic(req: unknown, operation: string, payload: Record<string, unknown>) {
    const res = await this.bus.request({
      targetPlugin: 'internships',
      operation,
      version: 1,
      tenantId: resolvePublicTenant(req),
      source: 'gateway',
      correlationId: randomUUID(),
      payload,
    });
    if (!res.ok) this.fail(res.error?.message ?? `${operation} failed`);
    return res.payload as any;
  }

  /** Forcing a move past the engine's checks is a validation power, not a role name. */
  private mayOverride(): Promise<boolean> {
    return this.access.policy.has('stages.documents.validate');
  }

  /**
   * The history, as the viewer may see it: staff and the supervisor see everything; the student does
   * not see internal notes, overrides or who exactly acted. The company supervisor sees the same as the
   * student plus the notes THEY wrote (feedback #524) — not the school's or the academic supervisor's.
   */
  private viewerEvents(events: any[], scope: CallerScope): any[] {
    if (!scope.scoped || scope.kind === 'teacher') return events;
    const me = scope.kind === 'company' ? this.access.actor().id : null;
    const ownNote = (e: any) => e.kind === 'note' && !!me && e.actorId === me;
    return events
      .filter((e) => ownNote(e) || (e.kind !== 'note' && e.kind !== 'reminder'))
      .map((e) => ({
        ...e,
        kind: e.kind === 'override' ? 'status_changed' : e.kind,
        actorId: null,
        actorName: null,
        reason: e.kind === 'override' ? null : e.reason,
        // The office's internal detail (what was missing, which date rule it overrode) stays with the office.
        details: e.kind === 'override' || !e.details ? null : { ...e.details, missing: undefined, auto: undefined, issues: undefined },
      }));
  }

  // --- Public external supervisor endpoints (must be before dynamic :id) ---
  @Public()
  @Get('external/access/:token')
  async externalAccess(@Req() req: unknown, @Param('token') token: string) {
    const res = await this.callPublic(req, 'tokens.verifyAndExecute', { token, action: 'preview' });
    return res.preview;
  }

  /** Read the agreement before signing it (convention_sign links only). */
  @Public()
  @Get('external/access/:token/documents/:docId')
  async externalDocument(@Req() req: unknown, @Param('token') token: string, @Param('docId') docId: string, @Res() res: any) {
    const { file, filename } = await this.callPublic(req, 'tokens.verifyAndExecute', { token, action: 'download_document', documentId: docId });
    const buf = Buffer.from(file as string, 'base64');
    for (const [k, v] of Object.entries(downloadHeaders(buf, filename as string))) res.setHeader(k, v);
    res.end(buf);
  }

  @Public()
  @Post('external/evaluate/:token')
  async externalEvaluate(@Req() req: unknown, @Param('token') token: string, @Body() body: Record<string, unknown>) {
    // External final evaluation via magic token.
    return this.callPublic(req, 'tokens.verifyAndExecute', {
      token,
      action: 'final_evaluation',
      evaluationGrade: body.evaluationGrade,
      validated: body.validated,
    });
  }

  @Public()
  @Post('external/access/:token/execute')
  async externalExecute(@Req() req: unknown, @Param('token') token: string, @Body() body: Record<string, unknown>) {
    // Generic token execution for convention signing or logbook review.
    const action = String(body.action ?? '');
    if (action === 'sign_convention') {
      return this.callPublic(req, 'tokens.verifyAndExecute', { token, action, documentId: body.documentId, signedBy: body.signedBy });
    }
    if (action === 'review_logbook') {
      return this.callPublic(req, 'tokens.verifyAndExecute', {
        token,
        action,
        entryId: body.entryId,
        status: body.status,
        supervisorFeedback: body.supervisorFeedback,
      });
    }
    if (action === 'final_evaluation') {
      return this.callPublic(req, 'tokens.verifyAndExecute', { token, action, evaluationGrade: body.evaluationGrade, validated: body.validated });
    }
    throw new BadRequestException('unsupported external action');
  }

  @Get()
  async list(@Query('status') status?: string) {
    const res = await this.call('list', status ? { status } : {});
    const scope = await this.scope.resolve();
    const internships = this.scope.filterInternships(scope, ((res as any)?.internships ?? []) as any[]);
    await this.access.logFallbackAccess(scope, internships.map((i) => String(i.id)), 'list');
    return { internships };
  }

  @Get('stats')
  async stats() {
    const scope = await this.scope.resolve();
    if (!scope.scoped) return this.call('getStats', {});
    // A scoped caller sees the totals of THEIR OWN stages only — never the whole school's.
    if (scope.kind === 'teacher') return this.call('getStats', { teacherId: scope.teacherId ?? '__none__' });
    if (scope.kind === 'company') return this.call('getStats', { studentIds: ['__none__'] });
    return this.call('getStats', { studentIds: [...scope.studentIds] });
  }

  @StagesCan(...STAGES_MANAGEMENT_PERMISSIONS)
  @Get('attention')
  attention() {
    return this.call('getAttention', {});
  }

  /** Idempotent housekeeping pass (promote / start / remind). Triggered by staff screens: the platform has no scheduler. */
  @StagesCan(...STAGES_MANAGEMENT_PERMISSIONS)
  @Post('sweep')
  sweep() {
    return this.call('sweep', {});
  }

  // --- internship types (configuration) -----------------------------------------
  @Get('types')
  async listTypes(@Query('activeOnly') activeOnly?: string, @Query('programId') programId?: string) {
    const scope = await this.scope.resolve();
    // A student picking a type for a request only needs the active ones.
    return this.call('types.list', {
      activeOnly: scope.scoped || activeOnly === 'true',
      ...(programId ? { programId } : {}),
    });
  }
  @StagesCan('stages.config.manage')
  @Post('types')
  createType(@Body() body: Record<string, unknown>) { return this.call('types.create', { ...body }); }
  @StagesCan('stages.config.manage')
  @Patch('types/:id')
  updateType(@Param('id') id: string, @Body() body: Record<string, unknown>) { return this.call('types.update', { ...body, id }); }
  @StagesCan('stages.config.manage')
  @Delete('types/:id')
  deleteType(@Param('id') id: string) { return this.call('types.delete', { id }); }
  /** Create a ready-made set of types (e.g. the Tunisian university path); existing codes are left untouched. */
  @StagesCan('stages.config.manage')
  @Post('types/preset')
  applyTypePreset(@Body() body: Record<string, unknown>) { return this.call('types.applyPreset', { preset: body.preset }); }

  /**
   * The signed-in student's place on the study path (cycle + year, read from their records), so
   * the student space can show which internship is open to them now. A student only: the
   * student id comes from the session, never from the request.
   */
  @Get('my-path')
  async myPath() {
    const scope = await this.scope.resolve();
    if (scope.kind !== 'student' || !scope.studentId) throw new ForbiddenException('only a student has a study path');
    return this.call('path.standing', { studentId: scope.studentId });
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

  @StagesCan(...STAGES_MANAGEMENT_PERMISSIONS)
  @Get('dashboard')
  dashboard() {
    return this.call('getDashboardStats', {});
  }

  // Companies
  @StagesCan(...STAGES_MANAGEMENT_PERMISSIONS)
  @Get('companies')
  listCompanies() { return this.call('listCompanies', {}); }
  @StagesCan(...STAGES_MANAGEMENT_PERMISSIONS)
  @Post('companies')
  createCompany(@Body() body: Record<string, unknown>) { return this.call('createCompany', { ...body }); }
  @StagesCan(...STAGES_MANAGEMENT_PERMISSIONS)
  @Patch('companies/:id')
  updateCompany(@Param('id') id: string, @Body() body: Record<string, unknown>) { return this.call('updateCompany', { ...body, id }); }
  @StagesCan(...STAGES_MANAGEMENT_PERMISSIONS)
  @Delete('companies/:id')
  deleteCompany(@Param('id') id: string) { return this.call('deleteCompany', { id }); }

  // Offers
  @Get('offers')
  async listOffers(@Query('status') status?: string) {
    const scope = await this.scope.resolve();
    const effectiveStatus = scope.scoped ? 'published' : status;
    return this.call('listOffers', effectiveStatus ? { status: effectiveStatus } : {});
  }
  @StagesCan(...STAGES_MANAGEMENT_PERMISSIONS)
  @Post('offers')
  createOffer(@Body() body: Record<string, unknown>) { return this.call('createOffer', { ...body }); }
  @StagesCan(...STAGES_MANAGEMENT_PERMISSIONS)
  @Patch('offers/:id')
  updateOffer(@Param('id') id: string, @Body() body: Record<string, unknown>) { return this.call('updateOffer', { ...body, id }); }
  @StagesCan(...STAGES_MANAGEMENT_PERMISSIONS)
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
    // An application is the student's own act (staff may file one on their behalf); a teacher or parent never.
    if (scope.scoped && scope.kind !== 'student') throw new ForbiddenException('only a student can apply to an offer');
    if (scope.scoped) this.scope.assertStudent(scope, body.studentId as string);
    // The CV is a stored file like any other paperwork: check what it really is before keeping it.
    const payload: Record<string, unknown> = { ...body };
    if (body.cvBase64) {
      const cv = validateUpload({ filename: body.cvFilename, base64: body.cvBase64 }, ['pdf', 'docx']);
      payload.cvFilename = cv.filename;
      payload.cvBase64 = cv.buffer.toString('base64');
    }
    return this.call('createApplication', payload);
  }
  @StagesCan(...STAGES_MANAGEMENT_PERMISSIONS)
  @Patch('applications/:id/status')
  updateApplicationStatus(@Param('id') id: string, @Body() body: Record<string, unknown>) {
    return this.call('updateApplicationStatus', { ...body, id });
  }

  // --- a student's own request ---------------------------------------------------
  /**
   * A student declares an internship they found themselves (or from an offer they
   * were not placed through). It always starts as `draft` for THEIR OWN student
   * record; `submit: true` sends it to staff straight away.
   */
  @Post('declare')
  async declare(@Body() body: Record<string, unknown>) {
    const scope = await this.scope.resolve();
    if (scope.kind !== 'student' || !scope.studentId) throw new ForbiddenException('only a student can declare an internship');
    const { types } = await this.call('types.list', { activeOnly: true });
    if ((types as any[]).length > 0 && !body.typeId) throw new BadRequestException('an internship type is required');
    const payload: Record<string, unknown> = { studentId: scope.studentId, status: 'draft' };
    for (const k of [...STUDENT_CORE_FIELDS, ...STUDENT_SUPERVISOR_FIELDS]) if (body[k] !== undefined) payload[k] = body[k];
    // A type on the study path opens in one year only; the office may still file any type for a student.
    if (payload.typeId) await this.call('path.check', { studentId: scope.studentId, typeId: payload.typeId });
    await this.pfe.assertSupervisorNotStudentAccount(payload.professionalSupervisorEmail);
    const created = await this.call('create', payload);
    const id = String(created.internship.id);
    if (body.submit === true) await this.call('transition', { id, status: 'submitted' });
    return this.call('getById', { id });
  }

  /**
   * Move a stage through its lifecycle. Staff: any allowed step (Admin/Manager may
   * override missing requirements with a written reason). The student: only the
   * steps of STUDENT_INTERNSHIP_TRANSITIONS on their own request. Teachers and
   * parents never change a status.
   */
  @Post(':id/transition')
  async transition(@Param('id') id: string, @Body() body: Record<string, unknown>) {
    const scope = await this.scope.resolve();
    const internship = await this.ownedInternship(id);
    const status = String(body.status ?? '');
    if (scope.scoped) {
      if (scope.kind !== 'student') throw new ForbiddenException('your role may not change the status of an internship');
      await this.access.assertMay(scope, internship, ['student']);
      const allowed = STUDENT_INTERNSHIP_TRANSITIONS[internship.status] ?? [];
      if (!allowed.includes(status as any)) throw new ForbiddenException('you cannot make this change to your internship');
      return this.call('transition', { id, status, reason: body.reason });
    }
    await this.access.assertMay(scope, internship, ['staff']);
    // Withdrawing is the student's act; the office CANCELS or REJECTS (QA L17).
    if ((STUDENT_ONLY_STATUSES as readonly string[]).includes(status)) throw new ForbiddenException('only the student can withdraw their request: cancel or reject it instead');
    const res = await this.call('transition', {
      id, status, reason: body.reason, override: body.override === true && (await this.mayOverride()), shiftDates: body.shiftDates === true,
    });
    // A cancellation reaches the student by e-mail too, with the office's reason (the notification follows the status event).
    if (status === 'cancelled') await this.pfe.tellStudent('internship_cancelled', internship, String(body.reason ?? '').trim(), false);
    // Any approved file (every type, feedback #520) gives its professional supervisor an account.
    // The plugin answers "nothing due" before approval, for a cancelled file or once linked.
    const companyAccount = await this.pfe.provisionCompanySupervisor(id).catch(() => null);
    return companyAccount ? { ...res, companyAccount } : res;
  }

  /**
   * The office tells the student there is a problem on the file: a notification and an e-mail with
   * the office's words. A request under validation cannot be edited by the student, so there it is
   * sent back for changes (→ draft, the message as the reason); elsewhere the status is untouched
   * and the message is kept in the file's history. Staff only.
   */
  @Post(':id/problem')
  async reportProblem(@Param('id') id: string, @Body() body: Record<string, unknown>) {
    const scope = await this.scope.resolve();
    const internship = await this.ownedInternship(id);
    await this.access.assertMay(scope, internship, ['staff']);
    const message = String(body.message ?? '').trim();
    if (!message) throw new BadRequestException('message is required');
    if (message.length > 2000) throw new BadRequestException('message must be 2000 characters or fewer');
    const sentBack = (INTERNSHIP_REVIEW_STATUSES as readonly string[]).includes(internship.status);
    const res = sentBack
      ? await this.call('transition', { id, status: 'returned', reason: message })
      : await this.call('reportProblem', { id, message });
    // Sent back: the status event already notifies the student in the app; the e-mail is ours either way.
    await this.pfe.tellStudent('problem_reported', internship, message, !sentBack);
    return { ...res, sentBack };
  }

  // Logbook
  @Get(':id/logbook')
  async listLogbook(@Param('id') id: string) {
    await this.ownedInternship(id, { jury: true });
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

  /** The student corrects an entry the supervisor sent back; saving resubmits it. */
  @Patch(':id/logbook/:entryId')
  async updateLogbook(@Param('id') id: string, @Param('entryId') entryId: string, @Body() body: Record<string, unknown>) {
    const scope = await this.scope.resolve();
    const internship = await this.ownedInternship(id);
    if (scope.kind !== 'student') throw new ForbiddenException('only the student can edit their logbook entries');
    await this.access.assertMay(scope, internship, ['student']);
    const { entries } = await this.call('logbook.listEntries', { internshipId: id });
    if (!(entries as any[]).some((e) => String(e.id) === entryId)) throw new NotFoundException('logbook entry not found');
    return this.call('logbook.updateEntry', { ...body, entryId, studentId: String(internship.studentId) });
  }

  @Patch(':id/logbook/:entryId/review')
  async reviewLogbook(@Param('id') id: string, @Param('entryId') entryId: string, @Body() body: Record<string, unknown>) {
    const scope = await this.scope.resolve();
    const internship = await this.ownedInternship(id);
    const companyMay = scope.kind === 'company' && (await this.pfe.settings()).journal.companyMayValidate;
    await this.access.assertMay(scope, internship, companyMay ? ['staff', 'supervisor', 'company'] : ['staff', 'supervisor'], { supervisor: 'stages.journal.validate', company: 'stages.journal.validate' });
    const { entries } = await this.call('logbook.listEntries', { internshipId: id });
    // The entry must belong to THIS internship: the id in the path is what we authorised.
    if (!(entries as any[]).some((e) => String(e.id) === entryId)) throw new NotFoundException('logbook entry not found');
    return this.call('logbook.reviewEntry', { ...body, entryId });
  }

  /**
   * Supervision journal: meeting held, difficulty raised, feedback given. Staff, the assigned teacher and
   * the company supervisor named on the file (feedback #524). Never the student: the history hides notes from them.
   */
  @Post(':id/notes')
  async addNote(@Param('id') id: string, @Body() body: Record<string, unknown>) {
    const scope = await this.scope.resolve();
    const internship = await this.ownedInternship(id);
    await this.access.assertMay(scope, internship, ['staff', 'supervisor', 'company']);
    return this.call('addNote', { id, text: body.text, category: body.category });
  }

  @Post(':id/magic-link')
  async generateMagicLink(@Param('id') id: string, @Body() body: Record<string, unknown>) {
    const scope = await this.scope.resolve();
    const internship = await this.ownedInternship(id);
    await this.access.assertMay(scope, internship, ['staff', 'student']);
    return this.call('tokens.generateMagicLink', { internshipId: id, email: body.email, purpose: body.purpose });
  }

  @Post(':id/convention/hydrate')
  async hydrateConvention(@Param('id') id: string) {
    const scope = await this.scope.resolve();
    const internship = await this.ownedInternship(id);
    await this.access.assertMay(scope, internship, ['staff', 'student']);
    return this.call('documents.hydrateConvention', { internshipId: id });
  }

  /** Everything the detail panel shows — the stage, its checklist, the next step, the history — in one call. */
  @Get(':id/overview')
  async overview(@Param('id') id: string) {
    const scope = await this.scope.resolve();
    const internship = await this.ownedInternship(id, { jury: true });
    const { overview } = await this.call('getOverview', { id });
    // A jury member who does not supervise the stage gets the student's view of the history.
    const asJury = scope.kind === 'teacher' && !this.scope.ownsInternship(scope, internship);
    return { ...overview, events: asJury ? this.viewerEvents(overview.events, { ...scope, kind: 'student' }) : this.viewerEvents(overview.events, scope) };
  }

  @Get(':id/requirements')
  async requirements(@Param('id') id: string) {
    await this.ownedInternship(id);
    return this.call('getRequirements', { id });
  }

  @Get(':id/events')
  async events(@Param('id') id: string) {
    const scope = await this.scope.resolve();
    await this.ownedInternship(id);
    const { events } = await this.call('listEvents', { id });
    return { events: this.viewerEvents(events, scope) };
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

  /**
   * The office creates a file for a student. It goes through validation like any request (QA L6):
   * created as a draft and submitted at once — never straight to a later status — and a type is
   * required whenever the school has one. The date rules apply on submission; an override needs the
   * validation power and a written reason, both recorded.
   */
  @Post()
  async create(@Body() body: Record<string, unknown>) {
    this.scope.assertNotScoped(await this.scope.resolve());
    const { types } = await this.call('types.list', { activeOnly: true });
    if ((types as any[]).length > 0 && !body.typeId) throw new BadRequestException('an internship type is required');
    await this.pfe.assertSupervisorNotStudentAccount(body.professionalSupervisorEmail);
    const { override, overrideReason, ...rest } = body;
    const created = await this.call('create', { ...rest, status: 'draft' });
    const id = String(created.internship.id);
    const mayOverride = override === true && (await this.mayOverride());
    try {
      await this.call('transition', { id, status: 'submitted', ...(mayOverride ? { override: true, reason: overrideReason } : {}) });
    } catch (err) {
      // A file that cannot enter validation is not left behind as a stray draft.
      await this.call('delete', { id }).catch(() => undefined);
      throw err;
    }
    return this.call('getById', { id });
  }

  @Patch(':id')
  async update(@Param('id') id: string, @Body() body: Record<string, unknown>) {
    const scope = await this.scope.resolve();
    if (!scope.scoped) {
      const current = await this.ownedInternship(id);
      // Under validation staff only review: the student's own fields are the student's to fix (feedback #644).
      const patch = underReview(current)
        ? staffPatchUnderReview(body, current as unknown as Record<string, unknown>, [...STUDENT_CORE_FIELDS, ...STUDENT_SUPERVISOR_FIELDS])
        : body;
      if (patch.professionalSupervisorEmail) await this.pfe.assertSupervisorNotStudentAccount(patch.professionalSupervisorEmail);
      const mayOverride = patch.override === true && (await this.mayOverride());
      const res = await this.call('update', { ...patch, override: mayOverride, id, byStaff: true });
      if (body.professionalSupervisorEmail !== undefined) await this.pfe.provisionCompanySupervisor(id).catch(() => null);
      return res;
    }
    // A scoped caller: only the student who owns the request, and only the fields below.
    if (scope.kind !== 'student') throw new ForbiddenException('your role may not edit an internship');
    const internship = await this.ownedInternship(id);
    await this.access.assertMay(scope, internship, ['student']);
    const patch: Record<string, unknown> = {};
    if ((STUDENT_EDITABLE_STATUSES as readonly string[]).includes(internship.status)) {
      for (const k of STUDENT_CORE_FIELDS) if (body[k] !== undefined) patch[k] = body[k];
    }
    if (STUDENT_SUPERVISOR_EDITABLE.has(internship.status)) {
      for (const k of STUDENT_SUPERVISOR_FIELDS) if (body[k] !== undefined) patch[k] = body[k];
    }
    if (Object.keys(patch).length === 0) throw new ForbiddenException('this request can no longer be edited');
    if (patch.professionalSupervisorEmail) await this.pfe.assertSupervisorNotStudentAccount(patch.professionalSupervisorEmail);
    if (patch.typeId && String(patch.typeId) !== String(internship.typeId ?? '')) {
      await this.call('path.check', { studentId: internship.studentId, typeId: patch.typeId });
    }
    return this.call('update', { ...patch, id });
  }

  /**
   * Archive or restore a file (feedback #509): staff only, any status. A flag beside the status,
   * so nothing in the workflow moves; the acting user is stamped by the plugin from `actor`.
   */
  @Post(':id/archive')
  async setArchived(@Param('id') id: string, @Body() body: Record<string, unknown>) {
    const scope = await this.scope.resolve();
    await this.access.assertMay(scope, await this.ownedInternship(id), ['staff']);
    if (typeof body.archived !== 'boolean') throw new BadRequestException('archived must be true or false');
    return this.call('setArchived', { id, archived: body.archived });
  }

  @Delete(':id')
  async remove(@Param('id') id: string) {
    this.scope.assertNotScoped(await this.scope.resolve());
    return this.call('delete', { id });
  }

  @Post(':id/submit-report')
  async submitReport(@Param('id') id: string) {
    const scope = await this.scope.resolve();
    await this.access.assertMay(scope, await this.ownedInternship(id), ['staff', 'student']);
    return this.call('submitReport', { id });
  }

  /** Staff, or the teacher assigned to this stage. Only Admin/Manager may override the type's conditions. */
  @Post(':id/evaluate')
  async evaluate(@Param('id') id: string, @Body() body: Record<string, unknown>) {
    const scope = await this.scope.resolve();
    await this.access.assertMay(scope, await this.ownedInternship(id), ['staff', 'supervisor']);
    return this.call('evaluate', {
      id,
      evaluationGrade: body.evaluationGrade,
      validated: body.validated,
      reason: body.reason,
      override: body.override === true && (await this.access.policy.has('stages.pv.validate')),
    });
  }

  @StagesCan('stages.encadrement.validate')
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
    const internship = await this.ownedInternship(id, { jury: true });
    return this.call('listDocuments', { internshipId: internship.id });
  }

  @Post(':id/documents')
  async uploadDocument(@Req() req: unknown, @Param('id') id: string, @Body() body: { kind: string; filename: string; base64: string }) {
    const scope = await this.scope.resolve();
    const internship = await this.ownedInternship(id);
    await this.access.assertMay(scope, internship, ['staff', 'student']);
    assertStaffMayChangeFiles(scope, internship);
    assertUploadAllowed(req, this.context.get().tenantId, this.context.get().userId ?? null);
    const { documentType } = await this.call('pfe.docTypes.get', { code: String(body.kind ?? '').trim().toLowerCase(), internshipTypeId: internship.typeId ?? null });
    if (!documentType || !documentType.isActive) throw new BadRequestException(`unknown document type: ${body.kind}`);
    const formats = ((documentType.formats as string[]) ?? []).filter((f) => (DOCUMENT_FORMATS as readonly string[]).includes(f)) as Array<(typeof DOCUMENT_FORMATS)[number]>;
    const upload = validateUpload(body, formats.length ? formats : DOCUMENT_FORMATS);
    await scanUpload(upload.buffer);
    const res = await this.call('attachDocument', {
      internshipId: internship.id, kind: body.kind, filename: upload.filename, base64: upload.buffer.toString('base64'),
      format: upload.file.ext,
      // Staff uploads are validated on arrival; a student's wait for review (PFE types).
      uploadedByStaff: !scope.scoped,
    });
    if (res.letterNeedsRegeneration) await this.pfe.notifyStaff(String(internship.id), 'letter_stale').catch(() => undefined);
    // A student's upload waiting for review tells the validators (feedback #669); the letter_stale note already covers a replaced validated piece.
    else if (scope.scoped && res.document?.reviewStatus === 'pending') {
      await this.pfe.notifyStaff(String(internship.id), 'document_filed', internship.studentName ?? null, documentType).catch(() => undefined);
    }
    if (!scope.scoped) await this.pfe.ensureAssignmentLetter(String(internship.id)).catch(() => null);
    return res.document;
  }

  @Post(':id/documents/:docId/sign')
  async signDocument(@Param('id') id: string, @Param('docId') docId: string, @Body() body: { signedBy?: string }) {
    const scope = await this.scope.resolve();
    const internship = await this.ownedInternship(id);
    await this.access.assertMay(scope, internship, ['staff', 'student']);
    await this.assertDocumentBelongsTo(docId, internship.id);
    const ctx = this.context.get();
    const fallback = ctx.role === 'Student' ? 'Élève' : ctx.role === 'Parent' ? 'Parent' : 'Équipe administrative';
    const signer = (body.signedBy && body.signedBy.trim()) ? body.signedBy.trim().slice(0, 200) : fallback;
    const res = await this.call('signDocument', { id: docId, signedBy: signer });
    return res.document;
  }

  @Get('documents/:docId/file')
  async documentFile(@Param('docId') docId: string, @Res() res: any) {
    // Ownership first: a document id alone must never be enough to read someone's paperwork.
    const { internshipId } = await this.call('getDocumentInternship', { id: docId });
    if (!internshipId) throw new NotFoundException('document not found');
    await this.ownedInternship(String(internshipId), { jury: true });
    const { file, filename } = await this.call('getDocumentFile', { id: docId });
    if (!file) throw new NotFoundException('document file not found');
    const buf = Buffer.from(file as string, 'base64');
    for (const [k, v] of Object.entries(downloadHeaders(buf, filename as string | null))) res.setHeader(k, v);
    res.end(buf);
  }

  @Delete('documents/:docId')
  async deleteDocument(@Param('docId') docId: string) {
    const { internshipId } = await this.call('getDocumentInternship', { id: docId });
    if (!internshipId) throw new NotFoundException('document not found');
    const scope = await this.scope.resolve();
    const internship = await this.ownedInternship(String(internshipId));
    await this.access.assertMay(scope, internship, ['staff', 'student']);
    assertStaffMayChangeFiles(scope, internship);
    return this.call('deleteDocument', { id: docId });
  }

  @Put(':id/report')
  async uploadReport(@Req() req: unknown, @Param('id') id: string, @Body() body: { filename: string; base64: string }) {
    const scope = await this.scope.resolve();
    const internship = await this.ownedInternship(id);
    await this.access.assertMay(scope, internship, ['staff', 'student']);
    assertStaffMayChangeFiles(scope, internship);
    assertUploadAllowed(req, this.context.get().tenantId, this.context.get().userId ?? null);
    const upload = validateUpload(body, REPORT_FORMATS);
    await scanUpload(upload.buffer);
    const res = await this.call('uploadReport', { id, filename: upload.filename, base64: upload.buffer.toString('base64') });
    // A student's report reaches the office (bell + validations queue), not only the file (QA M5).
    if (scope.scoped) await this.pfe.notifyStaff(String(internship.id), 'report_filed', res.internship?.studentName ?? null).catch(() => undefined);
    return res.internship;
  }

  @Get(':id/report/file')
  async reportFile(@Param('id') id: string, @Res() res: any) {
    const internship = await this.ownedInternship(id, { jury: true });
    // The report is confidential to the student, their supervisors, the jury and staff — not a parent.
    if ((await this.scope.resolve()).kind === 'parent') throw new NotFoundException('report not uploaded');
    const { file, filename } = await this.call('getReportFile', { id });
    if (!file) throw new NotFoundException('report not uploaded');
    const buf = Buffer.from(file as string, 'base64');
    for (const [k, v] of Object.entries(downloadHeaders(buf, (filename as string) ?? `report-${internship.id}.pdf`))) res.setHeader(k, v);
    res.end(buf);
  }

  /** A document id in the path must belong to the internship the caller was authorised on. */
  private async assertDocumentBelongsTo(docId: string, internshipId: string): Promise<void> {
    const { internshipId: owner } = await this.call('getDocumentInternship', { id: docId });
    if (!owner || String(owner) !== String(internshipId)) throw new NotFoundException('document not found');
  }

  /** Load the stage and make sure the caller may SEE it (a scoped caller gets a 404 for anyone else's). */
  private ownedInternship(id: string, opts: { jury?: boolean } = {}) {
    return this.access.owned(id, opts);
  }
}

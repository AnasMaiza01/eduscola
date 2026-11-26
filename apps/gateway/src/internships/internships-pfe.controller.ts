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
import { randomUUID } from 'crypto';
import { AuthGuard } from '../auth/auth.guard';
import { FeatureGuard } from '../auth/feature.guard';
import { Feature } from '../auth/feature.decorator';
import { Public } from '../auth/public.decorator';
import { CallerScope } from '../scope/scope.service';
import { InternshipsAccess } from './internships-access.service';
import { underReview } from './review-only';
import { InternshipsPfeService } from './internships-pfe.service';
import { InternshipsEnabledGuard } from './internships-enabled.guard';
import { STAGES_MANAGEMENT_PERMISSIONS } from '@eduscola/contracts';
import { StagesCan, StagesPermissionGuard } from './stages-policy.service';
import { FileLinkKind, signFileLink, verifyFileLink } from './file-links';
import { downloadHeaders } from './upload-safety';

/**
 * Internships — the five-phase PFE workflow (contracts/internship-pfe.ts).
 *
 * Registered BEFORE InternshipsController in the module so these static paths
 * (`settings`, `document-types`, `supervision/…`) are matched before its `:id`.
 * Same rule as there: every mutating route names who may call it; the business
 * rules themselves (period, quota, gates, PV own-row/lock) live in the plugin.
 */
@Controller('internships')
@UseGuards(AuthGuard, FeatureGuard, InternshipsEnabledGuard, StagesPermissionGuard)
@Feature('internships')
export class InternshipsPfeController {
  constructor(
    private readonly access: InternshipsAccess,
    private readonly pfe: InternshipsPfeService,
    private readonly bus: EventBus,
    private readonly context: RequestContextService,
  ) {}

  /** What the caller may see of a PV: staff all, a jury member per the hide-until-submitted rule, others after the lock. */
  private async pvViewer(scope: CallerScope, internshipId: string): Promise<{ kind: 'staff' | 'jury' | 'other'; teacherId: string | null }> {
    if (!scope.scoped) return { kind: 'staff', teacherId: null };
    if (scope.kind === 'teacher' && (await this.access.isJury(scope, internshipId))) return { kind: 'jury', teacherId: scope.teacherId ?? null };
    return { kind: 'other', teacherId: null };
  }

  // --- signed, short-lived file links ------------------------------------------------------
  /**
   * A link to ONE file the caller may read right now (same checks as the direct
   * download), valid a few minutes, bound to this tenant and this user. Opened in a
   * new tab without exposing the session token.
   */
  @Post('documents/:docId/link')
  async documentLink(@Param('docId') docId: string) {
    const { internshipId } = await this.access.call('getDocumentInternship', { id: docId });
    if (!internshipId) throw new NotFoundException('document not found');
    await this.access.owned(String(internshipId), { jury: true });
    return this.link('document', docId);
  }
  @Post(':id/report/link')
  async reportLink(@Param('id') id: string) {
    await this.access.owned(id, { jury: true });
    if ((await this.access.resolveScope()).kind === 'parent') throw new NotFoundException('report not uploaded');
    return this.link('report', id);
  }
  /** The current assignment letter (issued on the fly if it is owed). */
  @Post(':id/assignment-letter/link')
  async letterLink(@Param('id') id: string) {
    await this.access.owned(id);
    const docId = await this.pfe.ensureAssignmentLetter(id);
    if (!docId) throw new NotFoundException('the assignment letter is not issued yet');
    return this.link('document', docId);
  }
  private link(kind: FileLinkKind, id: string) {
    const c = this.context.get();
    const { token, expiresAt } = signFileLink({ t: c.tenantId, k: kind, i: String(id), u: c.userId ?? null });
    return { url: `/internships/files/${token}`, expiresAt };
  }

  @Public()
  @Get('files/:token')
  async signedFile(@Param('token') token: string, @Req() req: any, @Res() res: any) {
    const claims = verifyFileLink(token);
    if (!claims) throw new NotFoundException('this link is invalid or has expired');
    // On a tenant host, a link minted for another school is not found here.
    if (typeof req?.tenantCode === 'string' && req.tenantCode && req.tenantCode !== claims.t) throw new NotFoundException('this link is invalid or has expired');
    const r = await this.bus.request({
      targetPlugin: 'internships', operation: claims.k === 'report' ? 'getReportFile' : 'getDocumentFile', version: 1,
      tenantId: claims.t, source: 'gateway', correlationId: randomUUID(), payload: { id: claims.i },
    });
    const p = r.ok ? (r.payload as { file?: string | null; filename?: string | null }) : null;
    if (!p?.file) throw new NotFoundException('file not found');
    const buf = Buffer.from(p.file, 'base64');
    for (const [k, v] of Object.entries(downloadHeaders(buf, p.filename ?? (claims.k === 'report' ? `report-${claims.i}.pdf` : 'document')))) res.setHeader(k, v);
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.end(buf);
  }

  // --- daily journal reminders (also run by core's scheduler) ------------------------------
  /** Run today's journal reminders for THIS school now (idempotent: one per stage per day). */
  @StagesCan(...STAGES_MANAGEMENT_PERMISSIONS)
  @Post('journal/reminders/run')
  runReminders(@Body() body: Record<string, unknown>) {
    return this.access.call('pfe.journal.remind', { tenantId: this.context.get().tenantId, today: body?.today });
  }

  /** Company names this school already knows (directory + past stages), for the PFE form. */
  @Get('companies/suggest')
  suggestCompanies(@Query('q') q?: string) {
    return this.access.call('pfe.companies.suggest', { q: String(q ?? '').slice(0, 100) });
  }

  // --- permissions & UI contribution ----------------------------------------------------
  /** The caller's `stages.*` permissions and the menu / home / widgets they open (host filters on `can`). */
  @Get('ui')
  ui() {
    return this.access.policy.ui({
      // The jury space lists the caller's own defenses only: offered once they sit on one.
      jury: async () => {
        const scope = await this.access.resolveScope();
        if (scope.kind !== 'teacher' || !scope.teacherId) return false;
        const { internshipIds } = await this.access.call('pfe.jury.internships', { teacherId: scope.teacherId });
        return Array.isArray(internshipIds) && internshipIds.length > 0;
      },
      // QA L1: a Student account with no student record (a duplicate account) has no internship space:
      // it could neither see nor declare anything. An unscoped role holding the permission keeps it.
      studentRecord: async () => {
        const scope = await this.access.resolveScope();
        return !scope.scoped || (scope.kind === 'student' && !!scope.studentId);
      },
    });
  }

  /**
   * QA L12: the office verifies the company of a file and its supervisor's e-mail as one of that
   * company's contacts — what lets the company supervisor act on the file. Optional legal
   * representative and address complete the company record (printed on the convention).
   */
  @StagesCan('stages.encadrement.validate', 'stages.documents.validate')
  @Post(':id/company/verify')
  async verifyCompany(@Param('id') id: string, @Body() body: Record<string, unknown>) {
    const scope = await this.access.resolveScope();
    await this.access.assertMay(scope, await this.access.owned(id), ['staff']);
    await this.access.call('pfe.company.verify', { internshipId: id, legalRepresentative: body.legalRepresentative, address: body.address });
    return this.access.call('getById', { id });
  }

  /** QA L12: who read a file through the unverified fallback, newest first (staff report). */
  @StagesCan('stages.encadrement.validate', 'stages.documents.validate')
  @Get('company-fallback-accesses')
  fallbackAccesses(@Query('limit') limit?: string) {
    return this.access.call('pfe.company.fallbackAccesses', { limit: Number(limit) || 200 });
  }

  /** The school's role → permission matrix (installation defaults included). */
  @StagesCan('stages.config.manage')
  @Get('permissions')
  async permissionsMatrix() { return { roles: await this.access.policy.matrix() }; }

  @StagesCan('stages.config.manage')
  @Put('permissions/:roleId')
  async setPermissions(@Param('roleId') roleId: string, @Body() body: Record<string, unknown>) {
    return { role: await this.access.policy.setGrant(roleId, body.permissions) };
  }

  // --- configuration ---------------------------------------------------------------
  @StagesCan(...STAGES_MANAGEMENT_PERMISSIONS)
  @Get('settings')
  getSettings() { return this.access.call('pfe.settings.get', {}); }

  @StagesCan('stages.config.manage')
  @Put('settings')
  updateSettings(@Body() body: Record<string, unknown>) { return this.access.call('pfe.settings.update', { patch: body }); }

  /** Everyone uploading needs the labels / formats / limits. */
  @Get('document-types')
  async documentTypes(@Query('activeOnly') activeOnly?: string) {
    const scope = await this.access.resolveScope();
    return this.access.call('pfe.docTypes.list', { activeOnly: scope.scoped || activeOnly === 'true' });
  }
  @StagesCan('stages.config.manage')
  @Post('document-types')
  createDocumentType(@Body() body: Record<string, unknown>) { return this.access.call('pfe.docTypes.create', { ...body }); }
  @StagesCan('stages.config.manage')
  @Patch('document-types/:code')
  updateDocumentType(@Param('code') code: string, @Body() body: Record<string, unknown>) {
    return this.access.call('pfe.docTypes.update', { ...body, code });
  }
  @StagesCan('stages.config.manage')
  @Delete('document-types/:code')
  deleteDocumentType(@Param('code') code: string) { return this.access.call('pfe.docTypes.delete', { code }); }

  // --- phase 3: matching + quota -----------------------------------------------------------
  /** Teachers with their remaining capacity: staff (quota screen) and students (proposal picker). */
  @Get('supervision/teachers')
  async capacity() {
    const scope = await this.access.resolveScope();
    // A teacher sees their OWN load only (the "my quota" card), never colleagues'.
    if (scope.scoped && scope.kind === 'teacher' && scope.teacherId) {
      await this.access.policy.assertHas(['stages.encadrement.manage', 'stages.encadrement.propose']);
      const res = await this.access.call('pfe.supervision.capacity', { teacherIds: [scope.teacherId] });
      return { teachers: (res.teachers as any[]).filter((t) => String(t.teacherId) === String(scope.teacherId)) };
    }
    if (scope.scoped && scope.kind !== 'student') throw new ForbiddenException('your role may not list supervisor capacity');
    await this.access.policy.assertHas(scope.scoped ? ['stages.encadrement.propose'] : STAGES_MANAGEMENT_PERMISSIONS);
    const res = await this.access.call('pfe.supervision.capacity', {});
    // A student needs who has room, not the colleagues' loads.
    if (scope.scoped) return { teachers: (res.teachers as any[]).map((t) => ({ teacherId: t.teacherId, teacherName: t.teacherName, remaining: t.remaining })) };
    return res;
  }

  /**
   * Professional supervisors named on the school's files, with their account state (feedback #520).
   * Contact details students typed: staff only, never a scoped caller.
   */
  @Get('company-supervisors')
  async companySupervisors() {
    const scope = await this.access.resolveScope();
    if (scope.scoped) throw new ForbiddenException('only the administration sees the professional supervisors');
    await this.access.policy.assertHas(STAGES_MANAGEMENT_PERMISSIONS);
    return this.access.call('pfe.companySupervisors.list', {});
  }

  /**
   * Create the accounts still missing — for every approved file, or for one supervisor (`email`).
   * Same path as on approval: a new account gets a set-password link by mail, never a password;
   * a known e-mail is linked. Files approved before accounts were created for every type catch up here.
   */
  @StagesCan('stages.encadrement.validate')
  @Post('company-supervisors/accounts')
  async provisionCompanySupervisors(@Body() body: { email?: unknown }) {
    const scope = await this.access.resolveScope();
    if (scope.scoped) throw new ForbiddenException('only the administration creates professional supervisor accounts');
    const only = typeof body?.email === 'string' ? body.email.trim().toLowerCase() : '';
    const { supervisors, accountsEnabled } = await this.access.call('pfe.companySupervisors.list', {});
    if (!accountsEnabled) throw new BadRequestException('professional supervisor accounts are switched off in the internship settings');
    const ids = (supervisors as Array<{ email: string | null; missingInternshipIds: string[] }>)
      .filter((s) => s.email && (!only || s.email === only))
      .flatMap((s) => s.missingInternshipIds);
    const out = { created: 0, linked: 0, emailed: 0, failed: 0 };
    // One at a time: two files of the same supervisor must find the account the first one created.
    for (const id of ids) {
      const r = await this.pfe.provisionCompanySupervisor(id).catch(() => undefined);
      if (r === undefined) { out.failed += 1; continue; }
      if (!r) continue;
      if (r.created) out.created += 1; else out.linked += 1;
      if (r.emailed) out.emailed += 1;
    }
    return out;
  }

  /** Flow B: a teacher browses unassigned PFE students (minimal fields only). */
  @Get('supervision/unassigned')
  async unassigned() {
    const scope = await this.access.resolveScope();
    if (scope.scoped && (scope.kind !== 'teacher' || !scope.teacherId)) throw new ForbiddenException('only a teacher can browse unassigned students');
    await this.access.policy.assertHas(scope.scoped ? ['stages.encadrement.propose'] : STAGES_MANAGEMENT_PERMISSIONS);
    return this.access.call('pfe.supervision.unassigned', { teacherId: scope.teacherId ?? '' });
  }

  /** The dossiers whose jury the calling teacher sits on (they may not be their supervision). */
  @Get('jury')
  async myJuries() {
    const scope = await this.access.resolveScope();
    if (scope.kind !== 'teacher' || !scope.teacherId) throw new ForbiddenException('only a teacher sits on a jury');
    await this.access.policy.assertHas('stages.pv.note');
    const { internshipIds } = await this.access.call('pfe.jury.internships', { teacherId: scope.teacherId });
    const internships = [];
    for (const id of (internshipIds as string[]) ?? []) internships.push((await this.access.call('getById', { id })).internship);
    return { internships };
  }

  /**
   * Staff validations desk: pending documents, follow-up defense requests and PVs
   * ready to validate across the school. Lists every student's name, so a scoped
   * caller (teacher, student, company) is refused even if a role grants them a
   * management permission.
   */
  @Get('validations')
  async validationsQueue() {
    const scope = await this.access.resolveScope();
    if (scope.scoped) throw new ForbiddenException('only the administration sees the validation queues');
    await this.access.policy.assertHas(STAGES_MANAGEMENT_PERMISSIONS);
    return this.access.call('pfe.validations.queue', {});
  }

  @Get('supervision-requests')
  async listRequests(@Query('status') status?: string, @Query('internshipId') internshipId?: string) {
    const scope = await this.access.resolveScope();
    if (!scope.scoped) {
      await this.access.policy.assertHas(STAGES_MANAGEMENT_PERMISSIONS);
      return this.access.call('pfe.supervision.list', { status, internshipId });
    }
    if (scope.kind === 'teacher' && scope.teacherId) {
      await this.access.policy.assertHas(['stages.encadrement.manage', 'stages.encadrement.propose']);
      // Read-only for the teacher: the proposals naming them and the ones they filed.
      return this.access.call('pfe.supervision.list', { status, internshipId, teacherId: scope.teacherId });
    }
    if (scope.kind === 'student' && internshipId) {
      await this.access.policy.assertHas('stages.dossier.own');
      await this.access.owned(internshipId);
      return this.access.call('pfe.supervision.list', { status, internshipId });
    }
    throw new ForbiddenException('your role may not list supervision requests');
  }

  /**
   * Only the administration (`stages.encadrement.validate`) decides a supervision: a
   * teacher proposes, never accepts — not even a proposal that names them. Validation
   * is where the quota is enforced (plugin, transactionally) and assigns the supervisor.
   */
  @StagesCan('stages.encadrement.validate')
  @Post('supervision-requests/:rid/decide')
  async decideRequest(@Param('rid') rid: string, @Body() body: Record<string, unknown>) {
    const scope = await this.access.resolveScope();
    if (scope.scoped) throw new ForbiddenException('only the administration validates a supervision');
    const { request } = await this.access.call('pfe.supervision.decide', { id: rid, decision: body.decision, reason: body.reason });
    const { internship } = await this.access.call('getById', { id: request.internshipId });
    const student = await this.pfe.studentContact(request.studentId);
    const teacher = await this.pfe.teacherContact(request.teacherId);
    const w = await this.pfe.words();
    const vars = {
      studentName: student.name ?? '', teacherName: teacher.name ?? '', subject: internship.subject,
      decision: request.status === 'validated' ? w.validated : w.rejected, reason: request.reason ?? '',
    };
    // In the background, like the document decisions (QA T4: decisions waited on the mail server).
    void Promise.all([
      this.pfe.mail('supervision_decided', student.email, { ...vars, recipientName: student.name ?? '' }),
      this.pfe.mail('supervision_decided', teacher.email, { ...vars, recipientName: teacher.name ?? '' }),
    ]).catch(() => undefined);
    if (request.status === 'validated') await this.pfe.ensureAssignmentLetter(request.internshipId).catch(() => null);
    return { request };
  }

  /** The initiator (student owner / requesting teacher) or staff withdraw a pending request. */
  @Post('supervision-requests/:rid/withdraw')
  async withdrawRequest(@Param('rid') rid: string) {
    const scope = await this.access.resolveScope();
    const { request } = await this.access.call('pfe.supervision.get', { id: rid });
    if (scope.scoped) {
      const mine =
        (scope.kind === 'teacher' && request.initiator === 'teacher' && String(request.teacherId) === String(scope.teacherId)) ||
        (scope.kind === 'student' && request.initiator === 'student' && scope.studentIds.has(String(request.studentId)));
      if (!mine) throw new NotFoundException('supervision request not found');
    } else {
      await this.access.policy.assertHas('stages.encadrement.validate');
    }
    return this.access.call('pfe.supervision.withdraw', { id: rid });
  }

  @StagesCan('stages.encadrement.validate')
  @Put('teachers/:teacherId/quota')
  setQuota(@Param('teacherId') teacherId: string, @Body() body: Record<string, unknown>) {
    return this.access.call('pfe.quota.set', { teacherId, maxStudents: body.maxStudents === undefined ? null : body.maxStudents });
  }

  // --- defenses addressed by id --------------------------------------------------------------
  private async defenseInternship(did: string) {
    const { defense } = await this.access.call('pfe.defenses.get', { id: did });
    return { defense, internship: await this.access.owned(String(defense.internshipId)) };
  }

  @Post('defenses/:did/decide')
  async decideDefense(@Param('did') did: string, @Body() body: Record<string, unknown>) {
    const scope = await this.access.resolveScope();
    const { internship } = await this.defenseInternship(did);
    await this.access.assertMay(scope, internship, ['staff'], { staff: 'stages.soutenance.plan' });
    const { defense } = await this.access.call('pfe.defenses.decide', {
      id: did, decision: body.decision, reason: body.reason, scheduledAt: body.scheduledAt, location: body.location, jury: body.jury,
    });
    const student = await this.pfe.studentContact(internship.studentId);
    const w = await this.pfe.words();
    const kind = defense.kind === 'mid_term' ? w.midTerm : w.final;
    await this.pfe.mail('defense_decided', student.email, {
      studentName: student.name ?? '', kind, decision: defense.status === 'accepted' ? w.accepted : w.rejected, reason: defense.reason ?? '',
    });
    if (defense.status === 'accepted') await this.pfe.mailDefenseScheduled(internship, defense).catch(() => undefined);
    return { defense };
  }
  @Post('defenses/:did/schedule')
  async scheduleDefense(@Param('did') did: string, @Body() body: Record<string, unknown>) {
    const scope = await this.access.resolveScope();
    const { internship } = await this.defenseInternship(did);
    await this.access.assertMay(scope, internship, ['staff'], { staff: 'stages.soutenance.plan' });
    const res = await this.access.call('pfe.defenses.schedule', { id: did, scheduledAt: body.scheduledAt, location: body.location });
    await this.pfe.mailDefenseScheduled(internship, res.defense).catch(() => undefined);
    return res;
  }
  @Post('defenses/:did/held')
  async heldDefense(@Param('did') did: string) {
    const scope = await this.access.resolveScope();
    await this.access.assertMay(scope, (await this.defenseInternship(did)).internship, ['staff'], { staff: 'stages.soutenance.plan' });
    return this.access.call('pfe.defenses.held', { id: did });
  }
  @Post('defenses/:did/withdraw')
  async withdrawDefense(@Param('did') did: string) {
    const scope = await this.access.resolveScope();
    await this.access.assertMay(scope, (await this.defenseInternship(did)).internship, ['staff', 'student'], { staff: 'stages.soutenance.plan' });
    return this.access.call('pfe.defenses.withdraw', { id: did });
  }

  // --- per internship ----------------------------------------------------------------------
  @Get(':id/pfe')
  async overview(@Param('id') id: string) {
    await this.access.owned(id, { jury: true });
    const scope = await this.access.resolveScope();
    const { pfe } = await this.access.call('pfe.overview', { internshipId: id, viewer: await this.pvViewer(scope, id) });
    // Lets the screen find the caller's own PV line; the write route never trusts it.
    return { pfe: { ...pfe, viewerTeacherId: scope.kind === 'teacher' ? scope.teacherId : null } };
  }

  /** Phase 2: the student's PFE form (staff may complete it too). Speciality is copied server-side, never sent. */
  @Put(':id/pfe-form')
  async saveForm(@Param('id') id: string, @Body() body: Record<string, unknown>) {
    const scope = await this.access.resolveScope();
    const internship = await this.access.owned(id);
    await this.access.assertMay(scope, internship, ['staff', 'student'], { staff: 'stages.documents.validate' });
    // The PFE form is what the student declares: under validation staff review it, they don't rewrite it (feedback #644).
    if (!scope.scoped && underReview(internship)) throw new ForbiddenException('request under review: only the student corrects the PFE form — send it back for changes');
    const { speciality: _ignored, ...form } = body;
    await this.pfe.assertSupervisorNotStudentAccount((form.companySupervisor as { email?: unknown } | undefined)?.email);
    await this.access.call('pfe.form.save', { ...form, internshipId: id });
    return this.access.call('getById', { id });
  }

  /** Phase 1: staff validate / reject one uploaded document; the letter follows the last validation. */
  @Post(':id/documents/:docId/review')
  async reviewDocument(@Param('id') id: string, @Param('docId') docId: string, @Body() body: Record<string, unknown>) {
    const scope = await this.access.resolveScope();
    await this.access.assertMay(scope, await this.access.owned(id), ['staff'], { staff: 'stages.documents.validate' });
    const { internshipId: owner } = await this.access.call('getDocumentInternship', { id: docId });
    if (!owner || String(owner) !== String(id)) throw new NotFoundException('document not found');
    const res = await this.access.call('pfe.documents.review', { documentId: docId, decision: body.decision, reason: body.reason });
    // The student's e-mail goes in the background: waiting on the mail server made every decision take
    // seconds, and clicks made meanwhile were lost (QA T4). Best-effort, as before.
    void this.pfe.mailDocumentReviewed(String(res.studentId), String(res.kind), String(body.decision), (body.reason as string) ?? '').catch(() => undefined);
    const letterDocumentId = res.letterDue ? await this.pfe.ensureAssignmentLetter(id) : null;
    return { ok: true, letterDocumentId, letterAction: res.letterAction };
  }

  @Get(':id/assignment-letter')
  async assignmentLetter(@Param('id') id: string, @Res() res: any) {
    await this.access.owned(id);
    const docId = await this.pfe.ensureAssignmentLetter(id);
    if (!docId) throw new NotFoundException('the assignment letter is not issued yet');
    const { file, filename } = await this.access.call('getDocumentFile', { id: docId });
    const buf = Buffer.from(file as string, 'base64');
    for (const [k, v] of Object.entries(downloadHeaders(buf, filename as string))) res.setHeader(k, v);
    res.end(buf);
  }

  /** Staff ask for a new version of the letter (the previous one is kept); issued at once if the paperwork is complete. */
  @Post(':id/assignment-letter/regenerate')
  async regenerateLetter(@Param('id') id: string, @Body() body: Record<string, unknown>) {
    const scope = await this.access.resolveScope();
    await this.access.assertMay(scope, await this.access.owned(id), ['staff'], { staff: 'stages.documents.validate' });
    await this.access.call('pfe.letter.markStale', { internshipId: id, reason: body.reason });
    const documentId = await this.pfe.ensureAssignmentLetter(id);
    return { documentId, state: await this.access.call('pfe.letter.state', { internshipId: id }) };
  }

  /**
   * Flow A (student proposes a teacher), flow B (a teacher selects this student),
   * or the administration files a proposal itself. A CHANGE of supervisor is a
   * proposal like any other: it takes effect only once validated.
   */
  @Post(':id/supervision-requests')
  async requestSupervision(@Param('id') id: string, @Body() body: Record<string, unknown>) {
    const scope = await this.access.resolveScope();
    if (scope.kind === 'student') {
      await this.access.assertMay(scope, await this.access.owned(id), ['student'], { student: 'stages.encadrement.propose' });
      if (!body.teacherId) throw new BadRequestException('teacherId is required');
      const res = await this.access.call('pfe.supervision.request', { internshipId: id, teacherId: body.teacherId, initiator: 'student' });
      const { internship } = await this.access.call('getById', { id });
      await this.pfe.notifySupervisionProposal(res.request, internship);
      return res;
    }
    // A teacher cannot SEE an unassigned stage through the normal scope; the plugin only
    // accepts the request for a stage without a supervisor, and only for the caller themself.
    if (scope.kind === 'teacher' && scope.teacherId) {
      await this.access.policy.assertHas('stages.encadrement.propose');
      return this.access.call('pfe.supervision.request', { internshipId: id, teacherId: scope.teacherId, initiator: 'teacher' });
    }
    if (!scope.scoped) {
      await this.access.policy.assertHas('stages.encadrement.validate');
      await this.access.owned(id);
      if (!body.teacherId) throw new BadRequestException('teacherId is required');
      return this.access.call('pfe.supervision.request', { internshipId: id, teacherId: body.teacherId, initiator: 'staff' });
    }
    throw new ForbiddenException('only a student, a teacher or the administration can propose a supervision');
  }

  // --- phase 4 ------------------------------------------------------------------------------
  @Get(':id/progress')
  async progress(@Param('id') id: string) {
    await this.access.owned(id, { jury: true });
    return this.access.call('pfe.progress.get', { internshipId: id });
  }

  @Get(':id/milestones')
  async milestones(@Param('id') id: string) {
    await this.access.owned(id, { jury: true });
    return this.access.call('pfe.milestones.list', { internshipId: id });
  }

  /** The student enters the tasks of the specifications; the academic supervisor and staff may too. */
  private async assertMayPlan(id: string): Promise<void> {
    const scope = await this.access.resolveScope();
    const internship = await this.access.owned(id);
    await this.access.assertMay(scope, internship, ['staff', 'supervisor', 'student']);
  }
  /** The company supervisor validates a task (staff too; the academic supervisor when the school allows it). */
  @Post(':id/milestones/:mid/validate')
  async validateMilestone(@Param('id') id: string, @Param('mid') mid: string, @Body() body: Record<string, unknown>) {
    const scope = await this.access.resolveScope();
    const internship = await this.access.owned(id);
    const academic = (await this.pfe.settings()).tasks.academicMayValidate;
    await this.access.assertMay(scope, internship, academic ? ['staff', 'company', 'supervisor'] : ['staff', 'company'], { company: 'stages.journal.validate', supervisor: 'stages.journal.validate' });
    // Validating a task is the company's; the office doing it acts ON BEHALF of the company, says why, and it is recorded so (QA M4).
    return this.access.call('pfe.milestones.validate', { internshipId: id, milestoneId: mid, validated: body.validated !== false, reason: body.reason, onBehalf: !scope.scoped });
  }
  @Post(':id/milestones')
  async createMilestone(@Param('id') id: string, @Body() body: Record<string, unknown>) {
    await this.assertMayPlan(id);
    return this.access.call('pfe.milestones.create', { ...body, internshipId: id });
  }
  @Patch(':id/milestones/:mid')
  async updateMilestone(@Param('id') id: string, @Param('mid') mid: string, @Body() body: Record<string, unknown>) {
    await this.assertMayPlan(id);
    return this.access.call('pfe.milestones.update', { ...body, internshipId: id, milestoneId: mid });
  }
  @Delete(':id/milestones/:mid')
  async deleteMilestone(@Param('id') id: string, @Param('mid') mid: string) {
    await this.assertMayPlan(id);
    return this.access.call('pfe.milestones.delete', { internshipId: id, milestoneId: mid });
  }

  @Post(':id/journal')
  async createJournal(@Param('id') id: string, @Body() body: Record<string, unknown>) {
    const scope = await this.access.resolveScope();
    const internship = await this.access.owned(id);
    if (scope.kind !== 'student') throw new ForbiddenException('only the student writes the journal');
    await this.access.assertMay(scope, internship, ['student'], { student: 'stages.journal.write' });
    return this.access.call('pfe.journal.create', { ...body, internshipId: id, studentId: String(internship.studentId) });
  }
  @Patch(':id/journal/:entryId')
  async updateJournal(@Param('id') id: string, @Param('entryId') entryId: string, @Body() body: Record<string, unknown>) {
    const scope = await this.access.resolveScope();
    const internship = await this.access.owned(id);
    if (scope.kind !== 'student') throw new ForbiddenException('only the student writes the journal');
    await this.access.assertMay(scope, internship, ['student'], { student: 'stages.journal.write' });
    return this.access.call('pfe.journal.update', { ...body, internshipId: id, entryId, studentId: String(internship.studentId) });
  }

  /** The daily journal (entries, what is still editable, the supervisors' comments). */
  @Get(':id/journal')
  async listJournal(@Param('id') id: string) {
    await this.access.owned(id, { jury: true });
    return this.access.call('pfe.journal.list', { internshipId: id });
  }
  /** Both supervisors (academic, company) and staff comment an entry; the author's role is the session's. */
  @Post(':id/journal/:entryId/comments')
  async commentJournal(@Param('id') id: string, @Param('entryId') entryId: string, @Body() body: Record<string, unknown>) {
    const scope = await this.access.resolveScope();
    await this.access.assertMay(scope, await this.access.owned(id), ['staff', 'supervisor', 'company']);
    const authorRole = !scope.scoped ? 'staff' : scope.kind === 'company' ? 'company' : 'academic';
    return this.access.call('pfe.journal.comment', { internshipId: id, entryId, body: body.body, authorRole });
  }
  /**
   * Validate every entry still awaiting review in one act — same callers as one entry's review
   * (`PATCH :id/logbook/:entryId/review`): staff, the academic supervisor, the company supervisor
   * when the school allows it. The reviewer is stamped from the session.
   */
  @Post(':id/journal/validate-all')
  async validateAllJournal(@Param('id') id: string) {
    const scope = await this.access.resolveScope();
    const internship = await this.access.owned(id);
    const companyMay = scope.kind === 'company' && (await this.pfe.settings()).journal.companyMayValidate;
    await this.access.assertMay(scope, internship, companyMay ? ['staff', 'supervisor', 'company'] : ['staff', 'supervisor'], { supervisor: 'stages.journal.validate', company: 'stages.journal.validate' });
    return this.access.call('pfe.journal.validateAll', { internshipId: id });
  }
  /** Locking an entry is the administration's, with a reason: nothing else locks it (feedback #668). */
  @Post(':id/journal/:entryId/lock')
  async lockJournal(@Param('id') id: string, @Param('entryId') entryId: string, @Body() body: Record<string, unknown>) {
    const scope = await this.access.resolveScope();
    await this.access.assertMay(scope, await this.access.owned(id), ['staff'], { staff: 'stages.documents.validate' });
    return this.access.call('pfe.journal.lock', { internshipId: id, entryId, reason: body.reason });
  }
  /** Unlocking a locked entry is the administration's, with a reason. */
  @Post(':id/journal/:entryId/unlock')
  async unlockJournal(@Param('id') id: string, @Param('entryId') entryId: string, @Body() body: Record<string, unknown>) {
    const scope = await this.access.resolveScope();
    await this.access.assertMay(scope, await this.access.owned(id), ['staff'], { staff: 'stages.documents.validate' });
    return this.access.call('pfe.journal.unlock', { internshipId: id, entryId, reason: body.reason });
  }

  /** The company supervisor gives (or withdraws, with a reason) the company's authorization; staff may record it. */
  @Post(':id/company-authorization')
  async companyAuthorization(@Param('id') id: string, @Body() body: Record<string, unknown>) {
    const scope = await this.access.resolveScope();
    await this.access.assertMay(scope, await this.access.owned(id), ['staff', 'company'], { company: 'stages.autorisation.give' });
    await this.access.call('pfe.companyAuth.set', {
      internshipId: id, authorized: body.authorized, reason: body.reason, source: scope.kind === 'company' ? 'supervisor' : 'staff',
      onBehalf: scope.kind !== 'company',
    });
    return this.access.call('pfe.overview', { internshipId: id });
  }

  @Get(':id/defenses')
  async defenses(@Param('id') id: string) {
    await this.access.owned(id, { jury: true });
    return this.access.call('pfe.defenses.list', { internshipId: id });
  }
  /** The student requests the optional mid-term defense (the plugin checks progress + authorization). */
  @Post(':id/defenses')
  async requestDefense(@Param('id') id: string) {
    const scope = await this.access.resolveScope();
    await this.access.assertMay(scope, await this.access.owned(id), ['student']);
    return this.access.call('pfe.defenses.request', { internshipId: id, kind: 'mid_term' });
  }
  @Post(':id/defenses/final')
  async scheduleFinal(@Param('id') id: string, @Body() body: Record<string, unknown>) {
    const scope = await this.access.resolveScope();
    const internship = await this.access.owned(id);
    await this.access.assertMay(scope, internship, ['staff'], { staff: 'stages.soutenance.plan' });
    const res = await this.access.call('pfe.defenses.create', { internshipId: id, scheduledAt: body.scheduledAt, location: body.location, jury: body.jury });
    await this.pfe.mailDefenseScheduled(internship, res.defense).catch(() => undefined);
    return res;
  }

  // --- phase 5: PV --------------------------------------------------------------------------
  @Get(':id/pv')
  async getPv(@Param('id') id: string) {
    await this.access.owned(id, { jury: true });
    return this.access.call('pfe.pv.get', { internshipId: id, viewer: await this.pvViewer(await this.access.resolveScope(), id) });
  }
  @Put(':id/pv/jury')
  async setJury(@Param('id') id: string, @Body() body: Record<string, unknown>) {
    const scope = await this.access.resolveScope();
    await this.access.assertMay(scope, await this.access.owned(id), ['staff'], { staff: 'stages.soutenance.plan' });
    return this.access.call('pfe.pv.setJury', { internshipId: id, members: body.members });
  }
  /** A jury member's own line; the teacher id is the caller's, never the body's. */
  @Put(':id/pv/my-row')
  async saveMyRow(@Param('id') id: string, @Body() body: Record<string, unknown>) {
    const scope = await this.access.resolveScope();
    const internship = await this.access.owned(id, { jury: true });
    await this.access.assertMay(scope, internship, ['jury']);
    return this.access.call('pfe.pv.saveRow', {
      internshipId: id, teacherId: scope.teacherId, scores: body.scores, grade: body.grade, comment: body.comment, submit: body.submit === true,
    });
  }
  @Post(':id/pv/lock')
  async lockPv(@Param('id') id: string, @Body() body: Record<string, unknown>) {
    const scope = await this.access.resolveScope();
    await this.access.assertMay(scope, await this.access.owned(id), ['staff'], { staff: 'stages.pv.validate' });
    const res = await this.access.call('pfe.pv.lock', { internshipId: id, override: body.override === true, reason: body.reason });
    await this.pfe.afterPvLocked(id, res.pv).catch(() => undefined);
    return this.access.call('pfe.pv.get', { internshipId: id, viewer: { kind: 'staff' } });
  }
  /** Reopening a validated PV: Admin/Manager, a written reason, audited; the jury submits again. */
  @Post(':id/pv/reopen')
  async reopenPv(@Param('id') id: string, @Body() body: Record<string, unknown>) {
    const scope = await this.access.resolveScope();
    await this.access.assertMay(scope, await this.access.owned(id), ['staff'], { staff: 'stages.pv.validate' });
    return this.access.call('pfe.pv.reopen', { internshipId: id, reason: body.reason });
  }
  @Get(':id/pv.pdf')
  async pvPdf(@Param('id') id: string, @Res() res: any) {
    await this.access.owned(id, { jury: true });
    const scope = await this.access.resolveScope();
    const viewer = await this.pvViewer(scope, id);
    const { pv } = await this.access.call('pfe.pv.get', { internshipId: id, viewer });
    if (!pv) throw new NotFoundException('PV not found');
    // A draft PV is for the administration and the jury only.
    if (pv.status !== 'locked' && viewer.kind === 'other') throw new NotFoundException('PV not found');
    let buf: Buffer;
    let filename = `pv-soutenance-${id}.pdf`;
    if (pv.status === 'locked') {
      if (!pv.documentId) await this.pfe.afterPvLocked(id, pv);
      const fresh = (await this.access.call('pfe.pv.get', { internshipId: id, viewer: { kind: 'staff' } })).pv;
      const file = await this.access.call('getDocumentFile', { id: fresh.documentId });
      buf = Buffer.from(file.file as string, 'base64');
      filename = file.filename ?? filename;
    } else {
      buf = await this.pfe.renderPv(id, pv);
      filename = `pv-soutenance-${id}-projet.pdf`;
    }
    for (const [k, v] of Object.entries(downloadHeaders(buf, filename))) res.setHeader(k, v);
    res.end(buf);
  }
}

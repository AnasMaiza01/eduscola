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
  Res,
  UseGuards,
} from '@nestjs/common';
import { INTERNSHIP_PRESTART_STATUSES } from '@eduscola/contracts';
import { AuthGuard } from '../auth/auth.guard';
import { FeatureGuard } from '../auth/feature.guard';
import { Feature } from '../auth/feature.decorator';
import { RolesGuard } from '../auth/roles.guard';
import { Roles } from '../auth/roles.decorator';
import { InternshipsAccess } from './internships-access.service';
import { InternshipsPfeService } from './internships-pfe.service';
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
@UseGuards(AuthGuard, FeatureGuard)
@Feature('internships')
export class InternshipsPfeController {
  constructor(
    private readonly access: InternshipsAccess,
    private readonly pfe: InternshipsPfeService,
  ) {}

  // --- configuration ---------------------------------------------------------------
  @UseGuards(RolesGuard)
  @Roles('Admin', 'Manager')
  @Get('settings')
  getSettings() { return this.access.call('pfe.settings.get', {}); }

  @UseGuards(RolesGuard)
  @Roles('Admin')
  @Put('settings')
  updateSettings(@Body() body: Record<string, unknown>) { return this.access.call('pfe.settings.update', { patch: body }); }

  /** Everyone uploading needs the labels / formats / limits. */
  @Get('document-types')
  async documentTypes(@Query('activeOnly') activeOnly?: string) {
    const scope = await this.access.resolveScope();
    return this.access.call('pfe.docTypes.list', { activeOnly: scope.scoped || activeOnly === 'true' });
  }
  @UseGuards(RolesGuard)
  @Roles('Admin')
  @Post('document-types')
  createDocumentType(@Body() body: Record<string, unknown>) { return this.access.call('pfe.docTypes.create', { ...body }); }
  @UseGuards(RolesGuard)
  @Roles('Admin')
  @Patch('document-types/:code')
  updateDocumentType(@Param('code') code: string, @Body() body: Record<string, unknown>) {
    return this.access.call('pfe.docTypes.update', { ...body, code });
  }
  @UseGuards(RolesGuard)
  @Roles('Admin')
  @Delete('document-types/:code')
  deleteDocumentType(@Param('code') code: string) { return this.access.call('pfe.docTypes.delete', { code }); }

  // --- phase 3: matching + quota -----------------------------------------------------------
  /** Teachers with their remaining capacity: staff (quota screen) and students (proposal picker). */
  @Get('supervision/teachers')
  async capacity() {
    const scope = await this.access.resolveScope();
    if (scope.scoped && scope.kind !== 'student') throw new ForbiddenException('your role may not list supervisor capacity');
    const res = await this.access.call('pfe.supervision.capacity', {});
    // A student needs who has room, not the colleagues' loads.
    if (scope.scoped) return { teachers: (res.teachers as any[]).map((t) => ({ teacherId: t.teacherId, teacherName: t.teacherName, remaining: t.remaining })) };
    return res;
  }

  /** Flow B: a teacher browses unassigned PFE students (minimal fields only). */
  @Get('supervision/unassigned')
  async unassigned() {
    const scope = await this.access.resolveScope();
    if (scope.scoped && (scope.kind !== 'teacher' || !scope.teacherId)) throw new ForbiddenException('only a teacher can browse unassigned students');
    return this.access.call('pfe.supervision.unassigned', { teacherId: scope.teacherId ?? '' });
  }

  /** The dossiers whose jury the calling teacher sits on (they may not be their supervision). */
  @Get('jury')
  async myJuries() {
    const scope = await this.access.resolveScope();
    if (scope.kind !== 'teacher' || !scope.teacherId) throw new ForbiddenException('only a teacher sits on a jury');
    const { internshipIds } = await this.access.call('pfe.jury.internships', { teacherId: scope.teacherId });
    const internships = [];
    for (const id of (internshipIds as string[]) ?? []) internships.push((await this.access.call('getById', { id })).internship);
    return { internships };
  }

  @Get('supervision-requests')
  async listRequests(@Query('status') status?: string, @Query('internshipId') internshipId?: string) {
    const scope = await this.access.resolveScope();
    if (!scope.scoped) return this.access.call('pfe.supervision.list', { status, internshipId });
    if (scope.kind === 'teacher' && scope.teacherId) return this.access.call('pfe.supervision.list', { status, internshipId, teacherId: scope.teacherId });
    if (scope.kind === 'student' && internshipId) {
      await this.access.owned(internshipId);
      return this.access.call('pfe.supervision.list', { status, internshipId });
    }
    throw new ForbiddenException('your role may not list supervision requests');
  }

  /** Staff decide; validation is where the quota is enforced (plugin, transactionally). */
  @Post('supervision-requests/:rid/decide')
  async decideRequest(@Param('rid') rid: string, @Body() body: Record<string, unknown>) {
    const scope = await this.access.resolveScope();
    if (scope.scoped) throw new ForbiddenException('only the administration validates a supervision');
    const { request } = await this.access.call('pfe.supervision.decide', { id: rid, decision: body.decision, reason: body.reason });
    const { internship } = await this.access.call('getById', { id: request.internshipId });
    const student = await this.pfe.studentContact(request.studentId);
    const teacher = await this.pfe.teacherContact(request.teacherId);
    const vars = {
      studentName: student.name ?? '', teacherName: teacher.name ?? '', subject: internship.subject,
      decision: request.status === 'validated' ? 'validée' : 'refusée', reason: request.reason ?? '',
    };
    await this.pfe.mail('supervision_decided', student.email, { ...vars, recipientName: student.name ?? '' });
    await this.pfe.mail('supervision_decided', teacher.email, { ...vars, recipientName: teacher.name ?? '' });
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
    }
    return this.access.call('pfe.supervision.withdraw', { id: rid });
  }

  @UseGuards(RolesGuard)
  @Roles('Admin')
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
    await this.access.assertMay(scope, internship, ['staff']);
    const { defense } = await this.access.call('pfe.defenses.decide', { id: did, decision: body.decision, reason: body.reason });
    const student = await this.pfe.studentContact(internship.studentId);
    await this.pfe.mail('defense_decided', student.email, {
      studentName: student.name ?? '', kind: defense.kind === 'mid_term' ? 'de mi-parcours' : 'finale',
      decision: defense.status === 'accepted' ? 'acceptée' : 'refusée', reason: defense.reason ?? '',
    });
    return { defense };
  }
  @Post('defenses/:did/schedule')
  async scheduleDefense(@Param('did') did: string, @Body() body: Record<string, unknown>) {
    const scope = await this.access.resolveScope();
    await this.access.assertMay(scope, (await this.defenseInternship(did)).internship, ['staff']);
    return this.access.call('pfe.defenses.schedule', { id: did, scheduledAt: body.scheduledAt, location: body.location });
  }
  @Post('defenses/:did/held')
  async heldDefense(@Param('did') did: string) {
    const scope = await this.access.resolveScope();
    await this.access.assertMay(scope, (await this.defenseInternship(did)).internship, ['staff']);
    return this.access.call('pfe.defenses.held', { id: did });
  }
  @Post('defenses/:did/withdraw')
  async withdrawDefense(@Param('did') did: string) {
    const scope = await this.access.resolveScope();
    await this.access.assertMay(scope, (await this.defenseInternship(did)).internship, ['staff', 'student']);
    return this.access.call('pfe.defenses.withdraw', { id: did });
  }

  // --- per internship ----------------------------------------------------------------------
  @Get(':id/pfe')
  async overview(@Param('id') id: string) {
    await this.access.owned(id, { jury: true });
    const scope = await this.access.resolveScope();
    const { pfe } = await this.access.call('pfe.overview', { internshipId: id });
    // Lets the screen find the caller's own PV line; the write route never trusts it.
    return { pfe: { ...pfe, viewerTeacherId: scope.kind === 'teacher' ? scope.teacherId : null } };
  }

  /** Phase 2: the student's PFE form (staff may complete it too). Speciality is copied server-side, never sent. */
  @Put(':id/pfe-form')
  async saveForm(@Param('id') id: string, @Body() body: Record<string, unknown>) {
    const scope = await this.access.resolveScope();
    await this.access.assertMay(scope, await this.access.owned(id), ['staff', 'student']);
    const { speciality: _ignored, ...form } = body;
    await this.access.call('pfe.form.save', { ...form, internshipId: id });
    return this.access.call('getById', { id });
  }

  /** Phase 1: staff validate / reject one uploaded document; the letter follows the last validation. */
  @Post(':id/documents/:docId/review')
  async reviewDocument(@Param('id') id: string, @Param('docId') docId: string, @Body() body: Record<string, unknown>) {
    const scope = await this.access.resolveScope();
    await this.access.assertMay(scope, await this.access.owned(id), ['staff']);
    const { internshipId: owner } = await this.access.call('getDocumentInternship', { id: docId });
    if (!owner || String(owner) !== String(id)) throw new NotFoundException('document not found');
    const res = await this.access.call('pfe.documents.review', { documentId: docId, decision: body.decision, reason: body.reason });
    const letterDocumentId = res.letterDue ? await this.pfe.ensureAssignmentLetter(id) : null;
    return { ok: true, letterDocumentId };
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

  /** Flow A (student proposes a teacher) or flow B (a teacher selects this student). */
  @Post(':id/supervision-requests')
  async requestSupervision(@Param('id') id: string, @Body() body: Record<string, unknown>) {
    const scope = await this.access.resolveScope();
    if (scope.kind === 'student') {
      await this.access.assertMay(scope, await this.access.owned(id), ['student']);
      if (!body.teacherId) throw new BadRequestException('teacherId is required');
      return this.access.call('pfe.supervision.request', { internshipId: id, teacherId: body.teacherId, initiator: 'student' });
    }
    // A teacher cannot SEE an unassigned stage through the normal scope; the plugin only
    // accepts the request for an unassigned PFE dossier, and only for the caller themself.
    if (scope.kind === 'teacher' && scope.teacherId) {
      return this.access.call('pfe.supervision.request', { internshipId: id, teacherId: scope.teacherId, initiator: 'teacher' });
    }
    throw new ForbiddenException('only a student or a teacher can request a supervision — staff assign the supervisor directly');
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

  /** The student plans milestones until the stage starts; afterwards only the academic supervisor or staff change them. */
  private async assertMayPlan(id: string): Promise<void> {
    const scope = await this.access.resolveScope();
    const internship = await this.access.owned(id);
    await this.access.assertMay(scope, internship, ['staff', 'supervisor', 'student']);
    if (scope.kind === 'student' && !(INTERNSHIP_PRESTART_STATUSES as readonly string[]).includes(internship.status)) {
      throw new ForbiddenException('milestones are fixed once the internship has started — ask your academic supervisor');
    }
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
    await this.access.assertMay(scope, internship, ['student']);
    return this.access.call('pfe.journal.create', { ...body, internshipId: id, studentId: String(internship.studentId) });
  }
  @Patch(':id/journal/:entryId')
  async updateJournal(@Param('id') id: string, @Param('entryId') entryId: string, @Body() body: Record<string, unknown>) {
    const scope = await this.access.resolveScope();
    const internship = await this.access.owned(id);
    if (scope.kind !== 'student') throw new ForbiddenException('only the student writes the journal');
    await this.access.assertMay(scope, internship, ['student']);
    return this.access.call('pfe.journal.update', { ...body, internshipId: id, entryId, studentId: String(internship.studentId) });
  }

  /** The company supervisor gives (or withdraws, with a reason) the company's authorization; staff may record it. */
  @Post(':id/company-authorization')
  async companyAuthorization(@Param('id') id: string, @Body() body: Record<string, unknown>) {
    const scope = await this.access.resolveScope();
    await this.access.assertMay(scope, await this.access.owned(id), ['staff', 'company']);
    await this.access.call('pfe.companyAuth.set', {
      internshipId: id, authorized: body.authorized, reason: body.reason, source: scope.kind === 'company' ? 'supervisor' : 'staff',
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
    await this.access.assertMay(scope, await this.access.owned(id), ['staff']);
    return this.access.call('pfe.defenses.create', { internshipId: id, scheduledAt: body.scheduledAt, location: body.location });
  }

  // --- phase 5: PV --------------------------------------------------------------------------
  @Get(':id/pv')
  async getPv(@Param('id') id: string) {
    await this.access.owned(id, { jury: true });
    return this.access.call('pfe.pv.get', { internshipId: id });
  }
  @Put(':id/pv/jury')
  async setJury(@Param('id') id: string, @Body() body: Record<string, unknown>) {
    const scope = await this.access.resolveScope();
    await this.access.assertMay(scope, await this.access.owned(id), ['staff']);
    return this.access.call('pfe.pv.setJury', { internshipId: id, members: body.members });
  }
  /** A jury member's own line; the teacher id is the caller's, never the body's. */
  @Put(':id/pv/my-row')
  async saveMyRow(@Param('id') id: string, @Body() body: Record<string, unknown>) {
    const scope = await this.access.resolveScope();
    const internship = await this.access.owned(id, { jury: true });
    await this.access.assertMay(scope, internship, ['jury']);
    return this.access.call('pfe.pv.saveRow', { internshipId: id, teacherId: scope.teacherId, grade: body.grade, comment: body.comment });
  }
  @Post(':id/pv/lock')
  async lockPv(@Param('id') id: string, @Body() body: Record<string, unknown>) {
    const scope = await this.access.resolveScope();
    await this.access.assertMay(scope, await this.access.owned(id), ['staff']);
    this.access.assertAdminOrManager();
    const res = await this.access.call('pfe.pv.lock', { internshipId: id, override: body.override === true, reason: body.reason });
    await this.pfe.afterPvLocked(id, res.pv).catch(() => undefined);
    return this.access.call('pfe.pv.get', { internshipId: id });
  }
  @Get(':id/pv.pdf')
  async pvPdf(@Param('id') id: string, @Res() res: any) {
    await this.access.owned(id, { jury: true });
    const { pv } = await this.access.call('pfe.pv.get', { internshipId: id });
    if (!pv) throw new NotFoundException('PV not found');
    let buf: Buffer;
    let filename = `pv-soutenance-${id}.pdf`;
    if (pv.status === 'locked') {
      if (!pv.documentId) await this.pfe.afterPvLocked(id, pv);
      const fresh = (await this.access.call('pfe.pv.get', { internshipId: id })).pv;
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

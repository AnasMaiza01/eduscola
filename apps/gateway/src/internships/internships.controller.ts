import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  InternalServerErrorException,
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
import { z } from 'zod';
import { InternshipAnnounceSchema, STAGE_ACTION_ACTOR, STAGE_AGREEMENT_MAX_MB, STAGE_DELIVERABLE_MAX_MB, StageActionSchema, type StageResponse } from '@eduscola/contracts';
import { AuthGuard } from '../auth/auth.guard';
import { FeatureGuard } from '../auth/feature.guard';
import { Feature } from '../auth/feature.decorator';
import { CallerScope, ScopeService } from '../scope/scope.service';
import { CoreClient } from '../core-client.service';
import { tenantAppUrl } from '../auth/tenant-app-url';
import { InternshipsEnabledGuard } from './internships-enabled.guard';
import { downloadHeaders, validateUpload } from './upload-safety';
import { assertUploadAllowed, scanUpload } from './upload-guard';

const EMAIL = z.string().email();
/** "2026-07-01" → "01/07/2026" for the French e-mails; anything else is left as is. */
const frDate = (iso: unknown): string => {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso ?? ''));
  return m ? `${m[3]}/${m[2]}/${m[1]}` : String(iso ?? '');
};

/** Formats accepted for the internship agreement (a scan, a photo or the Word/PDF original). */
const AGREEMENT_FORMATS = ['pdf', 'png', 'jpg', 'docx'] as const;
/** The final deliverables and their formats (the report may still be the Word original). */
const DELIVERABLE_FORMATS: Record<string, ReadonlyArray<'pdf' | 'docx'>> = { report: ['pdf', 'docx'], slides: ['pdf'] };

/** The plugin's error text → an HTTP status (the plugin trusts the gateway; it never decides WHO). */
export function internshipsHttpError(msg: string): never {
  if (/not found/i.test(msg)) throw new NotFoundException(msg);
  if (/^internships not enabled for /.test(msg)) throw new NotFoundException('the internships module is not enabled for this school');
  if (/already/i.test(msg)) throw new ConflictException(msg);
  if (/\bfailed\b/.test(msg) && !/required|must|invalid|missing/.test(msg)) throw new InternalServerErrorException(msg);
  throw new BadRequestException(msg);
}

/**
 * Internships — HTTP routes, and the place where WHO may do WHAT is decided.
 *
 * Callers are told apart by the existing row-level scoping (ScopeService), never by a role name
 * written here:
 *   - staff     = an unscoped caller (Admin, Manager, a school's own role) with the internships grant;
 *   - student   = acts on their OWN internships only (their id comes from the session);
 *   - teacher   = reads the internships they supervise or sit on the jury of, comments the journal;
 *   - parent    = reads their children's internships.
 * The `internships` write grant only lets a request reach these checks; every mutating route
 * names its callers. The acting user is stamped from the session, never read from the body.
 */
@Controller('internships')
@UseGuards(AuthGuard, FeatureGuard, InternshipsEnabledGuard)
@Feature('internships')
export class InternshipsController {
  constructor(
    private readonly bus: EventBus,
    private readonly context: RequestContextService,
    private readonly scope: ScopeService,
    private readonly core: CoreClient,
  ) {}

  private actor() {
    const c = this.context.get();
    return { id: c.userId ?? null, name: c.email ?? null };
  }

  private async call(operation: string, payload: Record<string, unknown>, targetPlugin = 'internships'): Promise<any> {
    const ctx = this.context.get();
    const res = await this.bus.request({
      targetPlugin,
      operation,
      version: 1,
      tenantId: ctx.tenantId,
      source: 'gateway',
      correlationId: ctx.correlationId,
      // `actor` last on purpose: a client-supplied `actor` in the body is overwritten.
      payload: { ...payload, actor: this.actor() },
    });
    if (!res.ok) internshipsHttpError(res.error?.message ?? `${operation} failed`);
    return res.payload as any;
  }

  private assertStaff(scope: CallerScope): void {
    if (scope.scoped) throw new ForbiddenException('only the internship office may do this');
  }

  /** May the caller READ this internship? */
  private mayRead(scope: CallerScope, s: StageResponse): boolean {
    if (!scope.scoped) return true;
    if (scope.kind === 'student' || scope.kind === 'parent') return this.scope.ownsStudent(scope, s.studentId);
    if (scope.kind === 'teacher') return this.isTeacherOf(scope, s);
    return false;
  }

  private isTeacherOf(scope: CallerScope, s: StageResponse): boolean {
    const me = scope.teacherId;
    return !!me && (s.academicTeacherId === me || s.juryTeacherIds.includes(me));
  }

  private isOwner(scope: CallerScope, s: StageResponse): boolean {
    return scope.kind === 'student' && !!scope.studentId && scope.studentId === s.studentId;
  }

  /** Load an internship the caller may read (404 otherwise: its existence is not disclosed). */
  private async readable(id: string): Promise<{ scope: CallerScope; stage: StageResponse }> {
    const scope = await this.scope.resolve();
    const { stage } = await this.call('get', { id });
    if (!this.mayRead(scope, stage)) throw new NotFoundException('internship not found');
    return { scope, stage };
  }

  /** The student who owns it, or staff. `byStudent` tells the plugin which rules apply. */
  private async editable(id: string): Promise<{ stage: StageResponse; byStudent: boolean }> {
    const { scope, stage } = await this.readable(id);
    if (!scope.scoped) return { stage, byStudent: false };
    if (this.isOwner(scope, stage)) return { stage, byStudent: true };
    throw new ForbiddenException('only the student or the internship office may change this internship');
  }

  // --- types (configuration) -----------------------------------------------------

  @Get('types')
  async listTypes(@Query('all') all?: string) {
    const scope = await this.scope.resolve();
    return this.call('types.list', { includeInactive: all === '1' && !scope.scoped });
  }

  @Post('types')
  async createType(@Body() body: Record<string, unknown>) {
    this.assertStaff(await this.scope.resolve());
    return this.call('types.create', body ?? {});
  }

  @Post('types/preset')
  async applyPreset(@Body() body: { preset?: unknown }) {
    this.assertStaff(await this.scope.resolve());
    return this.call('types.applyPreset', { preset: body?.preset });
  }

  @Patch('types/:id')
  async updateType(@Param('id') id: string, @Body() body: Record<string, unknown>) {
    this.assertStaff(await this.scope.resolve());
    return this.call('types.update', { ...(body ?? {}), id });
  }

  @Delete('types/:id')
  async deleteType(@Param('id') id: string) {
    this.assertStaff(await this.scope.resolve());
    return this.call('types.delete', { id });
  }

  // --- the student's own space ----------------------------------------------------

  /** Everything the student's path grid needs: where they stand, the open types, their internships. */
  @Get('me')
  async me() {
    const scope = await this.scope.resolve();
    if (scope.kind !== 'student') throw new ForbiddenException('this page is for students');
    // A student with no record in the year being browsed (not re-enrolled yet): say that, not "you are no student" (#769).
    if (!scope.studentId) throw new ForbiddenException('no student record in this academic year');
    const [{ standing }, { types }, { stages }] = await Promise.all([
      this.call('standing', { studentId: scope.studentId }),
      this.call('types.list', {}),
      this.call('listForStudent', { studentId: scope.studentId }),
    ]);
    return { standing, types, stages };
  }

  /**
   * The teachers a student may name as academic supervisor: id and name only. Students do not
   * hold the `teachers` permission, and the picker must not need it (nor show e-mails).
   */
  @Get('teachers')
  async teachers() {
    const scope = await this.scope.resolve();
    if (scope.kind === 'parent') throw new ForbiddenException('not available');
    const { teachers } = await this.call('list', {}, 'teachers');
    return { teachers: ((teachers ?? []) as Array<{ id: unknown; name?: unknown }>).map((x) => ({ id: String(x.id), name: String(x.name ?? '') })) };
  }

  // --- companies directory (feedback #718) — the office only ---------------------------
  // Declared before the `:id` routes. Students and teachers hold the `internships` grant too:
  // every route below is refused to them (the directory holds other students' supervisors).

  @Get('companies')
  async listCompanies(@Query('q') q?: string) {
    this.assertStaff(await this.scope.resolve());
    return this.call('companies.list', { q: typeof q === 'string' ? q.slice(0, 200) : undefined });
  }

  @Get('companies/:companyId')
  async getCompany(@Param('companyId') companyId: string) {
    this.assertStaff(await this.scope.resolve());
    return this.call('companies.get', { id: companyId });
  }

  @Patch('companies/:companyId')
  async updateCompany(@Param('companyId') companyId: string, @Body() body: Record<string, unknown>) {
    this.assertStaff(await this.scope.resolve());
    return this.call('companies.update', { ...(body ?? {}), id: companyId });
  }

  @Post('companies/:companyId/merge')
  async mergeCompany(@Param('companyId') companyId: string, @Body() body: { intoId?: unknown }) {
    this.assertStaff(await this.scope.resolve());
    return this.call('companies.merge', { id: companyId, intoId: body?.intoId });
  }

  @Post('companies/:companyId/detach')
  async detachCompanyStage(@Param('companyId') companyId: string, @Body() body: { stageId?: unknown }) {
    this.assertStaff(await this.scope.resolve());
    return this.call('companies.detach', { id: companyId, stageId: body?.stageId });
  }

  @Delete('companies/:companyId')
  async deleteCompany(@Param('companyId') companyId: string) {
    this.assertStaff(await this.scope.resolve());
    return this.call('companies.delete', { id: companyId });
  }

  // --- documents offered to students at the start of an internship (feedback #736) ---
  // Declared before `:id`. Anyone who can open internships may download them; only the
  // office publishes or removes one (students and teachers hold the internships grant).

  @Get('starter-files')
  async listStarterFiles() {
    return this.call('starter.list', {});
  }

  @Post('starter-files')
  async uploadStarterFile(@Req() req: unknown, @Body() body: { title?: unknown; filename?: unknown; base64?: unknown }) {
    this.assertStaff(await this.scope.resolve());
    const ctx = this.context.get();
    assertUploadAllowed(req, ctx.tenantId, ctx.userId ?? null);
    const title = String(body?.title ?? '').trim().slice(0, 200);
    if (!title) throw new BadRequestException('a title is required');
    const { buffer, filename, file } = validateUpload(body, AGREEMENT_FORMATS, STAGE_AGREEMENT_MAX_MB);
    await scanUpload(buffer);
    return this.call('starter.upload', { title, filename, mime: file.mime, base64: buffer.toString('base64') });
  }

  @Get('starter-files/:fileId')
  async downloadStarterFile(@Param('fileId') fileId: string, @Res() res: { set(h: Record<string, string>): void; send(b: Buffer): void }) {
    const { filename, base64 } = await this.call('starter.get', { id: fileId });
    const buf = Buffer.from(String(base64), 'base64');
    res.set(downloadHeaders(buf, filename));
    res.send(buf);
  }

  @Delete('starter-files/:fileId')
  async deleteStarterFile(@Param('fileId') fileId: string) {
    this.assertStaff(await this.scope.resolve());
    return this.call('starter.delete', { id: fileId });
  }

  // --- lists ----------------------------------------------------------------------

  @Get('stats')
  async stats() {
    this.assertStaff(await this.scope.resolve());
    return this.call('stats', {});
  }

  /**
   * The office notifies the students it picked (feedback #693): an in-app notification each,
   * written before answering, and an e-mail each, sent after answering a few at a time (a
   * selection can be a whole promotion; the request must not wait on SMTP for minutes).
   * Students without an e-mail on their record are counted, not notified.
   */
  @Post('announce')
  async announce(@Body() body: unknown) {
    this.assertStaff(await this.scope.resolve());
    const parsed = InternshipAnnounceSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.issues[0]?.message ?? 'invalid announcement');
    const { studentIds, title, message } = parsed.data;
    const { students } = await this.call('getBasics', { ids: [...new Set(studentIds)] }, 'students');
    const byEmail = new Map<string, string>();
    for (const s of (students ?? []) as Array<{ name?: unknown; email?: unknown }>) {
      const email = String(s.email ?? '').trim().toLowerCase();
      // The notifications contract's own e-mail check: one address it refuses would fail a whole batch.
      if (EMAIL.safeParse(email).success && !byEmail.has(email)) byEmail.set(email, String(s.name ?? '').trim());
    }
    const found = (students ?? []).length;
    const recipients = [...byEmail.entries()];
    const link = '/dashboard/internships';
    for (let i = 0; i < recipients.length; i += 500) {
      await this.call('notifyMany', {
        entries: recipients.slice(i, i + 500).map(([userEmail]) => ({ userEmail, kind: 'internship.update', title, message, link })),
      }, 'notifications');
    }
    const tenantId = this.context.get().tenantId;
    void this.mailAnnouncement(tenantId, recipients, title, message, `${tenantAppUrl(tenantId)}${link}`);
    return { notified: recipients.length, emailing: recipients.length, withoutEmail: found - recipients.length, unknown: studentIds.length - found };
  }

  /** Best-effort, after the response: one e-mail per student, three at a time. */
  private async mailAnnouncement(schoolCode: string, recipients: Array<[string, string]>, title: string, message: string, url: string): Promise<void> {
    let next = 0;
    const worker = async () => {
      while (next < recipients.length) {
        const [to, name] = recipients[next++];
        await this.core.sendMail({
          to,
          subject: title,
          text: [`Bonjour${name ? ` ${name}` : ''},`, '', message, '', `Consultez vos stages dans votre espace étudiant : ${url}`].join('\n'),
          schoolCode,
          lang: 'fr',
        }).catch(() => false);
      }
    };
    await Promise.all([worker(), worker(), worker()]).catch(() => undefined);
  }

  /** Staff: the browsed year's internships, filtered. Others: their own, every year. */
  @Get()
  async list(@Query() q: Record<string, string>) {
    const scope = await this.scope.resolve();
    if (!scope.scoped) {
      return this.call('list', { status: q.status, typeId: q.typeId, studentId: q.studentId, teacherId: q.teacherId });
    }
    if (scope.kind === 'teacher' && scope.teacherId) return this.call('listForTeacher', { teacherId: scope.teacherId });
    if ((scope.kind === 'student' || scope.kind === 'parent') && scope.studentIds.size) {
      const lists = await Promise.all([...scope.studentIds].map((studentId) => this.call('listForStudent', { studentId })));
      return { stages: lists.flatMap((l) => l.stages as StageResponse[]) };
    }
    return { stages: [] };
  }

  @Get(':id')
  async get(@Param('id') id: string) {
    const { stage } = await this.readable(id);
    return { stage };
  }

  /** History. A student / parent sees what happened and why, not which staff member did it. */
  @Get(':id/log')
  async log(@Param('id') id: string) {
    const { scope } = await this.readable(id);
    const { log } = await this.call('log', { id });
    const hideActor = scope.kind === 'student' || scope.kind === 'parent';
    return { log: hideActor ? (log as Array<Record<string, unknown>>).map((e) => ({ ...e, actorName: null })) : log };
  }

  // --- writes ---------------------------------------------------------------------

  /** A student's own request (study-path lock applies), or staff filing one for a student. */
  @Post()
  async create(@Body() body: Record<string, unknown>) {
    const scope = await this.scope.resolve();
    if (!scope.scoped) {
      if (!body?.studentId) throw new BadRequestException('studentId is required');
      return this.call('create', { ...body, byStudent: false });
    }
    if (scope.kind === 'student' && scope.studentId) return this.call('create', { ...body, studentId: scope.studentId, byStudent: true });
    throw new ForbiddenException('only a student or the internship office may file an internship');
  }

  @Patch(':id')
  async update(@Param('id') id: string, @Body() body: Record<string, unknown>) {
    const { byStudent } = await this.editable(id);
    return this.call('update', { ...(body ?? {}), id, byStudent });
  }

  @Put(':id/supervisors')
  async setSupervisors(@Param('id') id: string, @Body() body: Record<string, unknown>) {
    const { byStudent } = await this.editable(id);
    const teacherId = body?.academicTeacherId;
    if (teacherId != null && teacherId !== '') {
      const { teacher } = await this.call('getById', { id: String(teacherId) }, 'teachers');
      if (!teacher) throw new BadRequestException('the academic supervisor is not a teacher of this school');
    }
    return this.call('setSupervisors', { ...(body ?? {}), academicTeacherId: teacherId === '' ? null : teacherId, id, byStudent });
  }

  @Post(':id/agreement')
  async uploadAgreement(@Req() req: unknown, @Param('id') id: string, @Body() body: { filename?: unknown; base64?: unknown }) {
    const { byStudent } = await this.editable(id);
    const ctx = this.context.get();
    assertUploadAllowed(req, ctx.tenantId, ctx.userId ?? null);
    const { buffer, filename, file } = validateUpload(body, AGREEMENT_FORMATS, STAGE_AGREEMENT_MAX_MB);
    await scanUpload(buffer);
    return this.call('uploadAgreement', { id, filename, mime: file.mime, base64: buffer.toString('base64'), byStudent });
  }

  @Get(':id/agreement')
  async downloadAgreement(@Param('id') id: string, @Res() res: { set(h: Record<string, string>): void; send(b: Buffer): void }) {
    await this.readable(id);
    const { filename, base64 } = await this.call('getAgreement', { id });
    const buf = Buffer.from(String(base64), 'base64');
    res.set(downloadHeaders(buf, filename));
    res.send(buf);
  }

  /**
   * The final deliverables: the report (PDF or Word) and the defence slides (PDF). The student
   * hands them in on their own internship while it is validated; the office may replace them.
   */
  @Post(':id/files/:kind')
  async uploadDeliverable(@Req() req: unknown, @Param('id') id: string, @Param('kind') kind: string, @Body() body: { filename?: unknown; base64?: unknown }) {
    const formats = DELIVERABLE_FORMATS[kind];
    if (!formats) throw new NotFoundException('unknown file');
    const { byStudent } = await this.editable(id);
    const ctx = this.context.get();
    assertUploadAllowed(req, ctx.tenantId, ctx.userId ?? null);
    const { buffer, filename, file } = validateUpload(body, formats, STAGE_DELIVERABLE_MAX_MB);
    await scanUpload(buffer);
    return this.call('uploadAgreement', { id, kind, filename, mime: file.mime, base64: buffer.toString('base64'), byStudent });
  }

  @Get(':id/files/:kind')
  async downloadDeliverable(@Param('id') id: string, @Param('kind') kind: string, @Res() res: { set(h: Record<string, string>): void; send(b: Buffer): void }) {
    if (!DELIVERABLE_FORMATS[kind]) throw new NotFoundException('unknown file');
    await this.readable(id);
    const { filename, base64 } = await this.call('getAgreement', { id, kind });
    const buf = Buffer.from(String(base64), 'base64');
    res.set(downloadHeaders(buf, filename));
    res.send(buf);
  }

  /** Move the internship: the student submits / withdraws their own; the office decides. */
  @Post(':id/actions')
  async act(@Param('id') id: string, @Body() body: Record<string, unknown>) {
    const parsed = StageActionSchema.safeParse(body ?? {});
    if (!parsed.success) throw new BadRequestException(parsed.error.issues[0]?.message ?? 'invalid action');
    const { scope, stage } = await this.readable(id);
    const needs = STAGE_ACTION_ACTOR[parsed.data.action];
    if (needs === 'staff' && scope.scoped) throw new ForbiddenException('only the internship office may do this');
    if (needs === 'student' && !this.isOwner(scope, stage)) throw new ForbiddenException('only the student may do this');
    return this.call('act', { id, ...parsed.data, actorKind: needs });
  }

  @Put(':id/defence')
  async setDefence(@Param('id') id: string, @Body() body: Record<string, unknown>) {
    this.assertStaff(await this.scope.resolve());
    return this.call('setDefence', { ...(body ?? {}), id });
  }

  /**
   * E-mail the company supervisor a link to confirm the internship and evaluate the student
   * (no account). The URL is built from server configuration only (tenantAppUrl).
   */
  @Post(':id/company-link')
  async sendCompanyLink(@Param('id') id: string) {
    this.assertStaff(await this.scope.resolve());
    const ctx = this.context.get();
    const link = await this.call('company.link', { id });
    const { stage } = await this.call('get', { id });
    const url = `${tenantAppUrl(ctx.tenantId)}/stage/entreprise/${encodeURIComponent(String(link.token))}`;
    const tenant = await this.core.getTenant(ctx.tenantId).catch(() => null);
    const school = tenant?.name ?? 'l’établissement';
    const student = stage.studentName ?? 'notre étudiant(e)';
    const sent = await this.core.sendMail({
      to: String(link.email),
      subject: `Stage de ${student} — confirmation et évaluation`,
      text: [
        `Bonjour ${link.supervisorName ?? ''},`.trim(),
        '',
        `${school} vous a désigné(e) comme encadrant(e) professionnel(le) du stage de ${student} (${stage.company} — « ${stage.subject} », du ${frDate(stage.startDate)} au ${frDate(stage.endDate)}).`,
        '',
        'Le lien ci-dessous vous permet de confirmer le stage puis, à la fin du stage, d’évaluer l’étudiant (note sur 20 et appréciation). Vous n’avez pas besoin de créer un compte :',
        url,
        '',
        'Ce lien est personnel : merci de ne pas le transférer.',
      ].join('\n'),
      schoolCode: ctx.tenantId,
      lang: 'fr',
    }).catch(() => false);
    return { sent, ...(sent ? {} : { url }) };
  }

  // --- journal ----------------------------------------------------------------------

  @Get(':id/journal')
  async journal(@Param('id') id: string) {
    await this.readable(id);
    return this.call('journal.list', { stageId: id });
  }

  private async assertJournalAuthor(id: string): Promise<void> {
    const { scope, stage } = await this.readable(id);
    if (!this.isOwner(scope, stage)) throw new ForbiddenException('only the student writes their internship journal');
  }

  @Post(':id/journal')
  async addEntry(@Param('id') id: string, @Body() body: Record<string, unknown>) {
    await this.assertJournalAuthor(id);
    return this.call('journal.create', { ...(body ?? {}), stageId: id });
  }

  @Patch(':id/journal/:entryId')
  async updateEntry(@Param('id') id: string, @Param('entryId') entryId: string, @Body() body: Record<string, unknown>) {
    await this.assertJournalAuthor(id);
    return this.call('journal.update', { ...(body ?? {}), stageId: id, entryId });
  }

  @Delete(':id/journal/:entryId')
  async deleteEntry(@Param('id') id: string, @Param('entryId') entryId: string) {
    await this.assertJournalAuthor(id);
    return this.call('journal.delete', { stageId: id, entryId });
  }

  /** The academic supervisor (or the office) comments an entry. */
  @Post(':id/journal/:entryId/notes')
  async addNote(@Param('id') id: string, @Param('entryId') entryId: string, @Body() body: Record<string, unknown>) {
    const { scope, stage } = await this.readable(id);
    const supervisor = scope.kind === 'teacher' && !!scope.teacherId && stage.academicTeacherId === scope.teacherId;
    if (scope.scoped && !supervisor) throw new ForbiddenException('only the academic supervisor or the internship office may comment');
    return this.call('journal.note', { ...(body ?? {}), stageId: id, entryId });
  }
}

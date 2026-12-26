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
  UseGuards,
} from '@nestjs/common';
import { randomInt } from 'node:crypto';
import { EventBus, RequestContextService } from '@eduscola/bus';
import {
  LevelAliasRemoveSchema, LevelAliasSchema, LevelProgressionList, MAX_STUDENT_PHOTO_BATCH, ReEnrollDto, ReEnrollPlan, ReEnrollPlanStatus, ReEnrollSchema,
  SaveLevelProgressionsSchema, studentCreateBlocked, recordedSex,
} from '@eduscola/contracts';
import { optionalStudentPhotoFields, parseStudentPhotoPayload } from './student-photo.util';
import { AuthGuard } from '../auth/auth.guard';
import { FeatureGuard } from '../auth/feature.guard';
import { Feature } from '../auth/feature.decorator';
import { RolesGuard } from '../auth/roles.guard';
import { Roles } from '../auth/roles.decorator';
import { AuthService, UserClaims } from '../auth/auth.service';
import { setSchoolPassword } from '../auth/school-account';
import { tenantNameOrder } from '../branding/name-order';
import { CoreClient } from '../core-client.service';
import { ScopeService } from '../scope/scope.service';

/**
 * Students routes. This controller contains NO business logic — it only forwards
 * to the Students plugin over the event backbone (request/reply), stamped with
 * the tenant from the request context. The plugin does all the real work.
 *
 * Identity-scoped roles (Teacher/Student/Parent) see only their own students
 * (their class rosters / themselves / their children) — see ScopeService.
 *
 * Beyond CRUD this controller also fronts the student REQUEST queue (a student
 * asks for a leave/document/change, an Admin answers) and RE-ENROLMENT (copy a
 * student into the next academic year).
 */

/** Student request types/statuses — mirror of the plugin + packages/contracts. */
const REQUEST_TYPES = ['document', 'change', 'other'] as const;
const REQUEST_STATUSES = ['pending', 'approved', 'rejected'] as const;

/** A temporary password that always satisfies the password policy (16 chars,
 *  all four character classes, ambiguity-free alphabet). */
function generateTemporaryPassword(): string {
  const upper = 'ABCDEFGHJKLMNPQRSTUVWXYZ'; // no I, O
  const lower = 'abcdefghijkmnopqrstuvwxyz'.replace('l', ''); // no l
  const digit = '23456789'; // no 0, 1
  const special = '!@#$%^&*-_=+?';
  const pick = (set: string): string => set[randomInt(set.length)];
  const all = upper + lower + digit + special;
  // Guarantee one of each class, then fill up to 16 and shuffle.
  const chars = [pick(upper), pick(lower), pick(digit), pick(special)];
  while (chars.length < 16) chars.push(pick(all));
  for (let i = chars.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [chars[i], chars[j]] = [chars[j], chars[i]];
  }
  return chars.join('');
}

@Controller('students')
@UseGuards(AuthGuard, FeatureGuard)
@Feature('students')
export class StudentsController {
  constructor(
    private readonly bus: EventBus,
    private readonly context: RequestContextService,
    private readonly core: CoreClient,
    private readonly scope: ScopeService,
    private readonly auth: AuthService,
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
    if (!res.ok) {
      const message = res.error?.message ?? `${operation} failed`;
      if (/not found/i.test(message)) throw new NotFoundException(message);
      if (/already|existe déjà/i.test(message)) throw new ConflictException(message);
      if (/required|must be|invalid/i.test(message)) throw new BadRequestException(message);
      throw new InternalServerErrorException(message);
    }
    return res.payload as any;
  }

  @Get()
  async list(
    @Query('academicYearId') academicYearId?: string,
    @Query('classId') classId?: string,
    @Query('programId') programId?: string,
    @Query('nationality') nationality?: string,
    @Query('search') search?: string,
    @Query('status') status?: string,
    @Query('excludeStatus') excludeStatus?: string,
  ) {
    const ctx = this.context.get();
    // Scope first: a scoped caller (Student/Parent/Teacher) can only ever see
    // their own students, so the plugin is asked for those rows alone rather
    // than the whole school (2 000 rows at one tenant) to be filtered here.
    // The filter below still runs — the id list narrows, it never authorizes.
    const scope = await this.scope.resolve();
    if (scope.scoped && scope.studentIds.size === 0) return { students: [] };
    const res = await this.bus.request({
      targetPlugin: 'students',
      operation: 'list',
      version: 1,
      tenantId: ctx.tenantId,
      source: 'gateway',
      correlationId: ctx.correlationId,
      payload: {
        ...(scope.scoped ? { ids: [...scope.studentIds] } : {}),
        ...(academicYearId ? { academicYearId } : {}),
        ...(classId ? { classId } : {}),
        ...(programId ? { programId } : {}),
        ...(nationality ? { nationality } : {}),
        ...(search ? { search } : {}),
        ...(status ? { status } : {}),
        ...(excludeStatus ? { excludeStatus } : {}),
        nameOrder: await tenantNameOrder(this.core, ctx.tenantId),
      },
    });
    if (!res.ok) throw new InternalServerErrorException(res.error?.message ?? 'list failed');
    const students = this.scope.filterByStudent(scope, ((res.payload as any)?.students ?? []) as any[], 'id');
    return { students }; // scoped roles see only their own students
  }

  /**
   * Create a student with the full enrolment record, and — optionally — its
   * portal login. When `credentials.sendEmail` is set the gateway generates a
   * strong temporary password (or uses the one supplied), creates the Student
   * login over the control plane, and emails the credentials to the address on
   * the record (the welcome email). The student row is created FIRST: if the
   * login or mail fails the record still exists and the admin can use the
   * row's "Set password" action.
   */
  @Post()
  async create(@Body() body: Record<string, unknown>, @Req() req: { user?: UserClaims }) {
    // A scoped role (Teacher/Parent/Student) may not create tenant-wide students.
    this.scope.assertNotScoped(await this.scope.resolve());
    const ctx = this.context.get();
    // Subscription usage cap: block new students once the tier's max is reached.
    const limits = await this.core.checkLimits(ctx.tenantId);
    if (studentCreateBlocked(limits.maxStudents, limits.studentCount)) {
      throw new ConflictException('Upgrade your subscription to add more students');
    }

    const { credentials, genderUnknown, ...rest } = body ?? {};
    // The sex is required, so statistics do not fill up with "not specified" (feedback #784).
    // An import whose source does not record it says so (`genderUnknown`, Admin only):
    // nothing is guessed.
    const importWithoutSex = genderUnknown === true && req.user?.role === 'Admin' && !String(rest.gender ?? '').trim();
    if (!recordedSex(rest.gender) && !importWithoutSex) {
      throw new BadRequestException('gender is required (male or female)');
    }
    // A photo may ride along with the create. Validated here rather than trusted:
    // `photo` is rendered as an <img src> everywhere the student appears.
    const fields: Record<string, unknown> = { ...rest, ...optionalStudentPhotoFields(rest) };
    // Checked BEFORE the student row is created (was checked after — a
    // Manager's 403 on "Only an Admin may create a login" still left the
    // student row behind, and retrying then hit a duplicate-email 500).
    const cred = (credentials ?? {}) as { sendEmail?: boolean; password?: string };
    if (cred.sendEmail) {
      const caller = req.user as UserClaims | undefined;
      if (caller?.role !== 'Admin') {
        throw new ForbiddenException('Only an Admin may create a student login');
      }
    }

    // The plugin accepts both casings; pass the raw field set straight through.
    const student = await this.call('students', 'create', fields);

    let credentialResult: { created: boolean; emailed: boolean } | null = null;
    if (cred.sendEmail) {
      const email = String(fields.email ?? '').trim().toLowerCase();
      const newPassword = typeof cred.password === 'string' && cred.password.trim() ? cred.password.trim() : generateTemporaryPassword();
      credentialResult = await this.provisionStudentCredentials(ctx.tenantId, email, newPassword, String(fields.name ?? ''));
    }
    return { ...student, credentials: credentialResult };
  }

  /**
   * Create-or-reset the Student login for an email and mail the credentials.
   * Mirrors the admin set-password flow but is internal to student creation —
   * the plaintext password never crosses the bus (Argon2-hashed gateway-side).
   */
  private async provisionStudentCredentials(tenantId: string, email: string, newPassword: string, fullName: string): Promise<{ created: boolean; emailed: boolean }> {
    const hash = await this.auth.hashPassword(newPassword);
    const { created } = await setSchoolPassword(this.core, { tenantId, email, passwordHash: hash, role: 'Student', fullName });
    const emailed = await this.sendWelcomeEmail(email, newPassword, tenantId, fullName).catch(() => false);
    return { created, emailed };
  }

  /** Compose + dispatch the welcome email via core (Brevo/SMTP/log-only). */
  private async sendWelcomeEmail(email: string, password: string, tenantId: string, name: string): Promise<boolean> {
    const tenant = await this.core.getTenant(tenantId).catch(() => null);
    const school = tenant?.name ?? 'your school';
    const appUrl = process.env.PUBLIC_APP_URL ?? 'http://localhost:5180';
    const subject = `Your ${school} student account`;
    const text =
      `Welcome to ${school}!\n\n` +
      `A student account has been created for you.\n\n` +
      `Email: ${email}\nTemporary password: ${password}\n\n` +
      `Sign in at ${appUrl} and change your password right away.`;
    const html =
      `<div style="font-family:system-ui,Segoe UI,Arial,sans-serif;max-width:520px;margin:auto;color:#1f2937">` +
      `<h2 style="margin:0 0 12px">Welcome to ${school}</h2>` +
      `<p>Hello${name ? ` <strong>${name}</strong>` : ''}, a student account has been created for you.</p>` +
      `<table style="border-collapse:collapse;margin:16px 0"><tr><td style="padding:4px 12px 4px 0;color:#6b7280">Email</td>` +
      `<td style="padding:4px 0"><strong>${email}</strong></td></tr>` +
      `<tr><td style="padding:4px 12px 4px 0;color:#6b7280">Temporary password</td>` +
      `<td style="padding:4px 0"><code style="background:#f3f4f6;padding:2px 6px;border-radius:4px">${password}</code></td></tr></table>` +
      `<p><a href="${appUrl}" style="display:inline-block;background:#0A66E0;color:#fff;text-decoration:none;padding:10px 18px;border-radius:8px">Sign in</a></p>` +
      `<p style="color:#6b7280;font-size:13px">For your security, change this password right after signing in.</p></div>`;
    return this.core.sendMail({ to: email, subject, text, html, schoolCode: tenantId, lang: 'en' });
  }

  /**
   * Scolarité: convert a `pre_enrolled` row to `registered` — assigns the
   * program/class/year a pre-enrollment form doesn't ask for, then ALWAYS
   * provisions the student's login and emails the credentials (registration is
   * exactly the moment a pre-enrollment record becomes a real account; unlike
   * `create`, this isn't optional). Reuses the same private helpers `create`
   * uses, so the email/credential behaviour is identical either way.
   */
  @Post(':id/register')
  @UseGuards(RolesGuard)
  @Roles('Admin', 'Manager')
  async register(@Param('id') id: string, @Body() body: Record<string, unknown>) {
    this.scope.assertNotScoped(await this.scope.resolve());
    const ctx = this.context.get();
    const limits = await this.core.checkLimits(ctx.tenantId);
    if (studentCreateBlocked(limits.maxStudents, limits.studentCount)) {
      throw new ConflictException('Upgrade your subscription to add more students');
    }
    const programId = String(body?.programId ?? '').trim();
    if (!programId) throw new BadRequestException('programId is required to register a student');

    const result = await this.call('students', 'register', {
      id,
      programId,
      classId: body?.classId,
      academicYearId: body?.academicYearId,
    });
    const student = (result as { student?: Record<string, unknown> }).student;
    const email = String(student?.email ?? '').trim().toLowerCase();
    const name = String(student?.name ?? '');
    let credentials: { created: boolean; emailed: boolean } | null = null;
    if (email) {
      const password = typeof body?.password === 'string' && body.password.trim() ? body.password.trim() : generateTemporaryPassword();
      credentials = await this.provisionStudentCredentials(ctx.tenantId, email, password, name).catch(() => null);
    }
    return { ...result, credentials };
  }

  /**
   * Scolarité › Réinscriptions: where each selected student would go —
   * filière, niveau, class — without changing anything (feedback #677). The
   * rule lives in the students plugin (`planReEnroll`); see
   * contracts/reenrollment.ts.
   */
  @Post('re-enroll/preview')
  @UseGuards(RolesGuard)
  @Roles('Admin', 'Manager')
  async reEnrollPreview(@Body() body: unknown): Promise<ReEnrollPlan> {
    this.scope.assertNotScoped(await this.scope.resolve());
    return (await this.call('students', 'planReEnroll', this.parseReEnroll(body))) as ReEnrollPlan;
  }

  /**
   * Scolarité: batch re-enrollment. Plans the move first (the SAME plan as
   * the preview: the configured next level, a checked target filière, the one
   * matching class of the target year), then runs the existing single-student
   * `enrollStudent` op for every `ready` student, so the copy-forward,
   * duplicate guard and previous_student_id link stay the plugin's. A
   * student the plan cannot place (end of curriculum, no or invalid rule,
   * unknown level, already enrolled) is reported as skipped with its reason,
   * never moved blindly.
   */
  @Post('re-enroll')
  @UseGuards(RolesGuard)
  @Roles('Admin', 'Manager')
  async reEnroll(@Body() body: unknown) {
    this.scope.assertNotScoped(await this.scope.resolve());
    const dto = this.parseReEnroll(body);
    const plan = (await this.call('students', 'planReEnroll', dto)) as ReEnrollPlan;

    const ctx = this.context.get();
    const results: Array<{ id: string; ok: boolean; skipped?: ReEnrollPlanStatus; error?: string; newId?: string }> = [];
    for (const item of plan.items) {
      if (item.status !== 'ready' || !item.to) {
        results.push({ id: item.studentId, ok: false, skipped: item.status });
        continue;
      }
      try {
        const payload = (await this.call('students', 'enrollStudent', {
          id: item.studentId,
          academicYearId: dto.targetAcademicYearId,
          programId: item.to.programId,
          level: item.to.level,
          classId: item.to.classId,
          isRedoublant: item.to.isRedoublant,
        })) as { student?: { id?: unknown; email?: unknown; name?: unknown } };
        results.push({ id: item.studentId, ok: true, newId: payload.student?.id != null ? String(payload.student.id) : undefined });
        const email = String(payload.student?.email ?? '').trim();
        if (email) {
          this.sendReenrollmentEmail(ctx.tenantId, email, String(payload.student?.name ?? '')).catch(() => undefined);
        }
      } catch (err) {
        results.push({ id: item.studentId, ok: false, error: (err as Error).message ?? 're-enrollment failed' });
      }
    }
    const succeeded = results.filter((r) => r.ok).length;
    const skipped = results.filter((r) => r.skipped).length;
    return { total: plan.items.length, succeeded, skipped, failed: plan.items.length - succeeded - skipped, results };
  }

  /**
   * Scolarité › level progression: the school's levels and where each one leads when a student
   * is re-enrolled (contracts/reenrollment.ts). Same callers as re-enrolment itself: unscoped
   * Admin/Manager. The rules live in the students plugin; every check is made there.
   */
  @Get('level-progressions')
  @UseGuards(RolesGuard)
  @Roles('Admin', 'Manager')
  async levelProgressions(): Promise<LevelProgressionList> {
    this.scope.assertNotScoped(await this.scope.resolve());
    return (await this.call('students', 'listLevelProgressions', {})) as LevelProgressionList;
  }

  /** Saves several rules together, all or nothing. */
  @Put('level-progressions')
  @UseGuards(RolesGuard)
  @Roles('Admin', 'Manager')
  async saveLevelProgressions(@Body() body: unknown) {
    this.scope.assertNotScoped(await this.scope.resolve());
    return this.call('students', 'saveLevelProgressions', this.parseBody(SaveLevelProgressionsSchema, body));
  }

  /** Declares that a class label names an existing level of the same programme. */
  @Post('level-progressions/aliases')
  @UseGuards(RolesGuard)
  @Roles('Admin', 'Manager')
  async setLevelAlias(@Body() body: unknown) {
    this.scope.assertNotScoped(await this.scope.resolve());
    return this.call('students', 'setLevelAlias', this.parseBody(LevelAliasSchema, body));
  }

  @Post('level-progressions/aliases/remove')
  @UseGuards(RolesGuard)
  @Roles('Admin', 'Manager')
  async removeLevelAlias(@Body() body: unknown) {
    this.scope.assertNotScoped(await this.scope.resolve());
    return this.call('students', 'removeLevelAlias', this.parseBody(LevelAliasRemoveSchema, body));
  }

  private parseBody<T extends Record<string, unknown>>(schema: { safeParse(v: unknown): { success: true; data: T } | { success: false; error: { issues: Array<{ path: PropertyKey[]; message: string }> } } }, body: unknown): T {
    const parsed = schema.safeParse(body ?? {});
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      throw new BadRequestException(issue?.path.length ? `${issue.path.map(String).join('.')}: ${issue.message}` : issue?.message ?? 'invalid request');
    }
    return parsed.data;
  }

  private parseReEnroll(body: unknown): ReEnrollDto {
    const parsed = ReEnrollSchema.safeParse(body ?? {});
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      throw new BadRequestException(issue?.path.length ? `${issue.path.join('.')}: ${issue.message}` : issue?.message ?? 'invalid re-enrollment request');
    }
    return parsed.data;
  }

  /**
   * Batch-assign a list of students to a class (start-of-year assignment, or a
   * mid-year move for a whole group at once).
   *
   * Goes through `classes.setStudentClass` — the ONE membership write path —
   * rather than `students.update {classId}`. Both end up writing both stores,
   * but only this one REPORTS the class's own rules: a full class or an
   * unknown class comes back as a per-student error the operator can read,
   * instead of being logged inside a best-effort mirror. Editing the class on
   * the student's own record stays on the update path, where a membership
   * failure must never block saving the rest of the form.
   *
   * A mid-year move only ever changes the CURRENT membership: grades and
   * attendance reference the class they were recorded against, never the
   * student's present class, so past records are untouched by construction.
   */
  @Post('assign-batch')
  @UseGuards(RolesGuard)
  @Roles('Admin', 'Manager')
  async assignBatch(@Body() body: { studentIds?: string[]; classId?: string }) {
    this.scope.assertNotScoped(await this.scope.resolve());
    const ids = Array.isArray(body?.studentIds) ? body.studentIds.map(String).filter(Boolean) : [];
    const classId = String(body?.classId ?? '').trim();
    if (!ids.length) throw new BadRequestException('studentIds must be a non-empty array');
    if (!classId) throw new BadRequestException('classId is required');

    const results: Array<{ id: string; ok: boolean; error?: string }> = [];
    for (const id of ids) {
      try {
        await this.call('classes', 'setStudentClass', { studentId: id, classId });
        results.push({ id, ok: true });
      } catch (err) {
        results.push({ id, ok: false, error: (err as Error).message ?? 'assignment failed' });
      }
    }
    const succeeded = results.filter((r) => r.ok).length;
    return { total: ids.length, succeeded, failed: ids.length - succeeded, results };
  }

  /** Best-effort notification that a student has been re-enrolled for a new academic year. */
  private async sendReenrollmentEmail(tenantId: string, email: string, name: string): Promise<boolean> {
    const tenant = await this.core.getTenant(tenantId).catch(() => null);
    const school = tenant?.name ?? 'your school';
    const subject = `Your re-enrollment at ${school}`;
    const text = `Hello${name ? ` ${name}` : ''},\n\nYou have been re-enrolled at ${school} for the new academic year.`;
    const html =
      `<div style="font-family:system-ui,Segoe UI,Arial,sans-serif;max-width:520px;margin:auto;color:#1f2937">` +
      `<h2 style="margin:0 0 12px">Re-enrollment confirmed</h2>` +
      `<p>Hello${name ? ` <strong>${name}</strong>` : ''}, you have been re-enrolled at ${school} for the new academic year.</p>` +
      `</div>`;
    return this.core.sendMail({ to: email, subject, text, html, schoolCode: tenantId, lang: 'en' });
  }

  /**
   * Every column for every student, for the Admin export.
   *
   * MUST be declared before `@Get(':id')`: Nest matches in declaration order, so
   * below it this path would be swallowed by the :id route and answered as
   * "student 'export' not found". Same Admin/Manager gate as the detail read,
   * for the same reason — this payload is the whole PII surface at once.
   */
  @Get('export')
  @UseGuards(RolesGuard)
  @Roles('Admin', 'Manager')
  async exportAll(@Query('academicYearId') academicYearId?: string) {
    return this.call('students', 'listFull', {
      ...(academicYearId ? { academicYearId } : {}),
      nameOrder: await tenantNameOrder(this.core, this.context.get().tenantId),
    });
  }

  // --------------------------------------------------------- photos ---------
  // Declared BEFORE @Get(':id') for the same declaration-order reason as
  // `export` above: `GET /students/photos` would otherwise be answered as
  // "student 'photos' not found". The `:id/photo` routes below are two
  // segments, so they never collide with it.

  /**
   * Thumbnails for an explicit set of students — one call for the faces a
   * roster, a class list or an attendance sheet is about to paint.
   *
   * Any authenticated member may ask, but the ids are put through the same
   * scope filter as `GET /students`: a Teacher gets their own roster's faces, a
   * Student or Parent only their own. A photo is not more sensitive than the
   * name it sits next to, so it needs no gate the name does not already have —
   * but it must not become the one endpoint that forgets to apply it.
   */
  @Get('photos')
  async listPhotos(@Query('ids') ids?: string) {
    const requested = (ids ?? '')
      .split(',')
      .map((v) => v.trim())
      .filter(Boolean);
    if (requested.length === 0) return { photos: [] };
    if (requested.length > MAX_STUDENT_PHOTO_BATCH) {
      throw new BadRequestException(`at most ${MAX_STUDENT_PHOTO_BATCH} ids per request`);
    }
    const scope = await this.scope.resolve();
    // Filter the ids BEFORE the read, not the rows after it: a scoped caller
    // must not be able to probe which arbitrary ids carry a photo.
    const allowed = scope.scoped ? requested.filter((id) => this.scope.ownsStudent(scope, id)) : requested;
    if (allowed.length === 0) return { photos: [] };
    return this.call('students', 'listPhotos', { ids: allowed });
  }

  // ------------------------------------------------------- requests ---------
  // Declared BEFORE @Get(':id') (Nest matches in declaration order).
  // GET /students/requests is the admin queue; GET /students/:id/requests is
  // one student's history. Both are gated in the section below.

  /** Admin queue: every request, filtered by status / student / type. */
  @Get('requests')
  @UseGuards(RolesGuard)
  @Roles('Admin', 'Manager')
  async listRequests(@Query('status') status?: string, @Query('studentId') studentId?: string, @Query('type') type?: string) {
    return this.call('students', 'listRequests', {
      ...(status ? { status } : {}),
      ...(studentId ? { studentId } : {}),
      ...(type ? { type } : {}),
    });
  }

  /** Admin answers a request: new status + free-text response. */
  @Patch('requests/:id')
  @UseGuards(RolesGuard)
  @Roles('Admin', 'Manager')
  async updateRequest(@Param('id') id: string, @Body() body: { status?: string; adminResponse?: string }, @Req() req: { user?: UserClaims }) {
    const status = body?.status;
    if (status && !(REQUEST_STATUSES as readonly string[]).includes(status)) {
      throw new BadRequestException(`status must be one of: ${REQUEST_STATUSES.join(', ')}`);
    }
    // approvedBy is stamped from the verified JWT, never trusted from the body —
    // same reasoning as consent/audit timestamps elsewhere in this codebase.
    const approvedBy = status && status !== 'pending' ? req.user?.email ?? null : null;
    return this.call('students', 'updateRequest', {
      id,
      ...(status ? { status } : {}),
      ...(body?.adminResponse !== undefined ? { adminResponse: body.adminResponse } : {}),
      ...(approvedBy ? { approvedBy } : {}),
    });
  }

  /** A student submits a request (leave / document / change / other). */
  @Post(':id/requests')
  async createRequest(@Param('id') id: string, @Body() body: { type?: string; message?: string }) {
    const type = body?.type;
    if (!type || !(REQUEST_TYPES as readonly string[]).includes(type)) {
      throw new BadRequestException(`type must be one of: ${REQUEST_TYPES.join(', ')}`);
    }
    this.scope.assertStudent(await this.scope.resolve(), id);
    return this.call('students', 'createRequest', { studentId: id, type, message: body?.message });
  }

  /** One student's request history (self-service for the owner, staff for anyone). */
  @Get(':id/requests')
  async requestsByStudent(@Param('id') id: string) {
    this.scope.assertStudent(await this.scope.resolve(), id);
    return this.call('students', 'listRequests', { studentId: id });
  }

  // --------------------------------------------------------- re-enrol ------
  /** Re-enrol a student into another academic year (copies the personal record). */
  @Post(':id/enroll')
  @UseGuards(RolesGuard)
  @Roles('Admin', 'Manager')
  async enroll(@Param('id') id: string, @Body() body: { academicYearId?: string; year?: string }) {
    this.scope.assertNotScoped(await this.scope.resolve());
    if (!body?.academicYearId) throw new BadRequestException('academicYearId is required');
    return this.call('students', 'enrollStudent', { id, academicYearId: body.academicYearId, ...(body.year ? { year: body.year } : {}) });
  }

  /** The whole re-enrolment chain (this row + all years before/after it). */
  @Get(':id/enrollments')
  @UseGuards(RolesGuard)
  @Roles('Admin', 'Manager')
  async enrollments(@Param('id') id: string) {
    return this.call('students', 'getEnrollments', { id });
  }

  /**
   * Full student record — every column, including CIN/passport, home address,
   * parent contacts and fees.
   *
   * Admin/Manager ONLY, and deliberately not merely scope-filtered: a Teacher is
   * scoped to their roster, so scope alone would hand them their students' ID
   * numbers and parents' phone numbers. That is a privacy decision, not a
   * permissions one, so it is enforced by role here rather than by ScopeService.
   */
  @Get(':id')
  @UseGuards(RolesGuard)
  @Roles('Admin', 'Manager')
  async get(@Param('id') id: string) {
    return this.call('students', 'get', { id });
  }

  /**
   * One student's photo, both sizes.
   *
   * Read access is by SCOPE, not by role — unlike the record above. A Teacher
   * needs the faces of their own roster to take attendance, and a Student or
   * Parent needs their own; none of them gains anything else by it, because
   * this route returns the photo and nothing else. `assertStudent` answers 404
   * (never 403) for a student the caller may not reach, so the endpoint does
   * not confirm which ids exist.
   */
  @Get(':id/photo')
  async getPhoto(@Param('id') id: string) {
    this.scope.assertStudent(await this.scope.resolve(), id);
    return this.call('students', 'getPhoto', { id });
  }

  /**
   * Upload (or replace) a student's photo. Admin only.
   *
   * The client sends both sizes as data URIs, having resized them with its own
   * canvas — this codebase has no server-side image library and adding a native
   * one for avatars is not worth it (see the contract's header). What the
   * server will not delegate is the checking: format, byte budget and the real
   * pixel dimensions are all re-derived here from the decoded bytes, so a
   * caller that skipped the resize, lied about the MIME type, or sent something
   * that is not an image at all is refused.
   */
  @Post(':id/photo')
  @UseGuards(RolesGuard)
  @Roles('Admin')
  async setPhoto(@Param('id') id: string, @Body() body: unknown) {
    const photo = parseStudentPhotoPayload(body);
    return this.call('students', 'setPhoto', { id, ...photo });
  }

  /** Remove a student's photo; the placeholder takes over everywhere. */
  @Delete(':id/photo')
  @UseGuards(RolesGuard)
  @Roles('Admin')
  async deletePhoto(@Param('id') id: string) {
    return this.call('students', 'deletePhoto', { id });
  }

  /** Patch a student. Admin/Manager only, same reasoning as the detail read. */
  @Patch(':id')
  @UseGuards(RolesGuard)
  @Roles('Admin', 'Manager')
  async update(@Param('id') id: string, @Body() body: Record<string, unknown>) {
    const ctx = this.context.get();
    // `id` comes from the path, never the body — a body id must not retarget the write.
    const { id: _ignored, ...fields } = body ?? {};
    // A recorded sex cannot be erased or replaced by something unreadable (feedback #784).
    // A record that never had one is left as it is and stays editable.
    if ('gender' in fields && !recordedSex(fields.gender)) {
      const { student } = await this.call('students', 'get', { id });
      const stored = String((student as { gender?: unknown } | null)?.gender ?? '').trim();
      if (stored && String(fields.gender ?? '').trim() !== stored) {
        throw new BadRequestException('gender must be male or female');
      }
    }
    const res = await this.bus.request({
      targetPlugin: 'students',
      operation: 'update',
      version: 1,
      tenantId: ctx.tenantId,
      source: 'gateway',
      correlationId: ctx.correlationId,
      payload: { ...fields, id },
    });
    if (!res.ok) {
      const message = res.error?.message ?? 'update failed';
      if (/not found/i.test(message)) throw new NotFoundException('Student not found');
      throw new BadRequestException(message);
    }
    return res.payload; // { student }
  }

  /**
   * Delete a student. Admin/Manager only — deleting a row is a tenant-wide
   * destructive write, so a scoped role must never reach it. Mirrors the
   * create gate (assertNotScoped) and the role gate on detail reads.
   */
  @Delete(':id')
  @UseGuards(RolesGuard)
  @Roles('Admin', 'Manager')
  async remove(@Param('id') id: string) {
    // A scoped role (Teacher/Parent/Student) may not delete tenant-wide students.
    this.scope.assertNotScoped(await this.scope.resolve());
    return this.call('students', 'delete', { id });
  }
}

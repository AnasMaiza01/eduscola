import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Get,
  InternalServerErrorException,
  NotFoundException,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { EventBus, RequestContextService } from '@eduscola/bus';
import { AuthGuard } from '../auth/auth.guard';
import { FeatureGuard } from '../auth/feature.guard';
import { Feature } from '../auth/feature.decorator';
import { ScopeService } from '../scope/scope.service';
import { CoreClient } from '../core-client.service';

/**
 * Attendance routes. Forwards to the Attendance plugin over the bus. Sessions +
 * their records; the roster for bulk marking is resolved plugin-side over the bus.
 * Static `sessions/today` is declared before the dynamic `sessions/:id`.
 *
 * Identity-scoped roles (Teacher/Student/Parent) only see sessions for their own
 * classes, and a Teacher may only create/mark attendance for classes they teach.
 */
@Controller('attendance')
@UseGuards(AuthGuard, FeatureGuard)
@Feature('attendance')
export class AttendanceController {
  constructor(
    private readonly bus: EventBus,
    private readonly context: RequestContextService,
    private readonly scope: ScopeService,
    private readonly core: CoreClient,
  ) {}

  private call(operation: string, payload: Record<string, unknown>) {
    const ctx = this.context.get();
    return this.bus.request({
      targetPlugin: 'attendance',
      operation,
      version: 1,
      tenantId: ctx.tenantId,
      source: 'gateway',
      correlationId: ctx.correlationId,
      payload,
    });
  }

  @Post('sessions')
  async createSession(@Body() body: { classId?: string; date?: string; time?: string; teacherId?: string; academicYearId?: string; seanceId?: string }) {
    this.scope.assertClass(await this.scope.resolve(), body.classId);
    const res = await this.call('createSession', { ...body });
    if (!res.ok) {
      const msg = res.error?.message ?? 'create failed';
      if (msg.includes('already exists')) throw new ConflictException(msg);
      throw new BadRequestException(msg);
    }
    return res.payload; // { session }
  }

  @Get('sessions')
  async listSessions(@Query('classId') classId?: string, @Query('from') from?: string, @Query('to') to?: string, @Query('academicYearId') academicYearId?: string, @Query('seanceId') seanceId?: string) {
    if (classId) this.scope.assertClass(await this.scope.resolve(), classId);
    const res = await this.call('listSessions', {
      ...(classId ? { classId } : {}),
      ...(from ? { from } : {}),
      ...(to ? { to } : {}),
      ...(academicYearId ? { academicYearId } : {}),
      ...(seanceId ? { seanceId } : {}),
    });
    if (!res.ok) throw new InternalServerErrorException(res.error?.message ?? 'list failed');
    const scope = await this.scope.resolve();
    const sessions = this.scope.filterByClass(scope, ((res.payload as any)?.sessions ?? []) as any[]);
    return { sessions }; // scoped roles see only their own classes' sessions
  }

  @Get('sessions/today')
  async today(@Query('teacherId') teacherId?: string) {
    const res = await this.call('getToday', { ...(teacherId ? { teacherId } : {}) });
    if (!res.ok) throw new InternalServerErrorException(res.error?.message ?? 'today failed');
    const scope = await this.scope.resolve();
    const sessions = this.scope.filterByClass(scope, ((res.payload as any)?.sessions ?? []) as any[]);
    return { sessions };
  }

  @Get('sessions/:id')
  async getById(@Param('id') id: string) {
    const res = await this.call('getById', { id });
    if (!res.ok) throw new InternalServerErrorException(res.error?.message ?? 'lookup failed');
    const session = (res.payload as { session?: { classId?: unknown } }).session;
    if (!session) throw new NotFoundException('session not found');
    this.scope.assertClass(await this.scope.resolve(), session.classId);
    return res.payload; // { session }
  }

  @Post('sessions/:id/mark')
  async mark(@Param('id') id: string, @Body() body: { presentStudentIds?: string[] }) {
    await this.assertOwnsSession(id);
    const res = await this.call('markAttendance', { sessionId: id, presentStudentIds: body.presentStudentIds ?? [] });
    if (!res.ok) {
      const msg = res.error?.message ?? 'mark failed';
      if (msg.includes('not found')) throw new NotFoundException(msg);
      throw new BadRequestException(msg);
    }
    const session = (res.payload as { session?: { records?: Array<{ studentId: unknown; status: unknown }>; academicYearId?: unknown } }).session;
    // Fire-and-forget: never let a parent-notification failure affect the
    // attendance write that already committed.
    this.notifyAbsenceThreshold(session).catch(() => undefined);
    return res.payload; // { session }
  }

  /**
   * Pédagogiques — auto-notify a parent when their child crosses the absence
   * alert threshold (default 3, env-overridable). Notifies exactly ONCE, at the
   * session where the running total first REACHES the threshold (not every
   * mark after) — `getByStudent` recount is the source of truth, not a stored
   * counter, so this stays correct even if a past record is edited later.
   */
  private async notifyAbsenceThreshold(session: { records?: Array<{ studentId: unknown; status: unknown }>; academicYearId?: unknown } | undefined): Promise<void> {
    if (!session?.records?.length) return;
    const threshold = Number(process.env.ABSENCE_ALERT_THRESHOLD) || 3;
    const ctx = this.context.get();
    const absentIds = session.records.filter((r) => r.status === 'absent').map((r) => String(r.studentId));
    for (const studentId of absentIds) {
      const historyRes = await this.call('getByStudent', {
        studentId,
        ...(session.academicYearId ? { academicYearId: String(session.academicYearId) } : {}),
      });
      if (!historyRes.ok) continue;
      const sessions = ((historyRes.payload as { sessions?: Array<{ records?: Array<{ studentId: unknown; status: unknown }> }> }).sessions ?? []);
      const absenceCount = sessions.filter((s) =>
        (s.records ?? []).some((r) => String(r.studentId) === studentId && r.status === 'absent'),
      ).length;
      if (absenceCount !== threshold) continue; // only the crossing session fires
      const parentsRes = await this.bus.request({
        targetPlugin: 'parents',
        operation: 'getParentsForStudent',
        version: 1,
        tenantId: ctx.tenantId,
        source: 'gateway',
        correlationId: ctx.correlationId,
        payload: { studentId },
      });
      if (!parentsRes.ok) continue;
      const parents = ((parentsRes.payload as { parents?: Array<{ email: string; name: string }> }).parents ?? []);
      if (!parents.length) continue;
      const tenant = await this.core.getTenant(ctx.tenantId).catch(() => null);
      const school = tenant?.name ?? 'the school';
      for (const parent of parents) {
        await this.core
          .sendMail({
            to: parent.email,
            subject: `Absence alert — ${school}`,
            text: `Hello ${parent.name},\n\nYour child has reached ${absenceCount} recorded absence(s) at ${school}. Please contact the school for details.\n\n— ${school}`,
            html: `<div style="font-family:system-ui,Segoe UI,Arial,sans-serif;max-width:520px;margin:auto;color:#1f2937"><h2>Absence alert</h2><p>Hello <strong>${parent.name}</strong>, your child has reached <strong>${absenceCount}</strong> recorded absence(s) at ${school}. Please contact the school for details.</p><p style="color:#6b7280;font-size:13px">${school}</p></div>`,
          })
          .catch(() => undefined);
      }
    }
  }

  @Patch('sessions/:id/records/:studentId')
  async updateRecord(
    @Param('id') id: string,
    @Param('studentId') studentId: string,
    @Body() body: { status?: string; justified?: boolean; notes?: string | null; duration?: string | null },
  ) {
    await this.assertOwnsSession(id);
    const res = await this.call('updateRecord', { sessionId: id, studentId, ...body });
    if (!res.ok) {
      const msg = res.error?.message ?? 'update failed';
      if (msg.includes('not found')) throw new NotFoundException(msg);
      throw new BadRequestException(msg);
    }
    return res.payload; // { session }
  }

  /**
   * The searchable absence log — record-shaped, spans classes/dates, defaults
   * to absences. A scoped Teacher sees only their own classes' entries (same
   * narrowing as listSessions); Student/Parent have no business here at all
   * (they already have getByStudent/getByChild for their own record) and are
   * refused outright rather than silently narrowed to nothing.
   */
  @Get('history')
  async history(
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('classId') classId?: string,
    @Query('search') search?: string,
    @Query('justified') justified?: string,
  ) {
    const scope = await this.scope.resolve();
    if (scope.scoped && scope.kind !== 'teacher') throw new BadRequestException('Attendance history is not available to this role');
    if (classId) this.scope.assertClass(scope, classId);
    const res = await this.call('getHistory', {
      ...(from ? { from } : {}),
      ...(to ? { to } : {}),
      ...(classId ? { classId } : {}),
      ...(search ? { search } : {}),
      ...(justified !== undefined ? { justified: justified === 'true' } : {}),
    });
    if (!res.ok) throw new InternalServerErrorException(res.error?.message ?? 'history failed');
    const entries = this.scope.filterByClass(scope, ((res.payload as any)?.entries ?? []) as any[]);
    return { entries };
  }

  @Get('students/:studentId')
  async byStudent(@Param('studentId') studentId: string, @Query('from') from?: string, @Query('to') to?: string, @Query('academicYearId') academicYearId?: string) {
    this.scope.assertStudent(await this.scope.resolve(), studentId);
    const res = await this.call('getByStudent', { studentId, ...(from ? { from } : {}), ...(to ? { to } : {}), ...(academicYearId ? { academicYearId } : {}) });
    if (!res.ok) throw new InternalServerErrorException(res.error?.message ?? 'history failed');
    return res.payload; // { sessions: [...] }
  }

  /**
   * Institution-wide attendance analytics (trend, distribution, breakdowns,
   * at-risk/perfect-attendance leaderboards) — a management dashboard, staff
   * only (matches iTeam's own placement under its admin section). Unlike
   * `history` above, a Teacher is refused entirely rather than narrowed: the
   * aggregates (monthly trend, day-of-week, at-risk list) mix data across
   * every class, and there is no clean per-teacher slice of that without
   * misleadingly labelling institution-wide numbers as "yours".
   */
  @Get('stats')
  async stats(@Query('from') from?: string, @Query('to') to?: string, @Query('classId') classId?: string, @Query('academicYearId') academicYearId?: string) {
    this.scope.assertNotScoped(await this.scope.resolve());
    const res = await this.call('getStats', {
      ...(from ? { from } : {}),
      ...(to ? { to } : {}),
      ...(classId ? { classId } : {}),
      ...(academicYearId ? { academicYearId } : {}),
    });
    if (!res.ok) throw new InternalServerErrorException(res.error?.message ?? 'stats failed');
    return res.payload; // { stats }
  }

  /** For scoped roles: load the session and 403 unless it belongs to their class. */
  private async assertOwnsSession(id: string): Promise<void> {
    const scope = await this.scope.resolve();
    if (!scope.scoped) return;
    const look = await this.call('getById', { id });
    const session = (look.payload as { session?: { classId?: unknown } })?.session;
    if (!session) throw new NotFoundException('session not found');
    this.scope.assertClass(scope, session.classId);
  }
}

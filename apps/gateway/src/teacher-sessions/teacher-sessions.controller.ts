import {
  BadRequestException,
  Body,
  ForbiddenException,
  Controller,
  Delete,
  Get,
  InternalServerErrorException,
  NotFoundException,
  Param,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { EventBus, RequestContextService } from '@eduscola/bus';
import { AuthGuard } from '../auth/auth.guard';
import { ScopeService } from '../scope/scope.service';
import { RolesGuard } from '../auth/roles.guard';
import { Roles } from '../auth/roles.decorator';

/** Shared bus-forwarding base for the two teacher-sessions controllers. */
abstract class TeacherSessionsBase {
  constructor(
    protected readonly bus: EventBus,
    protected readonly context: RequestContextService,
  ) {}

  protected async call(operation: string, payload: Record<string, unknown>) {
    const ctx = this.context.get();
    const res = await this.bus.request({
      targetPlugin: 'teacher-sessions',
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

  /**
   * The teacher id a SCOPED caller is pinned to (feedback #461): a Teacher sees
   * and books only their own sessions / attendance, whatever `teacherId` the
   * query names; a Student/Parent has no business here at all. `undefined` =
   * unscoped (Admin/Manager), the query's own filter applies.
   */
  protected async pinnedTeacher(scope: ScopeService): Promise<string | undefined> {
    const s = await scope.resolve();
    if (!s.scoped) return undefined;
    if (s.kind === 'teacher' && s.teacherId) return s.teacherId;
    throw new ForbiddenException('Teachers only');
  }

  protected fail(msg: string): never {
    if (msg.includes('not found')) throw new NotFoundException(msg);
    if (msg.includes('failed') && !msg.includes('required') && !msg.includes('cannot') && !msg.includes('must be')) {
      throw new InternalServerErrorException(msg);
    }
    throw new BadRequestException(msg);
  }
}

/**
 * Teaching sessions — planned sessions with a start/end clock; the clocked
 * hours feed hourly teacher pay (teacher-payments.calculateFromSessions).
 */
@Controller('teacher-sessions')
@UseGuards(AuthGuard)
export class TeacherSessionsController extends TeacherSessionsBase {
  constructor(
    bus: EventBus,
    context: RequestContextService,
    private readonly scope: ScopeService,
  ) {
    super(bus, context);
  }

  /**
   * The clock may only be run on the caller's OWN session.
   *
   * Previously these routes had no ownership check at all, so any authenticated
   * user could start or end any teacher's session — and clocked hours feed
   * hourly pay (teacher-payments.calculateFromSessions), so this was a route to
   * altering someone else's salary. The portal equivalent
   * (portal.controllers assertOwnSession) always enforced it; the module route
   * did not, which is exactly the gap that made "just use the module route"
   * unsafe.
   *
   * Unscoped callers (Admin/Manager) pass straight through — they legitimately
   * clock on a teacher's behalf. A scoped non-teacher (Student/Parent) has a
   * null teacherId, so `ownsTeacher` is false and they are refused.
   *
   * The refusal is 404, not 403, matching ScopeService.denyRow: a 403 would
   * confirm the session id exists.
   */
  private async assertOwnSession(id: string): Promise<void> {
    const scope = await this.scope.resolve();
    if (!scope.scoped) return; // Admin/Manager
    const payload = await this.call('getSessionById', { id });
    const teacherId = (payload as { session?: { teacherId?: unknown } })?.session?.teacherId;
    this.scope.assertTeacher(scope, teacherId);
  }

  // Reads are pinned to the caller's own sessions for a Teacher (#461): these
  // routes used to hand any signed-in user every teacher's sessions and hours.
  @Get()
  async list(@Query('teacherId') teacherId?: string, @Query('from') from?: string, @Query('to') to?: string, @Query('status') status?: string) {
    teacherId = (await this.pinnedTeacher(this.scope)) ?? teacherId;
    return this.call('listSessions', {
      ...(teacherId ? { teacherId } : {}),
      ...(from ? { from } : {}),
      ...(to ? { to } : {}),
      ...(status ? { status } : {}),
    });
  }

  @Get('today')
  async today(@Query('teacherId') teacherId?: string) {
    teacherId = (await this.pinnedTeacher(this.scope)) ?? teacherId;
    return this.call('getToday', teacherId ? { teacherId } : {});
  }

  @Get('hours-summary')
  async hours(@Query('teacherId') teacherId?: string, @Query('from') from?: string, @Query('to') to?: string) {
    teacherId = (await this.pinnedTeacher(this.scope)) ?? teacherId;
    return this.call('getHoursSummary', { teacherId, ...(from ? { from } : {}), ...(to ? { to } : {}) });
  }

  @Get(':id')
  async getById(@Param('id') id: string) {
    await this.assertOwnSession(id);
    return this.call('getSessionById', { id });
  }

  // A Teacher may plan only their OWN session — clocked hours feed pay, so
  // booking one in a colleague's name was a way to move their salary (#461).
  @Post()
  async create(@Body() body: Record<string, unknown>) {
    const own = await this.pinnedTeacher(this.scope);
    return this.call('createSession', own ? { ...body, teacherId: own } : body);
  }

  @Post(':id/start')
  async start(@Param('id') id: string, @Body() body: { at?: string }) {
    await this.assertOwnSession(id);
    return this.call('startSession', { id, ...(body?.at ? { at: body.at } : {}) });
  }

  @Post(':id/end')
  async end(@Param('id') id: string, @Body() body: { at?: string }) {
    await this.assertOwnSession(id);
    return this.call('endSession', { id, ...(body?.at ? { at: body.at } : {}) });
  }

  @Post(':id/cancel')
  async cancel(@Param('id') id: string) {
    await this.assertOwnSession(id);
    return this.call('cancelSession', { id });
  }

  @Delete(':id')
  async remove(@Param('id') id: string) {
    await this.assertOwnSession(id);
    return this.call('deleteSession', { id });
  }
}

/** Teacher attendance — one row per (teacher, day), upserted, with justification. */
@Controller('teacher-attendance')
@UseGuards(AuthGuard)
export class TeacherAttendanceController extends TeacherSessionsBase {
  constructor(bus: EventBus, context: RequestContextService, private readonly scope: ScopeService) {
    super(bus, context);
  }

  // A Teacher reads their OWN attendance only (#461).
  @Get()
  async list(@Query('teacherId') teacherId?: string, @Query('from') from?: string, @Query('to') to?: string) {
    teacherId = (await this.pinnedTeacher(this.scope)) ?? teacherId;
    return this.call('listAttendance', {
      ...(teacherId ? { teacherId } : {}),
      ...(from ? { from } : {}),
      ...(to ? { to } : {}),
    });
  }

  @Get('stats')
  async stats(@Query('teacherId') teacherId?: string) {
    teacherId = (await this.pinnedTeacher(this.scope)) ?? teacherId;
    return this.call('attendanceStats', teacherId ? { teacherId } : {});
  }

  // Recording whether a TEACHER was present is the school's call, not the
  // teacher's own — any signed-in user could mark anyone present/late (#461).
  @Post()
  @UseGuards(RolesGuard)
  @Roles('Admin', 'Manager')
  mark(@Body() body: Record<string, unknown>) {
    return this.call('markAttendance', body);
  }
}

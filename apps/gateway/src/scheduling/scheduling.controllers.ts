import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Delete,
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
import { ResponseEnvelope } from '@eduscola/contracts';
import { AuthGuard } from '../auth/auth.guard';
import { FeatureGuard } from '../auth/feature.guard';
import { Feature } from '../auth/feature.decorator';
import { RolesGuard } from '../auth/roles.guard';
import { Roles } from '../auth/roles.decorator';
import { ScopeService } from '../scope/scope.service';

/**
 * Scheduling HTTP surface — three thin controllers (Rooms, Calendar events,
 * Academic years) that all forward to the single `scheduling` plugin over the
 * bus, stamped with the tenant from the request context. No business logic here.
 */

/** Shared bus-call + error mapping for every scheduling route. */
abstract class SchedulingBase {
  constructor(
    protected readonly bus: EventBus,
    protected readonly context: RequestContextService,
  ) {}

  protected call(operation: string, payload: Record<string, unknown>): Promise<ResponseEnvelope> {
    const ctx = this.context.get();
    return this.bus.request({
      targetPlugin: 'scheduling',
      operation,
      version: 1,
      tenantId: ctx.tenantId,
      source: 'gateway',
      correlationId: ctx.correlationId,
      payload,
    });
  }

  protected fail(msg: string): never {
    if (msg.includes('not found')) throw new NotFoundException(msg);
    if (msg.includes('already exists') || msg.includes('conflict')) throw new ConflictException(msg);
    throw new BadRequestException(msg);
  }
}

// ------------------------------------------------------------------ rooms ----
/**
 * Rooms are shared tenant infrastructure: everyone authenticated may READ them
 * (a timetable is meaningless without room names), but only Admin/Manager may
 * create, edit or delete one. Enforced with @Roles+RolesGuard per write handler
 * rather than @Feature('timetabling'), because timetabling is an enterprise-only
 * key — gating the whole controller on it would take rooms away from every
 * starter/professional tenant, which is a different change than the one wanted.
 */
@Controller('rooms')
@UseGuards(AuthGuard)
export class RoomsController extends SchedulingBase {
  constructor(bus: EventBus, context: RequestContextService) {
    super(bus, context);
  }

  @Get()
  async list(@Query('search') search?: string, @Query('minCapacity') minCapacity?: string, @Query('limit') limit?: string, @Query('offset') offset?: string) {
    const res = await this.call('listRooms', {
      ...(search ? { search } : {}),
      ...(minCapacity ? { minCapacity: Number(minCapacity) } : {}),
      ...(limit ? { limit: Number(limit) } : {}),
      ...(offset ? { offset: Number(offset) } : {}),
    });
    if (!res.ok) throw new InternalServerErrorException(res.error?.message ?? 'list failed');
    return res.payload; // { rooms }
  }

  @Get(':id')
  async getById(@Param('id') id: string) {
    const res = await this.call('getRoom', { id });
    if (!res.ok) throw new InternalServerErrorException(res.error?.message ?? 'lookup failed');
    if (!(res.payload as { room?: unknown }).room) throw new NotFoundException('room not found');
    return res.payload; // { room }
  }

  @UseGuards(RolesGuard)
  @Roles('Admin', 'Manager')
  @Post()
  async create(@Body() body: Record<string, unknown>) {
    const res = await this.call('createRoom', { ...body });
    if (!res.ok) return this.fail(res.error?.message ?? 'create failed');
    return res.payload; // { room }
  }

  @UseGuards(RolesGuard)
  @Roles('Admin', 'Manager')
  @Patch(':id')
  async update(@Param('id') id: string, @Body() body: Record<string, unknown>) {
    const res = await this.call('updateRoom', { ...body, id });
    if (!res.ok) return this.fail(res.error?.message ?? 'update failed');
    return res.payload; // { room }
  }

  @UseGuards(RolesGuard)
  @Roles('Admin', 'Manager')
  @Delete(':id')
  async remove(@Param('id') id: string) {
    const res = await this.call('deleteRoom', { id });
    if (!res.ok) return this.fail(res.error?.message ?? 'delete failed');
    return res.payload; // { id, deleted: true }
  }
}

// -------------------------------------------------------- calendar events ----
@Controller('calendar/events')
@UseGuards(AuthGuard)
export class CalendarController extends SchedulingBase {
  constructor(bus: EventBus, context: RequestContextService) {
    super(bus, context);
  }

  @Get()
  async list(@Query('from') from?: string, @Query('to') to?: string, @Query('type') type?: string, @Query('limit') limit?: string, @Query('offset') offset?: string, @Query('academicYearId') academicYearId?: string) {
    const res = await this.call('listEvents', {
      ...(from ? { from } : {}),
      ...(to ? { to } : {}),
      ...(type ? { type } : {}),
      ...(limit ? { limit: Number(limit) } : {}),
      ...(offset ? { offset: Number(offset) } : {}),
      ...(academicYearId ? { academicYearId } : {}),
    });
    if (!res.ok) throw new InternalServerErrorException(res.error?.message ?? 'list failed');
    return res.payload; // { events }
  }

  @Get(':id')
  async getById(@Param('id') id: string) {
    const res = await this.call('getEvent', { id });
    if (!res.ok) throw new InternalServerErrorException(res.error?.message ?? 'lookup failed');
    if (!(res.payload as { event?: unknown }).event) throw new NotFoundException('event not found');
    return res.payload; // { event }
  }

  /**
   * The school calendar is shared infrastructure: everyone authenticated READS
   * it (holidays and events shape every timetable view), but only Admin/Manager
   * may write. Same shape as RoomsController — @Roles per write handler, not a
   * controller-wide @Feature, so the calendar stays readable on every tier.
   */
  @UseGuards(RolesGuard)
  @Roles('Admin', 'Manager')
  @Post()
  async create(@Body() body: Record<string, unknown>) {
    const res = await this.call('createEvent', { ...body });
    if (!res.ok) return this.fail(res.error?.message ?? 'create failed');
    return res.payload; // { event }
  }

  @UseGuards(RolesGuard)
  @Roles('Admin', 'Manager')
  @Patch(':id')
  async update(@Param('id') id: string, @Body() body: Record<string, unknown>) {
    const res = await this.call('updateEvent', { ...body, id });
    if (!res.ok) return this.fail(res.error?.message ?? 'update failed');
    return res.payload; // { event }
  }

  @UseGuards(RolesGuard)
  @Roles('Admin', 'Manager')
  @Delete(':id')
  async remove(@Param('id') id: string) {
    const res = await this.call('deleteEvent', { id });
    if (!res.ok) return this.fail(res.error?.message ?? 'delete failed');
    return res.payload; // { id, deleted: true }
  }
}

// ---------------------------------------------------------- academic year ----
@Controller('academic-years')
@UseGuards(AuthGuard)
export class AcademicYearsController extends SchedulingBase {
  constructor(bus: EventBus, context: RequestContextService) {
    super(bus, context);
  }

  @Get()
  async list() {
    const res = await this.call('listYears', {});
    if (!res.ok) throw new InternalServerErrorException(res.error?.message ?? 'list failed');
    return res.payload; // { years }
  }

  @Get('active')
  async active() {
    const res = await this.call('getActiveYear', {});
    if (!res.ok) throw new InternalServerErrorException(res.error?.message ?? 'getActive failed');
    return res.payload; // { year } (may be null)
  }

  @Get(':id')
  async getById(@Param('id') id: string) {
    const res = await this.call('getYear', { id });
    if (!res.ok) throw new InternalServerErrorException(res.error?.message ?? 'lookup failed');
    if (!(res.payload as { year?: unknown }).year) throw new NotFoundException('academic year not found');
    return res.payload; // { year }
  }

  /**
   * Academic years are tenant-wide configuration — creating or deleting one
   * reshapes every module's year context (AcademicYearSelector). Read stays open
   * because the selector is in the shell for every role.
   */
  @UseGuards(RolesGuard)
  @Roles('Admin', 'Manager')
  @Post()
  async create(@Body() body: Record<string, unknown>) {
    const res = await this.call('createYear', { ...body });
    if (!res.ok) return this.fail(res.error?.message ?? 'create failed');
    return res.payload; // { year }
  }

  @UseGuards(RolesGuard)
  @Roles('Admin', 'Manager')
  @Patch(':id')
  async update(@Param('id') id: string, @Body() body: Record<string, unknown>) {
    const res = await this.call('updateYear', { ...body, id });
    if (!res.ok) return this.fail(res.error?.message ?? 'update failed');
    return res.payload; // { year }
  }

  @UseGuards(RolesGuard)
  @Roles('Admin', 'Manager')
  @Delete(':id')
  async remove(@Param('id') id: string) {
    const res = await this.call('deleteYear', { id });
    if (!res.ok) return this.fail(res.error?.message ?? 'delete failed');
    return res.payload; // { id, deleted: true }
  }
}

// -------------------------------------------------------------- timetable ----
@Controller('timetable')
@UseGuards(AuthGuard, FeatureGuard)
@Feature('timetabling')
export class TimetableController extends SchedulingBase {
  constructor(
    bus: EventBus,
    context: RequestContextService,
    private readonly scope: ScopeService,
  ) {
    super(bus, context);
  }

  @Get()
  async list(@Query('academicYearId') academicYearId?: string) {
    const res = await this.call('listSlots', { ...(academicYearId ? { academicYearId } : {}) });
    if (!res.ok) throw new InternalServerErrorException(res.error?.message ?? 'list failed');
    const scope = await this.scope.resolve();
    // A teacher sees the slots of the classes they teach; a student/parent the
    // slots of the classes they (or their children) are enrolled in — both are
    // exactly `classIds`, so one filter serves every scoped kind.
    const payload = res.payload as { slots?: any[]; days?: unknown };
    return { ...payload, slots: this.scope.filterTimetable(scope, (payload?.slots ?? []) as any[]) };
  }

  /** Day sheet for one calendar date (parity-aware, holiday-aware). */
  @Get('daily')
  async daily(@Query('date') date?: string) {
    const res = await this.call('dailyPlanning', { date });
    if (!res.ok) return this.fail(res.error?.message ?? 'daily planning failed');
    return res.payload; // { date, dayOfWeek, isoWeek, weekParity, holiday, events, slots }
  }

  @Get('class/:classId')
  async byClass(@Param('classId') classId: string, @Query('term') term?: string) {
    this.scope.assertEnrolledClass(await this.scope.resolve(), classId);
    const res = await this.call('slotsByClass', { classId, ...(term ? { term } : {}) });
    if (!res.ok) return this.fail(res.error?.message ?? 'byClass failed');
    return res.payload; // { slots, days }
  }

  @Get('teacher/:teacherId')
  async byTeacher(@Param('teacherId') teacherId: string, @Query('term') term?: string) {
    this.scope.assertTeacher(await this.scope.resolve(), teacherId);
    const res = await this.call('slotsByTeacher', { teacherId, ...(term ? { term } : {}) });
    if (!res.ok) return this.fail(res.error?.message ?? 'byTeacher failed');
    return res.payload; // { slots, days }
  }

  @Get('room/:roomId')
  async byRoom(@Param('roomId') roomId: string, @Query('term') term?: string) {
    const res = await this.call('slotsByRoom', { roomId, ...(term ? { term } : {}) });
    if (!res.ok) return this.fail(res.error?.message ?? 'byRoom failed');
    return res.payload; // { slots, days }
  }

  @Post('check-conflicts')
  async checkConflicts(@Body() body: Record<string, unknown>) {
    const res = await this.call('checkConflicts', { ...body });
    if (!res.ok) return this.fail(res.error?.message ?? 'checkConflicts failed');
    return res.payload; // { hasConflict, conflicts }
  }

  @Get(':id')
  async getById(@Param('id') id: string) {
    const res = await this.call('getSlot', { id });
    if (!res.ok) throw new InternalServerErrorException(res.error?.message ?? 'lookup failed');
    if (!(res.payload as { slot?: unknown }).slot) throw new NotFoundException('slot not found');
    return res.payload; // { slot }
  }

  /**
   * Building the timetable is Admin/Manager work. Reads stay open to every role
   * holding `timetabling` — a Student and a Teacher both need to SEE the grid,
   * and ScopeService already narrows it to their own classes (filterTimetable).
   *
   * @Feature('timetabling') alone was NOT enough: the FeatureGuard's write check
   * passes for any role whose `write` list happens to include `timetabling`, and
   * nothing else stood between a non-staff caller and createSlot/updateSlot/
   * deleteSlot. Same reasoning, and same @Roles+RolesGuard shape, as RoomsController.
   */
  @UseGuards(RolesGuard)
  @Roles('Admin', 'Manager')
  @Post()
  async create(@Body() body: Record<string, unknown>) {
    const res = await this.call('createSlot', { ...body });
    if (!res.ok) return this.fail(res.error?.message ?? 'create failed');
    return res.payload; // { slot }
  }

  @UseGuards(RolesGuard)
  @Roles('Admin', 'Manager')
  @Patch(':id')
  async update(@Param('id') id: string, @Body() body: Record<string, unknown>) {
    const res = await this.call('updateSlot', { ...body, id });
    if (!res.ok) return this.fail(res.error?.message ?? 'update failed');
    return res.payload; // { slot }
  }

  @UseGuards(RolesGuard)
  @Roles('Admin', 'Manager')
  @Delete(':id')
  async remove(@Param('id') id: string) {
    const res = await this.call('deleteSlot', { id });
    if (!res.ok) return this.fail(res.error?.message ?? 'delete failed');
    return res.payload; // { id, deleted: true }
  }
}

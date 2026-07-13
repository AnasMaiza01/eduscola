import {
  BadRequestException,
  Body,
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
  constructor(bus: EventBus, context: RequestContextService) {
    super(bus, context);
  }

  @Get()
  list(@Query('teacherId') teacherId?: string, @Query('from') from?: string, @Query('to') to?: string, @Query('status') status?: string) {
    return this.call('listSessions', {
      ...(teacherId ? { teacherId } : {}),
      ...(from ? { from } : {}),
      ...(to ? { to } : {}),
      ...(status ? { status } : {}),
    });
  }

  @Get('today')
  today(@Query('teacherId') teacherId?: string) {
    return this.call('getToday', teacherId ? { teacherId } : {});
  }

  @Get('hours-summary')
  hours(@Query('teacherId') teacherId?: string, @Query('from') from?: string, @Query('to') to?: string) {
    return this.call('getHoursSummary', { teacherId, ...(from ? { from } : {}), ...(to ? { to } : {}) });
  }

  @Get(':id')
  getById(@Param('id') id: string) {
    return this.call('getSessionById', { id });
  }

  @Post()
  create(@Body() body: Record<string, unknown>) {
    return this.call('createSession', body);
  }

  @Post(':id/start')
  start(@Param('id') id: string, @Body() body: { at?: string }) {
    return this.call('startSession', { id, ...(body?.at ? { at: body.at } : {}) });
  }

  @Post(':id/end')
  end(@Param('id') id: string, @Body() body: { at?: string }) {
    return this.call('endSession', { id, ...(body?.at ? { at: body.at } : {}) });
  }

  @Post(':id/cancel')
  cancel(@Param('id') id: string) {
    return this.call('cancelSession', { id });
  }

  @Delete(':id')
  remove(@Param('id') id: string) {
    return this.call('deleteSession', { id });
  }
}

/** Teacher attendance — one row per (teacher, day), upserted, with justification. */
@Controller('teacher-attendance')
@UseGuards(AuthGuard)
export class TeacherAttendanceController extends TeacherSessionsBase {
  constructor(bus: EventBus, context: RequestContextService) {
    super(bus, context);
  }

  @Get()
  list(@Query('teacherId') teacherId?: string, @Query('from') from?: string, @Query('to') to?: string) {
    return this.call('listAttendance', {
      ...(teacherId ? { teacherId } : {}),
      ...(from ? { from } : {}),
      ...(to ? { to } : {}),
    });
  }

  @Get('stats')
  stats(@Query('teacherId') teacherId?: string) {
    return this.call('attendanceStats', teacherId ? { teacherId } : {});
  }

  @Post()
  mark(@Body() body: Record<string, unknown>) {
    return this.call('markAttendance', body);
  }
}

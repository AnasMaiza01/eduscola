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

/**
 * Attendance routes. Forwards to the Attendance plugin over the bus. Sessions +
 * their records; the roster for bulk marking is resolved plugin-side over the bus.
 * Static `sessions/today` is declared before the dynamic `sessions/:id`.
 */
@Controller('attendance')
@UseGuards(AuthGuard, FeatureGuard)
@Feature('attendance')
export class AttendanceController {
  constructor(
    private readonly bus: EventBus,
    private readonly context: RequestContextService,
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
  async createSession(@Body() body: { classId?: string; date?: string; time?: string; teacherId?: string }) {
    const res = await this.call('createSession', { ...body });
    if (!res.ok) {
      const msg = res.error?.message ?? 'create failed';
      if (msg.includes('already exists')) throw new ConflictException(msg);
      throw new BadRequestException(msg);
    }
    return res.payload; // { session }
  }

  @Get('sessions')
  async listSessions(@Query('classId') classId?: string, @Query('from') from?: string, @Query('to') to?: string) {
    const res = await this.call('listSessions', {
      ...(classId ? { classId } : {}),
      ...(from ? { from } : {}),
      ...(to ? { to } : {}),
    });
    if (!res.ok) throw new InternalServerErrorException(res.error?.message ?? 'list failed');
    return res.payload; // { sessions: [...] }
  }

  @Get('sessions/today')
  async today(@Query('teacherId') teacherId?: string) {
    const res = await this.call('getToday', { ...(teacherId ? { teacherId } : {}) });
    if (!res.ok) throw new InternalServerErrorException(res.error?.message ?? 'today failed');
    return res.payload; // { sessions: [...] }
  }

  @Get('sessions/:id')
  async getById(@Param('id') id: string) {
    const res = await this.call('getById', { id });
    if (!res.ok) throw new InternalServerErrorException(res.error?.message ?? 'lookup failed');
    if (!(res.payload as { session?: unknown }).session) throw new NotFoundException('session not found');
    return res.payload; // { session }
  }

  @Post('sessions/:id/mark')
  async mark(@Param('id') id: string, @Body() body: { presentStudentIds?: string[] }) {
    const res = await this.call('markAttendance', { sessionId: id, presentStudentIds: body.presentStudentIds ?? [] });
    if (!res.ok) {
      const msg = res.error?.message ?? 'mark failed';
      if (msg.includes('not found')) throw new NotFoundException(msg);
      throw new BadRequestException(msg);
    }
    return res.payload; // { session }
  }

  @Patch('sessions/:id/records/:studentId')
  async updateRecord(@Param('id') id: string, @Param('studentId') studentId: string, @Body() body: { status?: string }) {
    const res = await this.call('updateRecord', { sessionId: id, studentId, status: body.status });
    if (!res.ok) {
      const msg = res.error?.message ?? 'update failed';
      if (msg.includes('not found')) throw new NotFoundException(msg);
      throw new BadRequestException(msg);
    }
    return res.payload; // { session }
  }

  @Get('students/:studentId')
  async byStudent(@Param('studentId') studentId: string, @Query('from') from?: string, @Query('to') to?: string) {
    const res = await this.call('getByStudent', { studentId, ...(from ? { from } : {}), ...(to ? { to } : {}) });
    if (!res.ok) throw new InternalServerErrorException(res.error?.message ?? 'history failed');
    return res.payload; // { sessions: [...] }
  }
}

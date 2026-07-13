import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  InternalServerErrorException,
  NotFoundException,
  Param,
  Patch,
  Post,
  Put,
  Query,
  UseGuards,
} from '@nestjs/common';
import { EventBus, RequestContextService } from '@eduscola/bus';
import { AuthGuard } from '../auth/auth.guard';
import { FeatureGuard } from '../auth/feature.guard';
import { Feature } from '../auth/feature.decorator';

/**
 * Teacher Payments routes: hourly-rate config (+ history), auto-calculation, and
 * payment CRUD + mark-paid + pending / by-period / summary lookups. Forwards to
 * the teacher-payments plugin over the bus, which resolves teacherName and pulls
 * teaching hours from Classes. Static sub-paths are declared BEFORE the dynamic
 * `:id` so they win route matching.
 */
@Controller('teacher-payments')
@UseGuards(AuthGuard, FeatureGuard)
@Feature('teacher-payments')
export class TeacherPaymentsController {
  constructor(
    private readonly bus: EventBus,
    private readonly context: RequestContextService,
  ) {}

  private call(operation: string, payload: Record<string, unknown>) {
    const ctx = this.context.get();
    return this.bus.request({
      targetPlugin: 'teacher-payments',
      operation,
      version: 1,
      tenantId: ctx.tenantId,
      source: 'gateway',
      correlationId: ctx.correlationId,
      payload,
    });
  }

  private fail(msg: string): never {
    if (msg.includes('not found')) throw new NotFoundException(msg);
    throw new BadRequestException(msg);
  }

  // --- rates ----------------------------------------------------------------

  @Put('rates')
  async setRate(@Body() body: Record<string, unknown>) {
    const res = await this.call('setRate', { ...body });
    if (!res.ok) return this.fail(res.error?.message ?? 'setRate failed');
    return res.payload; // { rate }
  }

  @Get('rates/:teacherId/current')
  async currentRate(@Param('teacherId') teacherId: string) {
    const res = await this.call('getCurrentRate', { teacherId });
    if (!res.ok) throw new InternalServerErrorException(res.error?.message ?? 'getCurrentRate failed');
    return res.payload; // { rate } (rate may be null)
  }

  @Get('rates/:teacherId/history')
  async rateHistory(@Param('teacherId') teacherId: string) {
    const res = await this.call('getRatesHistory', { teacherId });
    if (!res.ok) throw new InternalServerErrorException(res.error?.message ?? 'getRatesHistory failed');
    return res.payload; // { rates: [...] }
  }

  // --- calculation ----------------------------------------------------------

  @Post('calculate')
  async calculate(@Body() body: Record<string, unknown>) {
    const res = await this.call('calculateForPeriod', { ...body });
    if (!res.ok) return this.fail(res.error?.message ?? 'calculate failed');
    return res.payload; // { calculation }
  }

  /** Same calculation, but from ACTUAL clocked hours (teacher-sessions plugin). */
  @Post('calculate-from-sessions')
  async calculateFromSessions(@Body() body: Record<string, unknown>) {
    const res = await this.call('calculateFromSessions', { ...body });
    if (!res.ok) return this.fail(res.error?.message ?? 'calculate failed');
    return res.payload; // { calculation }
  }

  // --- payments -------------------------------------------------------------

  @Get()
  async list(@Query('status') status?: string, @Query('teacherId') teacherId?: string) {
    const res = await this.call('list', {
      ...(status ? { status } : {}),
      ...(teacherId ? { teacherId } : {}),
    });
    if (!res.ok) throw new InternalServerErrorException(res.error?.message ?? 'list failed');
    return res.payload; // { payments: [...] }
  }

  @Get('pending')
  async pending() {
    const res = await this.call('getPending', {});
    if (!res.ok) throw new InternalServerErrorException(res.error?.message ?? 'getPending failed');
    return res.payload; // { payments: [...] }
  }

  @Get('summary')
  async summary(@Query('teacherId') teacherId?: string) {
    const res = await this.call('getSummary', { ...(teacherId ? { teacherId } : {}) });
    if (!res.ok) throw new InternalServerErrorException(res.error?.message ?? 'getSummary failed');
    return res.payload; // { summary }
  }

  @Get('by-period')
  async byPeriod(@Query('teacherId') teacherId: string, @Query('from') from: string, @Query('to') to: string) {
    const res = await this.call('getByPeriod', { teacherId, from, to });
    if (!res.ok) return this.fail(res.error?.message ?? 'getByPeriod failed');
    return res.payload; // { payments: [...] }
  }

  @Get(':id')
  async getById(@Param('id') id: string) {
    const res = await this.call('getById', { id });
    if (!res.ok) throw new InternalServerErrorException(res.error?.message ?? 'lookup failed');
    if (!(res.payload as { payment?: unknown }).payment) throw new NotFoundException('payment not found');
    return res.payload; // { payment }
  }

  @Post()
  async create(@Body() body: Record<string, unknown>) {
    const res = await this.call('create', { ...body });
    if (!res.ok) return this.fail(res.error?.message ?? 'create failed');
    return res.payload; // { payment }
  }

  @Patch(':id')
  async update(@Param('id') id: string, @Body() body: Record<string, unknown>) {
    const res = await this.call('update', { ...body, id });
    if (!res.ok) return this.fail(res.error?.message ?? 'update failed');
    return res.payload; // { payment }
  }

  @Post(':id/mark-paid')
  async markPaid(@Param('id') id: string, @Body() body: Record<string, unknown>) {
    const res = await this.call('markPaid', { ...body, paymentId: id });
    if (!res.ok) return this.fail(res.error?.message ?? 'markPaid failed');
    return res.payload; // { payment }
  }

  @Delete(':id')
  async remove(@Param('id') id: string) {
    const res = await this.call('delete', { id });
    if (!res.ok) return this.fail(res.error?.message ?? 'delete failed');
    return res.payload; // { id, deleted: true }
  }
}

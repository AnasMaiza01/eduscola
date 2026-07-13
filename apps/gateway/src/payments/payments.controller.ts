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
  Query,
  UseGuards,
} from '@nestjs/common';
import { EventBus, RequestContextService } from '@eduscola/bus';
import { AuthGuard } from '../auth/auth.guard';
import { FeatureGuard } from '../auth/feature.guard';
import { Feature } from '../auth/feature.decorator';

/**
 * Payments routes: CRUD + mark-paid + by-student / overdue / summary lookups.
 * Forwards to the Payments plugin over the bus, which resolves studentName and
 * computes the financial roll-ups. Static sub-paths (overdue, summary,
 * student/:id) are declared BEFORE the dynamic `:id` so they win route matching.
 */
@Controller('payments')
@UseGuards(AuthGuard, FeatureGuard)
@Feature('student-payments')
export class PaymentsController {
  constructor(
    private readonly bus: EventBus,
    private readonly context: RequestContextService,
  ) {}

  private call(operation: string, payload: Record<string, unknown>) {
    const ctx = this.context.get();
    return this.bus.request({
      targetPlugin: 'payments',
      operation,
      version: 1,
      tenantId: ctx.tenantId,
      source: 'gateway',
      correlationId: ctx.correlationId,
      payload,
    });
  }

  /** Map a plugin error to the right HTTP status. */
  private fail(msg: string): never {
    if (msg.includes('not found')) throw new NotFoundException(msg);
    throw new BadRequestException(msg);
  }

  @Get()
  async list(@Query('status') status?: string, @Query('studentId') studentId?: string) {
    const res = await this.call('list', {
      ...(status ? { status } : {}),
      ...(studentId ? { studentId } : {}),
    });
    if (!res.ok) throw new InternalServerErrorException(res.error?.message ?? 'list failed');
    return res.payload; // { payments: [...] }
  }

  @Get('overdue')
  async overdue() {
    const res = await this.call('getOverdue', {});
    if (!res.ok) throw new InternalServerErrorException(res.error?.message ?? 'getOverdue failed');
    return res.payload; // { payments: [...] }
  }

  @Get('summary')
  async summary(@Query('studentId') studentId?: string) {
    const res = await this.call('getSummary', { ...(studentId ? { studentId } : {}) });
    if (!res.ok) throw new InternalServerErrorException(res.error?.message ?? 'getSummary failed');
    return res.payload; // { summary }
  }

  @Get('student/:studentId')
  async byStudent(@Param('studentId') studentId: string) {
    const res = await this.call('getByStudent', { studentId });
    if (!res.ok) throw new InternalServerErrorException(res.error?.message ?? 'getByStudent failed');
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

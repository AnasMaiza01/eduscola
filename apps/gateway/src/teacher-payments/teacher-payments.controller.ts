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
import { ForbiddenException } from '@nestjs/common';
import { EventBus, RequestContextService } from '@eduscola/bus';
import { AuthGuard } from '../auth/auth.guard';
import { FeatureGuard } from '../auth/feature.guard';
import { Feature } from '../auth/feature.decorator';
import { ScopeService, CallerScope } from '../scope/scope.service';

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
    private readonly scope: ScopeService,
  ) {}

  /**
   * Payroll scoping. This controller previously used no ScopeService at all: a
   * caller holding the `teacher-payments` feature could pass any `?teacherId=`
   * and read another teacher's pay, rates and history.
   *
   * The rule:
   *   - Admin/Manager (unscoped) — unrestricted, they run payroll.
   *   - A teacher — may read ONLY their own rows; the requested teacherId is
   *     overridden with their own rather than merely validated, so an omitted
   *     or forged parameter cannot widen the query.
   *   - A student/parent — has no business in payroll at all; refused outright.
   *     (`teacher-payments` should never be in their permissions, but this must
   *     not depend on that being configured correctly.)
   */
  private async payrollScope(): Promise<{ scope: CallerScope; lockedTeacherId: string | null }> {
    const scope = await this.scope.resolve();
    if (!scope.scoped) return { scope, lockedTeacherId: null };
    if (scope.kind !== 'teacher' || !scope.teacherId) {
      throw new ForbiddenException('Payroll is not available to this role');
    }
    return { scope, lockedTeacherId: scope.teacherId };
  }

  /** Writing payroll (rates, calculations, payments) is Admin/Manager only. */
  private async assertPayrollAdmin(): Promise<void> {
    const scope = await this.scope.resolve();
    if (scope.scoped) throw new ForbiddenException('Only staff may modify payroll');
  }

  /** Drop any row that does not belong to a scoped teacher. */
  private keepOwn<T extends Record<string, any>>(scope: CallerScope, rows: T[]): T[] {
    if (!scope.scoped) return rows;
    return rows.filter((r) => this.scope.ownsTeacher(scope, r.teacherId ?? r.teacher_id));
  }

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
    await this.assertPayrollAdmin();
    const res = await this.call('setRate', { ...body });
    if (!res.ok) return this.fail(res.error?.message ?? 'setRate failed');
    return res.payload; // { rate }
  }

  @Get('rates/:teacherId/current')
  async currentRate(@Param('teacherId') teacherId: string) {
    const { lockedTeacherId } = await this.payrollScope();
    const res = await this.call('getCurrentRate', { teacherId: lockedTeacherId ?? teacherId });
    if (!res.ok) throw new InternalServerErrorException(res.error?.message ?? 'getCurrentRate failed');
    return res.payload; // { rate } (rate may be null)
  }

  @Get('rates/:teacherId/history')
  async rateHistory(@Param('teacherId') teacherId: string) {
    const { lockedTeacherId } = await this.payrollScope();
    const res = await this.call('getRatesHistory', { teacherId: lockedTeacherId ?? teacherId });
    if (!res.ok) throw new InternalServerErrorException(res.error?.message ?? 'getRatesHistory failed');
    return res.payload; // { rates: [...] }
  }

  // --- fee configurations -----------------------------------------------
  //
  // Named pay-rate templates (calculation type × qualification/teacher-type
  // → rate) — a payroll-admin-only catalogue, not a per-teacher row, so no
  // ScopeService narrowing applies (unlike rates/payments).

  @Get('fee-configurations')
  async listFeeConfigurations() {
    await this.assertPayrollAdmin();
    const res = await this.call('listFeeConfigurations', {});
    if (!res.ok) throw new InternalServerErrorException(res.error?.message ?? 'listFeeConfigurations failed');
    return res.payload; // { feeConfigurations }
  }

  @Post('fee-configurations')
  async createFeeConfiguration(@Body() body: Record<string, unknown>) {
    await this.assertPayrollAdmin();
    const res = await this.call('createFeeConfiguration', { ...body });
    if (!res.ok) return this.fail(res.error?.message ?? 'createFeeConfiguration failed');
    return res.payload; // { feeConfiguration }
  }

  @Patch('fee-configurations/:id')
  async updateFeeConfiguration(@Param('id') id: string, @Body() body: Record<string, unknown>) {
    await this.assertPayrollAdmin();
    const res = await this.call('updateFeeConfiguration', { ...body, id });
    if (!res.ok) return this.fail(res.error?.message ?? 'updateFeeConfiguration failed');
    return res.payload; // { feeConfiguration }
  }

  @Delete('fee-configurations/:id')
  async deleteFeeConfiguration(@Param('id') id: string) {
    await this.assertPayrollAdmin();
    const res = await this.call('deleteFeeConfiguration', { id });
    if (!res.ok) return this.fail(res.error?.message ?? 'deleteFeeConfiguration failed');
    return res.payload; // { id, deleted: true }
  }

  // --- calculation ----------------------------------------------------------

  @Post('calculate')
  async calculate(@Body() body: Record<string, unknown>) {
    await this.assertPayrollAdmin();
    const res = await this.call('calculateForPeriod', { ...body });
    if (!res.ok) return this.fail(res.error?.message ?? 'calculate failed');
    return res.payload; // { calculation }
  }

  /** Same calculation, but from ACTUAL clocked hours (teacher-sessions plugin). */
  @Post('calculate-from-sessions')
  async calculateFromSessions(@Body() body: Record<string, unknown>) {
    await this.assertPayrollAdmin();
    const res = await this.call('calculateFromSessions', { ...body });
    if (!res.ok) return this.fail(res.error?.message ?? 'calculate failed');
    return res.payload; // { calculation }
  }

  // --- payments -------------------------------------------------------------

  @Get()
  async list(@Query('status') status?: string, @Query('teacherId') teacherId?: string, @Query('academicYearId') academicYearId?: string) {
    // A scoped teacher's own id OVERRIDES the query parameter — this is the
    // route that leaked another teacher's pay via ?teacherId=.
    const { scope, lockedTeacherId } = await this.payrollScope();
    const effective = lockedTeacherId ?? teacherId;
    const res = await this.call('list', {
      ...(status ? { status } : {}),
      ...(effective ? { teacherId: effective } : {}),
      ...(academicYearId ? { academicYearId } : {}),
    });
    if (!res.ok) throw new InternalServerErrorException(res.error?.message ?? 'list failed');
    const payments = this.keepOwn(scope, ((res.payload as any)?.payments ?? []) as any[]);
    return { payments };
  }

  @Get('pending')
  async pending() {
    // getPending takes no teacherId, so the result is narrowed after the fact.
    const { scope } = await this.payrollScope();
    const res = await this.call('getPending', {});
    if (!res.ok) throw new InternalServerErrorException(res.error?.message ?? 'getPending failed');
    const payments = this.keepOwn(scope, ((res.payload as any)?.payments ?? []) as any[]);
    return { payments };
  }

  @Get('summary')
  async summary(@Query('teacherId') teacherId?: string, @Query('academicYearId') academicYearId?: string) {
    const { lockedTeacherId } = await this.payrollScope();
    const effective = lockedTeacherId ?? teacherId;
    const res = await this.call('getSummary', { ...(effective ? { teacherId: effective } : {}), ...(academicYearId ? { academicYearId } : {}) });
    if (!res.ok) throw new InternalServerErrorException(res.error?.message ?? 'getSummary failed');
    return res.payload; // { summary }
  }

  @Get('by-period')
  async byPeriod(
    @Query('teacherId') teacherId: string,
    @Query('from') from: string,
    @Query('to') to: string,
    @Query('academicYearId') academicYearId?: string,
  ) {
    const { scope, lockedTeacherId } = await this.payrollScope();
    const res = await this.call('getByPeriod', {
      teacherId: lockedTeacherId ?? teacherId,
      from,
      to,
      ...(academicYearId ? { academicYearId } : {}),
    });
    if (!res.ok) return this.fail(res.error?.message ?? 'getByPeriod failed');
    const payments = this.keepOwn(scope, ((res.payload as any)?.payments ?? []) as any[]);
    return { payments };
  }

  @Get(':id')
  async getById(@Param('id') id: string) {
    const { scope } = await this.payrollScope();
    const res = await this.call('getById', { id });
    if (!res.ok) throw new InternalServerErrorException(res.error?.message ?? 'lookup failed');
    const payment = (res.payload as { payment?: Record<string, any> }).payment;
    if (!payment) throw new NotFoundException('payment not found');
    // 404 rather than 403 — consistent with ScopeService.denyRow, so the id
    // space of other teachers' payslips is not confirmed.
    if (this.keepOwn(scope, [payment]).length === 0) throw new NotFoundException('payment not found');
    return { payment };
  }

  @Post()
  async create(@Body() body: Record<string, unknown>) {
    await this.assertPayrollAdmin();
    const res = await this.call('create', { ...body });
    if (!res.ok) return this.fail(res.error?.message ?? 'create failed');
    return res.payload; // { payment }
  }

  // Editing, paying out and deleting a payslip are payroll operations — a
  // teacher must never be able to mark their own pay as paid.
  @Patch(':id')
  async update(@Param('id') id: string, @Body() body: Record<string, unknown>) {
    await this.assertPayrollAdmin();
    const res = await this.call('update', { ...body, id });
    if (!res.ok) return this.fail(res.error?.message ?? 'update failed');
    return res.payload; // { payment }
  }

  @Post(':id/mark-paid')
  async markPaid(@Param('id') id: string, @Body() body: Record<string, unknown>) {
    await this.assertPayrollAdmin();
    const res = await this.call('markPaid', { ...body, paymentId: id });
    if (!res.ok) return this.fail(res.error?.message ?? 'markPaid failed');
    return res.payload; // { payment }
  }

  @Delete(':id')
  async remove(@Param('id') id: string) {
    await this.assertPayrollAdmin();
    const res = await this.call('delete', { id });
    if (!res.ok) return this.fail(res.error?.message ?? 'delete failed');
    return res.payload; // { id, deleted: true }
  }
}

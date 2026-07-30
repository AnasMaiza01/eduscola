import { Controller, Get, Post, Patch, Delete, Body, Param, Query, UseGuards, BadRequestException, NotFoundException, InternalServerErrorException } from '@nestjs/common';
import { EventBus, RequestContextService } from '@eduscola/bus';
import { AuthGuard } from '../auth/auth.guard';
import { FeatureGuard } from '../auth/feature.guard';
import { Feature } from '../auth/feature.decorator';

@Controller('cash')
@UseGuards(AuthGuard, FeatureGuard)
@Feature('cash')
export class CashController {
  constructor(
    private readonly bus: EventBus,
    private readonly context: RequestContextService,
  ) {}

  private call(operation: string, payload: Record<string, unknown> = {}) {
    const ctx = this.context.get();
    return this.bus.request({
      targetPlugin: 'cash',
      operation,
      version: 1,
      tenantId: ctx.tenantId,
      source: 'gateway',
      correlationId: ctx.correlationId,
      payload,
    });
  }

  // --- Expenses ---

  @Get('expenses')
  async listExpenses(@Query() q: Record<string, string>) {
    const res = await this.call('listExpenses', { ...q });
    if (!res.ok) throw new InternalServerErrorException(res.error?.message ?? 'listExpenses failed');
    return res.payload;
  }

  @Get('expenses/summary')
  async expenseSummary() {
    const res = await this.call('getExpenseSummary', {});
    if (!res.ok) throw new InternalServerErrorException(res.error?.message ?? 'getExpenseSummary failed');
    return res.payload;
  }

  @Get('expenses/:id')
  async getExpense(@Param('id') id: string) {
    const res = await this.call('getExpense', { id });
    if (!res.ok) throw new InternalServerErrorException(res.error?.message ?? 'getExpense failed');
    const expense = (res.payload as Record<string, unknown>)?.expense;
    if (!expense) throw new NotFoundException('expense not found');
    return { expense };
  }

  @Post('expenses')
  async createExpense(@Body() body: Record<string, unknown>) {
    const res = await this.call('createExpense', { ...body });
    if (!res.ok) throw new BadRequestException(res.error?.message ?? 'createExpense failed');
    return res.payload;
  }

  @Patch('expenses/:id')
  async updateExpense(@Param('id') id: string, @Body() body: Record<string, unknown>) {
    const res = await this.call('updateExpense', { ...body, id });
    if (!res.ok) throw new BadRequestException(res.error?.message ?? 'updateExpense failed');
    return res.payload;
  }

  @Post('expenses/:id/approve')
  async approveExpense(@Param('id') id: string) {
    const res = await this.call('approveExpense', { id });
    if (!res.ok) throw new BadRequestException(res.error?.message ?? 'approveExpense failed');
    return res.payload;
  }

  @Post('expenses/:id/pay')
  async payExpense(@Param('id') id: string, @Body() body: Record<string, unknown>) {
    const res = await this.call('payExpense', { ...body, id });
    if (!res.ok) throw new BadRequestException(res.error?.message ?? 'payExpense failed');
    return res.payload;
  }

  @Post('expenses/:id/reject')
  async rejectExpense(@Param('id') id: string) {
    const res = await this.call('rejectExpense', { id });
    if (!res.ok) throw new BadRequestException(res.error?.message ?? 'rejectExpense failed');
    return res.payload;
  }

  @Delete('expenses/:id')
  async deleteExpense(@Param('id') id: string) {
    const res = await this.call('deleteExpense', { id });
    if (!res.ok) throw new BadRequestException(res.error?.message ?? 'deleteExpense failed');
    return res.payload;
  }

  // --- Transactions / Register ---

  @Get('transactions')
  async listTransactions(@Query() q: Record<string, string>) {
    const res = await this.call('listTransactions', { ...q });
    if (!res.ok) throw new InternalServerErrorException(res.error?.message ?? 'listTransactions failed');
    return res.payload;
  }

  @Get('transactions/balance')
  async balance() {
    const res = await this.call('getBalance', {});
    if (!res.ok) throw new InternalServerErrorException(res.error?.message ?? 'getBalance failed');
    return res.payload;
  }

  @Get('transactions/summary')
  async periodSummary(@Query('period') period?: string) {
    const res = await this.call('getPeriodSummary', { period: period ?? 'month' });
    if (!res.ok) throw new InternalServerErrorException(res.error?.message ?? 'getPeriodSummary failed');
    return res.payload;
  }

  @Post('transactions')
  async createTransaction(@Body() body: Record<string, unknown>) {
    const res = await this.call('createTransaction', { ...body });
    if (!res.ok) throw new BadRequestException(res.error?.message ?? 'createTransaction failed');
    return res.payload;
  }

  // --- Installment Plans ---

  @Get('plans')
  async listPlans() {
    const res = await this.call('listPlans', {});
    if (!res.ok) throw new InternalServerErrorException(res.error?.message ?? 'listPlans failed');
    return res.payload;
  }

  @Get('plans/:id')
  async getPlan(@Param('id') id: string) {
    const res = await this.call('getPlan', { id });
    if (!res.ok) throw new InternalServerErrorException(res.error?.message ?? 'getPlan failed');
    const plan = (res.payload as Record<string, unknown>)?.plan;
    if (!plan) throw new NotFoundException('plan not found');
    return { plan };
  }

  @Post('plans')
  async createPlan(@Body() body: Record<string, unknown>) {
    const res = await this.call('createPlan', { ...body });
    if (!res.ok) throw new BadRequestException(res.error?.message ?? 'createPlan failed');
    return res.payload;
  }

  @Delete('plans/:id')
  async deletePlan(@Param('id') id: string) {
    const res = await this.call('deletePlan', { id });
    if (!res.ok) throw new BadRequestException(res.error?.message ?? 'deletePlan failed');
    return res.payload;
  }

  @Post('installments/:id/mark-paid')
  async markInstallmentPaid(@Param('id') id: string, @Body() body: Record<string, unknown>) {
    const res = await this.call('markInstallmentPaid', { ...body, id });
    if (!res.ok) throw new BadRequestException(res.error?.message ?? 'markInstallmentPaid failed');
    return res.payload;
  }
}

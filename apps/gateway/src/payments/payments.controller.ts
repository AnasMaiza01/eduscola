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
import { PaymentReportResponse } from '@eduscola/contracts';
import { AuthGuard } from '../auth/auth.guard';
import { FeatureGuard } from '../auth/feature.guard';
import { Feature } from '../auth/feature.decorator';
import { RolesGuard } from '../auth/roles.guard';
import { Roles } from '../auth/roles.decorator';
import { ScopeService } from '../scope/scope.service';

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
    private readonly scope: ScopeService,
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
  async list(
    @Query('status') status?: string,
    @Query('studentId') studentId?: string,
    @Query('academicYearId') academicYearId?: string,
    @Query('feeType') feeType?: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
  ) {
    const res = await this.call('list', {
      ...(status ? { status } : {}),
      ...(studentId ? { studentId } : {}),
      ...(academicYearId ? { academicYearId } : {}),
      ...(feeType ? { feeType } : {}),
      ...(from ? { from } : {}),
      ...(to ? { to } : {}),
    });
    if (!res.ok) throw new InternalServerErrorException(res.error?.message ?? 'list failed');
    // A student sees their own payments, a parent their children's. A TEACHER
    // sees none: money is not part of class authority (their role preset also
    // withholds the feature, this is the row-level backstop).
    return { payments: this.scope.filterPayments(await this.scope.resolve(), ((res.payload as any)?.payments ?? []) as any[]) };
  }

  @Get('overdue')
  async overdue() {
    const res = await this.call('getOverdue', {});
    if (!res.ok) throw new InternalServerErrorException(res.error?.message ?? 'getOverdue failed');
    return { payments: this.scope.filterPayments(await this.scope.resolve(), ((res.payload as any)?.payments ?? []) as any[]) };
  }

  /**
   * Cash report — collected fees (income, from the payments plugin) MINUS paid
   * expenses (décaissements, from the cash plugin), merged per day over a range
   * (defaults to the current month). Tenant-wide financial data, so it is
   * Admin/Manager-only and explicitly outside Teacher authority (money is never
   * part of class authority, same rule as getSummary).
   */
  @UseGuards(RolesGuard)
  @Roles('Admin', 'Manager')
  @Get('report')
  async report(@Query('from') from?: string, @Query('to') to?: string, @Query('academicYearId') academicYearId?: string) {
    const res = await this.call('getReport', {
      ...(from ? { from } : {}),
      ...(to ? { to } : {}),
      ...(academicYearId ? { academicYearId } : {}),
    });
    if (!res.ok) throw new InternalServerErrorException(res.error?.message ?? 'getReport failed');
    const income = (res.payload as { report: PaymentReportResponse }).report;

    // The DÉCAISSEMENT half comes from the cash plugin over the same range. If it
    // is unavailable (never provisioned / bus hiccup) the report degrades to
    // income-only rather than failing the whole financial report.
    let spentByDate: Array<{ date: string; spent: number; count: number }> = [];
    let byExpenseCategory: Array<{ category: string; spent: number; count: number }> = [];
    const cash = await this.bus.request({
      targetPlugin: 'cash',
      operation: 'getExpenseReport',
      version: 1,
      tenantId: this.context.get().tenantId,
      source: 'gateway',
      correlationId: this.context.get().correlationId,
      payload: {
        ...(from ? { from } : {}),
        ...(to ? { to } : {}),
      },
    });
    if (cash.ok) {
      const expenses = (cash.payload as { report: { expenseTotal: number; byDate: Array<{ date: string; spent: number; count: number }>; byCategory: Array<{ category: string; spent: number; count: number }> } }).report;
      spentByDate = expenses.byDate ?? [];
      byExpenseCategory = expenses.byCategory ?? [];
    }
    const expenseTotal = spentByDate.reduce((sum, r) => sum + r.spent, 0);

    // Merge the two per-day series into one ascending table (union of days).
    const byDateMap = new Map<string, { date: string; collected: number; count: number; spent: number; expenseCount: number }>();
    for (const r of income.byDate ?? []) {
      byDateMap.set(r.date, { date: r.date, collected: r.collected, count: r.count, spent: 0, expenseCount: 0 });
    }
    for (const r of spentByDate) {
      const row = byDateMap.get(r.date) ?? { date: r.date, collected: 0, count: 0, spent: 0, expenseCount: 0 };
      row.spent = r.spent;
      row.expenseCount = r.count;
      byDateMap.set(r.date, row);
    }
    const byDate = [...byDateMap.values()].sort((a, b) => a.date.localeCompare(b.date));

    return {
      report: {
        from: income.from,
        to: income.to,
        incomeTotal: income.incomeTotal,
        expenseTotal,
        netTotal: income.incomeTotal - expenseTotal,
        byDate,
        byFeeType: income.byFeeType ?? [],
        byExpenseCategory,
      },
    };
  }

  @Get('summary')
  async summary(@Query('studentId') studentId?: string, @Query('academicYearId') academicYearId?: string) {
    const scope = await this.scope.resolve();
    this.scope.assertNoTeacherMoney(scope);
    if (studentId) this.scope.assertStudent(scope, studentId);
    // An UNFILTERED summary is tenant-wide, so a scoped caller must never get the
    // plugin's default: aggregate over their own students instead (a student has
    // exactly one, a parent one per child). Returning 400 here would break the
    // Payments page for them, and passing it through would leak the tenant total.
    if (!studentId && scope.scoped) return { summary: await this.summaryForOwnStudents(scope.studentIds, academicYearId) };
    const res = await this.call('getSummary', { ...(studentId ? { studentId } : {}), ...(academicYearId ? { academicYearId } : {}) });
    if (!res.ok) throw new InternalServerErrorException(res.error?.message ?? 'getSummary failed');
    return res.payload; // { summary }
  }

  /** Sum the per-student summaries the caller is entitled to see. */
  private async summaryForOwnStudents(studentIds: Set<string>, academicYearId?: string): Promise<Record<string, number>> {
    // Every key of PaymentSummaryResponse must be listed: the loop below sums
    // only the keys seeded here, so a field missing from this object silently
    // reports 0 for scoped callers while being correct for staff.
    const total: Record<string, number> = { totalDue: 0, totalPaid: 0, totalReceived: 0, overdueCount: 0 };
    for (const id of studentIds) {
      const res = await this.call('getSummary', { studentId: id, ...(academicYearId ? { academicYearId } : {}) });
      const s = (res.payload as { summary?: Record<string, unknown> })?.summary ?? {};
      for (const key of Object.keys(total)) total[key] += Number(s[key] ?? 0);
    }
    return total;
  }

  @Get('student/:studentId')
  async byStudent(@Param('studentId') studentId: string, @Query('academicYearId') academicYearId?: string) {
    const scope = await this.scope.resolve();
    this.scope.assertNoTeacherMoney(scope);
    this.scope.assertStudent(scope, studentId);
    const res = await this.call('getByStudent', { studentId, ...(academicYearId ? { academicYearId } : {}) });
    if (!res.ok) throw new InternalServerErrorException(res.error?.message ?? 'getByStudent failed');
    return res.payload; // { payments: [...] }
  }

  /** What a student still owes for a year: totalDue − scholarship (floored at 0). */
  @Get('balance/:studentId')
  async balance(@Param('studentId') studentId: string, @Query('academicYearId') academicYearId?: string) {
    const scope = await this.scope.resolve();
    this.scope.assertNoTeacherMoney(scope);
    this.scope.assertStudent(scope, studentId);
    const res = await this.call('getBalance', { studentId, ...(academicYearId ? { academicYearId } : {}) });
    if (!res.ok) throw new InternalServerErrorException(res.error?.message ?? 'getBalance failed');
    return res.payload; // { balance }
  }

  /** List scholarships for one student (all years, newest first). */
  @Get('scholarship')
  async listScholarships(@Query('studentId') studentId: string | undefined) {
    const scope = await this.scope.resolve();
    this.scope.assertNoTeacherMoney(scope);
    if (studentId) this.scope.assertStudent(scope, studentId);
    if (!studentId && scope.scoped) {
      const out: any[] = [];
      for (const id of scope.studentIds) {
        const res = await this.call('listScholarships', { studentId: id });
        if (res.ok) out.push(...((res.payload as any)?.scholarships ?? []));
      }
      return { scholarships: out };
    }
    const res = await this.call('listScholarships', studentId ? { studentId } : {});
    if (!res.ok) throw new InternalServerErrorException(res.error?.message ?? 'listScholarships failed');
    return res.payload; // { scholarships }
  }

  /** Get one student's scholarship for a year (defaults to the active year). */
  @Get('scholarship/:studentId')
  async getScholarship(@Param('studentId') studentId: string, @Query('academicYearId') academicYearId?: string) {
    const scope = await this.scope.resolve();
    this.scope.assertNoTeacherMoney(scope);
    this.scope.assertStudent(scope, studentId);
    const res = await this.call('getScholarship', { studentId, ...(academicYearId ? { academicYearId } : {}) });
    if (!res.ok) throw new InternalServerErrorException(res.error?.message ?? 'getScholarship failed');
    return res.payload; // { scholarship }
  }

  /** Upsert a scholarship: amount 0 clears it. The year defaults to the active one. */
  @Put('scholarship')
  async setScholarship(@Body() body: Record<string, unknown>) {
    const res = await this.call('setScholarship', { ...body });
    if (!res.ok) throw new BadRequestException(res.error?.message ?? 'setScholarship failed');
    return res.payload; // { scholarship }
  }

  /** Omitting academicYearId deletes EVERY year's scholarship for the student. */
  @Delete('scholarship/:studentId')
  async deleteScholarship(@Param('studentId') studentId: string, @Query('academicYearId') academicYearId?: string) {
    const res = await this.call('deleteScholarship', { studentId, ...(academicYearId ? { academicYearId } : {}) });
    if (!res.ok) throw new BadRequestException(res.error?.message ?? 'deleteScholarship failed');
    return res.payload; // { scholarship }
  }

  // ------------------------------------------------------------ receipts ---
  /**
   * The receipt ledger: money actually received against a charge. Reads are
   * scoped like every other student-money route (a Student/Parent sees only
   * their own, a Teacher none at all); WRITES are Admin/Manager, because
   * recording cash is a till operation, not something the payer does.
   */
  @Get('receipts')
  async listReceipts(
    @Query('paymentId') paymentId?: string,
    @Query('studentId') studentId?: string,
    @Query('method') method?: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
  ) {
    const scope = await this.scope.resolve();
    this.scope.assertNoTeacherMoney(scope);
    if (studentId) this.scope.assertStudent(scope, studentId);
    const filters = {
      ...(paymentId ? { paymentId } : {}),
      ...(method ? { method } : {}),
      ...(from ? { from } : {}),
      ...(to ? { to } : {}),
    };
    // A scoped caller with no explicit studentId gets one query per student they
    // own rather than the whole tenant's till — same fail-closed shape the
    // scholarship listing above already uses.
    if (!studentId && scope.scoped) {
      const out: any[] = [];
      for (const id of scope.studentIds) {
        const res = await this.call('listReceipts', { ...filters, studentId: id });
        if (res.ok) out.push(...((res.payload as any)?.receipts ?? []));
      }
      return { receipts: out };
    }
    const res = await this.call('listReceipts', { ...filters, ...(studentId ? { studentId } : {}) });
    if (!res.ok) throw new InternalServerErrorException(res.error?.message ?? 'listReceipts failed');
    return res.payload; // { receipts }
  }

  @UseGuards(RolesGuard)
  @Roles('Admin', 'Manager')
  @Post('receipts')
  async createReceipt(@Body() body: Record<string, unknown>) {
    const res = await this.call('createReceipt', { ...body });
    if (!res.ok) this.fail(res.error?.message ?? 'createReceipt failed');
    return res.payload; // { receipt }
  }

  @UseGuards(RolesGuard)
  @Roles('Admin', 'Manager')
  @Delete('receipts/:id')
  async deleteReceipt(@Param('id') id: string) {
    const res = await this.call('deleteReceipt', { id });
    if (!res.ok) this.fail(res.error?.message ?? 'deleteReceipt failed');
    return res.payload; // { id, deleted }
  }

  // ------------------------------------------------------------ invoices ---
  @Get('invoices')
  async listInvoices(@Query('studentId') studentId?: string, @Query('status') status?: string) {
    const scope = await this.scope.resolve();
    this.scope.assertNoTeacherMoney(scope);
    if (studentId) this.scope.assertStudent(scope, studentId);
    const filters = { ...(status ? { status } : {}) };
    if (!studentId && scope.scoped) {
      const out: any[] = [];
      for (const id of scope.studentIds) {
        const res = await this.call('listInvoices', { ...filters, studentId: id });
        if (res.ok) out.push(...((res.payload as any)?.invoices ?? []));
      }
      return { invoices: out };
    }
    const res = await this.call('listInvoices', { ...filters, ...(studentId ? { studentId } : {}) });
    if (!res.ok) throw new InternalServerErrorException(res.error?.message ?? 'listInvoices failed');
    return res.payload; // { invoices }
  }

  @Get('invoices/:id')
  async getInvoice(@Param('id') id: string) {
    const res = await this.call('getInvoiceById', { id });
    if (!res.ok) this.fail(res.error?.message ?? 'getInvoiceById failed');
    const invoice = (res.payload as any)?.invoice;
    // Keyed by invoice id, so the blanket studentId check never ran — authorise
    // on the invoice's OWN student, exactly like the pdf/:kind receipt path.
    const scope = await this.scope.resolve();
    this.scope.assertNoTeacherMoney(scope);
    this.scope.assertStudent(scope, invoice?.studentId);
    return res.payload; // { invoice }
  }

  @UseGuards(RolesGuard)
  @Roles('Admin', 'Manager')
  @Post('invoices')
  async createInvoice(@Body() body: Record<string, unknown>) {
    const res = await this.call('createInvoice', { ...body });
    if (!res.ok) this.fail(res.error?.message ?? 'createInvoice failed');
    return res.payload; // { invoice }
  }

  @UseGuards(RolesGuard)
  @Roles('Admin', 'Manager')
  @Patch('invoices/:id')
  async updateInvoice(@Param('id') id: string, @Body() body: Record<string, unknown>) {
    const res = await this.call('updateInvoice', { id, ...body });
    if (!res.ok) this.fail(res.error?.message ?? 'updateInvoice failed');
    return res.payload; // { invoice }
  }

  @UseGuards(RolesGuard)
  @Roles('Admin', 'Manager')
  @Delete('invoices/:id')
  async deleteInvoice(@Param('id') id: string) {
    const res = await this.call('deleteInvoice', { id });
    if (!res.ok) this.fail(res.error?.message ?? 'deleteInvoice failed');
    return res.payload; // { id, deleted }
  }

  /** One charge plus every receipt against it. Authorised on the charge's own student. */
  @Get(':id/settlement')
  async settlement(@Param('id') id: string) {
    const charge = await this.call('getById', { id });
    if (!charge.ok) this.fail(charge.error?.message ?? 'payment not found');
    const payment = (charge.payload as any)?.payment;
    const scope = await this.scope.resolve();
    this.scope.assertNoTeacherMoney(scope);
    this.scope.assertStudent(scope, payment?.studentId);
    const res = await this.call('getSettlement', { paymentId: id });
    if (!res.ok) this.fail(res.error?.message ?? 'getSettlement failed');
    return res.payload; // { settlement }
  }

  /**
   * Fee templates — the "Frais de scolarité" catalogue. Tenant-wide financial
   * configuration, so Admin/Manager only (same rule as `report`), not scoped
   * per-student like the payment rows they generate.
   */
  @UseGuards(RolesGuard)
  @Roles('Admin', 'Manager')
  @Get('fee-templates')
  async listFeeTemplates(@Query('programId') programId?: string) {
    const res = await this.call('listFeeTemplates', { ...(programId ? { programId } : {}) });
    if (!res.ok) throw new InternalServerErrorException(res.error?.message ?? 'listFeeTemplates failed');
    return res.payload; // { templates }
  }

  @UseGuards(RolesGuard)
  @Roles('Admin', 'Manager')
  @Post('fee-templates')
  async createFeeTemplate(@Body() body: Record<string, unknown>) {
    const res = await this.call('createFeeTemplate', { ...body });
    if (!res.ok) return this.fail(res.error?.message ?? 'createFeeTemplate failed');
    return res.payload; // { template }
  }

  @UseGuards(RolesGuard)
  @Roles('Admin', 'Manager')
  @Patch('fee-templates/:id')
  async updateFeeTemplate(@Param('id') id: string, @Body() body: Record<string, unknown>) {
    const res = await this.call('updateFeeTemplate', { ...body, id });
    if (!res.ok) return this.fail(res.error?.message ?? 'updateFeeTemplate failed');
    return res.payload; // { template }
  }

  @UseGuards(RolesGuard)
  @Roles('Admin', 'Manager')
  @Delete('fee-templates/:id')
  async deleteFeeTemplate(@Param('id') id: string) {
    const res = await this.call('deleteFeeTemplate', { id });
    if (!res.ok) return this.fail(res.error?.message ?? 'deleteFeeTemplate failed');
    return res.payload; // { id, deleted }
  }

  /** Assign a template to one or more students — creates one payment row each. */
  @UseGuards(RolesGuard)
  @Roles('Admin', 'Manager')
  @Post('fee-templates/:id/assign')
  async assignFeeTemplate(@Param('id') id: string, @Body() body: Record<string, unknown>) {
    const res = await this.call('assignFeeTemplate', { ...body, templateId: id });
    if (!res.ok) return this.fail(res.error?.message ?? 'assignFeeTemplate failed');
    return res.payload; // { created, paymentIds }
  }

  @Get(':id')
  async getById(@Param('id') id: string) {
    const res = await this.call('getById', { id });
    if (!res.ok) throw new InternalServerErrorException(res.error?.message ?? 'lookup failed');
    const payment = (res.payload as { payment?: { studentId?: unknown; student_id?: unknown } }).payment;
    if (!payment) throw new NotFoundException('payment not found');
    const scope = await this.scope.resolve();
    this.scope.assertNoTeacherMoney(scope);
    this.scope.assertStudent(scope, payment.studentId ?? payment.student_id);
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

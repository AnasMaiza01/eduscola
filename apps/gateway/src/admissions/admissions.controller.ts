import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Delete,
  Get,
  HttpCode,
  InternalServerErrorException,
  NotFoundException,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { v4 as uuid } from 'uuid';
import { EventBus, RequestContextService } from '@eduscola/bus';
import { normaliseTenantCode } from '@eduscola/contracts';
import { AuthGuard } from '../auth/auth.guard';
import { RolesGuard } from '../auth/roles.guard';
import { Roles } from '../auth/roles.decorator';
import { Public } from '../auth/public.decorator';
import { FeatureGuard } from '../auth/feature.guard';
import { Feature } from '../auth/feature.decorator';

/**
 * Admissions routes. The application-submission endpoint is PUBLIC (prospective
 * students have no account): POST /applicants/public bypasses AuthGuard +
 * RolesGuard via @Public() and routes to the tenant named in the body. Every
 * other route is Admin-only. All forward to the admissions plugin over the bus.
 */
@Controller('applicants')
@UseGuards(AuthGuard, RolesGuard, FeatureGuard)
@Roles('Admin', 'Manager')
@Feature('admissions')
export class AdmissionsController {
  constructor(
    private readonly bus: EventBus,
    private readonly context: RequestContextService,
  ) {}

  /** Admin call — tenant + correlation come from the authenticated request context. */
  private call(operation: string, payload: Record<string, unknown>) {
    const ctx = this.context.get();
    return this.bus.request({
      targetPlugin: 'admissions',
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
    if (msg.includes('already exists') || msg.includes('existe déjà')) throw new ConflictException(msg);
    throw new BadRequestException(msg);
  }

  // --- public application submission ----------------------------------------

  /**
   * PUBLIC: submit an application. No token — the target institution is named in
   * the body (`tenantId` or `tenantCode`), since there's no authenticated context.
   */
  @Public()
  @Post('public')
  async submitPublic(@Body() body: Record<string, unknown>) {
    // Typed by a visitor, so the hyphen form ("iteam-university") is what arrives; the bus wants the internal code.
    const tenantId = normaliseTenantCode(String((body.tenantId ?? body.tenantCode ?? '') as string));
    if (!tenantId) throw new BadRequestException('tenantId (institution code) is required');
    const { tenantId: _t, tenantCode: _c, ...payload } = body;
    const res = await this.bus.request({
      targetPlugin: 'admissions',
      operation: 'create',
      version: 1,
      tenantId,
      source: 'gateway',
      correlationId: uuid(),
      payload,
    });
    if (!res.ok) return this.fail(res.error?.message ?? 'submission failed');
    return res.payload; // { applicant }
  }

  // --- admin routes (Admin-only) --------------------------------------------

  @Get()
  async list(
    @Query('search') search?: string,
    @Query('programId') programId?: string,
    @Query('status') status?: string,
    @Query('limit') limit?: string,
    @Query('offset') offset?: string,
  ) {
    const res = await this.call('list', {
      ...(search ? { search } : {}),
      ...(programId ? { programId } : {}),
      ...(status ? { status } : {}),
      ...(limit ? { limit: Number(limit) } : {}),
      ...(offset ? { offset: Number(offset) } : {}),
    });
    if (!res.ok) throw new InternalServerErrorException(res.error?.message ?? 'list failed');
    return res.payload; // { applicants, total }
  }

  @Get('stats')
  async stats() {
    const res = await this.call('getStats', {});
    if (!res.ok) throw new InternalServerErrorException(res.error?.message ?? 'stats failed');
    return res.payload; // { stats }
  }

  @Get(':id')
  async getById(@Param('id') id: string) {
    const res = await this.call('getById', { id });
    if (!res.ok) {
      // A malformed (non-numeric) id reaches the plugin's typed column and
      // throws a raw Postgres error ("invalid input syntax for type ...") —
      // surface it as a clean 400, not a 500 that leaks DB internals.
      throw new BadRequestException('invalid id');
    }
    if (!(res.payload as { applicant?: unknown }).applicant) throw new NotFoundException('applicant not found');
    return res.payload; // { applicant }
  }

  @Patch(':id')
  async update(@Param('id') id: string, @Body() body: Record<string, unknown>) {
    const res = await this.call('update', { ...body, id });
    if (!res.ok) return this.fail(res.error?.message ?? 'update failed');
    return res.payload; // { applicant }
  }

  @Delete(':id')
  @HttpCode(204)
  async remove(@Param('id') id: string) {
    const res = await this.call('delete', { id });
    if (!res.ok) return this.fail(res.error?.message ?? 'delete failed');
  }

  @Post(':id/verify-document')
  async verifyDocument(@Param('id') id: string, @Body() body: Record<string, unknown>) {
    const res = await this.call('verifyDocument', { ...body, applicantId: id });
    if (!res.ok) return this.fail(res.error?.message ?? 'verifyDocument failed');
    return res.payload; // { applicant }
  }

  @Post(':id/convert')
  async convert(@Param('id') id: string, @Body() body: Record<string, unknown>) {
    const res = await this.call('convertToStudent', { ...body, applicantId: id });
    if (!res.ok) return this.fail(res.error?.message ?? 'convert failed');
    return res.payload; // { student, applicant }
  }
}

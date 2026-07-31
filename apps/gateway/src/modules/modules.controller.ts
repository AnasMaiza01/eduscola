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
import { AuthGuard } from '../auth/auth.guard';
import { FeatureGuard } from '../auth/feature.guard';
import { Feature } from '../auth/feature.decorator';

/**
 * Modules (UE) routes. Forwards to the Modules plugin over the bus, which resolves
 * the program name + course count, validates the referenced program exists, and
 * enforces per-tenant code uniqueness.
 */
@Controller('modules')
@UseGuards(AuthGuard, FeatureGuard)
@Feature('modules')
export class ModulesController {
  constructor(
    private readonly bus: EventBus,
    private readonly context: RequestContextService,
  ) {}

  private call(operation: string, payload: Record<string, unknown>) {
    const ctx = this.context.get();
    return this.bus.request({
      targetPlugin: 'modules',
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
    if (msg.includes('already exists')) throw new ConflictException(msg);
    throw new BadRequestException(msg);
  }

  @Get()
  async list(
    @Query('search') search?: string,
    @Query('programId') programId?: string,
    @Query('semester') semester?: string,
    @Query('academicYearId') academicYearId?: string,
    @Query('limit') limit?: string,
    @Query('offset') offset?: string,
  ) {
    const res = await this.call('list', {
      ...(search ? { search } : {}),
      ...(programId ? { programId } : {}),
      ...(semester !== undefined ? { semester: Number(semester) } : {}),
      ...(academicYearId ? { academicYearId } : {}),
      ...(limit !== undefined ? { limit: Number(limit) } : {}),
      ...(offset !== undefined ? { offset: Number(offset) } : {}),
    });
    if (!res.ok) throw new InternalServerErrorException(res.error?.message ?? 'list failed');
    return res.payload; // { modules: [...] }
  }

  @Get('program/:programId')
  async byProgram(@Param('programId') programId: string) {
    const res = await this.call('getByProgram', { programId });
    if (!res.ok) throw new InternalServerErrorException(res.error?.message ?? 'lookup failed');
    return res.payload; // { modules: [...] }
  }

  @Get(':id')
  async getById(@Param('id') id: string) {
    const res = await this.call('getById', { id });
    if (!res.ok) throw new InternalServerErrorException(res.error?.message ?? 'lookup failed');
    if (!(res.payload as { module?: unknown }).module) throw new NotFoundException('module not found');
    return res.payload; // { module }
  }

  @Post()
  async create(
    @Body() body: { programId?: string; name?: string; code?: string; semester?: number; credits?: number; description?: string; academicYearId?: string },
  ) {
    const res = await this.call('create', { ...body });
    if (!res.ok) return this.fail(res.error?.message ?? 'create failed');
    return res.payload; // { module }
  }

  @Patch(':id')
  async update(@Param('id') id: string, @Body() body: Record<string, unknown>) {
    const res = await this.call('update', { ...body, id });
    if (!res.ok) return this.fail(res.error?.message ?? 'update failed');
    return res.payload; // { module }
  }

  @Delete(':id')
  async remove(@Param('id') id: string) {
    const res = await this.call('delete', { id });
    if (!res.ok) return this.fail(res.error?.message ?? 'delete failed');
    return res.payload; // { id, deleted: true }
  }
}

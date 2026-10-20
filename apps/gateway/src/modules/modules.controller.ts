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
import { ScopeService } from '../scope/scope.service';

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
    private readonly scope: ScopeService,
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
    @Query('studyYear') studyYear?: string,
    @Query('semester') semester?: string,
    @Query('academicYearId') academicYearId?: string,
    @Query('limit') limit?: string,
    @Query('offset') offset?: string,
  ) {
    const res = await this.call('list', {
      ...(search ? { search } : {}),
      ...(programId ? { programId } : {}),
      ...(studyYear !== undefined ? { studyYear: Number(studyYear) } : {}),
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
    if (!res.ok) {
      // A malformed (non-numeric) id reaches the plugin's typed column and
      // throws a raw Postgres error ("invalid input syntax for type ...") —
      // surface it as a clean 400, not a 500 that leaks DB internals.
      throw new BadRequestException('invalid id');
    }
    const mod = (res.payload as { module?: unknown }).module;
    if (!mod) throw new NotFoundException('module not found');
    // Module detail returns the module WITH its courses nested. The merge is
    // done here (two bus calls) rather than inside the modules plugin because
    // modules.getById is called by the courses plugin to resolve module_name —
    // nesting courses there would create a getById ↔ list cycle. The courses
    // list is scope-filtered (a teacher sees only the courses they teach).
    const ctx = this.context.get();
    const courseRes = await this.bus
      .request({
        targetPlugin: 'courses',
        operation: 'list',
        version: 1,
        tenantId: ctx.tenantId,
        source: 'gateway',
        correlationId: ctx.correlationId,
        payload: { moduleId: id },
      })
      .catch(() => null);
    const courses = courseRes?.ok ? ((courseRes.payload as { courses?: unknown }).courses ?? []) : [];
    const scope = await this.scope.resolve();
    return { module: mod, courses: this.scope.filterByCourse(scope, courses as any[]) };
  }

  @Post()
  async create(
    @Body()
    body: {
      programId?: string;
      name?: string;
      code?: string;
      studyYear?: number;
      semester?: number;
      credits?: number;
      unit?: string;
      description?: string;
      coefficient?: number;
      heuresCours?: number;
      heuresTd?: number;
      heuresTp?: number;
      regime?: string;
      /** The subject's own formula; omitted: the filière's (feedback #543). */
      gradeFormula?: string;
      prerequisites?: string[];
      /** string: that year; omitted: active year; null: permanent (every year). */
      academicYearId?: string | null;
      /** Several years (wins over academicYearId); [] or null: permanent. */
      academicYearIds?: string[] | null;
    },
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

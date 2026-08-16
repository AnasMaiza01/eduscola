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
 * Programs (Filières) routes. Forwards to the Programs plugin over the bus, which
 * resolves student/course counts and enforces per-tenant code uniqueness.
 */
@Controller('programs')
@UseGuards(AuthGuard, FeatureGuard)
@Feature('programs')
export class ProgramsController {
  constructor(
    private readonly bus: EventBus,
    private readonly context: RequestContextService,
  ) {}

  private call(operation: string, payload: Record<string, unknown>) {
    const ctx = this.context.get();
    return this.bus.request({
      targetPlugin: 'programs',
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
    @Query('level') level?: string,
    @Query('limit') limit?: string,
    @Query('offset') offset?: string,
    @Query('academicYearId') academicYearId?: string,
  ) {
    const res = await this.call('list', {
      ...(search ? { search } : {}),
      ...(level ? { level } : {}),
      ...(limit !== undefined ? { limit: Number(limit) } : {}),
      ...(offset !== undefined ? { offset: Number(offset) } : {}),
      ...(academicYearId ? { academicYearId } : {}),
    });
    if (!res.ok) throw new InternalServerErrorException(res.error?.message ?? 'list failed');
    return res.payload; // { programs: [...] }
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
    const program = (res.payload as { program?: unknown }).program;
    if (!program) throw new NotFoundException('program not found');
    // Program detail returns the program WITH its modules nested. The merge
    // happens here (two bus calls) rather than inside the programs plugin
    // because programs.getById is called by the modules plugin to resolve
    // programName — nesting modules there would create a getById ↔ getByProgram
    // cycle. getByProgram is the leaf: it resolves names but never recurses.
    const ctx = this.context.get();
    const mods = await this.bus
      .request({
        targetPlugin: 'modules',
        operation: 'getByProgram',
        version: 1,
        tenantId: ctx.tenantId,
        source: 'gateway',
        correlationId: ctx.correlationId,
        payload: { programId: id },
      })
      .catch(() => null);
    return { program, modules: mods?.ok ? ((mods.payload as { modules?: unknown }).modules ?? []) : [] };
  }

  @Post()
  async create(@Body() body: { name?: string; code?: string; description?: string; durationYears?: number; gradeFormula?: string; level?: string; tuition?: number; academicYearId?: string }) {
    const res = await this.call('create', { ...body });
    if (!res.ok) return this.fail(res.error?.message ?? 'create failed');
    return res.payload; // { program }
  }

  @Patch(':id')
  async update(@Param('id') id: string, @Body() body: Record<string, unknown>) {
    const res = await this.call('update', { ...body, id });
    if (!res.ok) return this.fail(res.error?.message ?? 'update failed');
    return res.payload; // { program }
  }

  @Delete(':id')
  async remove(@Param('id') id: string) {
    const res = await this.call('delete', { id });
    if (!res.ok) return this.fail(res.error?.message ?? 'delete failed');
    return res.payload; // { id, deleted: true }
  }
}

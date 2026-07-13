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
 * Exams routes: CRUD + by-class / by-date lookups. Forwards to the Exams plugin
 * over the bus, which resolves class/course/teacher names and enforces overlap.
 * Static sub-paths (class/:id, date/:date) come before the dynamic `:id`.
 */
@Controller('exams')
@UseGuards(AuthGuard, FeatureGuard)
@Feature('exams')
export class ExamsController {
  constructor(
    private readonly bus: EventBus,
    private readonly context: RequestContextService,
  ) {}

  private call(operation: string, payload: Record<string, unknown>) {
    const ctx = this.context.get();
    return this.bus.request({
      targetPlugin: 'exams',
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
    if (msg.includes('overlaps')) throw new ConflictException(msg);
    throw new BadRequestException(msg);
  }

  @Get()
  async list(@Query('classId') classId?: string, @Query('from') from?: string, @Query('to') to?: string) {
    const res = await this.call('list', {
      ...(classId ? { classId } : {}),
      ...(from ? { from } : {}),
      ...(to ? { to } : {}),
    });
    if (!res.ok) throw new InternalServerErrorException(res.error?.message ?? 'list failed');
    return res.payload; // { exams: [...] }
  }

  @Get('class/:classId')
  async byClass(@Param('classId') classId: string, @Query('from') from?: string, @Query('to') to?: string) {
    const res = await this.call('getByClass', { classId, ...(from ? { from } : {}), ...(to ? { to } : {}) });
    if (!res.ok) throw new InternalServerErrorException(res.error?.message ?? 'getByClass failed');
    return res.payload; // { exams: [...] }
  }

  @Get('date/:date')
  async byDate(@Param('date') date: string) {
    const res = await this.call('getByDate', { date });
    if (!res.ok) throw new InternalServerErrorException(res.error?.message ?? 'getByDate failed');
    return res.payload; // { exams: [...] }
  }

  @Get(':id')
  async getById(@Param('id') id: string) {
    const res = await this.call('getById', { id });
    if (!res.ok) throw new InternalServerErrorException(res.error?.message ?? 'lookup failed');
    if (!(res.payload as { exam?: unknown }).exam) throw new NotFoundException('exam not found');
    return res.payload; // { exam }
  }

  @Post()
  async create(@Body() body: Record<string, unknown>) {
    const res = await this.call('create', { ...body });
    if (!res.ok) return this.fail(res.error?.message ?? 'create failed');
    return res.payload; // { exam }
  }

  @Patch(':id')
  async update(@Param('id') id: string, @Body() body: Record<string, unknown>) {
    const res = await this.call('update', { ...body, id });
    if (!res.ok) return this.fail(res.error?.message ?? 'update failed');
    return res.payload; // { exam }
  }

  @Delete(':id')
  async remove(@Param('id') id: string) {
    const res = await this.call('delete', { id });
    if (!res.ok) return this.fail(res.error?.message ?? 'delete failed');
    return res.payload; // { id, deleted: true }
  }

  // --- seating plan (iteam parity) ------------------------------------------

  @Post(':id/seating/generate')
  async generateSeating(@Param('id') id: string, @Body() body: { seed?: number }) {
    const res = await this.call('generateSeating', { examId: id, ...(body?.seed !== undefined ? { seed: body.seed } : {}) });
    if (!res.ok) return this.fail(res.error?.message ?? 'seating generation failed');
    return res.payload; // { seating }
  }

  @Get(':id/seating')
  async getSeating(@Param('id') id: string) {
    const res = await this.call('getSeating', { examId: id });
    if (!res.ok) return this.fail(res.error?.message ?? 'seating lookup failed');
    return res.payload; // { seating }
  }
}

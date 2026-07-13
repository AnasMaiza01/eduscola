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
  UseGuards,
} from '@nestjs/common';
import { EventBus, RequestContextService } from '@eduscola/bus';
import { AuthGuard } from '../auth/auth.guard';
import { FeatureGuard } from '../auth/feature.guard';
import { Feature } from '../auth/feature.decorator';

/**
 * Grades routes — CRUD plus bulk entry and the by-class / by-student lookups
 * the frontend needs. Forwards everything to the Grades plugin over the bus;
 * the plugin resolves class/course/student/teacher names.
 *
 * Note the static sub-paths (bulk, class/:id, student/:id) are declared BEFORE
 * the dynamic `:id` so they win the route match.
 */
@Controller('grades')
@UseGuards(AuthGuard, FeatureGuard)
@Feature('grades')
export class GradesController {
  constructor(
    private readonly bus: EventBus,
    private readonly context: RequestContextService,
  ) {}

  private call(operation: string, payload: Record<string, unknown>) {
    const ctx = this.context.get();
    return this.bus.request({
      targetPlugin: 'grades',
      operation,
      version: 1,
      tenantId: ctx.tenantId,
      source: 'gateway',
      correlationId: ctx.correlationId,
      payload,
    });
  }

  @Get()
  async list() {
    const res = await this.call('list', {});
    if (!res.ok) throw new InternalServerErrorException(res.error?.message ?? 'list failed');
    return res.payload; // { grades: [...] }
  }

  @Post('bulk')
  async bulk(@Body() body: { classId?: string; type?: string; teacherId?: string; grades?: unknown }) {
    const res = await this.call('bulkCreate', { ...body });
    if (!res.ok) throw new BadRequestException(res.error?.message ?? 'bulk create failed');
    return res.payload; // { grades, count }
  }

  @Get('class/:classId')
  async byClass(@Param('classId') classId: string) {
    const res = await this.call('getByClass', { classId });
    if (!res.ok) throw new InternalServerErrorException(res.error?.message ?? 'getByClass failed');
    return res.payload; // { grades: [...] }
  }

  @Get('student/:studentId')
  async byStudent(@Param('studentId') studentId: string) {
    const res = await this.call('getByStudent', { studentId });
    if (!res.ok) throw new InternalServerErrorException(res.error?.message ?? 'getByStudent failed');
    return res.payload; // { grades: [...] }
  }

  @Get(':id')
  async getById(@Param('id') id: string) {
    const res = await this.call('getById', { id });
    if (!res.ok) throw new InternalServerErrorException(res.error?.message ?? 'lookup failed');
    if (!(res.payload as { grade?: unknown }).grade) throw new NotFoundException('grade not found');
    return res.payload; // { grade }
  }

  @Post()
  async create(
    @Body()
    body: { classId?: string; studentId?: string; value?: number; type?: string; coefficient?: number; date?: string; teacherId?: string },
  ) {
    const res = await this.call('create', { ...body });
    if (!res.ok) throw new BadRequestException(res.error?.message ?? 'create failed');
    return res.payload; // { grade }
  }

  @Patch(':id')
  async update(@Param('id') id: string, @Body() body: Record<string, unknown>) {
    const res = await this.call('update', { ...body, id });
    if (!res.ok) {
      const msg = res.error?.message ?? 'update failed';
      if (msg.includes('not found')) throw new NotFoundException(msg);
      throw new BadRequestException(msg);
    }
    return res.payload; // { grade }
  }

  @Delete(':id')
  async remove(@Param('id') id: string) {
    const res = await this.call('delete', { id });
    if (!res.ok) {
      const msg = res.error?.message ?? 'delete failed';
      if (msg.includes('not found')) throw new NotFoundException(msg);
      throw new BadRequestException(msg);
    }
    return res.payload; // { id, deleted: true }
  }
}

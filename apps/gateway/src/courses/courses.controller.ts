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
import { ScopeService } from '../scope/scope.service';

/**
 * Courses routes. Like the other module controllers, this holds NO business
 * logic — it forwards HTTP calls to the Courses plugin over the bus, stamped
 * with the tenant from the request context. The plugin resolves the assigned
 * teacher's name (over the bus) and owns the data.
 */
@Controller('courses')
@UseGuards(AuthGuard, FeatureGuard)
@Feature('courses')
export class CoursesController {
  constructor(
    private readonly bus: EventBus,
    private readonly context: RequestContextService,
    private readonly scope: ScopeService,
  ) {}

  private call(operation: string, payload: Record<string, unknown>) {
    const ctx = this.context.get();
    return this.bus.request({
      targetPlugin: 'courses',
      operation,
      version: 1,
      tenantId: ctx.tenantId,
      source: 'gateway',
      correlationId: ctx.correlationId,
      payload,
    });
  }

  @Get()
  async list(
    @Query('name') name?: string,
    @Query('type') type?: string,
    @Query('moduleId') moduleId?: string,
    @Query('teacherId') teacherId?: string,
    @Query('academicYearId') academicYearId?: string,
  ) {
    const res = await this.call('list', {
      ...(name ? { name } : {}),
      ...(type ? { type } : {}),
      ...(moduleId ? { moduleId } : {}),
      ...(teacherId ? { teacherId } : {}),
      ...(academicYearId ? { academicYearId } : {}),
    });
    if (!res.ok) throw new InternalServerErrorException(res.error?.message ?? 'list failed');
    const scope = await this.scope.resolve();
    // Teachers see the courses they teach; students/parents the ones they (or
    // their children) are enrolled in — both reached through their classes.
    return { courses: this.scope.filterByCourse(scope, ((res.payload as any)?.courses ?? []) as any[]) };
  }

  @Get(':id')
  async getById(@Param('id') id: string) {
    this.scope.assertCourse(await this.scope.resolve(), id);
    const res = await this.call('getById', { id });
    if (!res.ok) throw new InternalServerErrorException(res.error?.message ?? 'lookup failed');
    if (!(res.payload as { course?: unknown }).course) throw new NotFoundException('course not found');
    return res.payload; // { course }
  }

  @Post()
  async create(
    @Body()
    body: {
      name?: string;
      code?: string;
      description?: string;
      credits?: number;
      teacherId?: string;
      programId?: string;
      moduleId?: string;
      hoursPerWeek?: number;
      type?: string;
      coefficient?: number;
      academicYearId?: string;
    },
  ) {
    const res = await this.call('create', {
      name: body.name,
      code: body.code,
      description: body.description,
      credits: body.credits,
      teacherId: body.teacherId,
      programId: body.programId,
      moduleId: body.moduleId,
      hoursPerWeek: body.hoursPerWeek,
      type: body.type,
      coefficient: body.coefficient,
      academicYearId: body.academicYearId,
    });
    if (!res.ok) throw new BadRequestException(res.error?.message ?? 'create failed');
    return res.payload; // { course }
  }

  @Patch(':id')
  async update(
    @Param('id') id: string,
    @Body()
    body: {
      name?: string;
      code?: string;
      description?: string | null;
      credits?: number;
      teacherId?: string | null;
      programId?: string | null;
      moduleId?: string | null;
      hoursPerWeek?: number | null;
      type?: string | null;
      coefficient?: number | null;
    },
  ) {
    const res = await this.call('update', {
      id,
      ...(body.name !== undefined ? { name: body.name } : {}),
      ...(body.code !== undefined ? { code: body.code } : {}),
      ...(body.description !== undefined ? { description: body.description } : {}),
      ...(body.credits !== undefined ? { credits: body.credits } : {}),
      ...(body.teacherId !== undefined ? { teacherId: body.teacherId } : {}),
      ...(body.programId !== undefined ? { programId: body.programId } : {}),
      ...(body.moduleId !== undefined ? { moduleId: body.moduleId } : {}),
      ...(body.hoursPerWeek !== undefined ? { hoursPerWeek: body.hoursPerWeek } : {}),
      ...(body.type !== undefined ? { type: body.type } : {}),
      ...(body.coefficient !== undefined ? { coefficient: body.coefficient } : {}),
    });
    if (!res.ok) {
      const msg = res.error?.message ?? 'update failed';
      if (msg.includes('not found')) throw new NotFoundException(msg);
      throw new BadRequestException(msg);
    }
    return res.payload; // { course }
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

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
    if (!res.ok) {
      // A malformed (non-numeric) id reaches the plugin's typed column and
      // throws a raw Postgres error ("invalid input syntax for type ...") —
      // surface it as a clean 400, not a 500 that leaks DB internals.
      throw new BadRequestException('invalid id');
    }
    if (!(res.payload as { course?: unknown }).course) throw new NotFoundException('course not found');
    return res.payload; // { course }
  }

  @Post()
  async create(@Body() body: Record<string, unknown>) {
    // Forward the raw body — CreateCourseSchema (zod, plugin-side) is the real
    // validation boundary. A hand-picked field list here silently drops any
    // field added later (this is exactly how the fiche matière fields —
    // semester/level/heures_*/regime/objectives/learningOutcomes/
    // teachingMethods/bibliography — went missing until this fix).
    const res = await this.call('create', body);
    if (!res.ok) throw new BadRequestException(res.error?.message ?? 'create failed');
    return res.payload; // { course }
  }

  @Patch(':id')
  async update(@Param('id') id: string, @Body() body: Record<string, unknown>) {
    // Same reasoning as create() above — forward the raw body, let
    // UpdateCourseSchema (plugin-side) validate it.
    const { id: _ignored, ...fields } = body ?? {};
    const res = await this.call('update', { ...fields, id });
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

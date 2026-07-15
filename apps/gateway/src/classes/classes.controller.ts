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
  UseGuards,
} from '@nestjs/common';
import { EventBus, RequestContextService } from '@eduscola/bus';
import { AuthGuard } from '../auth/auth.guard';
import { FeatureGuard } from '../auth/feature.guard';
import { Feature } from '../auth/feature.decorator';
import { CoreClient } from '../core-client.service';

/**
 * Classes routes — CRUD plus the roster sub-resource:
 *   GET    /classes/:id/students          list the roster (names resolved via bus)
 *   POST   /classes/:id/students          enroll { studentId }
 *   DELETE /classes/:id/students/:sid      unenroll
 *
 * Holds NO business logic — forwards to the Classes plugin over the bus, stamped
 * with the tenant from the request context.
 */
@Controller('classes')
@UseGuards(AuthGuard, FeatureGuard)
@Feature('classes')
export class ClassesController {
  constructor(
    private readonly bus: EventBus,
    private readonly context: RequestContextService,
    private readonly core: CoreClient,
  ) {}

  private call(operation: string, payload: Record<string, unknown>) {
    const ctx = this.context.get();
    return this.bus.request({
      targetPlugin: 'classes',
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
    return res.payload; // { classes: [...] }
  }

  @Get(':id')
  async getById(@Param('id') id: string) {
    const res = await this.call('getById', { id });
    if (!res.ok) throw new InternalServerErrorException(res.error?.message ?? 'lookup failed');
    if (!(res.payload as { class?: unknown }).class) throw new NotFoundException('class not found');
    return res.payload; // { class }
  }

  @Post()
  async create(
    @Body()
    body: {
      courseId?: string;
      teacherId?: string;
      name?: string;
      startDate?: string;
      endDate?: string;
      room?: string;
      capacity?: number;
      schedule?: string;
      hoursPerWeek?: number;
    },
  ) {
    const limits = await this.core.checkLimits(this.context.get().tenantId);
    if (limits.maxClasses !== null && limits.classCount >= limits.maxClasses) {
      throw new ConflictException('Upgrade your subscription to add more classes');
    }
    const res = await this.call('create', { ...body });
    if (!res.ok) throw new BadRequestException(res.error?.message ?? 'create failed');
    return res.payload; // { class }
  }

  @Patch(':id')
  async update(@Param('id') id: string, @Body() body: Record<string, unknown>) {
    const res = await this.call('update', { ...body, id });
    if (!res.ok) return this.fail(res.error?.message ?? 'update failed');
    return res.payload; // { class }
  }

  @Delete(':id')
  async remove(@Param('id') id: string) {
    const res = await this.call('delete', { id });
    if (!res.ok) return this.fail(res.error?.message ?? 'delete failed');
    return res.payload; // { id, deleted: true }
  }

  // --- roster ---------------------------------------------------------------

  @Get(':id/students')
  async students(@Param('id') id: string) {
    const res = await this.call('getStudents', { id });
    if (!res.ok) throw new InternalServerErrorException(res.error?.message ?? 'roster failed');
    return res.payload; // { students: [...] }
  }

  @Post(':id/students')
  async enroll(@Param('id') id: string, @Body() body: { studentId?: string }) {
    const res = await this.call('enroll', { id, studentId: body.studentId });
    if (!res.ok) return this.fail(res.error?.message ?? 'enroll failed');
    return res.payload; // { classId, studentId, enrolled: true }
  }

  @Delete(':id/students/:studentId')
  async unenroll(@Param('id') id: string, @Param('studentId') studentId: string) {
    const res = await this.call('unenroll', { id, studentId });
    if (!res.ok) return this.fail(res.error?.message ?? 'unenroll failed');
    return res.payload; // { classId, studentId, unenrolled: true }
  }

  /** Map a plugin error message to the right HTTP status. */
  private fail(msg: string): never {
    if (msg.includes('not found') || msg.includes('not enrolled')) throw new NotFoundException(msg);
    if (msg.includes('already enrolled') || msg.includes('is full')) throw new ConflictException(msg);
    throw new BadRequestException(msg);
  }
}

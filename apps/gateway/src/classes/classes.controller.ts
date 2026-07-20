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
import { RolesGuard } from '../auth/roles.guard';
import { Roles } from '../auth/roles.decorator';
import { CoreClient } from '../core-client.service';
import { ScopeService } from '../scope/scope.service';

/**
 * Classes routes — CRUD plus the roster sub-resource:
 *   GET    /classes/:id/students          list the roster (names resolved via bus)
 *   POST   /classes/:id/students          enroll { studentId }
 *   DELETE /classes/:id/students/:sid      unenroll
 *
 * Holds NO business logic — forwards to the Classes plugin over the bus, stamped
 * with the tenant from the request context. Identity-scoped roles (Teacher/
 * Student/Parent) see and act on only their own classes (see ScopeService).
 */
@Controller('classes')
@UseGuards(AuthGuard, FeatureGuard)
@Feature('classes')
export class ClassesController {
  constructor(
    private readonly bus: EventBus,
    private readonly context: RequestContextService,
    private readonly core: CoreClient,
    private readonly scope: ScopeService,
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
    const scope = await this.scope.resolve();
    // MEMBERSHIP, not authority: a student/parent sees the classes they are
    // enrolled in (a class row carries no classmate's data). A teacher is
    // unaffected — classIds holds exactly the classes they teach.
    // `/classes/:id` below still uses assertClass, so single-row reads stay
    // authority-only and the roster sub-resource is untouched.
    const classes = this.scope.filterByEnrolledClass(scope, ((res.payload as any)?.classes ?? []) as any[], 'id');
    return { classes }; // scoped roles see only their own classes
  }

  /**
   * Cohorts (iTeam "classes") — reference data for resolving a student's
   * class_id to a name. MUST stay declared above `@Get(':id')`: Nest matches in
   * declaration order, so below it every request for /classes/cohorts would be
   * swallowed by the :id route and answered as a missing class.
   *
   * Admin/Manager only, matching the student detail page this feeds.
   */
  @Get('cohorts')
  @UseGuards(RolesGuard)
  @Roles('Admin', 'Manager')
  async cohorts() {
    const res = await this.call('listCohorts', {});
    if (!res.ok) throw new InternalServerErrorException(res.error?.message ?? 'cohort lookup failed');
    return res.payload; // { cohorts }
  }

  @Get(':id')
  async getById(@Param('id') id: string) {
    this.scope.assertClass(await this.scope.resolve(), id);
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
    this.scope.assertNotScoped(await this.scope.resolve());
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
    this.scope.assertClass(await this.scope.resolve(), id);
    const res = await this.call('update', { ...body, id });
    if (!res.ok) return this.fail(res.error?.message ?? 'update failed');
    return res.payload; // { class }
  }

  @Delete(':id')
  async remove(@Param('id') id: string) {
    this.scope.assertClass(await this.scope.resolve(), id);
    const res = await this.call('delete', { id });
    if (!res.ok) return this.fail(res.error?.message ?? 'delete failed');
    return res.payload; // { id, deleted: true }
  }

  // --- roster ---------------------------------------------------------------

  @Get(':id/students')
  async students(@Param('id') id: string) {
    this.scope.assertClass(await this.scope.resolve(), id);
    const res = await this.call('getStudents', { id });
    if (!res.ok) throw new InternalServerErrorException(res.error?.message ?? 'roster failed');
    return res.payload; // { students: [...] }
  }

  @Post(':id/students')
  async enroll(@Param('id') id: string, @Body() body: { studentId?: string }) {
    this.scope.assertClass(await this.scope.resolve(), id);
    const res = await this.call('enroll', { id, studentId: body.studentId });
    if (!res.ok) return this.fail(res.error?.message ?? 'enroll failed');
    return res.payload; // { classId, studentId, enrolled: true }
  }

  @Delete(':id/students/:studentId')
  async unenroll(@Param('id') id: string, @Param('studentId') studentId: string) {
    this.scope.assertClass(await this.scope.resolve(), id);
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

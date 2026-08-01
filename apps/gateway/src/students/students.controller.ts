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
import { RolesGuard } from '../auth/roles.guard';
import { Roles } from '../auth/roles.decorator';
import { CoreClient } from '../core-client.service';
import { ScopeService } from '../scope/scope.service';

/**
 * Students routes. This controller contains NO business logic — it only forwards
 * to the Students plugin over the event backbone (request/reply), stamped with
 * the tenant from the request context. The plugin does all the real work.
 *
 * Identity-scoped roles (Teacher/Student/Parent) see only their own students
 * (their class rosters / themselves / their children) — see ScopeService.
 */
@Controller('students')
@UseGuards(AuthGuard, FeatureGuard)
@Feature('students')
export class StudentsController {
  constructor(
    private readonly bus: EventBus,
    private readonly context: RequestContextService,
    private readonly core: CoreClient,
    private readonly scope: ScopeService,
  ) {}

  @Get()
  async list(@Query('academicYearId') academicYearId?: string) {
    const ctx = this.context.get(); // tenant resolved by the middleware
    const res = await this.bus.request({
      targetPlugin: 'students',
      operation: 'list',
      version: 1,
      tenantId: ctx.tenantId,
      source: 'gateway',
      correlationId: ctx.correlationId,
      payload: { ...(academicYearId ? { academicYearId } : {}) },
    });
    if (!res.ok) throw new InternalServerErrorException(res.error?.message ?? 'list failed');
    const scope = await this.scope.resolve();
    const students = this.scope.filterByStudent(scope, ((res.payload as any)?.students ?? []) as any[], 'id');
    return { students }; // scoped roles see only their own students
  }

  @Post()
  async create(@Body() body: { name?: string; email?: string; programId?: string; academicYearId?: string }) {
    // A scoped role (Teacher/Parent/Student) may not create tenant-wide students.
    this.scope.assertNotScoped(await this.scope.resolve());
    const ctx = this.context.get();
    // Subscription usage cap: block new students once the tier's max is reached.
    const limits = await this.core.checkLimits(ctx.tenantId);
    if (limits.maxStudents !== null && limits.studentCount >= limits.maxStudents) {
      throw new ConflictException('Upgrade your subscription to add more students');
    }
    const res = await this.bus.request({
      targetPlugin: 'students',
      operation: 'create',
      version: 1,
      tenantId: ctx.tenantId,
      source: 'gateway',
      correlationId: ctx.correlationId,
      payload: {
        name: body.name,
        email: body.email,
        ...(body.programId !== undefined ? { programId: body.programId } : {}),
        ...(body.academicYearId !== undefined ? { academicYearId: body.academicYearId } : {}),
      },
    });
    if (!res.ok) throw new BadRequestException(res.error?.message ?? 'create failed');
    return res.payload; // { student }
  }

  /**
   * Every column for every student, for the Admin export.
   *
   * MUST be declared before `@Get(':id')`: Nest matches in declaration order, so
   * below it this path would be swallowed by the :id route and answered as
   * "student 'export' not found". Same Admin/Manager gate as the detail read,
   * for the same reason — this payload is the whole PII surface at once.
   */
  @Get('export')
  @UseGuards(RolesGuard)
  @Roles('Admin', 'Manager')
  async exportAll(@Query('academicYearId') academicYearId?: string) {
    const ctx = this.context.get();
    const res = await this.bus.request({
      targetPlugin: 'students',
      operation: 'listFull',
      version: 1,
      tenantId: ctx.tenantId,
      source: 'gateway',
      correlationId: ctx.correlationId,
      payload: { ...(academicYearId ? { academicYearId } : {}) },
    });
    if (!res.ok) throw new InternalServerErrorException(res.error?.message ?? 'export failed');
    return res.payload; // { students }
  }

  /**
   * Full student record — every column, including CIN/passport, home address,
   * parent contacts and fees.
   *
   * Admin/Manager ONLY, and deliberately not merely scope-filtered: a Teacher is
   * scoped to their roster, so scope alone would hand them their students' ID
   * numbers and parents' phone numbers. That is a privacy decision, not a
   * permissions one, so it is enforced by role here rather than by ScopeService.
   */
  @Get(':id')
  @UseGuards(RolesGuard)
  @Roles('Admin', 'Manager')
  async get(@Param('id') id: string) {
    const ctx = this.context.get();
    const res = await this.bus.request({
      targetPlugin: 'students',
      operation: 'get',
      version: 1,
      tenantId: ctx.tenantId,
      source: 'gateway',
      correlationId: ctx.correlationId,
      payload: { id },
    });
    if (!res.ok) {
      const message = res.error?.message ?? 'get failed';
      if (/not found/i.test(message)) throw new NotFoundException('Student not found');
      throw new InternalServerErrorException(message);
    }
    return res.payload; // { student }
  }

  /** Patch a student. Admin/Manager only, same reasoning as the detail read. */
  @Patch(':id')
  @UseGuards(RolesGuard)
  @Roles('Admin', 'Manager')
  async update(@Param('id') id: string, @Body() body: Record<string, unknown>) {
    const ctx = this.context.get();
    // `id` comes from the path, never the body — a body id must not retarget the write.
    const { id: _ignored, ...fields } = body ?? {};
    const res = await this.bus.request({
      targetPlugin: 'students',
      operation: 'update',
      version: 1,
      tenantId: ctx.tenantId,
      source: 'gateway',
      correlationId: ctx.correlationId,
      payload: { ...fields, id },
    });
    if (!res.ok) {
      const message = res.error?.message ?? 'update failed';
      if (/not found/i.test(message)) throw new NotFoundException('Student not found');
      throw new BadRequestException(message);
    }
    return res.payload; // { student }
  }

  /**
   * Delete a student. Admin/Manager only — deleting a row is a tenant-wide
   * destructive write, so a scoped role must never reach it. Mirrors the
   * create gate (assertNotScoped) and the role gate on detail reads.
   */
  @Delete(':id')
  @UseGuards(RolesGuard)
  @Roles('Admin', 'Manager')
  async remove(@Param('id') id: string) {
    // A scoped role (Teacher/Parent/Student) may not delete tenant-wide students.
    this.scope.assertNotScoped(await this.scope.resolve());
    const ctx = this.context.get();
    const res = await this.bus.request({
      targetPlugin: 'students',
      operation: 'delete',
      version: 1,
      tenantId: ctx.tenantId,
      source: 'gateway',
      correlationId: ctx.correlationId,
      payload: { id },
    });
    if (!res.ok) {
      const message = res.error?.message ?? 'delete failed';
      if (/not found/i.test(message)) throw new NotFoundException('Student not found');
      throw new BadRequestException(message);
    }
    return res.payload; // { id, deleted: true }
  }
}

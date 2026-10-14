import { BadRequestException, Body, Controller, ForbiddenException, Get, InternalServerErrorException, NotFoundException, Param, Patch, Post, Query, Req, UseGuards } from '@nestjs/common';
import { EventBus, RequestContextService } from '@eduscola/bus';
import { AuthGuard } from '../auth/auth.guard';
import { FeatureGuard } from '../auth/feature.guard';
import { Feature } from '../auth/feature.decorator';
import { RolesGuard } from '../auth/roles.guard';
import { Roles } from '../auth/roles.decorator';
import { UserClaims } from '../auth/auth.service';
import { ScopeService } from '../scope/scope.service';

/**
 * Complaints (Réclamations, Pédagogiques). GET/POST need only 'complaints'
 * view/write (Teacher and Student hold both by default — see role.ts); PATCH
 * (respond/resolve) is ADDITIONALLY role-gated to Admin/Manager/Teacher, since
 * FeatureGuard's view/write split can't by itself stop a Student from PATCHing
 * their own complaint's status.
 */
@Controller('complaints')
@UseGuards(AuthGuard, FeatureGuard)
@Feature('complaints')
export class ComplaintsController {
  constructor(
    private readonly bus: EventBus,
    private readonly context: RequestContextService,
    private readonly scope: ScopeService,
  ) {}

  private async call(operation: string, payload: Record<string, unknown>) {
    const ctx = this.context.get();
    const res = await this.bus.request({
      targetPlugin: 'complaints',
      operation,
      version: 1,
      tenantId: ctx.tenantId,
      source: 'gateway',
      correlationId: ctx.correlationId,
      payload,
    });
    if (!res.ok) {
      const message = res.error?.message ?? `${operation} failed`;
      if (/not found/i.test(message)) throw new InternalServerErrorException(message);
      if (/required|must be|invalid/i.test(message)) throw new BadRequestException(message);
      throw new InternalServerErrorException(message);
    }
    return res.payload as Record<string, unknown>;
  }

  @Get()
  async list(@Query('status') status?: string, @Query('type') type?: string, @Query('recipient') recipient?: string) {
    const scope = await this.scope.resolve();
    const payload = await this.call('list', { ...(status ? { status } : {}), ...(type ? { type } : {}), ...(recipient ? { recipient } : {}) });
    const complaints = (payload.complaints as Array<Record<string, unknown>>) ?? [];
    // A Student sees only their own complaints; a Parent sees all their linked
    // children's; a Teacher sees their WHOLE roster's (scope.studentIds already
    // spans every class they teach — see ScopeService.resolveTeacher), matching
    // "they answer complaints about their courses" without a manual first-id
    // hack that (as filed before this fix) silently narrowed a teacher/parent to
    // one arbitrary student.
    return { complaints: this.scope.filterByStudent(scope, complaints, 'studentId') };
  }

  @Post()
  async create(@Body() body: Record<string, unknown>) {
    const scope = await this.scope.resolve();
    let studentId = typeof body.studentId === 'string' ? body.studentId : undefined;
    if (scope.kind === 'student') {
      // A Student may only ever complain as themselves — never a body-supplied id.
      studentId = scope.studentId ?? undefined;
      if (!studentId) throw new ForbiddenException('No student record is linked to this account');
    } else if (scope.scoped) {
      // Teacher/Parent must name which student the complaint concerns, and it
      // must be one they may actually see (roster / own children) — silently
      // defaulting to an arbitrary first student would misattribute it.
      if (!studentId) throw new BadRequestException('studentId is required');
      this.scope.assertStudent(scope, studentId);
    }
    if (!studentId) throw new BadRequestException('studentId is required');
    return this.call('create', { ...body, studentId });
  }

  @Patch(':id')
  @UseGuards(RolesGuard)
  @Roles('Admin', 'Manager', 'Teacher')
  async update(@Param('id') id: string, @Body() body: { status?: string; response?: string; recipient?: string }, @Req() req: { user?: UserClaims }) {
    const scope = await this.scope.resolve();
    if (scope.scoped) {
      // Only Teacher can reach here (Student/Parent are blocked by @Roles above),
      // so this is the roster-membership backstop: a teacher may respond only to
      // complaints filed by one of their own students, never tenant-wide.
      const existing = await this.call('getById', { id });
      const complaint = existing.complaint as { studentId?: string } | null;
      if (!complaint) throw new NotFoundException('complaint not found');
      this.scope.assertStudent(scope, complaint.studentId);
    }
    const respondedBy = body.response !== undefined || body.status !== undefined ? req.user?.email ?? null : undefined;
    return this.call('update', { id, ...body, ...(respondedBy ? { respondedBy } : {}) });
  }
}

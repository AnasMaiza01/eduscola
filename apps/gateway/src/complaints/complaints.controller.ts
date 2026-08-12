import { BadRequestException, Body, Controller, ForbiddenException, Get, InternalServerErrorException, Param, Patch, Post, Query, Req, UseGuards } from '@nestjs/common';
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
  async list(@Query('status') status?: string, @Query('type') type?: string) {
    const scope = await this.scope.resolve();
    const payload = await this.call('list', { ...(status ? { status } : {}), ...(type ? { type } : {}) });
    if (!scope.scoped) return payload; // { complaints }
    // A scoped Student sees only their own complaints — Teacher is unscoped for
    // this feature (they answer complaints about THEIR courses, not just their
    // own), so only tighten the list when the caller is a Student.
    const own = [...scope.studentIds][0];
    const complaints = ((payload.complaints as Array<{ studentId: unknown }>) ?? []).filter((c) => String(c.studentId) === own);
    return { complaints };
  }

  @Post()
  async create(@Body() body: Record<string, unknown>) {
    const scope = await this.scope.resolve();
    let studentId = typeof body.studentId === 'string' ? body.studentId : undefined;
    if (scope.scoped) {
      const own = [...scope.studentIds][0];
      if (!own) throw new ForbiddenException('No student record is linked to this account');
      studentId = own; // a scoped caller may only ever complain as themselves
    }
    if (!studentId) throw new BadRequestException('studentId is required');
    return this.call('create', { ...body, studentId });
  }

  @Patch(':id')
  @UseGuards(RolesGuard)
  @Roles('Admin', 'Manager', 'Teacher')
  async update(@Param('id') id: string, @Body() body: { status?: string; response?: string }, @Req() req: { user?: UserClaims }) {
    const respondedBy = body.response !== undefined || body.status !== undefined ? req.user?.email ?? null : undefined;
    return this.call('update', { id, ...body, ...(respondedBy ? { respondedBy } : {}) });
  }
}

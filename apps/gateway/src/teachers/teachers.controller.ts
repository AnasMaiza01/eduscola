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
import { ScopeService } from '../scope/scope.service';
import { CoreClient } from '../core-client.service';

/**
 * Teachers routes. Like StudentsController, this contains NO business logic — it
 * only forwards HTTP calls to the Teachers plugin over the bus (request/reply),
 * stamped with the tenant from the request context. The plugin does the work and
 * owns the data; the gateway never touches a database.
 */
@Controller('teachers')
@UseGuards(AuthGuard, FeatureGuard)
@Feature('teachers')
export class TeachersController {
  constructor(
    private readonly bus: EventBus,
    private readonly context: RequestContextService,
    private readonly scope: ScopeService,
    private readonly core: CoreClient,
  ) {}

  private call(operation: string, payload: Record<string, unknown>) {
    const ctx = this.context.get(); // tenant resolved by the middleware
    return this.bus.request({
      targetPlugin: 'teachers',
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
    // A teacher sees only their own directory row; a student/parent sees none.
    return { teachers: this.scope.filterTeachers(scope, ((res.payload as any)?.teachers ?? []) as any[]) };
  }

  @Get(':id')
  async getById(@Param('id') id: string) {
    this.scope.assertTeacher(await this.scope.resolve(), id);
    const res = await this.call('getById', { id });
    if (!res.ok) throw new InternalServerErrorException(res.error?.message ?? 'lookup failed');
    if (!(res.payload as { teacher?: unknown }).teacher) throw new NotFoundException('teacher not found');
    return res.payload; // { teacher }
  }

  @Post()
  async create(@Body() body: { name?: string; email?: string; subject?: string }) {
    const limits = await this.core.checkLimits(this.context.get().tenantId);
    if (limits.maxTeachers !== null && limits.teacherCount >= limits.maxTeachers) {
      throw new ConflictException('Upgrade your subscription to add more teachers');
    }
    const res = await this.call('create', { name: body.name, email: body.email, subject: body.subject });
    if (!res.ok) throw new BadRequestException(res.error?.message ?? 'create failed');
    return res.payload; // { teacher }
  }

  @Patch(':id')
  async update(
    @Param('id') id: string,
    @Body() body: { name?: string; email?: string; subject?: string | null },
  ) {
    const res = await this.call('update', {
      id,
      ...(body.name !== undefined ? { name: body.name } : {}),
      ...(body.email !== undefined ? { email: body.email } : {}),
      ...(body.subject !== undefined ? { subject: body.subject } : {}),
    });
    if (!res.ok) {
      const msg = res.error?.message ?? 'update failed';
      if (msg.includes('not found')) throw new NotFoundException(msg);
      throw new BadRequestException(msg);
    }
    return res.payload; // { teacher }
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

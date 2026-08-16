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
import { RolesGuard } from '../auth/roles.guard';
import { Roles } from '../auth/roles.decorator';
import { FeatureGuard } from '../auth/feature.guard';
import { Feature } from '../auth/feature.decorator';

/**
 * Parents administration — Admin-only, gated by the parent-portal feature.
 * Manage parent records and link/unlink them to students. Forwards to the
 * Parents plugin over the bus; child names are resolved there.
 */
@Controller('parents')
@UseGuards(AuthGuard, RolesGuard, FeatureGuard)
@Roles('Admin', 'Manager')
@Feature('parent-portal')
export class ParentsController {
  constructor(
    private readonly bus: EventBus,
    private readonly context: RequestContextService,
  ) {}

  private call(operation: string, payload: Record<string, unknown>) {
    const ctx = this.context.get();
    return this.bus.request({ targetPlugin: 'parents', operation, version: 1, tenantId: ctx.tenantId, source: 'gateway', correlationId: ctx.correlationId, payload });
  }

  private fail(msg: string): never {
    if (msg.includes('not found')) throw new NotFoundException(msg);
    if (msg.includes('already exists')) throw new ConflictException(msg);
    throw new BadRequestException(msg);
  }

  @Get()
  async list() {
    const res = await this.call('list', {});
    if (!res.ok) throw new InternalServerErrorException(res.error?.message ?? 'list failed');
    return res.payload; // { parents }
  }

  @Get('student/:studentId')
  async forStudent(@Param('studentId') studentId: string) {
    const res = await this.call('getParentsForStudent', { studentId });
    if (!res.ok) throw new InternalServerErrorException(res.error?.message ?? 'lookup failed');
    return res.payload; // { parents }
  }

  @Get(':id')
  async getById(@Param('id') id: string) {
    const res = await this.call('getById', { id });
    if (!res.ok) {
      // A malformed (non-numeric) id reaches the plugin's typed column and
      // throws a raw Postgres error ("invalid input syntax for type ...") —
      // surface it as a clean 400, not a 500 that leaks DB internals.
      throw new BadRequestException('invalid id');
    }
    if (!(res.payload as { parent?: unknown }).parent) throw new NotFoundException('parent not found');
    return res.payload; // { parent }
  }

  @Get(':id/students')
  async children(@Param('id') id: string) {
    const res = await this.call('getStudentsForParent', { parentId: id });
    if (!res.ok) throw new InternalServerErrorException(res.error?.message ?? 'lookup failed');
    return res.payload; // { children }
  }

  @Post()
  async create(@Body() body: Record<string, unknown>) {
    const res = await this.call('create', { ...body });
    if (!res.ok) return this.fail(res.error?.message ?? 'create failed');
    return res.payload; // { parent }
  }

  @Patch(':id')
  async update(@Param('id') id: string, @Body() body: Record<string, unknown>) {
    const res = await this.call('update', { ...body, id });
    if (!res.ok) return this.fail(res.error?.message ?? 'update failed');
    return res.payload; // { parent }
  }

  @Delete(':id')
  async remove(@Param('id') id: string) {
    const res = await this.call('delete', { id });
    if (!res.ok) return this.fail(res.error?.message ?? 'delete failed');
    return res.payload; // { id, deleted: true }
  }

  @Post(':id/students')
  async link(@Param('id') id: string, @Body() body: { studentId?: string }) {
    const res = await this.call('linkStudent', { parentId: id, studentId: body.studentId });
    if (!res.ok) return this.fail(res.error?.message ?? 'link failed');
    return res.payload; // { parentId, studentId, linked: true }
  }

  @Delete(':id/students/:studentId')
  async unlink(@Param('id') id: string, @Param('studentId') studentId: string) {
    const res = await this.call('unlinkStudent', { parentId: id, studentId });
    if (!res.ok) return this.fail(res.error?.message ?? 'unlink failed');
    return res.payload; // { parentId, studentId, unlinked: true }
  }
}

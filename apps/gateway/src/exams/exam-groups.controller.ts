import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  NotFoundException,
  Param,
  Patch,
  Post,
  Put,
  Query,
  UseGuards,
} from '@nestjs/common';
import { EventBus, RequestContextService } from '@eduscola/bus';
import { AuthGuard } from '../auth/auth.guard';
import { FeatureGuard } from '../auth/feature.guard';
import { Feature } from '../auth/feature.decorator';
import { RolesGuard } from '../auth/roles.guard';
import { Roles } from '../auth/roles.decorator';

/**
 * Affectations de groupes (feedback #505): an evaluation split into groups, each with its students
 * and a room. A staff planning tool — it lists every student of a class — so it is Admin/Manager
 * only, on top of the `exams` tier gate. A separate controller (not `exams/:id`) so these static
 * paths can never be captured by the exams routes.
 */
@Controller('exam-groups')
@UseGuards(AuthGuard, FeatureGuard, RolesGuard)
@Feature('exams')
@Roles('Admin', 'Manager')
export class ExamGroupsController {
  constructor(
    private readonly bus: EventBus,
    private readonly context: RequestContextService,
  ) {}

  private async call(operation: string, payload: Record<string, unknown>) {
    const ctx = this.context.get();
    const res = await this.bus.request({
      targetPlugin: 'exams',
      operation,
      version: 1,
      tenantId: ctx.tenantId,
      source: 'gateway',
      correlationId: ctx.correlationId,
      payload,
    });
    if (!res.ok) {
      const msg = res.error?.message ?? `${operation} failed`;
      if (/not found/i.test(msg)) throw new NotFoundException(msg);
      throw new BadRequestException(msg);
    }
    return res.payload;
  }

  @Get()
  list(@Query('classId') classId?: string, @Query('academicYearId') academicYearId?: string) {
    return this.call('listGroupAssignments', { ...(classId ? { classId } : {}), ...(academicYearId ? { academicYearId } : {}) });
  }

  @Post()
  create(@Body() body: Record<string, unknown>) {
    return this.call('createGroupAssignment', { ...body });
  }

  @Get(':id')
  get(@Param('id') id: string) {
    return this.call('getGroupAssignment', { id });
  }

  @Patch(':id')
  update(@Param('id') id: string, @Body() body: Record<string, unknown>) {
    return this.call('updateGroupAssignment', { ...body, id });
  }

  @Delete(':id')
  remove(@Param('id') id: string) {
    return this.call('deleteGroupAssignment', { id });
  }

  /** Re-cut the class into a new number of groups (rooms stay with their group number). */
  @Post(':id/resplit')
  resplit(@Param('id') id: string, @Body() body: { groupCount?: number }) {
    return this.call('resplitGroupAssignment', { id, groupCount: body?.groupCount });
  }

  @Put(':id/groups/:groupId/room')
  setRoom(@Param('id') id: string, @Param('groupId') groupId: string, @Body() body: { roomId?: string | null }) {
    return this.call('setGroupRoom', { id, groupId, roomId: body?.roomId ?? null });
  }

  @Put(':id/students/:studentId')
  moveStudent(@Param('id') id: string, @Param('studentId') studentId: string, @Body() body: { groupId?: string }) {
    return this.call('moveGroupStudent', { id, studentId, groupId: body?.groupId });
  }
}

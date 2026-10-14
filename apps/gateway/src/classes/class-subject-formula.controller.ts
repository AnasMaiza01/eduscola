import { BadRequestException, Body, Controller, ForbiddenException, InternalServerErrorException, NotFoundException, Param, Patch, UseGuards } from '@nestjs/common';
import { EventBus, RequestContextService } from '@eduscola/bus';
import { AuthGuard } from '../auth/auth.guard';
import { FeatureGuard } from '../auth/feature.guard';
import { Feature } from '../auth/feature.decorator';
import { ScopeService } from '../scope/scope.service';

/**
 * PATCH /classes/:id/course-teachers/:courseId/cc-formula — the CC formula of
 * one subject for one class, set by the teacher who teaches it.
 *
 * It lives beside ClassesController rather than in it because that controller
 * is gated on the `classes` feature, which a Teacher can only READ (writing it
 * would also open class and assignment management). The formula is a grading
 * rule, so this route is gated on `grades` — the write grant a Teacher holds.
 * Only the teacher assigned to that subject in THAT class may edit it. Staff
 * do not: an Admin's lever is the filière (programme) the class follows, whose
 * formula every class inherits — this route is the teacher's per-class override.
 * Only the formula is touched: the teacher and the semester stay as stored.
 */
@Controller('classes')
@UseGuards(AuthGuard, FeatureGuard)
@Feature('grades')
export class ClassSubjectFormulaController {
  constructor(
    private readonly bus: EventBus,
    private readonly context: RequestContextService,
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

  @Patch(':id/course-teachers/:courseId/cc-formula')
  async setCcFormula(@Param('id') id: string, @Param('courseId') courseId: string, @Body() body: { ccFormula?: unknown }) {
    if (body?.ccFormula !== null && typeof body?.ccFormula !== 'string') throw new BadRequestException('ccFormula must be a string or null');
    const formula = body.ccFormula == null ? null : body.ccFormula.trim();
    if (formula && formula.length > 500) throw new BadRequestException('ccFormula is too long');

    const scope = await this.scope.resolve();
    if (scope.kind !== 'teacher') throw new ForbiddenException('only the subject\'s teacher may edit its CC formula');
    this.scope.assertClass(scope, id);

    const listed = await this.call('listCourseTeachers', { classId: id });
    if (!listed.ok) throw new InternalServerErrorException(listed.error?.message ?? 'lookup failed');
    const rows = (listed.payload as { assignments?: Array<{ courseId: unknown; teacherId: unknown }> }).assignments ?? [];
    const row = rows.find((a) => String(a.courseId) === String(courseId));
    // Missing and "not yours" read the same, like every other scoped row.
    if (!row || String(row.teacherId) !== String(scope.teacherId)) throw new NotFoundException('subject not found for this class');

    const res = await this.call('assignCourseTeacher', { classId: id, courseId, teacherId: String(row.teacherId), ccFormula: formula });
    if (!res.ok) throw new BadRequestException(res.error?.message ?? 'update failed');
    return res.payload; // { assignment }
  }
}

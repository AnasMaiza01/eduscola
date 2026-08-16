import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  ForbiddenException,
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
import { CallerScope, ScopeService } from '../scope/scope.service';

/**
 * Grades routes — CRUD plus bulk entry and the by-class / by-student lookups
 * the frontend needs. Forwards everything to the Grades plugin over the bus;
 * the plugin resolves class/course/student/teacher names.
 *
 * Note the static sub-paths (bulk, class/:id, student/:id) are declared BEFORE
 * the dynamic `:id` so they win the route match.
 *
 * Identity-scoped roles (Teacher/Student/Parent) may only read grades for their
 * own classes/students, and a Teacher may only enter/edit grades for a class
 * they teach (see ScopeService).
 */
@Controller('grades')
@UseGuards(AuthGuard, FeatureGuard)
@Feature('grades')
export class GradesController {
  constructor(
    private readonly bus: EventBus,
    private readonly context: RequestContextService,
    private readonly scope: ScopeService,
  ) {}

  private call(operation: string, payload: Record<string, unknown>) {
    const ctx = this.context.get();
    return this.bus.request({
      targetPlugin: 'grades',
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
    @Query('studentId') studentId?: string,
    @Query('courseId') courseId?: string,
    @Query('classId') classId?: string,
    @Query('type') type?: string,
    @Query('category') category?: string,
    @Query('semester') semester?: string,
    @Query('academicYearId') academicYearId?: string,
  ) {
    if (classId) this.scope.assertEnrolledClass(await this.scope.resolve(), classId);
    if (studentId) this.scope.assertStudent(await this.scope.resolve(), studentId);
    const res = await this.call('list', {
      ...(studentId ? { studentId } : {}),
      ...(courseId ? { courseId } : {}),
      ...(classId ? { classId } : {}),
      ...(type ? { type } : {}),
      ...(category ? { category } : {}),
      ...(semester ? { semester } : {}),
      ...(academicYearId ? { academicYearId } : {}),
    });
    if (!res.ok) throw new InternalServerErrorException(res.error?.message ?? 'list failed');
    const scope = await this.scope.resolve();
    // NOTE: the grades plugin returns snake_case fields (class_id/student_id),
    // unlike the other plugins — filter on those.
    const grades = this.scope.filterByClassOrStudent(scope, ((res.payload as any)?.grades ?? []) as any[], 'class_id', 'student_id');
    return { grades }; // scoped roles see only grades for their classes/students
  }

  @Post('bulk')
  async bulk(@Body() body: { classId?: string; type?: string; teacherId?: string; academicYearId?: string; grades?: unknown }) {
    const scope = await this.scope.resolve();
    this.scope.assertClass(scope, body.classId);
    this.assertMayEnterGrades(scope);
    const res = await this.call('bulkCreate', { ...body });
    if (!res.ok) throw new BadRequestException(res.error?.message ?? 'bulk create failed');
    return res.payload; // { grades, count }
  }

  @Get('class/:classId')
  async byClass(@Param('classId') classId: string, @Query('academicYearId') academicYearId?: string) {
    this.scope.assertClass(await this.scope.resolve(), classId);
    const res = await this.call('getByClass', { classId, ...(academicYearId ? { academicYearId } : {}) });
    if (!res.ok) throw new InternalServerErrorException(res.error?.message ?? 'getByClass failed');
    return res.payload; // { grades: [...] }
  }

  @Get('student/:studentId')
  async byStudent(@Param('studentId') studentId: string, @Query('academicYearId') academicYearId?: string, @Query('publishedOnly') publishedOnly?: string) {
    this.scope.assertStudent(await this.scope.resolve(), studentId);
    const res = await this.call('getByStudent', {
      studentId,
      ...(academicYearId ? { academicYearId } : {}),
      ...(publishedOnly === 'true' ? { publishedOnly: true } : {}),
    });
    if (!res.ok) throw new InternalServerErrorException(res.error?.message ?? 'getByStudent failed');
    return res.payload; // { grades: [...] }
  }

  /** Compute a student's averages across their classes (optional year/semester). */
  @Post('averages/student')
  async studentAverages(@Body() body: { studentId?: string; academicYearId?: string; semester?: string }) {
    if (!body?.studentId) throw new BadRequestException('studentId is required');
    this.scope.assertStudent(await this.scope.resolve(), body.studentId);
    const res = await this.call('calculateAverages', { ...body });
    if (!res.ok) throw new BadRequestException(res.error?.message ?? 'average calculation failed');
    return res.payload; // { averages }
  }

  /** Per-student finals + the class average for one class. */
  @Post('class/:classId/averages')
  async classAverage(@Param('classId') classId: string, @Body() body: { academicYearId?: string }) {
    this.scope.assertClass(await this.scope.resolve(), classId);
    const res = await this.call('calculateClassAverage', { classId, ...(body?.academicYearId ? { academicYearId: body.academicYearId } : {}) });
    if (!res.ok) throw new BadRequestException(res.error?.message ?? 'class average calculation failed');
    return res.payload; // { classAverage }
  }

  /** Publish / unpublish a class's results (student-facing visibility). */
  @Post('publish')
  async publish(@Body() body: { classId?: string; published?: boolean }) {
    if (!body?.classId) throw new BadRequestException('classId is required');
    this.scope.assertClass(await this.scope.resolve(), body.classId);
    const res = await this.call('publishResults', { classId: body.classId, published: !!body.published });
    if (!res.ok) throw new BadRequestException(res.error?.message ?? 'publish failed');
    return res.payload; // { publication }
  }

  /** Publication state for one class (or all classes when classId is omitted). */
  @Get('publication')
  async publication(@Query('classId') classId?: string) {
    const scope = await this.scope.resolve();
    if (classId) this.scope.assertClass(scope, classId);
    const res = await this.call('getPublication', { ...(classId ? { classId } : {}) });
    if (!res.ok) throw new InternalServerErrorException(res.error?.message ?? 'publication lookup failed');
    const publications = ((res.payload as { publications?: Array<{ classId?: unknown }> })?.publications ?? []) as Array<Record<string, unknown>>;
    // classId already scope-checked above; the "all classes" fetch (Evaluations'
    // Publication tab) otherwise returned every class tenant-wide even for a
    // scoped Teacher.
    return { publications: classId ? publications : this.scope.filterByClassOrStudent(scope, publications, 'classId', 'studentId') };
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
    const grade = (res.payload as { grade?: { class_id?: unknown; student_id?: unknown } }).grade;
    if (!grade) throw new NotFoundException('grade not found');
    this.scope.assertClassOrStudent(await this.scope.resolve(), grade.class_id, grade.student_id);
    return res.payload; // { grade }
  }

  @Post()
  async create(
    @Body()
    body: { classId?: string; studentId?: string; value?: number; type?: string; coefficient?: number; date?: string; teacherId?: string; academicYearId?: string },
  ) {
    const scope = await this.scope.resolve();
    this.scope.assertClass(scope, body.classId);
    this.assertMayEnterGrades(scope);
    const res = await this.call('create', { ...body });
    if (!res.ok) throw new BadRequestException(res.error?.message ?? 'create failed');
    return res.payload; // { grade }
  }

  @Patch(':id')
  async update(@Param('id') id: string, @Body() body: Record<string, unknown>) {
    await this.assertOwnsGrade(id);
    const res = await this.call('update', { ...body, id });
    if (!res.ok) {
      const msg = res.error?.message ?? 'update failed';
      if (msg.includes('not found')) throw new NotFoundException(msg);
      throw new BadRequestException(msg);
    }
    return res.payload; // { grade }
  }

  @Delete(':id')
  async remove(@Param('id') id: string) {
    await this.assertOwnsGrade(id);
    const res = await this.call('delete', { id });
    if (!res.ok) {
      const msg = res.error?.message ?? 'delete failed';
      if (msg.includes('not found')) throw new NotFoundException(msg);
      throw new BadRequestException(msg);
    }
    return res.payload; // { id, deleted: true }
  }

  /** For scoped roles: load the grade and 403 unless it belongs to their class/student. */
  private async assertOwnsGrade(id: string): Promise<void> {
    const scope = await this.scope.resolve();
    this.assertMayEnterGrades(scope);
    if (!scope.scoped) return;
    const look = await this.call('getById', { id });
    const grade = (look.payload as { grade?: { class_id?: unknown; student_id?: unknown } })?.grade;
    if (!grade) throw new NotFoundException('grade not found');
    this.scope.assertClassOrStudent(scope, grade.class_id, grade.student_id);
  }

  /**
   * "Saisie des notes" (grade entry) is vacataire-only among teachers, per the
   * role-dashboard spec — a permanent teacher keeps full read access (list,
   * class/student lookups, averages, publication) but may not create, edit or
   * delete a grade. Mirrors the frontend's `mayWrite` gate in GradesPage.tsx
   * exactly, so a hidden button can never be reached by calling the API
   * directly. Admin/Manager (kind !== 'teacher') and Student/Parent (already
   * blocked by FeatureGuard's write permission) are unaffected.
   */
  private assertMayEnterGrades(scope: CallerScope): void {
    if (scope.kind === 'teacher' && scope.teacherType !== 'vacataire') {
      throw new ForbiddenException('Grade entry is reserved for adjunct (vacataire) teachers');
    }
  }
}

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
  async list(@Query('academicYearId') academicYearId?: string) {
    const res = await this.call('list', { ...(academicYearId ? { academicYearId } : {}) });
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
  async cohorts(@Query('academicYearId') academicYearId?: string) {
    const res = await this.call('listCohorts', { ...(academicYearId ? { academicYearId } : {}) });
    if (!res.ok) throw new InternalServerErrorException(res.error?.message ?? 'cohort lookup failed');
    return res.payload; // { cohorts }
  }

  /**
   * Soft-delete a cohort — Admin/Manager only, matching the cohorts list
   * above. Previously this had no endpoint at all: removing junk cohorts
   * (e.g. the imported "Classe 1".."Classe 27" placeholders) meant hand-written
   * SQL against production. MUST stay declared above `@Delete(':id')` for the
   * same reason `cohorts` is declared above `@Get(':id')` — a two-segment path
   * doesn't actually collide with the one-segment `:id` route, but keeping
   * every cohort-specific route grouped here avoids relearning that each time.
   */
  @Delete('cohorts/:id')
  @UseGuards(RolesGuard)
  @Roles('Admin', 'Manager')
  async removeCohort(@Param('id') id: string) {
    const res = await this.call('deleteCohort', { id });
    if (!res.ok) return this.fail(res.error?.message ?? 'cohort delete failed');
    return res.payload; // { id, deleted: true }
  }

  /**
   * Every course-teacher assignment in the tenant — "who teaches what, where".
   *
   * MUST stay above `@Get(':id')`, like `cohorts`: Nest matches in declaration
   * order and below it this path is swallowed as a class id.
   *
   * The per-class endpoint below cannot answer this question: it needs a class
   * id, so a tenant-wide view meant one request per class (104 cohorts in
   * iteam_university) against a ~100-request-a-minute budget. Scoping is
   * per-row rather than a blanket role gate — a teacher sees the classes they
   * are enrolled against plus every row naming them personally, which is the
   * same membership rule the timetable reads use.
   */
  @Get('course-teachers')
  async listAllCourseTeachers(@Query('courseId') courseId?: string) {
    const scope = await this.scope.resolve();
    const payload: Record<string, unknown> = {};
    if (courseId?.trim()) payload.courseId = courseId.trim();
    const res = await this.call('listCourseTeachers', payload);
    if (!res.ok) throw new InternalServerErrorException(res.error?.message ?? 'lookup failed');
    const all = ((res.payload as { assignments?: Record<string, unknown>[] }).assignments ?? []);
    const assignments = scope.scoped
      ? all.filter((a) => this.scope.isEnrolledClass(scope, a.classId) || this.scope.ownsTeacher(scope, a.teacherId))
      : all;
    return { assignments };
  }

  @Get(':id')
  async getById(@Param('id') id: string) {
    this.scope.assertClass(await this.scope.resolve(), id);
    const res = await this.call('getById', { id });
    if (!res.ok) throw new InternalServerErrorException(res.error?.message ?? 'lookup failed');
    if (!(res.payload as { class?: unknown }).class) throw new NotFoundException('class not found');
    return res.payload; // { class }
  }

  /**
   * Read the class's grading override. Any caller who may see the class may see
   * how it is graded — a student is entitled to know the weighting behind their
   * own average, so this is scoped, not role-gated.
   */
  @Get(':id/grading-formula')
  async getGradingFormula(@Param('id') id: string) {
    this.scope.assertEnrolledClass(await this.scope.resolve(), id);
    const res = await this.call('getGradingFormula', { id });
    if (!res.ok) throw new InternalServerErrorException(res.error?.message ?? 'lookup failed');
    return res.payload; // { ccWeight, examWeight }
  }

  /**
   * Set (or clear, with both null) the class's CC/Exam split.
   *
   * Admin/Manager may set it on any class; a Teacher only on a class they teach
   * — assertClass requires class AUTHORITY, which is true for teachers and
   * unscoped roles but never for a student or parent, so they are refused here
   * even though they can READ the formula above.
   */
  @Patch(':id/grading-formula')
  async setGradingFormula(@Param('id') id: string, @Body() body: { ccWeight?: number | null; examWeight?: number | null }) {
    const scope = await this.scope.resolve();
    this.scope.assertClass(scope, id);
    const res = await this.call('setGradingFormula', {
      id,
      ccWeight: body?.ccWeight ?? null,
      examWeight: body?.examWeight ?? null,
    });
    if (!res.ok) return this.fail(res.error?.message ?? 'update failed');
    return res.payload; // { ccWeight, examWeight }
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
    if (!res.ok) {
      const msg = res.error?.message ?? 'create failed';
      // Feedback #633: a duplicate name in the filière/year is a 409 the SPA words in French.
      if (msg.includes('already exists')) throw new ConflictException(msg);
      throw new BadRequestException(msg);
    }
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

  // --- course-teacher assignments ---------------------------------------
  //
  // Who teaches which course for this class/cohort, plus a per-course CC
  // formula and semester override — mirrors getGradingFormula/setGradingFormula's
  // read-vs-write scoping (enrolled may READ, class AUTHORITY required to WRITE).

  @Get(':id/course-teachers')
  async listCourseTeachers(@Param('id') id: string) {
    this.scope.assertEnrolledClass(await this.scope.resolve(), id);
    const res = await this.call('listCourseTeachers', { classId: id });
    if (!res.ok) throw new InternalServerErrorException(res.error?.message ?? 'lookup failed');
    return res.payload; // { assignments }
  }

  @Post(':id/course-teachers')
  async assignCourseTeacher(@Param('id') id: string, @Body() body: { courseId?: string; teacherId?: string; ccFormula?: string | null; semester?: string | null }) {
    this.scope.assertClass(await this.scope.resolve(), id);
    const res = await this.call('assignCourseTeacher', { classId: id, ...body });
    if (!res.ok) return this.fail(res.error?.message ?? 'assign failed');
    return res.payload; // { assignment }
  }

  @Delete(':id/course-teachers/:courseId')
  async removeCourseTeacher(@Param('id') id: string, @Param('courseId') courseId: string) {
    this.scope.assertClass(await this.scope.resolve(), id);
    const res = await this.call('removeCourseTeacher', { classId: id, courseId });
    if (!res.ok) return this.fail(res.error?.message ?? 'remove failed');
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
    if (msg.includes('already enrolled') || msg.includes('is full') || msg.includes('already exists')) throw new ConflictException(msg);
    throw new BadRequestException(msg);
  }
}

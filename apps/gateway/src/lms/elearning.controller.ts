import {
  BadRequestException,
  Controller,
  Get,
  NotFoundException,
  Param,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { EventBus, RequestContextService } from '@eduscola/bus';
import { AuthGuard } from '../auth/auth.guard';
import { RolesGuard } from '../auth/roles.guard';
import { Roles } from '../auth/roles.decorator';
import { ScopeService } from '../scope/scope.service';
import { MoodleClient } from './moodle-client.service';

/**
 * E-Learning (/dashboard/elearning) — Moodle course/enrollment/grade sync on
 * top of the LMS plugin's user mappings (still served at /lms). Classes are
 * the syncable unit (see lms plugin doc comment): a class already has a
 * teacher, dates and a roster.
 *
 * IMPORTANT, honestly stated: there is no SSO/LTI launch here. Moodle's REST
 * web-service layer (`login/token.php`) issues an API token, not a browser
 * session — it cannot establish a logged-in Moodle session by itself. True
 * single sign-on needs either a real LTI 1.3 tool registration (OIDC login
 * init + signed launch JWTs + a platform key exchange performed once by an
 * admin on both sides) or a Moodle-side auth plugin (e.g. auth_userkey) that
 * may not be installed. Building and shipping an LTI 1.3 tool provider that
 * cannot be end-to-end verified against a real Moodle in this environment
 * would be worse than being explicit: `launch()` below returns a plain deep
 * link (course/view.php?id=…) that opens Moodle's own login if the user isn't
 * already signed in there — same as today's whole-site iframe, just scoped to
 * one course. A future LTI 1.3 implementation is a clean follow-up once a
 * real Moodle instance is available to register against and test.
 */
@Controller('elearning')
@UseGuards(AuthGuard)
export class ElearningController {
  constructor(
    private readonly bus: EventBus,
    private readonly context: RequestContextService,
    private readonly scope: ScopeService,
    private readonly moodle: MoodleClient,
  ) {}

  private async call(operation: string, payload: Record<string, unknown> = {}) {
    const ctx = this.context.get();
    const res = await this.bus.request({
      targetPlugin: 'lms',
      operation,
      version: 1,
      tenantId: ctx.tenantId,
      source: 'gateway',
      correlationId: ctx.correlationId,
      payload,
    });
    if (!res.ok) {
      const msg = res.error?.message ?? `${operation} failed`;
      if (msg.includes('not found')) throw new NotFoundException(msg);
      throw new BadRequestException(msg);
    }
    return res.payload as any;
  }

  private async crossCall(targetPlugin: string, operation: string, payload: Record<string, unknown>) {
    const ctx = this.context.get();
    const res = await this.bus.request({
      targetPlugin,
      operation,
      version: 1,
      tenantId: ctx.tenantId,
      source: 'gateway',
      correlationId: ctx.correlationId,
      payload,
    });
    return res;
  }

  private log(type: string, action: string, status: 'success' | 'failed', details?: Record<string, unknown>, error?: string) {
    this.call('appendSyncLog', { type, action, status, details, error }).catch(() => undefined);
  }

  // -------------------------------------------------------- Dashboard -----

  @UseGuards(RolesGuard)
  @Roles('Admin', 'Manager')
  @Get('dashboard')
  async dashboard() {
    const { dashboard } = await this.call('getDashboardStats');
    return { dashboard: { ...dashboard, configured: this.moodle.configured } };
  }

  /** Course list for the LOGGED-IN user — scoped for teacher/student/parent, everything for staff. */
  @Get('my-courses')
  async myCourses() {
    const scope = await this.scope.resolve();
    const { courseMappings } = await this.call('listCourseMappings');
    const all = (courseMappings as Array<{ classId: string }>) ?? [];
    if (!scope.scoped) return { courses: all };
    return { courses: all.filter((c) => scope.classIds.has(String(c.classId))) };
  }

  // -------------------------------------------------------- Courses -------

  @UseGuards(RolesGuard)
  @Roles('Admin', 'Manager')
  @Get('courses')
  listCourses(@Query('status') status?: string) {
    return this.call('listCourseMappings', status ? { status } : {}); // { courseMappings }
  }

  @UseGuards(RolesGuard)
  @Roles('Admin', 'Manager')
  @Get('courses/pending')
  pendingCourses() {
    return this.call('pendingCourses'); // { pending }
  }

  @UseGuards(RolesGuard)
  @Roles('Admin', 'Manager')
  @Post('courses/mapping/:id/delete')
  async deleteCourseMapping(@Param('id') id: string) {
    return this.call('deleteCourseMapping', { id });
  }

  /**
   * Create (or update) a Moodle course for every not-yet-synced class
   * (core_course_create_courses). Requires Moodle to be configured; failures
   * are recorded per class, never thrown — mirrors LmsController.sync().
   */
  @UseGuards(RolesGuard)
  @Roles('Admin', 'Manager')
  @Post('sync/courses')
  async syncCourses() {
    if (!this.moodle.configured) throw new BadRequestException('Moodle is not configured (set MOODLE_URL and MOODLE_WS_TOKEN)');
    const { pending } = await this.call('pendingCourses');
    const categoryId = Number(process.env.MOODLE_DEFAULT_CATEGORY_ID) || 1;

    let synced = 0;
    const failed: Array<{ classId: string; error: string }> = [];
    for (const cls of (pending as Array<{ classId: string; className: string }>)) {
      const { courseMapping } = await this.call('upsertCourseMapping', { classId: cls.classId });
      try {
        const clsRes = await this.crossCall('classes', 'getById', { id: cls.classId });
        const detail = clsRes.ok ? (clsRes.payload as { class?: Record<string, unknown> }).class : null;
        if (!detail) throw new Error('class not found');
        const shortname = `${cls.className}-${cls.classId}`.slice(0, 100);
        const startdate = detail.start_date ? Math.floor(new Date(String(detail.start_date)).getTime() / 1000) : undefined;
        const enddate = detail.end_date ? Math.floor(new Date(String(detail.end_date)).getTime() / 1000) : undefined;
        const data = await this.moodle.call<any>('core_course_create_courses', {
          courses: [{
            fullname: cls.className,
            shortname,
            categoryid: categoryId,
            summary: `Synced from EduScola (class #${cls.classId}).`,
            ...(startdate ? { startdate } : {}),
            ...(enddate ? { enddate } : {}),
          }],
        });
        if (Array.isArray(data) && data[0]?.id) {
          await this.call('markCourseSynced', { id: courseMapping.id, moodleCourseId: String(data[0].id), shortname, fullname: cls.className });
          this.log('course', 'sync', 'success', { classId: cls.classId, moodleCourseId: data[0].id });
          synced++;
        } else {
          throw new Error('unexpected Moodle response');
        }
      } catch (e) {
        const error = (e as Error).message;
        await this.call('markCourseFailed', { id: courseMapping.id, error });
        this.log('course', 'sync', 'failed', { classId: cls.classId }, error);
        failed.push({ classId: cls.classId, error });
      }
    }
    return { synced, failed, total: (pending as unknown[]).length };
  }

  // ---------------------------------------------------- Enrollments -------

  @UseGuards(RolesGuard)
  @Roles('Admin', 'Manager')
  @Get('courses/:classId/enrollments')
  listEnrollments(@Param('classId') classId: string) {
    return this.call('listEnrollmentMappings', { classId }); // { enrollmentMappings }
  }

  /**
   * Enroll every not-yet-synced roster member (student + the class's
   * teacher) into the class's mapped Moodle course (enrol_manual_enrol_users).
   * The class must already have a SYNCED course mapping, and each candidate
   * must already have a synced USER mapping — both are reported as per-item
   * failures rather than aborting the whole batch.
   */
  @UseGuards(RolesGuard)
  @Roles('Admin', 'Manager')
  @Post('sync/enrollments/:classId')
  async syncEnrollments(@Param('classId') classId: string) {
    if (!this.moodle.configured) throw new BadRequestException('Moodle is not configured (set MOODLE_URL and MOODLE_WS_TOKEN)');
    const { courseMappings } = await this.call('listCourseMappings');
    const course = (courseMappings as Array<{ classId: string; moodleCourseId: string | null; syncStatus: string }>).find((c) => String(c.classId) === String(classId));
    if (!course || course.syncStatus !== 'synced' || !course.moodleCourseId) {
      throw new BadRequestException('this class has no synced Moodle course yet — sync courses first');
    }
    const { pending } = await this.call('pendingEnrollments', { classId });

    let synced = 0;
    const failed: Array<{ email: string; error: string }> = [];
    for (const cand of (pending as Array<{ email: string; name: string; role: 'student' | 'teacher' | 'editingteacher' }>)) {
      const { enrollmentMapping } = await this.call('upsertEnrollmentMapping', { classId, localEmail: cand.email, role: cand.role, moodleCourseId: course.moodleCourseId });
      try {
        const { mapping: userMapping } = await this.call('getByEmail', { email: cand.email });
        if (!userMapping || userMapping.syncStatus !== 'synced' || !userMapping.moodleUserId) {
          throw new Error('this user has no synced Moodle account yet — sync users first');
        }
        await this.moodle.call('enrol_manual_enrol_users', {
          enrolments: [{ roleid: this.moodle.roleId(cand.role), userid: Number(userMapping.moodleUserId), courseid: Number(course.moodleCourseId) }],
        });
        await this.call('markEnrollmentSynced', { id: enrollmentMapping.id, moodleUserId: userMapping.moodleUserId });
        this.log('enrollment', 'sync', 'success', { classId, email: cand.email });
        synced++;
      } catch (e) {
        const error = (e as Error).message;
        await this.call('markEnrollmentFailed', { id: enrollmentMapping.id, error });
        this.log('enrollment', 'sync', 'failed', { classId, email: cand.email }, error);
        failed.push({ email: cand.email, error });
      }
    }
    return { synced, failed, total: (pending as unknown[]).length };
  }

  // ---------------------------------------------------- Assignments -------

  @Get('courses/:classId/assignments')
  async assignments(@Param('classId') classId: string) {
    await this.assertCourseAccess(classId);
    const moodleCourseId = await this.moodleCourseIdOrThrow(classId);
    const data = await this.moodle.call<{ courses?: Array<{ assignments?: unknown[] }> }>('mod_assign_get_assignments', { courseids: [Number(moodleCourseId)] });
    return { assignments: data?.courses?.[0]?.assignments ?? [] };
  }

  // ---------------------------------------------------------- Grades ------

  /** Grades for one student in a class. Students/parents only ever see their own; staff must pass ?studentEmail=. */
  @Get('courses/:classId/grades')
  async grades(@Param('classId') classId: string, @Query('studentEmail') studentEmail?: string) {
    const scope = await this.scope.resolve();
    await this.assertCourseAccess(classId);
    const moodleCourseId = await this.moodleCourseIdOrThrow(classId);

    let email = studentEmail?.trim().toLowerCase();
    if (scope.scoped) {
      if (scope.kind !== 'student') throw new BadRequestException('only a student can view their own Moodle grades here');
      email = this.context.get().email ?? undefined;
    }
    if (!email) throw new BadRequestException('studentEmail is required');

    const { mapping } = await this.call('getByEmail', { email });
    if (!mapping?.moodleUserId) return { items: [] };
    const data = await this.moodle.call<{ usergrades?: Array<{ gradeitems?: unknown[] }> }>('gradereport_user_get_grade_items', {
      courseid: Number(moodleCourseId),
      userid: Number(mapping.moodleUserId),
    });
    return { items: data?.usergrades?.[0]?.gradeitems ?? [] };
  }

  /**
   * Pull every enrolled student's Moodle grade items for a class and write
   * new ones into the EduScola grades plugin (category 'cc', or 'exam' when
   * the item name suggests an exam) — idempotent via lms__grade_sync, so
   * re-running this only imports items not already synced.
   */
  @UseGuards(RolesGuard)
  @Roles('Admin', 'Manager')
  @Post('sync/grades/:classId')
  async syncGrades(@Param('classId') classId: string) {
    if (!this.moodle.configured) throw new BadRequestException('Moodle is not configured (set MOODLE_URL and MOODLE_WS_TOKEN)');
    const moodleCourseId = await this.moodleCourseIdOrThrow(classId);
    const { enrollmentMappings } = await this.call('listEnrollmentMappings', { classId, status: 'synced' });
    const students = (enrollmentMappings as Array<{ localEmail: string; role: string; moodleUserId: string | null }>).filter((e) => e.role === 'student' && e.moodleUserId);

    const { students: allStudents } = await this.crossCall('students', 'list', {}).then((r) => r.payload as { students?: Array<{ id: string; email?: string }> });
    const idByEmail = new Map((allStudents ?? []).map((s) => [String(s.email ?? '').toLowerCase(), String(s.id)] as const));

    let imported = 0;
    const failed: Array<{ email: string; error: string }> = [];
    for (const s of students) {
      try {
        const data = await this.moodle.call<{ usergrades?: Array<{ gradeitems?: Array<Record<string, unknown>> }> }>('gradereport_user_get_grade_items', {
          courseid: Number(moodleCourseId),
          userid: Number(s.moodleUserId),
        });
        const items = data?.usergrades?.[0]?.gradeitems ?? [];
        const studentId = idByEmail.get(s.localEmail);
        for (const item of items) {
          if (item.itemtype !== 'mod') continue; // skip the course-total / category aggregate rows
          const graderaw = item.graderaw;
          if (graderaw === null || graderaw === undefined) continue; // not graded yet
          const itemId = String(item.id);
          const existing = await this.call('getGradeSync', { classId, localEmail: s.localEmail, moodleGradeItemId: itemId });
          const grademax = Number(item.grademax) || 100;
          const value = Math.round((Number(graderaw) / grademax) * 20 * 100) / 100;
          const itemName = typeof item.itemname === 'string' ? item.itemname : 'Moodle';
          const category = /exam/i.test(itemName) ? 'exam' : 'cc';

          if (!existing?.gradeSync && studentId) {
            const created = await this.crossCall('grades', 'create', {
              studentId,
              classId,
              value,
              category,
              type: `Moodle: ${itemName}`.slice(0, 200),
              coefficient: 1,
            });
            const gradeId = created.ok ? (created.payload as { grade?: { id?: string } }).grade?.id ?? null : null;
            await this.call('recordGradeSync', { classId, localEmail: s.localEmail, moodleGradeItemId: itemId, itemName, value, gradeId });
            imported++;
          }
        }
      } catch (e) {
        const error = (e as Error).message;
        this.log('grade', 'sync', 'failed', { classId, email: s.localEmail }, error);
        failed.push({ email: s.localEmail, error });
      }
    }
    this.log('grade', 'sync', 'success', { classId, imported });
    return { imported, failed };
  }

  // --------------------------------------------------------- Launch -------

  /**
   * A plain deep link into the mapped Moodle course. NOT single sign-on — see
   * the class doc comment. Honestly labeled in the frontend as "Open in
   * Moodle", not "Launch"/"Sign in".
   */
  @Get('launch/:classId')
  async launch(@Param('classId') classId: string) {
    await this.assertCourseAccess(classId);
    const moodleCourseId = await this.moodleCourseIdOrThrow(classId);
    const base = (process.env.MOODLE_URL ?? '').replace(/\/$/, '');
    return { url: `${base}/course/view.php?id=${moodleCourseId}`, sso: false };
  }

  // ------------------------------------------------------ Administration --

  @UseGuards(RolesGuard)
  @Roles('Admin')
  @Get('test-connection')
  testConnection() {
    return this.moodle.testConnection();
  }

  @UseGuards(RolesGuard)
  @Roles('Admin')
  @Get('logs')
  logs(@Query('type') type?: string, @Query('status') status?: string, @Query('limit') limit?: string) {
    return this.call('listSyncLogs', {
      ...(type ? { type } : {}),
      ...(status ? { status } : {}),
      ...(limit ? { limit: Number(limit) } : {}),
    }); // { logs }
  }

  // ------------------------------------------------------------ helpers ---

  private async assertCourseAccess(classId: string): Promise<void> {
    const scope = await this.scope.resolve();
    if (scope.scoped && !scope.classIds.has(String(classId))) throw new NotFoundException('class not found');
  }

  private async moodleCourseIdOrThrow(classId: string): Promise<string> {
    const { courseMappings } = await this.call('listCourseMappings');
    const course = (courseMappings as Array<{ classId: string; moodleCourseId: string | null; syncStatus: string }>).find((c) => String(c.classId) === String(classId));
    if (!course || course.syncStatus !== 'synced' || !course.moodleCourseId) {
      throw new BadRequestException('this class has no synced Moodle course yet');
    }
    return course.moodleCourseId;
  }
}

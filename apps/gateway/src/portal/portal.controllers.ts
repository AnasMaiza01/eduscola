import {
  BadRequestException,
  Body,
  Controller,
  ForbiddenException,
  Get,
  InternalServerErrorException,
  NotFoundException,
  Param,
  Post,
  Query,
  Req,
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common';
import { EventBus, RequestContextService } from '@eduscola/bus';
import { AuthGuard } from '../auth/auth.guard';
import { FeatureGuard } from '../auth/feature.guard';
import { Feature } from '../auth/feature.decorator';

/**
 * Role portals (Teacher / Student / Parent). Each portal resolves WHO the caller
 * is by matching their JWT email to a teacher / student / parent record (over the
 * bus), then returns only that person's data — aggregated from the existing
 * plugins over the bus (no DB, no direct imports). Each portal is subscription
 * gated: @Feature('teacher-portal' | 'student-portal' | 'parent-portal').
 */
abstract class PortalBase {
  constructor(
    protected readonly bus: EventBus,
    protected readonly context: RequestContextService,
  ) {}

  /** Call a plugin over the bus, stamped with the request's tenant, unwrapping the payload. */
  protected async ask(plugin: string, operation: string, payload: Record<string, unknown>): Promise<any> {
    const ctx = this.context.get();
    const res = await this.bus.request({ targetPlugin: plugin, operation, version: 1, tenantId: ctx.tenantId, source: 'gateway', correlationId: ctx.correlationId, payload });
    if (!res.ok) {
      const msg = res.error?.message ?? `${plugin}.${operation} failed`;
      // Business rejections from the plugin surface as client errors, not 500s.
      if (msg.includes('not found')) throw new NotFoundException(msg);
      if (msg.includes('already') || msg.includes('required') || msg.includes('does not') || msg.includes('invalid')) throw new BadRequestException(msg);
      throw new InternalServerErrorException(msg);
    }
    return res.payload ?? {};
  }

  protected emailFrom(req: any): string {
    const email = req?.user?.email;
    if (!email) throw new UnauthorizedException('Missing identity');
    return String(email).toLowerCase();
  }

  protected async resolveTeacher(email: string): Promise<any | null> {
    const { teachers } = await this.ask('teachers', 'list', {});
    return (teachers as any[]).find((t) => String(t.email).toLowerCase() === email) ?? null;
  }
  protected async resolveStudent(email: string): Promise<any | null> {
    const { students } = await this.ask('students', 'list', {});
    return (students as any[]).find((s) => String(s.email).toLowerCase() === email) ?? null;
  }
  protected async resolveParent(email: string): Promise<any | null> {
    const { parent } = await this.ask('parents', 'getByEmail', { email });
    return parent ?? null;
  }

  /** The caller's OWN notifications (the plugin scopes rows by userEmail). */
  protected async notifyList(email: string, limit = 20): Promise<{ notifications: any[]; unread: number }> {
    const r = await this.ask('notifications', 'list', { userEmail: email, limit });
    const uc = await this.ask('notifications', 'unreadCount', { userEmail: email });
    return { notifications: (r.notifications as any[]) ?? [], unread: Number(uc.count ?? 0) };
  }
}

// ------------------------------------------------------------ teacher --------
@Controller('portal/teacher')
@UseGuards(AuthGuard, FeatureGuard)
@Feature('teacher-portal')
export class TeacherPortalController extends PortalBase {
  constructor(bus: EventBus, context: RequestContextService) {
    super(bus, context);
  }

  private async me(req: any): Promise<any> {
    const t = await this.resolveTeacher(this.emailFrom(req));
    if (!t) throw new NotFoundException('no teacher profile matches your account email');
    return t;
  }
  private async myClasses(teacherId: string): Promise<any[]> {
    const { classes } = await this.ask('classes', 'getByTeacher', { teacherId });
    return (classes as any[]) ?? [];
  }

  @Get('me')
  async whoami(@Req() req: any) {
    return { teacher: await this.me(req) };
  }

  @Feature('portal.teacher.classes')
  @Get('classes')
  async classes(@Req() req: any) {
    const t = await this.me(req);
    return { classes: await this.myClasses(t.id) };
  }

  @Feature('portal.teacher.students')
  @Get('students')
  async students(@Req() req: any) {
    const t = await this.me(req);
    const classes = await this.myClasses(t.id);
    const seen = new Map<string, any>();
    for (const c of classes) {
      const { students } = await this.ask('classes', 'getStudents', { id: c.id });
      for (const s of (students as any[]) ?? []) if (!seen.has(String(s.id))) seen.set(String(s.id), s);
    }
    return { students: [...seen.values()] };
  }

  @Feature('portal.teacher.schedule')
  @Get('schedule')
  async schedule(@Req() req: any) {
    const t = await this.me(req);
    return this.ask('scheduling', 'slotsByTeacher', { teacherId: t.id }); // { slots, days }
  }

  @Feature('portal.teacher.exams')
  @Get('exams')
  async exams(@Req() req: any) {
    const t = await this.me(req);
    const classes = await this.myClasses(t.id);
    const exams: any[] = [];
    for (const c of classes) exams.push(...(((await this.ask('exams', 'getByClass', { classId: c.id })).exams as any[]) ?? []));
    return { exams };
  }

  @Feature('portal.teacher.grades')
  @Get('grades')
  async grades(@Req() req: any) {
    const t = await this.me(req);
    const classes = await this.myClasses(t.id);
    const grades: any[] = [];
    for (const c of classes) grades.push(...(((await this.ask('grades', 'getByClass', { classId: c.id })).grades as any[]) ?? []));
    return { grades };
  }

  @Feature('portal.teacher.attendance')
  @Get('attendance/today')
  async attendanceToday(@Req() req: any) {
    const t = await this.me(req);
    return this.ask('attendance', 'getToday', { teacherId: t.id }); // { sessions }
  }

  @Feature('portal.teacher.honoraires')
  @Get('honoraires')
  async honoraires(@Req() req: any) {
    const t = await this.me(req);
    const { payments } = await this.ask('teacher-payments', 'list', { teacherId: t.id });
    const { summary } = await this.ask('teacher-payments', 'getSummary', { teacherId: t.id });
    return { payments, summary };
  }

  @Feature('portal.teacher.internships')
  @Get('internships')
  async internships(@Req() req: any) {
    const t = await this.me(req);
    return this.ask('internships', 'getByTeacher', { teacherId: t.id }); // { internships }
  }

  @Feature('portal.teacher.sessions')
  @Get('sessions')
  async sessions(@Req() req: any) {
    const t = await this.me(req);
    return this.ask('teacher-sessions', 'listSessions', { teacherId: t.id }); // { sessions }
  }

  /** A teacher may clock only their OWN sessions — ownership checked here. */
  private async assertOwnSession(req: any, sessionId: string): Promise<void> {
    const t = await this.me(req);
    const { session } = await this.ask('teacher-sessions', 'getSessionById', { id: sessionId });
    if (String((session as any).teacherId) !== String(t.id)) {
      throw new ForbiddenException('this session belongs to another teacher');
    }
  }

  @Feature('portal.teacher.sessions')
  @Post('sessions/:id/start')
  async startSession(@Req() req: any, @Param('id') id: string) {
    await this.assertOwnSession(req, id);
    return this.ask('teacher-sessions', 'startSession', { id });
  }

  @Feature('portal.teacher.sessions')
  @Post('sessions/:id/end')
  async endSession(@Req() req: any, @Param('id') id: string) {
    await this.assertOwnSession(req, id);
    return this.ask('teacher-sessions', 'endSession', { id });
  }

  /** Aggregated teacher dashboard — today, upcoming, honoraires, notifications. */
  @Get('dashboard')
  async dashboard(@Req() req: any) {
    const t = await this.me(req);
    const classes = await this.myClasses(t.id);
    const roster = new Set<string>();
    for (const c of classes) {
      const { students } = await this.ask('classes', 'getStudents', { id: c.id });
      for (const s of (students as any[]) ?? []) roster.add(String(s.id));
    }
    const today = await this.ask('attendance', 'getToday', { teacherId: t.id });
    const schedule = await this.ask('scheduling', 'slotsByTeacher', { teacherId: t.id });
    const { summary } = await this.ask('teacher-payments', 'getSummary', { teacherId: t.id });
    const { notifications, unread } = await this.notifyList(this.emailFrom(req), 5);
    return {
      teacher: t,
      classesCount: classes.length,
      studentsCount: roster.size,
      todaySessions: (today.sessions as any[]) ?? [],
      upcomingSlots: ((schedule.slots as any[]) ?? []).slice(0, 5),
      honoraires: summary ?? { totalUnpaid: 0, totalPaid: 0, pendingCount: 0 },
      notifications,
      unreadNotifications: unread,
    };
  }

  @Get('notifications')
  async notifications(@Req() req: any) {
    return this.notifyList(this.emailFrom(req));
  }

  @Get('notifications/unread-count')
  async notificationsUnread(@Req() req: any) {
    return this.ask('notifications', 'unreadCount', { userEmail: this.emailFrom(req) });
  }

  @Post('notifications/:id/read')
  async markNotificationRead(@Req() req: any, @Param('id') id: string) {
    return this.ask('notifications', 'markRead', { id, userEmail: this.emailFrom(req) });
  }

  @Post('notifications/read-all')
  async markAllNotificationsRead(@Req() req: any) {
    return this.ask('notifications', 'markAllRead', { userEmail: this.emailFrom(req) });
  }
}

// ------------------------------------------------------------ student --------
@Controller('portal/student')
@UseGuards(AuthGuard, FeatureGuard)
@Feature('student-portal')
export class StudentPortalController extends PortalBase {
  constructor(bus: EventBus, context: RequestContextService) {
    super(bus, context);
  }

  private async me(req: any): Promise<any> {
    const s = await this.resolveStudent(this.emailFrom(req));
    if (!s) throw new NotFoundException('no student profile matches your account email');
    return s;
  }
  private async myClasses(studentId: string): Promise<any[]> {
    const { classes } = await this.ask('classes', 'getByStudent', { studentId });
    return (classes as any[]) ?? [];
  }

  @Get('me')
  async whoami(@Req() req: any) {
    return { student: await this.me(req) };
  }

  @Feature('portal.student.classes')
  @Get('classes')
  async classes(@Req() req: any) {
    const s = await this.me(req);
    return { classes: await this.myClasses(s.id) };
  }

  @Feature('portal.student.schedule')
  @Get('schedule')
  async schedule(@Req() req: any) {
    const s = await this.me(req);
    const classes = await this.myClasses(s.id);
    const slots: any[] = [];
    let days: string[] = [];
    for (const c of classes) {
      const r = await this.ask('scheduling', 'slotsByClass', { classId: c.id });
      slots.push(...((r.slots as any[]) ?? []));
      if (Array.isArray(r.days)) days = r.days;
    }
    return { slots, days };
  }

  @Feature('portal.student.grades')
  @Get('grades')
  async grades(@Req() req: any, @Query('academicYearId') academicYearId?: string) {
    const s = await this.me(req);
    // Students only ever see PUBLISHED results (grades__publication gate).
    return this.ask('grades', 'getByStudent', { studentId: s.id, publishedOnly: true, ...(academicYearId ? { academicYearId } : {}) }); // { grades }
  }

  @Feature('portal.student.attendance')
  @Get('attendance')
  async attendance(@Req() req: any, @Query('academicYearId') academicYearId?: string) {
    const s = await this.me(req);
    return this.ask('attendance', 'getByStudent', { studentId: s.id, ...(academicYearId ? { academicYearId } : {}) }); // { sessions }
  }

  @Feature('portal.student.payments')
  @Get('payments')
  async payments(@Req() req: any, @Query('academicYearId') academicYearId?: string) {
    const s = await this.me(req);
    return this.ask('payments', 'getByStudent', { studentId: s.id, ...(academicYearId ? { academicYearId } : {}) }); // { payments }
  }

  @Feature('portal.student.exams')
  @Get('exams')
  async exams(@Req() req: any) {
    const s = await this.me(req);
    const classes = await this.myClasses(s.id);
    const exams: any[] = [];
    for (const c of classes) exams.push(...(((await this.ask('exams', 'getByClass', { classId: c.id })).exams as any[]) ?? []));
    return { exams };
  }

  @Feature('portal.student.competencies')
  @Get('competencies')
  async competencies(@Req() req: any) {
    const s = await this.me(req);
    return this.ask('iso-competency', 'getStudentCompetencies', { studentId: s.id }); // { competencies }
  }

  @Feature('portal.student.internships')
  @Get('internships')
  async internships(@Req() req: any) {
    const s = await this.me(req);
    return this.ask('internships', 'getByStudent', { studentId: s.id }); // { internships }
  }

  @Feature('portal.student.documents')
  @Get('documents')
  async documents(@Req() req: any) {
    const s = await this.me(req);
    return this.ask('documents', 'getByStudent', { studentId: s.id }); // { requests }
  }

  /** Request a document for MYSELF — the studentId is forced to the caller's own profile. */
  @Feature('portal.student.documents')
  @Post('documents')
  async requestDocument(@Req() req: any, @Body() body: { typeId?: string; notes?: string }) {
    const s = await this.me(req);
    return this.ask('documents', 'request', { studentId: s.id, typeId: body?.typeId, notes: body?.notes });
  }

  /** Aggregated student dashboard — upcoming events, attendance rate, fees, notifications. */
  @Get('dashboard')
  async dashboard(@Req() req: any) {
    const s = await this.me(req);
    const classes = await this.myClasses(s.id);
    const today = new Date().toISOString().slice(0, 10);
    const events: any[] = [];
    for (const c of classes) {
      const { exams } = await this.ask('exams', 'getByClass', { classId: c.id });
      for (const e of (exams as any[]) ?? []) {
        if (String(e.date) >= today) {
          events.push({ kind: 'exam', id: e.id, title: e.name, date: e.date, time: e.startTime ?? null, className: e.className ?? c.name });
        }
      }
    }
    events.sort((a, b) => String(a.date + (a.time ?? '')).localeCompare(String(b.date + (b.time ?? ''))));
    const { grades } = await this.ask('grades', 'getByStudent', { studentId: s.id, publishedOnly: true });
    const { sessions } = await this.ask('attendance', 'getByStudent', { studentId: s.id });
    let present = 0;
    let total = 0;
    for (const sess of (sessions as any[]) ?? []) {
      for (const rec of (sess.records as any[]) ?? []) {
        if (String(rec.studentId) === String(s.id)) {
          total++;
          if (rec.status === 'present') present++;
        }
      }
    }
    const { payments } = await this.ask('payments', 'getByStudent', { studentId: s.id });
    const { balance } = await this.ask('payments', 'getBalance', { studentId: s.id });
    const { notifications, unread } = await this.notifyList(this.emailFrom(req), 5);
    return {
      student: s,
      classesCount: classes.length,
      upcomingEvents: events.slice(0, 5),
      gradesCount: ((grades as any[]) ?? []).length,
      attendanceRate: total ? Math.round((present / total) * 100) : null,
      pendingPaymentsCount: ((payments as any[]) ?? []).filter((p) => p.status !== 'paid').length,
      balance: balance?.balance ?? null,
      notifications,
      unreadNotifications: unread,
    };
  }

  @Get('notifications')
  async notifications(@Req() req: any) {
    return this.notifyList(this.emailFrom(req));
  }

  @Get('notifications/unread-count')
  async notificationsUnread(@Req() req: any) {
    return this.ask('notifications', 'unreadCount', { userEmail: this.emailFrom(req) });
  }

  @Post('notifications/:id/read')
  async markNotificationRead(@Req() req: any, @Param('id') id: string) {
    return this.ask('notifications', 'markRead', { id, userEmail: this.emailFrom(req) });
  }

  @Post('notifications/read-all')
  async markAllNotificationsRead(@Req() req: any) {
    return this.ask('notifications', 'markAllRead', { userEmail: this.emailFrom(req) });
  }
}

// ------------------------------------------------------------- parent --------
@Controller('portal/parent')
@UseGuards(AuthGuard, FeatureGuard)
@Feature('parent-portal')
export class ParentPortalController extends PortalBase {
  constructor(bus: EventBus, context: RequestContextService) {
    super(bus, context);
  }

  private async me(req: any): Promise<any> {
    const p = await this.resolveParent(this.emailFrom(req));
    if (!p) throw new NotFoundException('no parent profile matches your account email');
    return p;
  }
  /** Ensure the given student is one of this parent's children (else 403). */
  private async assertChild(req: any, studentId: string): Promise<void> {
    const p = await this.me(req);
    const { children } = await this.ask('parents', 'getStudentsForParent', { parentId: p.id });
    if (!((children as any[]) ?? []).some((c) => String(c.id) === String(studentId))) {
      throw new ForbiddenException('this student is not linked to your account');
    }
  }

  @Get('me')
  async whoami(@Req() req: any) {
    return { parent: await this.me(req) };
  }

  @Get('children')
  async children(@Req() req: any) {
    const p = await this.me(req);
    return this.ask('parents', 'getStudentsForParent', { parentId: p.id }); // { children }
  }

  @Feature('portal.parent.grades')
  @Get('child/:studentId/grades')
  async childGrades(@Req() req: any, @Param('studentId') studentId: string, @Query('academicYearId') academicYearId?: string) {
    await this.assertChild(req, studentId);
    // Like the student portal, parents only ever see PUBLISHED results.
    return this.ask('grades', 'getByStudent', { studentId, publishedOnly: true, ...(academicYearId ? { academicYearId } : {}) }); // { grades }
  }

  @Feature('portal.parent.attendance')
  @Get('child/:studentId/attendance')
  async childAttendance(@Req() req: any, @Param('studentId') studentId: string, @Query('academicYearId') academicYearId?: string) {
    await this.assertChild(req, studentId);
    return this.ask('attendance', 'getByStudent', { studentId, ...(academicYearId ? { academicYearId } : {}) }); // { sessions }
  }

  @Feature('portal.parent.payments')
  @Get('child/:studentId/payments')
  async childPayments(@Req() req: any, @Param('studentId') studentId: string, @Query('academicYearId') academicYearId?: string) {
    await this.assertChild(req, studentId);
    return this.ask('payments', 'getByStudent', { studentId, ...(academicYearId ? { academicYearId } : {}) }); // { payments }
  }

  /** All document requests across this parent's children (for the e-signature inbox). */
  @Feature('portal.parent.documents')
  @Get('documents')
  async documents(@Req() req: any) {
    const p = await this.me(req);
    const { children } = await this.ask('parents', 'getStudentsForParent', { parentId: p.id });
    const requests: any[] = [];
    for (const c of ((children as any[]) ?? [])) {
      const r = await this.ask('documents', 'getByStudent', { studentId: c.id });
      requests.push(...(((r.requests as any[]) ?? []).map((x) => ({ ...x, childName: c.name }))));
    }
    return { requests };
  }

  /** E-sign a child's document. The child link is verified BEFORE signing. */
  @Feature('portal.parent.documents')
  @Post('documents/:id/sign')
  async signDocument(@Req() req: any, @Param('id') id: string) {
    const { request } = await this.ask('documents', 'getRequestById', { id });
    await this.assertChild(req, String((request as any).studentId));
    const p = await this.me(req);
    return this.ask('documents', 'sign', { id, signerEmail: this.emailFrom(req), signerName: (p as any).name ?? null });
  }

  /** Aggregated parent dashboard — one progress card per child + notifications. */
  @Get('dashboard')
  async dashboard(@Req() req: any) {
    const p = await this.me(req);
    const { children } = await this.ask('parents', 'getStudentsForParent', { parentId: p.id });
    const childrenSummary: any[] = [];
    for (const c of ((children as any[]) ?? [])) {
      let present = 0;
      let total = 0;
      const { sessions } = await this.ask('attendance', 'getByStudent', { studentId: c.id });
      for (const sess of (sessions as any[]) ?? []) {
        for (const rec of (sess.records as any[]) ?? []) {
          if (String(rec.studentId) === String(c.id)) {
            total++;
            if (rec.status === 'present') present++;
          }
        }
      }
      const { grades } = await this.ask('grades', 'getByStudent', { studentId: c.id, publishedOnly: true });
      const { payments } = await this.ask('payments', 'getByStudent', { studentId: c.id });
      const { balance } = await this.ask('payments', 'getBalance', { studentId: c.id });
      childrenSummary.push({
        id: c.id,
        name: c.name,
        gradesCount: ((grades as any[]) ?? []).length,
        attendanceRate: total ? Math.round((present / total) * 100) : null,
        pendingPaymentsCount: ((payments as any[]) ?? []).filter((x) => x.status !== 'paid').length,
        balance: balance?.balance ?? null,
      });
    }
    const { notifications, unread } = await this.notifyList(this.emailFrom(req), 5);
    return { parent: p, unreadNotifications: unread, notifications, children: childrenSummary };
  }

  @Get('notifications')
  async notifications(@Req() req: any) {
    return this.notifyList(this.emailFrom(req));
  }

  @Get('notifications/unread-count')
  async notificationsUnread(@Req() req: any) {
    return this.ask('notifications', 'unreadCount', { userEmail: this.emailFrom(req) });
  }

  @Post('notifications/:id/read')
  async markNotificationRead(@Req() req: any, @Param('id') id: string) {
    return this.ask('notifications', 'markRead', { id, userEmail: this.emailFrom(req) });
  }

  @Post('notifications/read-all')
  async markAllNotificationsRead(@Req() req: any) {
    return this.ask('notifications', 'markAllRead', { userEmail: this.emailFrom(req) });
  }
}

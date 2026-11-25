import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { EventBus, RequestContextService } from '@eduscola/bus';
import { COMPANY_SUPERVISOR_ROLE } from '@eduscola/contracts';

/**
 * Identity-scoped data access (row-level RBAC).
 *
 * On top of the feature-level view/write grants (see FeatureGuard), some roles
 * may only ever see/touch data tied to THEIR OWN identity — resolved by matching
 * the caller's JWT email to a teacher / student / parent record, exactly like the
 * portals do:
 *   - Teacher → the classes they teach (`classes__class.teacher_id`) and the
 *               students enrolled in those classes.
 *   - Student → themselves only.
 *   - Parent  → their linked children only.
 *   - Admin / Manager / any other role → UNSCOPED (whole tenant).
 *
 * The scope is FAIL-CLOSED: a scoped role whose email matches no teacher/student/
 * parent record sees nothing (empty id sets) rather than the whole tenant.
 *
 * Enforcement lives in the shared management controllers (students, classes,
 * grades, exams, attendance, transcripts): they `resolve()` once per request and
 * then `filter…()` list results / `assert…()` single-row access.
 */
/**
 * What KIND of identity the caller is. This matters for privacy: a teacher has
 * CLASS authority (they see every record in classes they teach), while a student
 * or parent has only STUDENT authority (their own / their child's records — never
 * a classmate's), even for a class they belong to.
 */
export type ScopeKind = 'unscoped' | 'teacher' | 'student' | 'parent' | 'company' | 'none';

export interface CallerScope {
  kind: ScopeKind;
  /** false = the caller sees everything (Admin / Manager / unscoped role). */
  scoped: boolean;
  /** Class ids the caller may access (only meaningful for a teacher scope). */
  classIds: Set<string>;
  /** Student ids the caller may access (only meaningful when `scoped`). */
  studentIds: Set<string>;
  /**
   * Course ids reachable through the caller's classes — a teacher teaches them,
   * a student/parent is enrolled in them. Unlike classes, a course is safe for
   * every scoped kind to see (it carries no other student's data).
   */
  courseIds: Set<string>;
  /** The caller's own teacher id, when the scope is a teacher (else null). */
  teacherId: string | null;
  /** The caller's own teacher `type` ('permanent'|'vacataire'|'contractuel'), when the scope is a teacher (else null). */
  teacherType: string | null;
  /** The caller's own student id, when the scope is a student (else null). */
  studentId: string | null;
  /** The caller's own parent id, when the scope is a parent (else null). */
  parentId: string | null;
  /** The caller's JWT email — the identity every resolution is keyed on. */
  email: string | null;
  /**
   * Company supervisor only: the internships naming the caller's e-mail as their
   * company supervisor. Deliberately NOT mirrored into `studentIds` — a company
   * supervisor has authority over a stage, never over the student's other records.
   */
  internshipIds: Set<string>;
  /**
   * Company supervisor only: the subset of `internshipIds` whose company (and this e-mail as one of
   * its contacts) the office has NOT verified yet (QA L12). The supervisor may read those files —
   * every access is logged — but never act on them.
   */
  companyReadOnlyIds?: Set<string>;
}

/** Roles whose access is narrowed to their own identity-linked data. */
const SCOPED_ROLES = new Set(['Teacher', 'Student', 'Parent', COMPANY_SUPERVISOR_ROLE]);

@Injectable()
export class ScopeService {
  constructor(
    private readonly bus: EventBus,
    private readonly context: RequestContextService,
  ) {}

  /** Call a plugin over the bus, stamped with the request tenant; returns its payload ({} on error). */
  private async ask(plugin: string, operation: string, payload: Record<string, unknown>): Promise<any> {
    return (await this.askRaw(plugin, operation, payload)).payload;
  }

  /** Same as `ask`, but tells a failed call apart from an empty answer. */
  private async askRaw(plugin: string, operation: string, payload: Record<string, unknown>): Promise<{ ok: boolean; payload: any }> {
    const ctx = this.context.get();
    const res = await this.bus.request({
      targetPlugin: plugin,
      operation,
      version: 1,
      tenantId: ctx.tenantId,
      source: 'gateway',
      correlationId: ctx.correlationId,
      payload,
    });
    return { ok: res.ok, payload: res.ok ? (res.payload ?? {}) : {} };
  }

  /**
   * The caller's own record by e-mail. Performance pass 2026-11-20: this used to
   * pull the plugin's WHOLE list (2 000 students at one school, every Student
   * request) and search it here; the plugin now answers with one indexed-size
   * query in the same order. If the plugin is older and lacks the operation, the
   * original list-and-search path runs, so the answer never changes.
   */
  private async findByEmail(plugin: 'students' | 'teachers', email: string): Promise<any | null> {
    const key = plugin === 'students' ? 'student' : 'teacher';
    const direct = await this.askRaw(plugin, 'findByEmail', { email });
    if (direct.ok) return direct.payload?.[key] ?? null;
    const all = (await this.ask(plugin, 'list', {}))?.[plugin] as any[] | undefined;
    return all?.find((x) => String(x.email).toLowerCase() === email) ?? null;
  }

  /** Run `fn` over items with at most `limit` in flight; independent bus reads only. */
  private static async eachLimited<T>(items: Iterable<T>, limit: number, fn: (item: T) => Promise<void>): Promise<void> {
    const list = [...items];
    let next = 0;
    await Promise.all(Array.from({ length: Math.min(limit, list.length) }, async () => {
      while (next < list.length) await fn(list[next++]);
    }));
  }

  private static base(kind: ScopeKind, scoped: boolean, email: string | null = null): CallerScope {
    return {
      kind, scoped, email,
      classIds: new Set(), studentIds: new Set(), courseIds: new Set(),
      teacherId: null, teacherType: null, studentId: null, parentId: null,
      internshipIds: new Set(),
      companyReadOnlyIds: new Set(),
    };
  }
  private static unscoped(): CallerScope {
    return ScopeService.base('unscoped', false);
  }
  private static empty(kind: ScopeKind, email: string | null = null): CallerScope {
    return ScopeService.base(kind, true, email);
  }
  /** Collect `id` + `course_id` off a set of class rows. */
  private static indexClasses(rows: any[] | undefined, classIds: Set<string>, courseIds: Set<string>): void {
    for (const c of rows ?? []) {
      classIds.add(String(c.id));
      if (c.course_id != null) courseIds.add(String(c.course_id));
      else if (c.courseId != null) courseIds.add(String(c.courseId));
    }
  }

  /**
   * Resolve the current caller's data scope from the ambient request context
   * (role + email stamped by ContextMiddleware). Admin/Manager/other → unscoped.
   */
  async resolve(): Promise<CallerScope> {
    const ctx = this.context.get();
    const role = ctx.role ?? null;
    if (!role || !SCOPED_ROLES.has(role)) return ScopeService.unscoped();

    const email = (ctx.email ?? '').toLowerCase();
    const kind: ScopeKind =
      role === 'Teacher' ? 'teacher' : role === 'Student' ? 'student' : role === COMPANY_SUPERVISOR_ROLE ? 'company' : 'parent';
    if (!email) return ScopeService.empty(kind, null);
    if (kind === 'company') return this.resolveCompany(email);

    if (role === 'Teacher') return this.resolveTeacher(email);
    if (role === 'Student') return this.resolveStudent(email);
    return this.resolveParent(email);
  }

  /** A company supervisor reaches the internships that name their e-mail — and nothing else in the platform. */
  private async resolveCompany(email: string): Promise<CallerScope> {
    const scope = ScopeService.empty('company', email);
    const { internships } = await this.ask('internships', 'pfe.company.scope', { email });
    for (const i of (internships as Array<{ id: string; verified?: boolean }> | undefined) ?? []) {
      scope.internshipIds.add(String(i.id));
      // Only an explicit `verified: true` lets the supervisor act: an answer without the flag fails closed.
      if (i.verified !== true) scope.companyReadOnlyIds!.add(String(i.id));
    }
    return scope;
  }

  private async resolveTeacher(email: string): Promise<CallerScope> {
    const t = await this.findByEmail('teachers', email);
    if (!t) return ScopeService.empty('teacher', email);
    const scope = ScopeService.base('teacher', true, email);
    scope.teacherId = String(t.id);
    // findByEmail returns the FULL record, so `type` (permanent/vacataire/
    // contractuel) is on it; the list fallback carries only the directory shape,
    // so that path still needs the single-row lookup.
    const teacher = 'type' in t ? t : (await this.ask('teachers', 'getById', { id: t.id })).teacher;
    scope.teacherType = (teacher as { type?: string | null } | null)?.type ?? null;
    // The three authority sources are independent reads: fetched together.
    const [{ classes }, { courses }, { assignments }] = await Promise.all([
      this.ask('classes', 'getByTeacher', { teacherId: t.id }),
      this.ask('courses', 'list', { teacherId: t.id }),
      this.ask('classes', 'listCourseTeachers', { teacherId: t.id }),
    ]);
    ScopeService.indexClasses(classes as any[], scope.classIds, scope.courseIds);
    // A course can be assigned to a teacher directly (Pédagogiques → Affectation,
    // PATCH /courses/:id {teacherId}) with no class/cohort link at all — that
    // assignment previously had zero effect on what the teacher could reach,
    // since only classIds/courseIds derived FROM a class ever populated
    // courseIds. courses.teacher_id is a second, independent course-authority
    // source; it only ever ADDS course ids, never removes class-derived ones.
    for (const c of (courses as any[] | undefined) ?? []) scope.courseIds.add(String(c.id));
    /*
     * A third source, and the one a programme-shaped class relies on: the
     * subjects this teacher was made responsible for FOR A GIVEN CLASS
     * (classes__class_course_teacher). A class takes many subjects, each with
     * its own teacher, and that assignment is what makes them the person who
     * uploads its course materials — but it says nothing about the course's
     * tenant-wide teacher list, so neither source above sees it. Without this
     * the assignment granted no authority at all: `assertCourse` refused the
     * very teacher the class named. Only ever ADDS ids.
     */
    for (const a of (assignments as any[] | undefined) ?? []) {
      if (a?.courseId != null) scope.courseIds.add(String(a.courseId));
      if (a?.classId != null) scope.classIds.add(String(a.classId));
    }
    // One roster per class, independent of each other: a few in flight at once
    // rather than strictly one after another (a set union, so order is irrelevant).
    await ScopeService.eachLimited(scope.classIds, 4, async (classId) => {
      const { students } = await this.ask('classes', 'getStudents', { id: classId });
      for (const s of (students as any[] | undefined) ?? []) scope.studentIds.add(String(s.id));
    });
    return scope;
  }

  private async resolveStudent(email: string): Promise<CallerScope> {
    const s = await this.findByEmail('students', email);
    if (!s) return ScopeService.empty('student', email);
    const scope = ScopeService.base('student', true, email);
    scope.studentId = String(s.id);
    scope.studentIds.add(String(s.id));
    const { classes } = await this.ask('classes', 'getByStudent', { studentId: s.id });
    ScopeService.indexClasses(classes as any[], scope.classIds, scope.courseIds);
    await this.addClassSubjects(scope);
    return scope;
  }

  /**
   * The subjects a student/parent FOLLOWS are the ones assigned to their class
   * (classes__class_course_teacher) — not only the class's legacy single
   * `course_id`, which is always empty on a cohort. Without this every
   * iteam_university student had ZERO readable courses: an empty "Mes cours"
   * (feedback #448) and no course files. Course-level only (a subject, its
   * files) — it grants nothing about classmates. Only ever ADDS ids;
   * best-effort (a failed lookup leaves the scope as it was, fail-closed).
   */
  private async addClassSubjects(scope: CallerScope): Promise<void> {
    await ScopeService.eachLimited(scope.classIds, 4, async (classId) => {
      const { assignments } = await this.ask('classes', 'listCourseTeachers', { classId });
      for (const a of (assignments as any[] | undefined) ?? []) {
        if (a?.courseId != null) scope.courseIds.add(String(a.courseId));
      }
    });
  }

  private async resolveParent(email: string): Promise<CallerScope> {
    const { parent } = await this.ask('parents', 'getByEmail', { email });
    if (!parent) return ScopeService.empty('parent', email);
    const scope = ScopeService.base('parent', true, email);
    scope.parentId = String((parent as any).id);
    const { children } = await this.ask('parents', 'getStudentsForParent', { parentId: (parent as any).id });
    for (const c of (children as any[] | undefined) ?? []) scope.studentIds.add(String(c.id));
    await ScopeService.eachLimited(scope.studentIds, 4, async (studentId) => {
      const { classes } = await this.ask('classes', 'getByStudent', { studentId });
      ScopeService.indexClasses(classes as any[], scope.classIds, scope.courseIds);
    });
    await this.addClassSubjects(scope);
    return scope;
  }

  // --- predicates -----------------------------------------------------------

  /** Class-level authority: only teachers (and unscoped roles) see whole classes. */
  private hasClassAuthority(scope: CallerScope): boolean {
    return !scope.scoped || scope.kind === 'teacher';
  }
  ownsClass(scope: CallerScope, id: unknown): boolean {
    if (!scope.scoped) return true;
    return this.hasClassAuthority(scope) && id != null && scope.classIds.has(String(id));
  }
  ownsStudent(scope: CallerScope, id: unknown): boolean {
    return !scope.scoped || (id != null && scope.studentIds.has(String(id)));
  }

  /** Courses reachable through the caller's classes (any scoped kind). */
  ownsCourse(scope: CallerScope, id: unknown): boolean {
    return !scope.scoped || (id != null && scope.courseIds.has(String(id)));
  }
  /**
   * Teacher DIRECTORY visibility: a teacher may see only their own record; a
   * student/parent may see none. (Their portals surface a class's teacher NAME
   * through the class row, which is not the same as browsing the directory.)
   */
  ownsTeacher(scope: CallerScope, id: unknown): boolean {
    if (!scope.scoped) return true;
    return scope.kind === 'teacher' && id != null && String(id) === String(scope.teacherId);
  }

  /**
   * A row the caller may not reach is reported as MISSING, not forbidden: 403
   * would confirm the record exists, which leaks the id space. Role- and
   * feature-level denials stay 403 (see FeatureGuard) — those say "you may not
   * do this", which is not a statement about any particular row.
   */
  private denyRow(what: string): never {
    throw new NotFoundException(`${what} not found`);
  }

  /** 404 unless the caller has class-level access to this class (teachers only). */
  assertClass(scope: CallerScope, id: unknown): void {
    if (!this.ownsClass(scope, id)) this.denyRow('class');
  }
  /** 404 unless the caller may access this student. */
  assertStudent(scope: CallerScope, id: unknown): void {
    if (!this.ownsStudent(scope, id)) this.denyRow('student');
  }
  /** 404 unless the caller may access this course. */
  assertCourse(scope: CallerScope, id: unknown): void {
    if (!this.ownsCourse(scope, id)) this.denyRow('course');
  }
  /** 404 unless the caller may access this teacher record. */
  assertTeacher(scope: CallerScope, id: unknown): void {
    if (!this.ownsTeacher(scope, id)) this.denyRow('teacher');
  }
  /**
   * 404 unless the caller may see a record that carries BOTH a class and a
   * student (e.g. a grade). A teacher qualifies via the class (whole roster); a
   * student/parent qualifies ONLY via the student (never a classmate's record).
   */
  assertClassOrStudent(scope: CallerScope, classId: unknown, studentId: unknown): void {
    if (!scope.scoped) return;
    if (this.ownsClass(scope, classId) || this.ownsStudent(scope, studentId)) return;
    this.denyRow('record');
  }
  /** Scoped roles may not create/modify tenant-wide records they don't own. */
  assertNotScoped(scope: CallerScope): void {
    if (scope.scoped) throw new ForbiddenException('Your role may only manage its own classes and students');
  }
  /**
   * Students and parents are READ-ONLY across the management modules: they may
   * never create/update/delete. (Their two self-service portal writes — a
   * document request and a parent e-signature — live on the portal controllers,
   * which don't call this.) A teacher passes and is then narrowed per-row.
   */
  assertMayWrite(scope: CallerScope): void {
    if (scope.kind === 'student' || scope.kind === 'parent' || scope.kind === 'company') {
      throw new ForbiddenException('Your role has read-only access');
    }
  }

  // --- list filters (no-op when unscoped) -----------------------------------

  /** Keep only rows whose `classField` is an owned class (teachers only; others → none). */
  filterByClass<T extends Record<string, any>>(scope: CallerScope, rows: T[], classField = 'classId'): T[] {
    if (!scope.scoped) return rows;
    return this.hasClassAuthority(scope) ? rows.filter((r) => this.ownsClass(scope, r[classField])) : [];
  }
  /** Keep only rows whose `studentField` is an owned student. */
  filterByStudent<T extends Record<string, any>>(scope: CallerScope, rows: T[], studentField = 'studentId'): T[] {
    return scope.scoped ? rows.filter((r) => this.ownsStudent(scope, r[studentField])) : rows;
  }
  /**
   * Keep records that carry both a class and a student (e.g. grades). Teachers
   * match by class OR student (their whole roster); students/parents match ONLY
   * by their own student, so they never see a classmate's row.
   */
  filterByClassOrStudent<T extends Record<string, any>>(
    scope: CallerScope,
    rows: T[],
    classField = 'classId',
    studentField = 'studentId',
  ): T[] {
    if (!scope.scoped) return rows;
    if (scope.kind === 'teacher') {
      return rows.filter((r) => this.ownsClass(scope, r[classField]) || this.ownsStudent(scope, r[studentField]));
    }
    return rows.filter((r) => this.ownsStudent(scope, r[studentField]));
  }
  /**
   * Class MEMBERSHIP rather than class authority: a student/parent belongs to the
   * class (so its timetable is theirs to see) without gaining authority over the
   * roster's data. Use this for schedule-shaped reads only — never for a roster,
   * a grade list, or anything else carrying another student's record.
   */
  isEnrolledClass(scope: CallerScope, id: unknown): boolean {
    return !scope.scoped || (id != null && scope.classIds.has(String(id)));
  }
  assertEnrolledClass(scope: CallerScope, id: unknown): void {
    if (!this.isEnrolledClass(scope, id)) this.denyRow('class');
  }
  /** Timetable slots for the caller's own classes (teacher, student and parent alike). */
  filterTimetable<T extends Record<string, any>>(scope: CallerScope, rows: T[]): T[] {
    if (!scope.scoped) return rows;
    return rows.filter((r) => this.isEnrolledClass(scope, r.classId ?? r.class_id));
  }

  /**
   * LIST filter by class MEMBERSHIP rather than class authority — the same
   * relaxation `filterTimetable` makes, for rows that describe a class itself
   * rather than the people in it.
   *
   * Safe ONLY for rows that carry no other student's record. A class row is its
   * name, course, teacher, room and capacity; an exam row is its name, date,
   * class and room. Neither says anything about a classmate, so a student seeing
   * their own class's exam schedule learns nothing about anyone else.
   *
   * NOT safe for — and deliberately not used by — attendance sessions (which
   * carry per-student present/absent records), grade lists, rosters, or exam
   * SEATING (which maps classmates to seats; that stays behind assertOwnsExam).
   * Single-row reads keep using `assertClass`, so `/classes/:id` and
   * `/exams/:id` remain authority-only and cannot be probed by id.
   *
   * Before this existed, `filterByClass` returned an EMPTY list for any
   * student/parent regardless of enrolment, because `ownsClass` requires
   * `hasClassAuthority` (teachers only) — so these modules could only be reached
   * through the portal endpoints.
   */
  filterByEnrolledClass<T extends Record<string, any>>(
    scope: CallerScope,
    rows: T[],
    classField = 'classId',
  ): T[] {
    if (!scope.scoped) return rows;
    // A teacher keeps authority semantics for free: classIds holds exactly the
    // classes they teach, so membership and authority coincide for them.
    return rows.filter((r) => this.isEnrolledClass(scope, r[classField]));
  }

  /**
   * An internship is visible to the SUPERVISING teacher (not every teacher of
   * that student's classes) and to the student / their parent.
   */
  ownsInternship(scope: CallerScope, row: any): boolean {
    if (!scope.scoped || !row) return !scope.scoped;
    if (scope.kind === 'teacher') {
      const sup = row.supervisorTeacherId ?? row.supervisor_teacher_id;
      return sup != null && String(sup) === String(scope.teacherId);
    }
    if (scope.kind === 'company') return row.id != null && scope.internshipIds.has(String(row.id));
    return this.ownsStudent(scope, row.studentId ?? row.student_id);
  }
  filterInternships<T extends Record<string, any>>(scope: CallerScope, rows: T[]): T[] {
    return scope.scoped ? rows.filter((r) => this.ownsInternship(scope, r)) : rows;
  }

  /**
   * Money is outside class authority: a teacher may see a student's grades but
   * never their fees. Only the student themselves / their parent may.
   */
  assertNoTeacherMoney(scope: CallerScope): void {
    if (scope.kind === 'teacher') this.denyRow('payment');
  }
  /** Payments visible to the caller — student's own / parent's children, teacher none. */
  filterPayments<T extends Record<string, any>>(scope: CallerScope, rows: T[]): T[] {
    if (!scope.scoped) return rows;
    if (scope.kind === 'teacher') return [];
    return rows.filter((r) => this.ownsStudent(scope, r.studentId ?? r.student_id));
  }
  /** Keep only courses the caller reaches through their classes. */
  filterByCourse<T extends Record<string, any>>(scope: CallerScope, rows: T[], courseField = 'id'): T[] {
    return scope.scoped ? rows.filter((r) => this.ownsCourse(scope, r[courseField])) : rows;
  }
  /** Teacher directory: a teacher sees only themselves; a student/parent sees none. */
  filterTeachers<T extends Record<string, any>>(scope: CallerScope, rows: T[], idField = 'id'): T[] {
    return scope.scoped ? rows.filter((r) => this.ownsTeacher(scope, r[idField])) : rows;
  }
  /**
   * Keep only rows the caller OWNS by identity — messages, feedback, error
   * reports: things keyed to a person rather than to a class or a student.
   * Matched case-insensitively on the caller's JWT email.
   */
  filterByOwnerEmail<T extends Record<string, any>>(scope: CallerScope, rows: T[], ...emailFields: string[]): T[] {
    if (!scope.scoped) return rows;
    const mine = (scope.email ?? '').toLowerCase();
    if (!mine) return [];
    const fields = emailFields.length > 0 ? emailFields : ['email'];
    return rows.filter((r) => fields.some((f) => String(r[f] ?? '').toLowerCase() === mine));
  }
}

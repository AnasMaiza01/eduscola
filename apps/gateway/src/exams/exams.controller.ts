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
import { ScopeService } from '../scope/scope.service';

/**
 * Exams routes: CRUD + by-class / by-date lookups. Forwards to the Exams plugin
 * over the bus, which resolves class/course/teacher names and enforces overlap.
 * Static sub-paths (class/:id, date/:date) come before the dynamic `:id`.
 *
 * Identity-scoped roles (Teacher/Student/Parent) only see exams for their own
 * classes, and a Teacher may only create/edit exams for a class they teach.
 */
@Controller('exams')
@UseGuards(AuthGuard, FeatureGuard)
@Feature('exams')
export class ExamsController {
  constructor(
    private readonly bus: EventBus,
    private readonly context: RequestContextService,
    private readonly scope: ScopeService,
  ) {}

  private call(operation: string, payload: Record<string, unknown>) {
    const ctx = this.context.get();
    return this.bus.request({
      targetPlugin: 'exams',
      operation,
      version: 1,
      tenantId: ctx.tenantId,
      source: 'gateway',
      correlationId: ctx.correlationId,
      payload,
    });
  }

  /** Map a plugin error to the right HTTP status. */
  private fail(msg: string): never {
    if (msg.includes('not found')) throw new NotFoundException(msg);
    if (msg.includes('overlaps')) throw new ConflictException(msg);
    throw new BadRequestException(msg);
  }

  @Get()
  async list(
    @Query('classId') classId?: string,
    @Query('courseId') courseId?: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('status') status?: string,
    @Query('semester') semester?: string,
    @Query('session') session?: string,
    @Query('academicYearId') academicYearId?: string,
  ) {
    // An explicit ?classId= must be a class the caller is IN — otherwise a
    // student could aim the filter at another class. assertEnrolledClass 404s
    // exactly like assertClass did, but admits enrolled students/parents.
    if (classId) this.scope.assertEnrolledClass(await this.scope.resolve(), classId);
    if (courseId) this.scope.assertCourse(await this.scope.resolve(), courseId);
    const res = await this.call('list', {
      ...(classId ? { classId } : {}),
      ...(courseId ? { courseId } : {}),
      ...(from ? { from } : {}),
      ...(to ? { to } : {}),
      ...(status ? { status } : {}),
      ...(semester ? { semester } : {}),
      ...(session ? { session } : {}),
      ...(academicYearId ? { academicYearId } : {}),
    });
    if (!res.ok) throw new InternalServerErrorException(res.error?.message ?? 'list failed');
    const scope = await this.scope.resolve();
    // Exam rows are name/date/class/room — no classmate data, so membership is
    // the right test. SEATING (which maps students to seats) keeps using
    // assertOwnsExam and stays teacher-only.
    const exams = this.scope.filterByEnrolledClass(scope, ((res.payload as any)?.exams ?? []) as any[]);
    return { exams }; // scoped roles see only their own classes' exams
  }

  @Get('class/:classId')
  async byClass(@Param('classId') classId: string, @Query('from') from?: string, @Query('to') to?: string, @Query('academicYearId') academicYearId?: string) {
    // A list of exams for a class the caller belongs to — same data the filtered
    // list above would return, so membership is consistent here too.
    this.scope.assertEnrolledClass(await this.scope.resolve(), classId);
    const res = await this.call('getByClass', {
      classId,
      ...(from ? { from } : {}),
      ...(to ? { to } : {}),
      ...(academicYearId ? { academicYearId } : {}),
    });
    if (!res.ok) throw new InternalServerErrorException(res.error?.message ?? 'getByClass failed');
    return res.payload; // { exams: [...] }
  }

  @Get('date/:date')
  async byDate(@Param('date') date: string) {
    const res = await this.call('getByDate', { date });
    if (!res.ok) throw new InternalServerErrorException(res.error?.message ?? 'getByDate failed');
    const scope = await this.scope.resolve();
    const exams = this.scope.filterByEnrolledClass(scope, ((res.payload as any)?.exams ?? []) as any[]);
    return { exams };
  }

  @Get(':id')
  async getById(@Param('id') id: string) {
    const res = await this.call('getById', { id });
    if (!res.ok) throw new InternalServerErrorException(res.error?.message ?? 'lookup failed');
    const exam = (res.payload as { exam?: { classId?: unknown } }).exam;
    if (!exam) throw new NotFoundException('exam not found');
    this.scope.assertClass(await this.scope.resolve(), exam.classId);
    return res.payload; // { exam }
  }

  @Post()
  async create(@Body() body: Record<string, unknown>) {
    this.scope.assertClass(await this.scope.resolve(), (body as { classId?: unknown }).classId);
    const res = await this.call('create', { ...body });
    if (!res.ok) return this.fail(res.error?.message ?? 'create failed');
    return res.payload; // { exam }
  }

  /**
   * Batch exam planning (Pédagogiques "Examens/DS" tab) — create one exam per
   * item in a single call, e.g. one per class/module for a semester. Loops the
   * SAME single-exam `create` op (so the existing overlap check runs per item,
   * unchanged) and reports success/failure per item, matching the Scolarité
   * batch re-enrollment shape — a caller can plan 20 exams and see exactly
   * which 2 collided instead of the whole batch failing at the first conflict.
   */
  @Post('plan')
  async plan(@Body() body: { items?: Array<Record<string, unknown>> }) {
    const items = Array.isArray(body?.items) ? body.items : [];
    if (!items.length) throw new BadRequestException('items must be a non-empty array');
    const scope = await this.scope.resolve();
    const results: Array<{ index: number; ok: boolean; error?: string; examId?: string }> = [];
    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      try {
        this.scope.assertClass(scope, (item as { classId?: unknown }).classId);
        const res = await this.call('create', item);
        if (!res.ok) throw new Error(res.error?.message ?? 'create failed');
        const exam = (res.payload as { exam?: { id?: unknown } }).exam;
        results.push({ index: i, ok: true, examId: exam?.id != null ? String(exam.id) : undefined });
      } catch (err) {
        results.push({ index: i, ok: false, error: (err as Error).message });
      }
    }
    const succeeded = results.filter((r) => r.ok).length;
    return { total: items.length, succeeded, failed: items.length - succeeded, results };
  }

  @Patch(':id')
  async update(@Param('id') id: string, @Body() body: Record<string, unknown>) {
    await this.assertOwnsExam(id);
    const res = await this.call('update', { ...body, id });
    if (!res.ok) return this.fail(res.error?.message ?? 'update failed');
    return res.payload; // { exam }
  }

  @Delete(':id')
  async remove(@Param('id') id: string) {
    await this.assertOwnsExam(id);
    const res = await this.call('delete', { id });
    if (!res.ok) return this.fail(res.error?.message ?? 'delete failed');
    return res.payload; // { id, deleted: true }
  }

  // --- seating plan (iteam parity) ------------------------------------------

  @Post(':id/seating/generate')
  async generateSeating(@Param('id') id: string, @Body() body: { seed?: number }) {
    await this.assertOwnsExam(id);
    const res = await this.call('generateSeating', { examId: id, ...(body?.seed !== undefined ? { seed: body.seed } : {}) });
    if (!res.ok) return this.fail(res.error?.message ?? 'seating generation failed');
    return res.payload; // { seating }
  }

  @Get(':id/seating')
  async getSeating(@Param('id') id: string) {
    await this.assertOwnsExam(id);
    const res = await this.call('getSeating', { examId: id });
    if (!res.ok) return this.fail(res.error?.message ?? 'seating lookup failed');
    return res.payload; // { seating }
  }

  // --- rooms / invigilators / absences (iteam parity) ----------------------

  /** Assign a room to one exam (link to a scheduling room and/or free-text). */
  @Post(':id/rooms')
  async assignRoom(@Param('id') id: string, @Body() body: { roomId?: string | null; room?: string | null }) {
    await this.assertOwnsExam(id);
    const res = await this.call('assignRooms', {
      assignments: [{ examId: id, ...(body?.roomId !== undefined ? { roomId: body.roomId } : {}), ...(body?.room !== undefined ? { room: body.room } : {}) }],
    });
    if (!res.ok) return this.fail(res.error?.message ?? 'room assignment failed');
    return res.payload; // { exams: [...] }
  }

  /** Replace an exam's invigilator teacher ids. */
  @Post(':id/invigilators')
  async assignInvigilators(@Param('id') id: string, @Body() body: { invigilators?: string[] }) {
    await this.assertOwnsExam(id);
    const res = await this.call('assignInvigilators', { examId: id, invigilators: body?.invigilators ?? [] });
    if (!res.ok) return this.fail(res.error?.message ?? 'invigilator assignment failed');
    return res.payload; // { exam }
  }

  /** Mark a student absent for the exam (upserts; reason optional). */
  @Post(':id/absences')
  async markAbsence(@Param('id') id: string, @Body() body: { studentId?: string; reason?: string | null }) {
    await this.assertOwnsExam(id);
    if (!body?.studentId) throw new BadRequestException('studentId is required');
    const res = await this.call('markAbsence', { examId: id, studentId: body.studentId, ...(body.reason !== undefined ? { reason: body.reason } : {}) });
    if (!res.ok) return this.fail(res.error?.message ?? 'absence marking failed');
    return res.payload; // { absence }
  }

  /** Remove a previously-marked absence (back to present). */
  @Delete(':id/absences/:studentId')
  async removeAbsence(@Param('id') id: string, @Param('studentId') studentId: string) {
    await this.assertOwnsExam(id);
    const res = await this.call('removeAbsence', { examId: id, studentId });
    if (!res.ok) return this.fail(res.error?.message ?? 'absence removal failed');
    return res.payload; // { removed: true }
  }

  /**
   * The exam's absence ledger. Carries per-student records (who was absent and
   * why), so this stays behind class authority — a student may not read it.
   */
  @Get(':id/absences')
  async getAbsences(@Param('id') id: string) {
    await this.assertOwnsExam(id);
    const res = await this.call('listAbsences', { examId: id });
    if (!res.ok) return this.fail(res.error?.message ?? 'absence lookup failed');
    return res.payload; // { absences }
  }

  /** For scoped roles: load the exam and 403 unless it belongs to their class. */
  private async assertOwnsExam(id: string): Promise<void> {
    const scope = await this.scope.resolve();
    if (!scope.scoped) return;
    const look = await this.call('getById', { id });
    const exam = (look.payload as { exam?: { classId?: unknown } })?.exam;
    if (!exam) throw new NotFoundException('exam not found');
    this.scope.assertClass(scope, exam.classId);
  }
}

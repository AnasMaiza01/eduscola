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
  Res,
  UseGuards,
} from '@nestjs/common';
import * as XLSX from 'xlsx';
import { EventBus, RequestContextService } from '@eduscola/bus';
import { ResponseEnvelope, TIMETABLE_DAYS } from '@eduscola/contracts';
import { AuthGuard } from '../auth/auth.guard';
import { FeatureGuard } from '../auth/feature.guard';
import { Feature } from '../auth/feature.decorator';
import { RolesGuard } from '../auth/roles.guard';
import { Roles } from '../auth/roles.decorator';
import { ScopeService } from '../scope/scope.service';
import { CoreClient } from '../core-client.service';
import { PdfService, logoDataUriFor } from '../documents/pdf.service';
import { GeneratedDocumentTemplateService } from '../documents/generated-document-template.service';

/**
 * Scheduling HTTP surface — thin controllers (Rooms, Calendar events,
 * Academic years, Timetable) that all forward to the single `scheduling` plugin
 * over the bus, stamped with the tenant from the request context. No business
 * logic here.
 */

/** Shared bus-call + error mapping for every scheduling route. */
abstract class SchedulingBase {
  constructor(
    protected readonly bus: EventBus,
    protected readonly context: RequestContextService,
  ) {}

  protected call(operation: string, payload: Record<string, unknown>, targetPlugin = 'scheduling'): Promise<ResponseEnvelope> {
    const ctx = this.context.get();
    return this.bus.request({
      targetPlugin,
      operation,
      version: 1,
      tenantId: ctx.tenantId,
      source: 'gateway',
      correlationId: ctx.correlationId,
      payload,
    });
  }

  protected fail(msg: string): never {
    if (msg.includes('not found')) throw new NotFoundException(msg);
    if (msg.includes('already exists') || msg.includes('conflict')) throw new ConflictException(msg);
    throw new BadRequestException(msg);
  }
}

// ------------------------------------------------------------------ rooms ----
/**
 * Rooms are shared tenant infrastructure: everyone authenticated may READ them
 * (a timetable is meaningless without room names), but only Admin/Manager may
 * create, edit or delete one. Enforced with @Roles+RolesGuard per write handler
 * rather than @Feature('timetabling'), because timetabling is an enterprise-only
 * key — gating the whole controller on it would take rooms away from every
 * starter/professional tenant, which is a different change than the one wanted.
 */
@Controller('rooms')
@UseGuards(AuthGuard)
export class RoomsController extends SchedulingBase {
  constructor(bus: EventBus, context: RequestContextService) {
    super(bus, context);
  }

  @Get()
  async list(@Query('search') search?: string, @Query('minCapacity') minCapacity?: string, @Query('limit') limit?: string, @Query('offset') offset?: string) {
    const res = await this.call('listRooms', {
      ...(search ? { search } : {}),
      ...(minCapacity ? { minCapacity: Number(minCapacity) } : {}),
      ...(limit ? { limit: Number(limit) } : {}),
      ...(offset ? { offset: Number(offset) } : {}),
    });
    if (!res.ok) throw new InternalServerErrorException(res.error?.message ?? 'list failed');
    return res.payload; // { rooms }
  }

  @Get(':id')
  async getById(@Param('id') id: string) {
    const res = await this.call('getRoom', { id });
    if (!res.ok) throw new InternalServerErrorException(res.error?.message ?? 'lookup failed');
    if (!(res.payload as { room?: unknown }).room) throw new NotFoundException('room not found');
    return res.payload; // { room }
  }

  /** Is the room free for a proposed weekly (or one-off) slot? Used by the
   *  timetable editor + generation previews. */
  @Get(':id/availability')
  async availability(
    @Param('id') id: string,
    @Query('dayOfWeek') dayOfWeek?: string,
    @Query('startTime') startTime?: string,
    @Query('endTime') endTime?: string,
    @Query('weekParity') weekParity?: string,
    @Query('specificDate') specificDate?: string,
    @Query('excludeSlotId') excludeSlotId?: string,
  ) {
    const res = await this.call('getRoomAvailability', {
      roomId: id,
      ...(dayOfWeek !== undefined ? { dayOfWeek: Number(dayOfWeek) } : {}),
      ...(startTime ? { startTime } : {}),
      ...(endTime ? { endTime } : {}),
      ...(weekParity ? { weekParity } : {}),
      ...(specificDate ? { specificDate } : {}),
      ...(excludeSlotId ? { excludeSlotId } : {}),
    });
    if (!res.ok) return this.fail(res.error?.message ?? 'availability check failed');
    return res.payload; // { roomId, available, conflicts }
  }

  @UseGuards(RolesGuard)
  @Roles('Admin', 'Manager')
  @Post()
  async create(@Body() body: Record<string, unknown>) {
    const res = await this.call('createRoom', { ...body });
    if (!res.ok) return this.fail(res.error?.message ?? 'create failed');
    return res.payload; // { room }
  }

  @UseGuards(RolesGuard)
  @Roles('Admin', 'Manager')
  @Patch(':id')
  async update(@Param('id') id: string, @Body() body: Record<string, unknown>) {
    const res = await this.call('updateRoom', { ...body, id });
    if (!res.ok) return this.fail(res.error?.message ?? 'update failed');
    return res.payload; // { room }
  }

  @UseGuards(RolesGuard)
  @Roles('Admin', 'Manager')
  @Delete(':id')
  async remove(@Param('id') id: string) {
    const res = await this.call('deleteRoom', { id });
    if (!res.ok) return this.fail(res.error?.message ?? 'delete failed');
    return res.payload; // { id, deleted: true }
  }
}

// -------------------------------------------------------- calendar events ----
@Controller('calendar/events')
@UseGuards(AuthGuard)
export class CalendarController extends SchedulingBase {
  constructor(bus: EventBus, context: RequestContextService) {
    super(bus, context);
  }

  @Get()
  async list(@Query('from') from?: string, @Query('to') to?: string, @Query('type') type?: string, @Query('limit') limit?: string, @Query('offset') offset?: string, @Query('academicYearId') academicYearId?: string) {
    const res = await this.call('listEvents', {
      ...(from ? { from } : {}),
      ...(to ? { to } : {}),
      ...(type ? { type } : {}),
      ...(limit ? { limit: Number(limit) } : {}),
      ...(offset ? { offset: Number(offset) } : {}),
      ...(academicYearId ? { academicYearId } : {}),
    });
    if (!res.ok) throw new InternalServerErrorException(res.error?.message ?? 'list failed');
    return res.payload; // { events }
  }

  @Get(':id')
  async getById(@Param('id') id: string) {
    const res = await this.call('getEvent', { id });
    if (!res.ok) throw new InternalServerErrorException(res.error?.message ?? 'lookup failed');
    if (!(res.payload as { event?: unknown }).event) throw new NotFoundException('event not found');
    return res.payload; // { event }
  }

  /**
   * The school calendar is shared infrastructure: everyone authenticated READS
   * it (holidays and events shape every timetable view), but only Admin/Manager
   * may write. Same shape as RoomsController — @Roles per write handler, not a
   * controller-wide @Feature, so the calendar stays readable on every tier.
   */
  @UseGuards(RolesGuard)
  @Roles('Admin', 'Manager')
  @Post()
  async create(@Body() body: Record<string, unknown>) {
    const res = await this.call('createEvent', { ...body });
    if (!res.ok) return this.fail(res.error?.message ?? 'create failed');
    return res.payload; // { event }
  }

  @UseGuards(RolesGuard)
  @Roles('Admin', 'Manager')
  @Patch(':id')
  async update(@Param('id') id: string, @Body() body: Record<string, unknown>) {
    const res = await this.call('updateEvent', { ...body, id });
    if (!res.ok) return this.fail(res.error?.message ?? 'update failed');
    return res.payload; // { event }
  }

  @UseGuards(RolesGuard)
  @Roles('Admin', 'Manager')
  @Delete(':id')
  async remove(@Param('id') id: string) {
    const res = await this.call('deleteEvent', { id });
    if (!res.ok) return this.fail(res.error?.message ?? 'delete failed');
    return res.payload; // { id, deleted: true }
  }
}

// -------------------------------------------------------------- timetable ----
interface ExportedSlot {
  dayOfWeek: number;
  startTime: string;
  endTime: string;
  className?: string | null;
  courseName?: string | null;
  teacherName?: string | null;
  roomName?: string | null;
  scheduleType?: string | null;
  specificDate?: string | null;
  weekParity?: string | null;
}

@Controller('timetable')
@UseGuards(AuthGuard, FeatureGuard)
@Feature('timetabling')
export class TimetableController extends SchedulingBase {
  constructor(
    bus: EventBus,
    context: RequestContextService,
    private readonly scope: ScopeService,
    private readonly core: CoreClient,
    private readonly pdf: PdfService,
    private readonly generatedTemplates: GeneratedDocumentTemplateService,
  ) {
    super(bus, context);
  }

  @Get()
  async list(
    @Query('classId') classId?: string,
    @Query('teacherId') teacherId?: string,
    @Query('roomId') roomId?: string,
    @Query('courseId') courseId?: string,
    @Query('dayOfWeek') dayOfWeek?: string,
    @Query('scheduleType') scheduleType?: string,
    @Query('term') term?: string,
    @Query('academicYearId') academicYearId?: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
  ) {
    const res = await this.call('listSlots', {
      ...(classId ? { classId } : {}),
      ...(teacherId ? { teacherId } : {}),
      ...(roomId ? { roomId } : {}),
      ...(courseId ? { courseId } : {}),
      ...(dayOfWeek !== undefined ? { dayOfWeek: Number(dayOfWeek) } : {}),
      ...(scheduleType ? { scheduleType } : {}),
      ...(term ? { term } : {}),
      ...(academicYearId ? { academicYearId } : {}),
      ...(from ? { from } : {}),
      ...(to ? { to } : {}),
    });
    if (!res.ok) throw new InternalServerErrorException(res.error?.message ?? 'list failed');
    const scope = await this.scope.resolve();
    // A teacher sees the slots of the classes they teach; a student/parent the
    // slots of the classes they (or their children) are enrolled in — both are
    // exactly `classIds`, so one filter serves every scoped kind.
    const payload = res.payload as { slots?: any[]; days?: unknown };
    return { ...payload, slots: this.scope.filterTimetable(scope, (payload?.slots ?? []) as any[]) };
  }

  /** Day sheet for one calendar date (parity-aware, holiday-aware). */
  @Get('daily')
  async daily(@Query('date') date?: string) {
    const res = await this.call('dailyPlanning', { date });
    if (!res.ok) return this.fail(res.error?.message ?? 'daily planning failed');
    return res.payload; // { date, dayOfWeek, isoWeek, weekParity, holiday, events, slots }
  }

  @Get('class/:classId')
  async byClass(@Param('classId') classId: string, @Query('term') term?: string) {
    this.scope.assertEnrolledClass(await this.scope.resolve(), classId);
    const res = await this.call('slotsByClass', { classId, ...(term ? { term } : {}) });
    if (!res.ok) return this.fail(res.error?.message ?? 'byClass failed');
    return res.payload; // { slots, days }
  }

  @Get('teacher/:teacherId')
  async byTeacher(@Param('teacherId') teacherId: string, @Query('term') term?: string) {
    this.scope.assertTeacher(await this.scope.resolve(), teacherId);
    const res = await this.call('slotsByTeacher', { teacherId, ...(term ? { term } : {}) });
    if (!res.ok) return this.fail(res.error?.message ?? 'byTeacher failed');
    return res.payload; // { slots, days }
  }

  @Get('room/:roomId')
  async byRoom(@Param('roomId') roomId: string, @Query('term') term?: string) {
    const res = await this.call('slotsByRoom', { roomId, ...(term ? { term } : {}) });
    if (!res.ok) return this.fail(res.error?.message ?? 'byRoom failed');
    return res.payload; // { slots, days }
  }

  @Post('check-conflicts')
  async checkConflicts(@Body() body: Record<string, unknown>) {
    const res = await this.call('checkConflicts', { ...body });
    if (!res.ok) return this.fail(res.error?.message ?? 'checkConflicts failed');
    return res.payload; // { hasConflict, conflicts }
  }

  /**
   * Automatic generation (Admin/Manager only — it writes slots). Reads each
   * class's course/teacher + weekly hours over the bus and places 2h sessions
   * where the teacher is free; TP courses prefer tp_lab rooms. Skipped classes
   * are reported, never force-overridden.
   */
  @UseGuards(RolesGuard)
  @Roles('Admin', 'Manager')
  @Post('generate')
  async generate(@Body() body: Record<string, unknown>) {
    const res = await this.call('generateTimetable', { ...body });
    if (!res.ok) return this.fail(res.error?.message ?? 'generation failed');
    return res.payload; // { created, classes, skipped, conflicts }
  }

  /**
   * Weekly timetable export (iCal or CSV) for a class / teacher / room.
   * Two-week window so both even and odd parities are represented; one-off
   * (specificDate) slots are included when their date falls inside the window.
   */
  @Get('export/:scope/:id')
  async export(
    @Param('scope') scope: string,
    @Param('id') id: string,
    @Res() res: any,
    @Query('format') format?: string,
    @Query('from') from?: string,
  ) {
    const fmt = format === 'csv' ? 'csv' : format === 'xlsx' ? 'xlsx' : 'ical';
    const scoped = await this.scope.resolve();
    let slots: ExportedSlot[];
    let days: string[] = [...TIMETABLE_DAYS];
    if (scope === 'class') {
      this.scope.assertEnrolledClass(scoped, id);
      const r = await this.call('slotsByClass', { classId: id });
      if (!r.ok) return this.fail(r.error?.message ?? 'export failed');
      slots = (r.payload as { slots: ExportedSlot[] }).slots;
    } else if (scope === 'teacher') {
      this.scope.assertTeacher(scoped, id);
      const r = await this.call('slotsByTeacher', { teacherId: id });
      if (!r.ok) return this.fail(r.error?.message ?? 'export failed');
      slots = (r.payload as { slots: ExportedSlot[] }).slots;
    } else if (scope === 'room') {
      const r = await this.call('slotsByRoom', { roomId: id });
      if (!r.ok) return this.fail(r.error?.message ?? 'export failed');
      slots = (r.payload as { slots: ExportedSlot[] }).slots;
    } else {
      throw new BadRequestException('scope must be one of: class, teacher, room');
    }
    if (fmt === 'xlsx') {
      const buffer = this.toXlsx(slots, days);
      res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
      res.setHeader('Content-Disposition', `attachment; filename="timetable-${scope}-${id}.xlsx"`);
      res.end(buffer);
      return;
    }
    const body = fmt === 'csv' ? this.toCsv(slots, days) : this.toIcal(slots, from);
    res.setHeader('Content-Type', fmt === 'csv' ? 'text/csv; charset=utf-8' : 'text/calendar; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="timetable-${scope}-${id}.${fmt}"`);
    res.end(body);
  }

  /** Printable weekly timetable as PDF (same scopes as the iCal/CSV export). */
  @Get('export/:scope/:id/pdf')
  async exportPdf(@Param('scope') scope: string, @Param('id') id: string, @Res() res: any) {
    const scoped = await this.scope.resolve();
    let slots: ExportedSlot[];
    let days: string[] = [...TIMETABLE_DAYS];
    if (scope === 'class') {
      this.scope.assertEnrolledClass(scoped, id);
      const r = await this.call('slotsByClass', { classId: id });
      if (!r.ok) return this.fail(r.error?.message ?? 'export failed');
      slots = (r.payload as { slots: ExportedSlot[] }).slots;
    } else if (scope === 'teacher') {
      this.scope.assertTeacher(scoped, id);
      const r = await this.call('slotsByTeacher', { teacherId: id });
      if (!r.ok) return this.fail(r.error?.message ?? 'export failed');
      slots = (r.payload as { slots: ExportedSlot[] }).slots;
    } else if (scope === 'room') {
      const r = await this.call('slotsByRoom', { roomId: id });
      if (!r.ok) return this.fail(r.error?.message ?? 'export failed');
      slots = (r.payload as { slots: ExportedSlot[] }).slots;
    } else {
      throw new BadRequestException('scope must be one of: class, teacher, room');
    }
    const ctx = this.context.get();
    const tenant = await this.core.getTenantBranding(ctx.tenantId).catch(() => null);
    const header = { schoolName: (tenant as any)?.name ?? ctx.tenantId, tenantId: ctx.tenantId, logoDataUri: logoDataUriFor(tenant as any) };
    const title = `EMPLOI DU TEMPS — ${scope.toUpperCase()} ${id}`;
    const generated = await this.generatedTemplates.render(
      'timetable',
      { title, scope, id, days, slots },
      header.logoDataUri,
    );
    const buffer = generated?.buffer ?? (await this.pdf.timetableGrid(header, title, days, slots));
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="timetable-${scope}-${id}.pdf"`);
    res.setHeader('X-Document-Source', generated ? 'template' : 'builtin');
    res.setHeader('Access-Control-Expose-Headers', 'X-Document-Source');
    res.end(buffer);
  }

  @Get(':id')
  async getById(@Param('id') id: string) {
    const res = await this.call('getSlot', { id });
    if (!res.ok) throw new InternalServerErrorException(res.error?.message ?? 'lookup failed');
    if (!(res.payload as { slot?: unknown }).slot) throw new NotFoundException('slot not found');
    return res.payload; // { slot }
  }

  /**
   * Building the timetable is Admin/Manager work. Reads stay open to every role
   * holding `timetabling` — a Student and a Teacher both need to SEE the grid,
   * and ScopeService already narrows it to their own classes (filterTimetable).
   *
   * @Feature('timetabling') alone was NOT enough: the FeatureGuard's write check
   * passes for any role whose `write` list happens to include `timetabling`, and
   * nothing else stood between a non-staff caller and createSlot/updateSlot/
   * deleteSlot. Same reasoning, and same @Roles+RolesGuard shape, as RoomsController.
   */
  @UseGuards(RolesGuard)
  @Roles('Admin', 'Manager')
  @Post()
  async create(@Body() body: Record<string, unknown>) {
    const res = await this.call('createSlot', { ...body });
    if (!res.ok) return this.fail(res.error?.message ?? 'create failed');
    return res.payload; // { slot }
  }

  @UseGuards(RolesGuard)
  @Roles('Admin', 'Manager')
  @Patch(':id')
  async update(@Param('id') id: string, @Body() body: Record<string, unknown>) {
    const res = await this.call('updateSlot', { ...body, id });
    if (!res.ok) return this.fail(res.error?.message ?? 'update failed');
    return res.payload; // { slot }
  }

  @UseGuards(RolesGuard)
  @Roles('Admin', 'Manager')
  @Delete(':id')
  async remove(@Param('id') id: string) {
    const res = await this.call('deleteSlot', { id });
    if (!res.ok) return this.fail(res.error?.message ?? 'delete failed');
    return res.payload; // { id, deleted: true }
  }

  // ----------------------------------------------------- export helpers -----
  /** ISO 8601 week parity ("semaine paire / impaire") of a YYYY-MM-DD date. */
  private static isoWeekParity(date: Date): 'even' | 'odd' {
    const target = new Date(date);
    target.setUTCDate(target.getUTCDate() + 3 - ((target.getUTCDay() + 6) % 7));
    const firstThursday = new Date(Date.UTC(target.getUTCFullYear(), 0, 4));
    firstThursday.setUTCDate(firstThursday.getUTCDate() + 3 - ((firstThursday.getUTCDay() + 6) % 7));
    const isoWeek = 1 + Math.round((target.getTime() - firstThursday.getTime()) / (7 * 24 * 3600 * 1000));
    return isoWeek % 2 === 0 ? 'even' : 'odd';
  }

  private static icalStamp(date: Date, time: string): string {
    const [h, m] = time.split(':').map(Number);
    const d = new Date(date);
    d.setUTCHours(h, m, 0, 0);
    return d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
  }

  private toIcal(slots: ExportedSlot[], from?: string): string {
    // Anchor at the most recent Monday, then emit each slot across the next two
    // weeks — a 'all' parity slot appears every week, 'even'/'odd' only in the
    // matching week, and a one-off slot only on its own date.
    const today = new Date();
    const anchor = from && !Number.isNaN(new Date(from).getTime()) ? new Date(from) : today;
    anchor.setUTCHours(0, 0, 0, 0);
    anchor.setUTCDate(anchor.getUTCDate() - ((anchor.getUTCDay() + 6) % 7));
    const anchorParity = TimetableController.isoWeekParity(anchor);

    const lines: string[] = [
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'PRODID:-//EduScola//Timetable//EN',
      'CALSCALE:GREGORIAN',
      'X-WR-CALNAME:EduScola Timetable',
    ];
    for (const s of slots) {
      if (s.specificDate) {
        // One-off session: emit its single date when it falls inside the window.
        const oneOff = new Date(`${s.specificDate}T00:00:00Z`);
        const windowEnd = new Date(anchor);
        windowEnd.setUTCDate(anchor.getUTCDate() + 14);
        if (oneOff >= anchor && oneOff < windowEnd) {
          lines.push('BEGIN:VEVENT');
          lines.push(`UID:eduscola-slot-oneoff-${s.specificDate}-${String(s.className ?? '').replace(/\s+/g, '-')}@eduscola`);
          lines.push(`DTSTART:${TimetableController.icalStamp(oneOff, s.startTime)}`);
          lines.push(`DTEND:${TimetableController.icalStamp(oneOff, s.endTime)}`);
          lines.push(`SUMMARY:${this.escapeIcal(`${s.courseName ?? ''}${s.className ? ` — ${s.className}` : ''}`)}`);
          lines.push(`LOCATION:${this.escapeIcal(s.roomName ?? '')}`);
          lines.push(`DESCRIPTION:${this.escapeIcal(s.teacherName ?? '')}`);
          lines.push('END:VEVENT');
        }
        continue;
      }
      for (let week = 0; week < 2; week++) {
        const weekParity: 'even' | 'odd' = (week + (anchorParity === 'even' ? 0 : 1)) % 2 === 0 ? 'even' : 'odd';
        if (s.weekParity && s.weekParity !== 'all' && s.weekParity !== weekParity) continue;
        const day = new Date(anchor);
        day.setUTCDate(anchor.getUTCDate() + s.dayOfWeek + week * 7);
        lines.push('BEGIN:VEVENT');
        lines.push(`UID:eduscola-slot-${s.dayOfWeek}-${week}-${String(s.className ?? '').replace(/\s+/g, '-')}@eduscola`);
        lines.push(`DTSTART:${TimetableController.icalStamp(day, s.startTime)}`);
        lines.push(`DTEND:${TimetableController.icalStamp(day, s.endTime)}`);
        lines.push(`SUMMARY:${this.escapeIcal(`${s.courseName ?? ''}${s.className ? ` — ${s.className}` : ''}`)}`);
        lines.push(`LOCATION:${this.escapeIcal(s.roomName ?? '')}`);
        lines.push(`DESCRIPTION:${this.escapeIcal(s.teacherName ?? '')}`);
        lines.push(`STATUS:CONFIRMED`);
        lines.push('END:VEVENT');
      }
    }
    lines.push('END:VCALENDAR');
    return lines.join('\r\n');
  }

  private escapeIcal(value: string): string {
    return value.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
  }

  private toCsv(slots: ExportedSlot[], days: string[]): string {
    const esc = (v: string | null | undefined): string => {
      const s = v == null ? '' : String(v);
      return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };
    const header = 'Day,Start,End,Class,Course,Teacher,Room,Type';
    const rows = slots.map((s) =>
      [
        days[s.dayOfWeek] ?? String(s.dayOfWeek),
        s.startTime,
        s.endTime,
        esc(s.className),
        esc(s.courseName),
        esc(s.teacherName),
        esc(s.roomName),
        s.scheduleType ?? 'regular',
      ].join(','),
    );
    return [header, ...rows].join('\n');
  }

  /** Same columns/order as {@link toCsv}, as a real .xlsx workbook (one "Timetable" sheet). */
  private toXlsx(slots: ExportedSlot[], days: string[]): Buffer {
    const header = ['Day', 'Start', 'End', 'Class', 'Course', 'Teacher', 'Room', 'Type'];
    const rows = slots.map((s) => [
      days[s.dayOfWeek] ?? String(s.dayOfWeek),
      s.startTime,
      s.endTime,
      s.className ?? '',
      s.courseName ?? '',
      s.teacherName ?? '',
      s.roomName ?? '',
      s.scheduleType ?? 'regular',
    ]);
    const sheet = XLSX.utils.aoa_to_sheet([header, ...rows]);
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, sheet, 'Timetable');
    return XLSX.write(workbook, { type: 'buffer', bookType: 'xlsx' }) as Buffer;
  }
}

// ---------------------------------------------------------- academic year ----
/**
 * Academic years are tenant-wide configuration that scopes every module (the
 * global AcademicYearSelector in the shell). READ is open to any authenticated
 * member because the selector renders for every role; a student lists only the
 * years they are enrolled in. Only Admin/Manager may create, edit or delete a year.
 */
@Controller('academic-years')
@UseGuards(AuthGuard)
export class AcademicYearsController extends SchedulingBase {
  constructor(bus: EventBus, context: RequestContextService) {
    super(bus, context);
  }

  @Get()
  async list() {
    const res = await this.call('listYears', {});
    if (!res.ok) throw new InternalServerErrorException(res.error?.message ?? 'list failed');
    const { role, email } = this.context.get();
    if (role !== 'Student') return res.payload; // { years }
    // Feedback #770. No record found, or the students module did not answer: the active year only.
    const mine = await this.call('yearsByEmail', { email }, 'students');
    const enrolled = new Set(mine.ok ? ((mine.payload as { yearIds?: string[] }).yearIds ?? []) : []);
    const years = ((res.payload as { years?: Array<{ id: unknown; isActive?: boolean }> }).years ?? []);
    const own = years.filter((y) => enrolled.has(String(y.id)));
    return { years: own.length ? own : years.filter((y) => y.isActive) };
  }

  @Get('active')
  async active() {
    const res = await this.call('getActiveYear', {});
    if (!res.ok) throw new InternalServerErrorException(res.error?.message ?? 'getActive failed');
    return res.payload; // { year } (may be null)
  }

  @Get(':id')
  async getById(@Param('id') id: string) {
    const res = await this.call('getYear', { id });
    if (!res.ok) throw new InternalServerErrorException(res.error?.message ?? 'lookup failed');
    if (!(res.payload as { year?: unknown }).year) throw new NotFoundException('academic year not found');
    return res.payload; // { year }
  }

  @UseGuards(RolesGuard)
  @Roles('Admin', 'Manager')
  @Post()
  async create(@Body() body: Record<string, unknown>) {
    const res = await this.call('createYear', { ...body });
    if (!res.ok) return this.fail(res.error?.message ?? 'create failed');
    return res.payload; // { year }
  }

  @UseGuards(RolesGuard)
  @Roles('Admin', 'Manager')
  @Patch(':id')
  async update(@Param('id') id: string, @Body() body: Record<string, unknown>) {
    const res = await this.call('updateYear', { ...body, id });
    if (!res.ok) return this.fail(res.error?.message ?? 'update failed');
    return res.payload; // { year }
  }

  @UseGuards(RolesGuard)
  @Roles('Admin', 'Manager')
  @Delete(':id')
  async remove(@Param('id') id: string) {
    const res = await this.call('deleteYear', { id });
    if (!res.ok) return this.fail(res.error?.message ?? 'delete failed');
    return res.payload; // { id, deleted: true }
  }
}

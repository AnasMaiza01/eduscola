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
  Put,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { EventBus, RequestContextService } from '@eduscola/bus';
import { ResponseEnvelope, SeanceConflict, SeanceResponse, WeekPlanningResponse } from '@eduscola/contracts';
import { AuthGuard } from '../auth/auth.guard';
import { FeatureGuard } from '../auth/feature.guard';
import { Feature } from '../auth/feature.decorator';
import { RolesGuard } from '../auth/roles.guard';
import { Roles } from '../auth/roles.decorator';
import { ScopeService, CallerScope } from '../scope/scope.service';

/**
 * Planning HTTP surface — séances (weekly class sessions). A thin forwarder to
 * the `planning` plugin over the bus; no business logic here.
 *
 * Gated on the EXISTING `timetabling` feature key rather than a new one: this is
 * the same "who may see and build the schedule" question the timetable already
 * answers, every role that holds it keeps working with no permissions
 * migration, and minting a new key would be a pricing decision rather than a
 * wiring one.
 */
@Controller('planning')
@UseGuards(AuthGuard, FeatureGuard)
@Feature('timetabling')
export class PlanningController {
  constructor(
    private readonly bus: EventBus,
    private readonly context: RequestContextService,
    private readonly scope: ScopeService,
  ) {}

  private call(operation: string, payload: Record<string, unknown>): Promise<ResponseEnvelope> {
    const ctx = this.context.get();
    return this.bus.request({
      targetPlugin: 'planning',
      operation,
      version: 1,
      tenantId: ctx.tenantId,
      source: 'gateway',
      correlationId: ctx.correlationId,
      payload,
    });
  }

  private fail(msg: string): never {
    if (/not found|introuvable/i.test(msg)) throw new NotFoundException(msg);
    throw new BadRequestException(msg);
  }

  /**
   * A write the plugin refused because it would clash. 409 carries the clashing
   * séances themselves, because the modal has to SHOW them — "il y a un conflit"
   * with no way to see what conflicts is not actionable.
   */
  private conflict(conflicts: SeanceConflict[]): never {
    throw new ConflictException({
      message: 'Cette séance est en conflit avec une séance existante.',
      conflicts,
    });
  }

  /**
   * Rows a scoped caller may see.
   *
   * `ScopeService.filterTimetable` holds the vetted rule (a teacher sees the
   * classes they teach; a student/parent the classes they or their children are
   * enrolled in) but reads `classId`/`class_id`, and a séance's column is
   * `classeId` — passing it straight through would match nothing and fail
   * CLOSED, i.e. silently show a scoped user an empty timetable. So the rows are
   * projected onto the shape it expects and matched back by id.
   *
   * A TEACHER sees only the séances THEY teach (feedback #446, product-owner
   * decision) — not every séance of the classes they teach in: their timetable
   * is their own teaching load, and colleagues' sessions in a shared class were
   * noise. Fail-closed like the rest of the scope: a teacher with no resolved
   * record sees nothing. Students/parents keep class MEMBERSHIP (their class's
   * whole week).
   */
  private visible(scope: CallerScope, seances: SeanceResponse[]): SeanceResponse[] {
    if (!scope.scoped) return seances;
    if (scope.kind === 'teacher') {
      return scope.teacherId == null ? [] : seances.filter((s) => String(s.professeurId) === String(scope.teacherId));
    }
    const byClass = new Set(
      this.scope
        .filterTimetable(scope, seances.map((s) => ({ id: s.id, classId: s.classeId })))
        .map((r) => r.id),
    );
    return seances.filter((s) => byClass.has(s.id));
  }

  // ------------------------------------------------------------------ reads --

  @Get('seances')
  async list(
    @Query('academicYearId') academicYearId?: string,
    @Query('classeId') classeId?: string,
    @Query('professeurId') professeurId?: string,
    @Query('matiereId') matiereId?: string,
    @Query('salleId') salleId?: string,
    @Query('dayOfWeek') dayOfWeek?: string,
  ) {
    const res = await this.call('listSeances', {
      ...(academicYearId ? { academicYearId } : {}),
      ...(classeId ? { classeId } : {}),
      ...(professeurId ? { professeurId } : {}),
      ...(matiereId ? { matiereId } : {}),
      ...(salleId ? { salleId } : {}),
      ...(dayOfWeek !== undefined && dayOfWeek !== '' ? { dayOfWeek: Number(dayOfWeek) } : {}),
    });
    if (!res.ok) throw new InternalServerErrorException(res.error?.message ?? 'list failed');
    const scope = await this.scope.resolve();
    const { seances } = res.payload as { seances: SeanceResponse[] };
    return { seances: this.visible(scope, seances) };
  }

  /** The weekly grid feed: séance templates expanded onto one week's dates. */
  @Get('week')
  async week(
    @Query('weekStart') weekStart: string,
    @Query('academicYearId') academicYearId?: string,
    @Query('classeId') classeId?: string,
    @Query('professeurId') professeurId?: string,
    @Query('matiereId') matiereId?: string,
    @Query('salleId') salleId?: string,
    @Query('includeWeekend') includeWeekend?: string,
  ) {
    const res = await this.call('weekPlanning', {
      weekStart,
      ...(academicYearId ? { academicYearId } : {}),
      ...(classeId ? { classeId } : {}),
      ...(professeurId ? { professeurId } : {}),
      ...(matiereId ? { matiereId } : {}),
      ...(salleId ? { salleId } : {}),
      ...(includeWeekend === 'true' ? { includeWeekend: true } : {}),
    });
    if (!res.ok) return this.fail(res.error?.message ?? 'week failed');
    const scope = await this.scope.resolve();
    const week = res.payload as unknown as WeekPlanningResponse;
    if (!scope.scoped) return week;
    // Filter per day: an occurrence is only as visible as its séance.
    return {
      ...week,
      days: week.days.map((d) => {
        const allowed = new Set(this.visible(scope, d.occurrences.map((o) => o.seance)).map((s) => s.id));
        return { ...d, occurrences: d.occurrences.filter((o) => allowed.has(o.seance.id)) };
      }),
    };
  }

  @Get('seances/:id')
  async get(@Param('id') id: string) {
    const res = await this.call('getSeance', { id });
    if (!res.ok) return this.fail(res.error?.message ?? 'get failed');
    const { seance } = res.payload as { seance: SeanceResponse | null };
    if (!seance) throw new NotFoundException('séance not found');
    const scope = await this.scope.resolve();
    // A row the caller may not reach is reported MISSING, not forbidden — 403
    // would confirm it exists. Same rule as ScopeService.denyRow.
    if (!this.visible(scope, [seance]).length) throw new NotFoundException('séance not found');
    return { seance };
  }

  /** Conflict preview — what the modal calls before offering to save. */
  @Post('conflicts')
  async conflictsPreview(@Body() body: Record<string, unknown>) {
    const res = await this.call('checkConflicts', { ...body });
    if (!res.ok) return this.fail(res.error?.message ?? 'conflict check failed');
    return res.payload; // { hasConflict, conflicts }
  }

  // ----------------------------------------------------------------- writes --
  // Building the schedule is Admin/Manager work, enforced server-side. Reads stay
  // open to every role holding `timetabling` — a Teacher and a Student both need
  // to SEE their sessions, and `visible()` above narrows them to their own.

  @UseGuards(RolesGuard)
  @Roles('Admin', 'Manager')
  @Post('seances')
  async create(@Body() body: Record<string, unknown>) {
    const res = await this.call('createSeance', { ...body });
    if (!res.ok) return this.fail(res.error?.message ?? 'create failed');
    const out = res.payload as { seance: SeanceResponse | null; conflicts: SeanceConflict[] };
    if (!out.seance) return this.conflict(out.conflicts ?? []);
    return out;
  }

  @UseGuards(RolesGuard)
  @Roles('Admin', 'Manager')
  @Patch('seances/:id')
  async update(@Param('id') id: string, @Body() body: Record<string, unknown>) {
    const res = await this.call('updateSeance', { ...body, id });
    if (!res.ok) return this.fail(res.error?.message ?? 'update failed');
    const out = res.payload as { seance: SeanceResponse | null; conflicts: SeanceConflict[] };
    if (!out.seance) return this.conflict(out.conflicts ?? []);
    return out;
  }

  @UseGuards(RolesGuard)
  @Roles('Admin', 'Manager')
  @Post('seances/:id/duplicate')
  async duplicate(@Param('id') id: string, @Body() body: Record<string, unknown>) {
    const res = await this.call('duplicateSeance', { ...body, id });
    if (!res.ok) return this.fail(res.error?.message ?? 'duplicate failed');
    const out = res.payload as { seance: SeanceResponse | null; conflicts: SeanceConflict[] };
    if (!out.seance) return this.conflict(out.conflicts ?? []);
    return out;
  }

  @UseGuards(RolesGuard)
  @Roles('Admin', 'Manager')
  @Delete('seances/:id')
  async remove(@Param('id') id: string) {
    const res = await this.call('deleteSeance', { id });
    if (!res.ok) return this.fail(res.error?.message ?? 'delete failed');
    return res.payload; // { id, deleted: true }
  }

  /** Cancel ONE date of a recurring séance, leaving the weekly template alone. */
  @UseGuards(RolesGuard)
  @Roles('Admin', 'Manager')
  @Post('seances/:id/cancel')
  async cancelOccurrence(@Param('id') id: string, @Body() body: Record<string, unknown>) {
    const res = await this.call('cancelOccurrence', { ...body, seanceId: id });
    if (!res.ok) return this.fail(res.error?.message ?? 'cancel failed');
    return res.payload;
  }

  @UseGuards(RolesGuard)
  @Roles('Admin', 'Manager')
  @Post('seances/:id/restore')
  async restoreOccurrence(@Param('id') id: string, @Body() body: Record<string, unknown>) {
    const res = await this.call('restoreOccurrence', { ...body, seanceId: id });
    if (!res.ok) return this.fail(res.error?.message ?? 'restore failed');
    return res.payload;
  }

  // ------------------------------------------------------------- time slots --

  /** The school's named time slots (or the built-in defaults until it defines its own). */
  @Get('slots')
  async slots() {
    const res = await this.call('listSlots', {});
    if (!res.ok) throw new InternalServerErrorException(res.error?.message ?? 'slots lookup failed');
    return res.payload; // { slots, isDefault }
  }

  @UseGuards(RolesGuard)
  @Roles('Admin', 'Manager')
  @Put('slots')
  async setSlots(@Body() body: Record<string, unknown>) {
    const res = await this.call('setSlots', { ...body });
    if (!res.ok) return this.fail(res.error?.message ?? 'save failed');
    return res.payload;
  }
}

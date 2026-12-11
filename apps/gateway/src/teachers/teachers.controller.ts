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
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import { EventBus, RequestContextService } from '@eduscola/bus';
import { AuthGuard } from '../auth/auth.guard';
import { FeatureGuard } from '../auth/feature.guard';
import { Feature } from '../auth/feature.decorator';
import { RolesGuard } from '../auth/roles.guard';
import { Roles } from '../auth/roles.decorator';
import { ScopeService } from '../scope/scope.service';
import { tenantNameOrder } from '../branding/name-order';
import { CoreClient } from '../core-client.service';
import { downloadHeaders, validateUpload } from '../internships/upload-safety';
import { assertUploadAllowed, scanUpload } from '../internships/upload-guard';

const TEACHER_FILE_FORMATS = ['pdf', 'png', 'jpg', 'docx'] as const;
const TEACHER_FILE_MAX_MB = 10;

/**
 * Teachers routes. Like StudentsController, this contains NO business logic — it
 * only forwards HTTP calls to the Teachers plugin over the bus (request/reply),
 * stamped with the tenant from the request context. The plugin does the work and
 * owns the data; the gateway never touches a database.
 */
@Controller('teachers')
@UseGuards(AuthGuard, FeatureGuard)
@Feature('teachers')
export class TeachersController {
  constructor(
    private readonly bus: EventBus,
    private readonly context: RequestContextService,
    private readonly scope: ScopeService,
    private readonly core: CoreClient,
  ) {}

  private call(operation: string, payload: Record<string, unknown>) {
    const ctx = this.context.get(); // tenant resolved by the middleware
    return this.bus.request({
      targetPlugin: 'teachers',
      operation,
      version: 1,
      tenantId: ctx.tenantId,
      source: 'gateway',
      correlationId: ctx.correlationId,
      payload,
    });
  }

  @Get()
  async list(@Query() query: { name?: string; type?: string; specialization?: string; isActive?: string; academicYearId?: string }) {
    // Only forward keys that are actually set (and `isActive` only when it parses
    // as a boolean) — the plugin filters on what it receives, nothing else.
    const payload: Record<string, unknown> = {};
    if (query.name?.trim()) payload.name = query.name.trim();
    if (query.type) payload.type = query.type;
    if (query.specialization?.trim()) payload.specialization = query.specialization.trim();
    if (query.isActive === 'true' || query.isActive === 'false') payload.isActive = query.isActive === 'true';
    if (query.academicYearId?.trim()) payload.academicYearId = query.academicYearId.trim();
    payload.nameOrder = await tenantNameOrder(this.core, this.context.get().tenantId);
    const res = await this.call('list', payload);
    // An out-of-enum `type` (or any other bad filter) is a client input
    // error, not a server fault — was 500, which also used to be moot
    // because the plugin silently dropped every filter on a parse failure
    // instead of refusing (fixed in the plugin too).
    if (!res.ok) throw new BadRequestException(res.error?.message ?? 'invalid filter');
    const scope = await this.scope.resolve();
    // A teacher sees only their own directory row; a student/parent sees none.
    return { teachers: this.scope.filterTeachers(scope, ((res.payload as any)?.teachers ?? []) as any[]) };
  }

  /**
   * Every column for every teacher, for the Admin export (parity with
   * /students/export). MUST precede `@Get(':id')` — Nest matches in declaration
   * order, else `export` is swallowed as an :id lookup. Admin/Manager-only, like
   * the students export, because it is the whole PII surface at once.
   */
  @Get('export')
  @UseGuards(RolesGuard)
  @Roles('Admin', 'Manager')
  async exportAll() {
    const res = await this.call('listFull', { nameOrder: await tenantNameOrder(this.core, this.context.get().tenantId) });
    if (!res.ok) throw new InternalServerErrorException(res.error?.message ?? 'export failed');
    return res.payload; // { teachers }
  }

  @Get(':id')
  async getById(@Param('id') id: string) {
    this.scope.assertTeacher(await this.scope.resolve(), id);
    const res = await this.call('getById', { id });
    if (!res.ok) throw new InternalServerErrorException(res.error?.message ?? 'lookup failed');
    if (!(res.payload as { teacher?: unknown }).teacher) throw new NotFoundException('teacher not found');
    return res.payload; // { teacher }
  }

  @Post()
  async create(@Body() body: { name?: string; email?: string; subject?: string; type?: string; academicYearId?: string }) {
    const limits = await this.core.checkLimits(this.context.get().tenantId);
    if (limits.maxTeachers !== null && limits.teacherCount >= limits.maxTeachers) {
      throw new ConflictException('Upgrade your subscription to add more teachers');
    }
    const res = await this.call('create', {
      name: body.name,
      email: body.email,
      subject: body.subject,
      ...(body.type ? { type: body.type } : {}),
      ...(body.academicYearId ? { academicYearId: String(body.academicYearId) } : {}),
    });
    if (!res.ok) throw new BadRequestException(res.error?.message ?? 'create failed');
    return res.payload; // { teacher }
  }

  /**
   * Carry teachers into an academic year (Scolarité → Enseignants →
   * "Reconduire"). Membership only: the teacher record is untouched, and the
   * same id keeps its courses, séances and payments. MUST precede `:id` routes
   * for the same declaration-order reason as `export`.
   */
  @Post('enroll-year')
  @UseGuards(RolesGuard)
  @Roles('Admin', 'Manager')
  async enrollInYear(@Body() body: { teacherIds?: string[]; academicYearId?: string }) {
    const teacherIds = Array.isArray(body?.teacherIds) ? body.teacherIds.map(String).filter(Boolean) : [];
    const academicYearId = String(body?.academicYearId ?? '').trim();
    if (!teacherIds.length) throw new BadRequestException('teacherIds must be a non-empty array');
    if (!academicYearId) throw new BadRequestException('academicYearId is required');
    const res = await this.call('enrollInYear', { teacherIds, academicYearId });
    if (!res.ok) {
      const msg = res.error?.message ?? 'enrolment failed';
      if (msg.includes('not found')) throw new NotFoundException(msg);
      throw new BadRequestException(msg);
    }
    return res.payload; // { enrolled, alreadyEnrolled }
  }

  @Delete(':id/years/:academicYearId')
  @UseGuards(RolesGuard)
  @Roles('Admin', 'Manager')
  async unenrollFromYear(@Param('id') id: string, @Param('academicYearId') academicYearId: string) {
    const res = await this.call('unenrollFromYear', { teacherId: id, academicYearId });
    if (!res.ok) {
      const msg = res.error?.message ?? 'removal failed';
      if (msg.includes('not found')) throw new NotFoundException(msg);
      throw new BadRequestException(msg);
    }
    return res.payload; // { teacherId, academicYearId, removed: true }
  }

  /**
   * Patch a teacher. Forwards the whole body: the plugin honours only the keys
   * in its EDITABLE_COLUMNS and ignores anything else, so this cannot be used to
   * write a column by guessing its name.
   *
   * `assertTeacher` is new here. With the default roles it changes nothing —
   * Teacher has no write permission on `teachers`, so only Admin/Manager (both
   * unscoped) reach this. It matters for a CUSTOM role that was granted write:
   * without it, such a user could patch any teacher in the tenant.
   */
  @Patch(':id')
  async update(@Param('id') id: string, @Body() body: Record<string, unknown>) {
    this.scope.assertTeacher(await this.scope.resolve(), id);
    const { id: _ignored, ...patch } = body ?? {};
    const res = await this.call('update', { ...patch, id });
    if (!res.ok) {
      const msg = res.error?.message ?? 'update failed';
      if (msg.includes('not found')) throw new NotFoundException(msg);
      throw new BadRequestException(msg);
    }
    return res.payload; // { teacher }
  }

  @Delete(':id')
  async remove(@Param('id') id: string) {
    const res = await this.call('delete', { id });
    if (!res.ok) {
      const msg = res.error?.message ?? 'delete failed';
      if (msg.includes('not found')) throw new NotFoundException(msg);
      throw new BadRequestException(msg);
    }
    return res.payload; // { id, deleted: true }
  }

  /**
   * Files linked to this teacher, including the CV (feedback #734).
   * `:id/files` is two segments, so it is not swallowed by `@Get(':id')`.
   * Who may see the teacher is the same check as the profile; writing needs
   * the teachers grant (FeatureGuard) plus that same row check.
   */
  @Get(':id/files')
  async listFiles(@Param('id') id: string) {
    this.scope.assertTeacher(await this.scope.resolve(), id);
    const res = await this.call('listFiles', { teacherId: id });
    if (!res.ok) {
      const msg = res.error?.message ?? 'lookup failed';
      if (msg.includes('not found')) throw new NotFoundException(msg);
      throw new BadRequestException(msg);
    }
    return res.payload;
  }

  @Post(':id/files')
  async addFile(@Req() req: unknown, @Param('id') id: string, @Body() body: { title?: unknown; kind?: unknown; filename?: unknown; base64?: unknown }) {
    this.scope.assertTeacher(await this.scope.resolve(), id);
    const ctx = this.context.get();
    assertUploadAllowed(req, ctx.tenantId, ctx.userId ?? null);
    const { buffer, filename, file } = validateUpload(body, TEACHER_FILE_FORMATS, TEACHER_FILE_MAX_MB);
    await scanUpload(buffer);
    const kind = body?.kind === 'cv' ? 'cv' : 'file';
    const title = String(body?.title ?? '').trim().slice(0, 200);
    const res = await this.call('addFile', {
      teacherId: id, title, kind, filename, mime: file.mime, base64: buffer.toString('base64'), uploadedBy: ctx.userId ?? null,
    });
    if (!res.ok) {
      const msg = res.error?.message ?? 'upload failed';
      if (msg.includes('not found')) throw new NotFoundException(msg);
      throw new BadRequestException(msg);
    }
    return res.payload;
  }

  @Get(':id/files/:fileId')
  async downloadFile(@Param('id') id: string, @Param('fileId') fileId: string, @Res() res: { set(h: Record<string, string>): void; send(b: Buffer): void }) {
    this.scope.assertTeacher(await this.scope.resolve(), id);
    const looked = await this.call('getFile', { teacherId: id, fileId });
    if (!looked.ok) {
      const msg = looked.error?.message ?? 'lookup failed';
      if (msg.includes('not found')) throw new NotFoundException(msg);
      throw new BadRequestException(msg);
    }
    const { filename, base64 } = looked.payload as { filename: string; base64: string };
    const buf = Buffer.from(String(base64), 'base64');
    res.set(downloadHeaders(buf, filename));
    res.send(buf);
  }

  @Patch(':id/files/:fileId')
  async setFileKind(@Param('id') id: string, @Param('fileId') fileId: string, @Body() body: { kind?: unknown }) {
    this.scope.assertTeacher(await this.scope.resolve(), id);
    const kind = body?.kind === 'cv' ? 'cv' : body?.kind === 'file' ? 'file' : '';
    if (!kind) throw new BadRequestException('kind must be cv or file');
    const res = await this.call('setFileKind', { teacherId: id, fileId, kind });
    if (!res.ok) {
      const msg = res.error?.message ?? 'update failed';
      if (msg.includes('not found')) throw new NotFoundException(msg);
      throw new BadRequestException(msg);
    }
    return res.payload;
  }

  @Delete(':id/files/:fileId')
  async deleteFile(@Param('id') id: string, @Param('fileId') fileId: string) {
    this.scope.assertTeacher(await this.scope.resolve(), id);
    const res = await this.call('deleteFile', { teacherId: id, fileId });
    if (!res.ok) {
      const msg = res.error?.message ?? 'delete failed';
      if (msg.includes('not found')) throw new NotFoundException(msg);
      throw new BadRequestException(msg);
    }
    return res.payload;
  }
}

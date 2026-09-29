import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  InternalServerErrorException,
  NotFoundException,
  Param,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { EventBus, RequestContextService } from '@eduscola/bus';
import { AuthGuard } from '../auth/auth.guard';
import { FeatureGuard } from '../auth/feature.guard';
import { Feature } from '../auth/feature.decorator';
import { ScopeService } from '../scope/scope.service';
import { UploadMaterialSchema, CreateMaterialPostSchema } from '@eduscola/contracts';

/**
 * Course materials routes (teacher-uploaded files AND text posts per course —
 * the same feed, `kind` tells them apart).
 *
 * Forwarding controller like the module controllers — no business logic here.
 * Access control:
 *  - @Feature('course-materials') gates the whole controller by role permission
 *    (view = read, write = upload/post/delete); Admin bypasses.
 *  - ScopeService rows: `assertCourse` lets a teacher manage THEIR classes'
 *    courses (and a student/parent view the courses they are enrolled in);
 *    `assertMayWrite` blocks a scoped Student/Parent from uploading/posting/
 *    deleting.
 *  - The uploader/poster's email is stamped from the JWT (the materials
 *    plugin stores it as `uploaded_by`, no user↔profile FK).
 */
@Controller('materials')
@UseGuards(AuthGuard, FeatureGuard)
@Feature('course-materials')
export class MaterialsController {
  constructor(
    private readonly bus: EventBus,
    private readonly context: RequestContextService,
    private readonly scope: ScopeService,
  ) {}

  private call(operation: string, payload: Record<string, unknown>) {
    const ctx = this.context.get();
    return this.bus.request({
      targetPlugin: 'materials',
      operation,
      version: 1,
      tenantId: ctx.tenantId,
      source: 'gateway',
      correlationId: ctx.correlationId,
      payload,
    });
  }

  /**
   * `classId` narrows to one class's copy of a subject: the same course is
   * taught to several classes, each by the teacher assigned to it, so each
   * keeps its own handouts (course-wide files — everything uploaded before
   * this existed — stay visible to all of them; the plugin unions them in).
   * The class is scope-checked too, so a teacher cannot read another class's
   * files for a course they happen to teach elsewhere.
   */
  @Get()
  async list(@Query('courseId') courseId?: string, @Query('classId') classId?: string) {
    if (!courseId) throw new BadRequestException('courseId is required');
    const scope = await this.scope.resolve();
    this.scope.assertCourse(scope, courseId);
    // READ = class MEMBERSHIP (a student reads their own class's channel), not
    // class AUTHORITY: assertClass refused every student, so E-Learning showed
    // "classe non trouvée" on the one page students use (feedback #448). A
    // teacher is still limited to the classes they teach (their classIds);
    // uploads below keep assertClass.
    if (classId) this.scope.assertEnrolledClass(scope, classId);
    const res = await this.call('list', { courseId, ...(classId ? { classId } : {}) });
    if (!res.ok) throw new InternalServerErrorException(res.error?.message ?? 'list failed');
    return res.payload; // { materials }
  }

  @Get(':id/file')
  async file(@Param('id') id: string) {
    const res = await this.call('getFile', { id });
    if (!res.ok) throw new NotFoundException(res.error?.message ?? 'material not found');
    const material = (res.payload as { material?: { courseId?: string; dataBase64?: string; originalName?: string } }).material;
    if (!material) throw new NotFoundException('material not found');
    this.scope.assertCourse(await this.scope.resolve(), material.courseId ?? '');
    return res.payload; // { material } with dataBase64
  }

  @Post()
  async upload(@Req() req: any, @Body() body: unknown) {
    const parsed = UploadMaterialSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException('courseId, title, originalName and data are required');
    const scope = await this.scope.resolve();
    this.scope.assertMayWrite(scope); // a scoped Student/Parent may never upload
    this.scope.assertCourse(scope, parsed.data.courseId); // a teacher only for their own courses
    if (parsed.data.classId) this.scope.assertClass(scope, parsed.data.classId); // …and only their own classes
    const email = req?.user?.email ? String(req.user.email).toLowerCase() : null;
    const res = await this.call('upload', { ...parsed.data, ...(email ? { uploadedBy: email } : {}) });
    if (!res.ok) throw new BadRequestException(res.error?.message ?? 'upload failed');
    return res.payload; // { material }
  }

  /** A text announcement with no attachment — same authority as upload, so a scoped Student/Parent may never post either. */
  @Post('posts')
  async post(@Req() req: any, @Body() body: unknown) {
    const parsed = CreateMaterialPostSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException('courseId, title and content are required');
    const scope = await this.scope.resolve();
    this.scope.assertMayWrite(scope);
    this.scope.assertCourse(scope, parsed.data.courseId);
    if (parsed.data.classId) this.scope.assertClass(scope, parsed.data.classId);
    const email = req?.user?.email ? String(req.user.email).toLowerCase() : null;
    const res = await this.call('post', { ...parsed.data, ...(email ? { uploadedBy: email } : {}) });
    if (!res.ok) throw new BadRequestException(res.error?.message ?? 'post failed');
    return res.payload; // { material }
  }

  @Delete(':id')
  async delete(@Param('id') id: string) {
    const res = await this.call('get', { id });
    if (!res.ok) throw new NotFoundException(res.error?.message ?? 'material not found');
    const material = (res.payload as { material?: { courseId?: string } }).material;
    if (!material) throw new NotFoundException('material not found');
    const scope = await this.scope.resolve();
    this.scope.assertMayWrite(scope);
    this.scope.assertCourse(scope, material.courseId ?? '');
    const del = await this.call('delete', { id });
    if (!del.ok) throw new BadRequestException(del.error?.message ?? 'delete failed');
    return del.payload; // { id, deleted }
  }
}

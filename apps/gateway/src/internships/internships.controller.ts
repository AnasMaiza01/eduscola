import {
  BadRequestException,
  Body,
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
import { ScopeService } from '../scope/scope.service';

/**
 * Internships administration — CRUD + report submission + evaluation. Thin
 * forwarder to the Internships plugin over the bus; student/teacher names are
 * resolved there. Static sub-routes (stats, student/:id, teacher/:id) are
 * declared BEFORE the dynamic :id so they win route matching.
 */
@Controller('internships')
@UseGuards(AuthGuard)
export class InternshipsController {
  constructor(
    private readonly bus: EventBus,
    private readonly context: RequestContextService,
    private readonly scope: ScopeService,
  ) {}

  private async call(operation: string, payload: Record<string, unknown>) {
    const ctx = this.context.get();
    const res = await this.bus.request({
      targetPlugin: 'internships',
      operation,
      version: 1,
      tenantId: ctx.tenantId,
      source: 'gateway',
      correlationId: ctx.correlationId,
      payload,
    });
    if (!res.ok) this.fail(res.error?.message ?? `${operation} failed`);
    return res.payload as any;
  }

  private fail(msg: string): never {
    if (msg.includes('not found')) throw new NotFoundException(msg);
    if (msg.includes('failed') && !msg.includes('required') && !msg.includes('must be')) throw new InternalServerErrorException(msg);
    throw new BadRequestException(msg);
  }

  @Get()
  async list(@Query('status') status?: string) {
    const res = await this.call('list', status ? { status } : {});
    const scope = await this.scope.resolve();
    // A teacher sees the internships they SUPERVISE (not their whole roster's);
    // a student their own; a parent their children's.
    return { internships: this.scope.filterInternships(scope, ((res as any)?.internships ?? []) as any[]) };
  }

  @Get('stats')
  stats() {
    return this.call('getStats', {}); // { stats }
  }

  @Get('student/:studentId')
  async byStudent(@Param('studentId') studentId: string) {
    this.scope.assertStudent(await this.scope.resolve(), studentId);
    return this.call('getByStudent', { studentId }); // { internships }
  }

  @Get('teacher/:teacherId')
  async byTeacher(@Param('teacherId') teacherId: string) {
    this.scope.assertTeacher(await this.scope.resolve(), teacherId);
    return this.call('getByTeacher', { teacherId }); // { internships }
  }

  @Get(':id')
  async getById(@Param('id') id: string) {
    const res: any = await this.call('getById', { id });
    const scope = await this.scope.resolve();
    if (scope.scoped && !this.scope.ownsInternship(scope, res?.internship)) {
      throw new NotFoundException('internship not found');
    }
    return res; // { internship }
  }

  @Post()
  async create(@Body() body: Record<string, unknown>) {
    this.scope.assertNotScoped(await this.scope.resolve());
    return this.call('create', body);
  }

  @Patch(':id')
  async update(@Param('id') id: string, @Body() body: Record<string, unknown>) {
    await this.assertOwns(id);
    return this.call('update', { ...body, id });
  }

  @Delete(':id')
  async remove(@Param('id') id: string) {
    this.scope.assertNotScoped(await this.scope.resolve());
    return this.call('delete', { id });
  }

  /** Read-only roles are rejected; a supervising teacher is narrowed to their own rows. */
  private async assertOwns(id: string): Promise<void> {
    const scope = await this.scope.resolve();
    if (!scope.scoped) return;
    this.scope.assertMayWrite(scope);
    const res: any = await this.call('getById', { id });
    if (!this.scope.ownsInternship(scope, res?.internship)) throw new NotFoundException('internship not found');
  }

  @Post(':id/submit-report')
  submitReport(@Param('id') id: string) {
    return this.call('submitReport', { id });
  }

  @Post(':id/evaluate')
  evaluate(@Param('id') id: string, @Body() body: Record<string, unknown>) {
    return this.call('evaluate', { ...body, id });
  }
}

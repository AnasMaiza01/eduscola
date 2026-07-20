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
  UseGuards,
} from '@nestjs/common';
import { EventBus, RequestContextService } from '@eduscola/bus';
import { AuthGuard } from '../auth/auth.guard';
import { FeatureGuard } from '../auth/feature.guard';
import { Feature } from '../auth/feature.decorator';
import { ScopeService } from '../scope/scope.service';

/**
 * Transcripts routes: generate + list (all / by student) + view + delete.
 * Forwards to the Transcripts plugin over the bus. The static sub-path
 * `student/:id` is declared BEFORE the dynamic `:id` so it wins the match.
 *
 * Identity-scoped roles (Teacher/Student/Parent) only see transcripts of
 * students they own (their roster / themselves / their children).
 */
@Controller('transcripts')
@UseGuards(AuthGuard, FeatureGuard)
@Feature('transcripts')
export class TranscriptsController {
  constructor(
    private readonly bus: EventBus,
    private readonly context: RequestContextService,
    private readonly scope: ScopeService,
  ) {}

  private call(operation: string, payload: Record<string, unknown>) {
    const ctx = this.context.get();
    return this.bus.request({
      targetPlugin: 'transcripts',
      operation,
      version: 1,
      tenantId: ctx.tenantId,
      source: 'gateway',
      correlationId: ctx.correlationId,
      payload,
    });
  }

  @Get()
  async list() {
    const res = await this.call('list', {});
    if (!res.ok) throw new InternalServerErrorException(res.error?.message ?? 'list failed');
    const scope = await this.scope.resolve();
    const transcripts = this.scope.filterByStudent(scope, ((res.payload as any)?.transcripts ?? []) as any[]);
    return { transcripts }; // scoped roles see only their own students' transcripts
  }

  @Get('student/:studentId')
  async byStudent(@Param('studentId') studentId: string) {
    this.scope.assertStudent(await this.scope.resolve(), studentId);
    const res = await this.call('list', { studentId });
    if (!res.ok) throw new InternalServerErrorException(res.error?.message ?? 'list failed');
    return res.payload; // { transcripts: [...] }
  }

  @Get(':id')
  async getById(@Param('id') id: string) {
    const res = await this.call('getById', { id });
    if (!res.ok) throw new InternalServerErrorException(res.error?.message ?? 'lookup failed');
    const transcript = (res.payload as { transcript?: { studentId?: unknown } }).transcript;
    if (!transcript) throw new NotFoundException('transcript not found');
    this.scope.assertStudent(await this.scope.resolve(), transcript.studentId);
    return res.payload; // { transcript }
  }

  @Post()
  async generate(@Body() body: { studentId?: string; classIds?: string[]; includeDetails?: boolean }) {
    this.scope.assertStudent(await this.scope.resolve(), body.studentId);
    const res = await this.call('generate', { ...body });
    if (!res.ok) throw new BadRequestException(res.error?.message ?? 'generate failed');
    return res.payload; // { transcript }
  }

  @Delete(':id')
  async remove(@Param('id') id: string) {
    const scope = await this.scope.resolve();
    if (scope.scoped) {
      const look = await this.call('getById', { id });
      const t = (look.payload as { transcript?: { studentId?: unknown } })?.transcript;
      if (!t) throw new NotFoundException('transcript not found');
      this.scope.assertStudent(scope, t.studentId);
    }
    const res = await this.call('delete', { id });
    if (!res.ok) {
      const msg = res.error?.message ?? 'delete failed';
      if (msg.includes('not found')) throw new NotFoundException(msg);
      throw new BadRequestException(msg);
    }
    return res.payload; // { id, deleted: true }
  }
}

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
  list(@Query('status') status?: string) {
    return this.call('list', status ? { status } : {}); // { internships }
  }

  @Get('stats')
  stats() {
    return this.call('getStats', {}); // { stats }
  }

  @Get('student/:studentId')
  byStudent(@Param('studentId') studentId: string) {
    return this.call('getByStudent', { studentId }); // { internships }
  }

  @Get('teacher/:teacherId')
  byTeacher(@Param('teacherId') teacherId: string) {
    return this.call('getByTeacher', { teacherId }); // { internships }
  }

  @Get(':id')
  getById(@Param('id') id: string) {
    return this.call('getById', { id }); // { internship }
  }

  @Post()
  create(@Body() body: Record<string, unknown>) {
    return this.call('create', body);
  }

  @Patch(':id')
  update(@Param('id') id: string, @Body() body: Record<string, unknown>) {
    return this.call('update', { ...body, id });
  }

  @Delete(':id')
  remove(@Param('id') id: string) {
    return this.call('delete', { id });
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

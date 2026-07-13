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

/**
 * Transcripts routes: generate + list (all / by student) + view + delete.
 * Forwards to the Transcripts plugin over the bus. The static sub-path
 * `student/:id` is declared BEFORE the dynamic `:id` so it wins the match.
 */
@Controller('transcripts')
@UseGuards(AuthGuard, FeatureGuard)
@Feature('transcripts')
export class TranscriptsController {
  constructor(
    private readonly bus: EventBus,
    private readonly context: RequestContextService,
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
    return res.payload; // { transcripts: [...] }
  }

  @Get('student/:studentId')
  async byStudent(@Param('studentId') studentId: string) {
    const res = await this.call('list', { studentId });
    if (!res.ok) throw new InternalServerErrorException(res.error?.message ?? 'list failed');
    return res.payload; // { transcripts: [...] }
  }

  @Get(':id')
  async getById(@Param('id') id: string) {
    const res = await this.call('getById', { id });
    if (!res.ok) throw new InternalServerErrorException(res.error?.message ?? 'lookup failed');
    if (!(res.payload as { transcript?: unknown }).transcript) throw new NotFoundException('transcript not found');
    return res.payload; // { transcript }
  }

  @Post()
  async generate(@Body() body: { studentId?: string; classIds?: string[]; includeDetails?: boolean }) {
    const res = await this.call('generate', { ...body });
    if (!res.ok) throw new BadRequestException(res.error?.message ?? 'generate failed');
    return res.payload; // { transcript }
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
}

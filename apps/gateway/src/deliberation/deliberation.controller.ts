import {
  BadRequestException,
  Body,
  Controller,
  Get,
  InternalServerErrorException,
  NotFoundException,
  Param,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { EventBus, RequestContextService } from '@eduscola/bus';
import { AuthGuard } from '../auth/auth.guard';
import { RolesGuard } from '../auth/roles.guard';
import { Roles } from '../auth/roles.decorator';

/**
 * Jury deliberation — Admin-only. compute previews the per-student results for
 * a class; save stores a JSONB snapshot (the PV); validate-pv freezes it.
 * module-debts lists students with a UE average below 10 (a UE-less module on its own).
 */
@Controller('deliberation')
@UseGuards(AuthGuard, RolesGuard)
@Roles('Admin')
export class DeliberationController {
  constructor(
    private readonly bus: EventBus,
    private readonly context: RequestContextService,
  ) {}

  private async call(operation: string, payload: Record<string, unknown>) {
    const ctx = this.context.get();
    const res = await this.bus.request({
      targetPlugin: 'deliberation',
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
    if (msg.includes('failed') && !msg.includes('required')) throw new InternalServerErrorException(msg);
    throw new BadRequestException(msg);
  }

  // studyYear + semester pick the semester the PV is broken down by UE → module (studyYear alone = the
  // whole year); omitted = the latest semester with marks. A non-integer is dropped rather than
  // forwarded (the schema would reject it), and a semester without its year means nothing.
  private pick(body: { studyYear?: unknown; semester?: unknown; session?: unknown } | undefined) {
    const positive = (v: unknown) => (v !== null && v !== '' && Number.isInteger(Number(v)) && Number(v) > 0 ? Number(v) : undefined);
    const studyYear = positive(body?.studyYear);
    const semester = studyYear !== undefined ? positive(body?.semester) : undefined;
    const session = (body as { session?: unknown } | undefined)?.session;
    return {
      ...(studyYear !== undefined ? { studyYear } : {}),
      ...(semester !== undefined ? { semester } : {}),
      ...(session === 'principale' || session === 'rattrapage' ? { session } : {}),
    };
  }

  @Post('compute')
  compute(@Body() body: { classId?: string; studyYear?: number; semester?: number; session?: string }) {
    return this.call('compute', { classId: body?.classId, ...this.pick(body) }); // { deliberation: data }
  }

  @Post('save')
  save(@Body() body: { classId?: string; studyYear?: number; semester?: number; session?: string }) {
    return this.call('save', { classId: body?.classId, ...this.pick(body) }); // { deliberation }
  }

  @Get('module-debts')
  moduleDebts() {
    return this.call('moduleDebts', {}); // { debts }
  }

  @Get()
  list(@Query('classId') classId?: string) {
    return this.call('list', classId ? { classId } : {}); // { deliberations }
  }

  @Get(':id')
  getById(@Param('id') id: string) {
    return this.call('getById', { id }); // { deliberation }
  }

  @Post(':id/validate-pv')
  validatePV(@Param('id') id: string) {
    return this.call('validatePV', { id }); // { deliberation }
  }

  @Post(':id/status')
  updateStatus(@Param('id') id: string, @Body() body: { status?: string }) {
    return this.call('updatePvStatus', { id, status: body?.status }); // { deliberation }
  }
}

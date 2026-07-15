import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Get,
  InternalServerErrorException,
  Post,
  UseGuards,
} from '@nestjs/common';
import { EventBus, RequestContextService } from '@eduscola/bus';
import { AuthGuard } from '../auth/auth.guard';
import { FeatureGuard } from '../auth/feature.guard';
import { Feature } from '../auth/feature.decorator';
import { CoreClient } from '../core-client.service';

/**
 * Students routes. This controller contains NO business logic — it only forwards
 * to the Students plugin over the event backbone (request/reply), stamped with
 * the tenant from the request context. The plugin does all the real work.
 */
@Controller('students')
@UseGuards(AuthGuard, FeatureGuard)
@Feature('students')
export class StudentsController {
  constructor(
    private readonly bus: EventBus,
    private readonly context: RequestContextService,
    private readonly core: CoreClient,
  ) {}

  @Get()
  async list() {
    const ctx = this.context.get(); // tenant resolved by the middleware
    const res = await this.bus.request({
      targetPlugin: 'students',
      operation: 'list',
      version: 1,
      tenantId: ctx.tenantId,
      source: 'gateway',
      correlationId: ctx.correlationId,
      payload: {},
    });
    if (!res.ok) throw new InternalServerErrorException(res.error?.message ?? 'list failed');
    return res.payload; // { students: [...] }
  }

  @Post()
  async create(@Body() body: { name?: string; email?: string; programId?: string }) {
    const ctx = this.context.get();
    // Subscription usage cap: block new students once the tier's max is reached.
    const limits = await this.core.checkLimits(ctx.tenantId);
    if (limits.maxStudents !== null && limits.studentCount >= limits.maxStudents) {
      throw new ConflictException('Upgrade your subscription to add more students');
    }
    const res = await this.bus.request({
      targetPlugin: 'students',
      operation: 'create',
      version: 1,
      tenantId: ctx.tenantId,
      source: 'gateway',
      correlationId: ctx.correlationId,
      payload: { name: body.name, email: body.email, ...(body.programId !== undefined ? { programId: body.programId } : {}) },
    });
    if (!res.ok) throw new BadRequestException(res.error?.message ?? 'create failed');
    return res.payload; // { student }
  }
}

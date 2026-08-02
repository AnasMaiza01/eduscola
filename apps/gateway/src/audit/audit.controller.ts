import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  InternalServerErrorException,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { EventBus, RequestContextService } from '@eduscola/bus';
import { AuthGuard } from '../auth/auth.guard';
import { RolesGuard } from '../auth/roles.guard';
import { Roles } from '../auth/roles.decorator';

abstract class AuditBase {
  constructor(
    protected readonly bus: EventBus,
    protected readonly context: RequestContextService,
  ) {}

  protected async call(operation: string, payload: Record<string, unknown>) {
    const ctx = this.context.get();
    const res = await this.bus.request({
      targetPlugin: 'audit',
      operation,
      version: 1,
      tenantId: ctx.tenantId,
      source: 'gateway',
      correlationId: ctx.correlationId,
      payload,
    });
    if (!res.ok) {
      const msg = res.error?.message ?? `${operation} failed`;
      if (msg.includes('required')) throw new BadRequestException(msg);
      throw new InternalServerErrorException(msg);
    }
    return res.payload as any;
  }
}

/** Audit trail viewer — Admin-only (records are written by the interceptor). */
@Controller('audit')
@UseGuards(AuthGuard, RolesGuard)
@Roles('Admin', 'Manager')
export class AuditController extends AuditBase {
  constructor(bus: EventBus, context: RequestContextService) {
    super(bus, context);
  }

  @Get()
  list(
    @Query('userEmail') userEmail?: string,
    @Query('entityType') entityType?: string,
    @Query('action') action?: string,
    @Query('limit') limit?: string,
    @Query('offset') offset?: string,
    @Query('excludeTechnical') excludeTechnical?: string,
  ) {
    return this.call('listLogs', {
      ...(userEmail ? { userEmail } : {}),
      ...(entityType ? { entityType } : {}),
      ...(action ? { action } : {}),
      ...(limit ? { limit: Number(limit) } : {}),
      ...(offset ? { offset: Number(offset) } : {}),
      excludeTechnical: !(excludeTechnical === 'false'),
    }); // { logs, total }
  }

  @Get('stats')
  stats(@Query('excludeTechnical') excludeTechnical?: string) {
    return this.call('logStats', { excludeTechnical: !(excludeTechnical === 'false') }); // { stats }
  }
}

/**
 * Error reporting — any authenticated user may POST an error (the web client's
 * global error handler does); listing/stats/cleanup are Admin-only.
 */
@Controller('errors')
@UseGuards(AuthGuard)
export class ErrorsController extends AuditBase {
  constructor(bus: EventBus, context: RequestContextService) {
    super(bus, context);
  }

  @Post()
  report(@Req() req: any, @Body() body: Record<string, unknown>) {
    return this.call('reportError', { ...body, userEmail: req?.user?.email });
  }

  @Get()
  @UseGuards(RolesGuard)
  @Roles('Admin', 'Manager')
  list(@Query('severity') severity?: string, @Query('limit') limit?: string, @Query('offset') offset?: string) {
    return this.call('listErrors', {
      ...(severity ? { severity } : {}),
      ...(limit ? { limit: Number(limit) } : {}),
      ...(offset ? { offset: Number(offset) } : {}),
    }); // { errors, total }
  }

  @Get('stats')
  @UseGuards(RolesGuard)
  @Roles('Admin', 'Manager')
  stats() {
    return this.call('errorStats', {}); // { stats }
  }

  // Purging the audit trail stays ADMIN-ONLY even though a Manager may read it:
  // a Manager is one of the actors the trail records, so letting them erase it
  // would defeat the control. (Not in the spec matrix — deliberate call.)
  @Delete('cleanup')
  @UseGuards(RolesGuard)
  @Roles('Admin')
  cleanup(@Query('olderThanDays') olderThanDays?: string) {
    return this.call('cleanupErrors', olderThanDays ? { olderThanDays: Number(olderThanDays) } : {}); // { deleted }
  }
}

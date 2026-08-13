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
  UseGuards,
} from '@nestjs/common';
import { EventBus, RequestContextService } from '@eduscola/bus';
import { AuthGuard } from '../auth/auth.guard';
import { RolesGuard } from '../auth/roles.guard';
import { Roles } from '../auth/roles.decorator';
import { MoodleClient } from './moodle-client.service';

/**
 * LMS (Moodle) integration — config-driven and optional (iteam/Audexy parity).
 * Mapping data lives in the LMS plugin; the actual Moodle web-service calls
 * go through MoodleClient (shared with ElearningController) when MOODLE_URL +
 * MOODLE_WS_TOKEN are set. Without them, /lms/config reports unconfigured,
 * the sync endpoint answers 400, and the mapping CRUD still works — so schools
 * can prepare mappings before their Moodle goes live.
 */
@Controller('lms')
@UseGuards(AuthGuard)
export class LmsController {
  constructor(
    private readonly bus: EventBus,
    private readonly context: RequestContextService,
    private readonly moodle: MoodleClient,
  ) {}

  private async call(operation: string, payload: Record<string, unknown>) {
    const ctx = this.context.get();
    const res = await this.bus.request({
      targetPlugin: 'lms',
      operation,
      version: 1,
      tenantId: ctx.tenantId,
      source: 'gateway',
      correlationId: ctx.correlationId,
      payload,
    });
    if (!res.ok) {
      const msg = res.error?.message ?? `${operation} failed`;
      if (msg.includes('not found')) throw new NotFoundException(msg);
      if (msg.includes('required')) throw new BadRequestException(msg);
      throw new InternalServerErrorException(msg);
    }
    return res.payload as any;
  }

  /** Best-effort — a logging failure must never break the sync it's logging. */
  private log(type: string, action: string, status: 'success' | 'failed', details?: Record<string, unknown>, error?: string) {
    this.call('appendSyncLog', { type, action, status, details, error }).catch(() => undefined);
  }

  /** Is a Moodle configured? The web client uses this for the e-learning iframe. */
  @Get('config')
  config() {
    const url = process.env.MOODLE_URL ?? null;
    return { configured: !!url, url };
  }

  @Get('mappings')
  @UseGuards(RolesGuard)
  @Roles('Admin')
  list(@Query('status') status?: string) {
    return this.call('listMappings', status ? { status } : {}); // { mappings }
  }

  @Post('mappings')
  @UseGuards(RolesGuard)
  @Roles('Admin')
  upsert(@Body() body: Record<string, unknown>) {
    return this.call('upsertMapping', body); // { mapping }
  }

  @Post('mappings/:id/mark-synced')
  @UseGuards(RolesGuard)
  @Roles('Admin')
  markSynced(@Param('id') id: string, @Body() body: { moodleUserId?: string; moodleUsername?: string }) {
    return this.call('markSynced', { id, ...body });
  }

  @Delete('mappings/:id')
  @UseGuards(RolesGuard)
  @Roles('Admin')
  remove(@Param('id') id: string) {
    return this.call('deleteMapping', { id });
  }

  @Get('pending')
  @UseGuards(RolesGuard)
  @Roles('Admin')
  pending() {
    return this.call('pendingUsers', {}); // { pending }
  }

  /**
   * Push every pending (or previously failed — see the plugin's pendingUsers
   * comment) local user to Moodle (core_user_create_users). Requires
   * MOODLE_URL + MOODLE_WS_TOKEN; failures are recorded per user, never thrown.
   */
  @Post('sync')
  @UseGuards(RolesGuard)
  @Roles('Admin')
  async sync() {
    if (!this.moodle.configured) throw new BadRequestException('Moodle is not configured (set MOODLE_URL and MOODLE_WS_TOKEN)');
    const { pending } = await this.call('pendingUsers', {});

    let synced = 0;
    const failed: Array<{ email: string; error: string }> = [];
    for (const user of (pending as Array<{ email: string; name: string; kind: 'teacher' | 'student' }>)) {
      const { mapping } = await this.call('upsertMapping', { localEmail: user.email, role: user.kind });
      try {
        const username = user.email.split('@')[0].toLowerCase();
        const data = await this.moodle.call<any>('core_user_create_users', {
          users: [{
            username,
            email: user.email,
            firstname: user.name.split(' ')[0] || user.name,
            lastname: user.name.split(' ').slice(1).join(' ') || '-',
            createpassword: 1,
          }],
        });
        if (Array.isArray(data) && data[0]?.id) {
          await this.call('markSynced', { id: mapping.id, moodleUserId: String(data[0].id), moodleUsername: username });
          this.log('user', 'sync', 'success', { email: user.email, moodleUserId: data[0].id });
          synced++;
        } else {
          const error = 'unexpected Moodle response';
          await this.call('markFailed', { id: mapping.id, error });
          this.log('user', 'sync', 'failed', { email: user.email }, error);
          failed.push({ email: user.email, error });
        }
      } catch (e) {
        const error = (e as Error).message;
        await this.call('markFailed', { id: mapping.id, error });
        this.log('user', 'sync', 'failed', { email: user.email }, error);
        failed.push({ email: user.email, error });
      }
    }
    return { synced, failed, total: (pending as unknown[]).length };
  }
}

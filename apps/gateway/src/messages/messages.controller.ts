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
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common';
import { EventBus, RequestContextService } from '@eduscola/bus';
import { SendToAudienceSchema } from '@eduscola/contracts';
import { AuthGuard } from '../auth/auth.guard';
import { RolesGuard } from '../auth/roles.guard';
import { Roles } from '../auth/roles.decorator';
import { AudienceService } from './audience.service';

/**
 * Internal messaging — every authenticated user (admin, teacher, student,
 * parent) has a mailbox keyed by their login EMAIL (same identity model as the
 * portals). The gateway stamps the caller's email onto every plugin call so a
 * user can only ever read or flag their own messages. The compose "directory"
 * aggregates teachers + students + parents over the bus — no shared DB.
 */
@Controller('messages')
@UseGuards(AuthGuard)
export class MessagesController {
  constructor(
    private readonly bus: EventBus,
    private readonly context: RequestContextService,
    private readonly audiences: AudienceService,
  ) {}

  private emailFrom(req: any): string {
    const email = req?.user?.email;
    if (!email) throw new UnauthorizedException('Missing identity');
    return String(email).toLowerCase();
  }

  private async call(operation: string, payload: Record<string, unknown>, targetPlugin = 'messages') {
    const ctx = this.context.get();
    const res = await this.bus.request({
      targetPlugin,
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
    if (msg.includes('failed') && !msg.includes('required') && !msg.includes('too large')) throw new InternalServerErrorException(msg);
    throw new BadRequestException(msg);
  }

  /** People the caller can write to — aggregated over the bus, best-effort per source. */
  @Get('directory')
  async directory() {
    const entries: Array<{ email: string; name: string; kind: string }> = [];
    const pull = async (plugin: string, op: string, key: string, kind: string) => {
      try {
        const payload = await this.call(op, {}, plugin);
        for (const row of (payload?.[key] as any[]) ?? []) {
          if (row?.email) entries.push({ email: String(row.email).toLowerCase(), name: row.name ?? row.email, kind });
        }
      } catch {
        /* source unavailable (plugin disabled) — leave it out */
      }
    };
    await pull('teachers', 'list', 'teachers', 'teacher');
    await pull('students', 'list', 'students', 'student');
    await pull('parents', 'list', 'parents', 'parent');
    const seen = new Set<string>();
    return { directory: entries.filter((e) => (seen.has(e.email) ? false : (seen.add(e.email), true))) };
  }

  /**
   * Groups this caller may write to. Declared before the `:id` routes on
   * purpose — Nest matches in order, and `@Get(':id')` would otherwise answer
   * this as "message 'audiences' not found".
   */
  @Get('audiences')
  @UseGuards(RolesGuard)
  @Roles('Admin', 'Manager', 'Teacher')
  async audienceOptions() {
    return { audiences: await this.audiences.optionsFor() };
  }

  @Get('inbox')
  inbox(@Req() req: any, @Query('folder') folder?: string) {
    return this.call('inbox', { callerEmail: this.emailFrom(req), folder: folder ?? 'inbox' });
  }

  @Get('sent')
  sent(@Req() req: any) {
    return this.call('sent', { callerEmail: this.emailFrom(req) });
  }

  @Get('unread-count')
  unreadCount(@Req() req: any) {
    return this.call('unreadCount', { callerEmail: this.emailFrom(req) });
  }

  @Get(':id/thread')
  thread(@Req() req: any, @Param('id') id: string) {
    return this.call('getThread', { callerEmail: this.emailFrom(req), id });
  }

  @Get(':id')
  getById(@Req() req: any, @Param('id') id: string) {
    return this.call('getById', { callerEmail: this.emailFrom(req), id });
  }

  @Post()
  send(@Req() req: any, @Body() body: Record<string, unknown>) {
    return this.call('send', { ...body, senderEmail: this.emailFrom(req) });
  }

  /**
   * One message to a whole audience. Staff only: a class or a cohort of parents
   * is a broadcast, and the reason this is a separate route from `POST
   * /messages` rather than a flag on it is that the two need different
   * authority — anyone may write to a person, only staff may write to a group.
   */
  @Post('audience')
  @UseGuards(RolesGuard)
  @Roles('Admin', 'Manager', 'Teacher')
  async sendToAudience(@Req() req: any, @Body() body: Record<string, unknown>) {
    const parsed = SendToAudienceSchema.safeParse(body);
    if (!parsed.success) {
      throw new BadRequestException(parsed.error.issues[0]?.message ?? 'audienceKind, subject and body are required');
    }
    const dto = parsed.data;
    const { label, members } = await this.audiences.resolve(dto.audienceKind, dto.audienceId);
    return this.call('sendToMany', {
      senderEmail: this.emailFrom(req),
      // Same source as the 1:1 route: the display name rides on the body (there
      // is no name on UserClaims — see auth.service.ts).
      senderName: typeof body.senderName === 'string' ? body.senderName : null,
      recipients: members,
      subject: dto.subject,
      body: dto.body,
      attachments: dto.attachments ?? [],
      audienceLabel: label,
    });
  }

  @Post(':id/read')
  markRead(@Req() req: any, @Param('id') id: string) {
    return this.call('markRead', { callerEmail: this.emailFrom(req), id });
  }

  @Post(':id/star')
  star(@Req() req: any, @Param('id') id: string, @Body() body: { starred?: boolean }) {
    return this.call('setStarred', { callerEmail: this.emailFrom(req), id, starred: body?.starred ?? true });
  }

  @Post(':id/archive')
  archive(@Req() req: any, @Param('id') id: string, @Body() body: { archived?: boolean }) {
    return this.call('setArchived', { callerEmail: this.emailFrom(req), id, archived: body?.archived ?? true });
  }

  @Delete(':id')
  remove(@Req() req: any, @Param('id') id: string) {
    return this.call('delete', { callerEmail: this.emailFrom(req), id });
  }
}

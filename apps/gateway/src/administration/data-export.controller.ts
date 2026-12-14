import {
  Body, Controller, ForbiddenException, Get, HttpCode, HttpException, HttpStatus, Logger, NotFoundException, Param, Post, Req, Res, UseGuards,
} from '@nestjs/common';
import { EventBus, RequestContextService } from '@eduscola/bus';
import { DATA_EXPORT_ADMIN_ONLY, DataExport } from '@eduscola/contracts';
import { AntiSpamService } from '../leads/anti-spam.service';
import { AuthGuard } from '../auth/auth.guard';
import { AuthService, UserClaims } from '../auth/auth.service';
import { Roles } from '../auth/roles.decorator';
import { RolesGuard } from '../auth/roles.guard';
import { CoreClient } from '../core-client.service';

const PASSWORD_TRIES = 5;
const PASSWORD_WINDOW_MS = 15 * 60 * 1000;

/**
 * Full export of the school's own database (iteam-sante #55, owner decision 2026-12-14).
 *
 *   POST /administration/export               { password } → starts it, in the background
 *   GET  /administration/export               the caller's latest export (its progress)
 *   GET  /administration/export/:id/download  the ZIP
 *
 * The file holds everything the school has, health data included, so a session alone is
 * not enough: an Admin types their password again, "log in as" sessions are refused, and
 * only the person who asked can download. The school and the person come from the session,
 * never from the request. @Roles reads the role in the session; core reads it again in the
 * database on every call, so a role taken away stops the export at once. Both the export and each download are in the audit trail.
 */
@Controller('administration/export')
@UseGuards(AuthGuard, RolesGuard)
@Roles('Admin')
export class DataExportController {
  private readonly log = new Logger('data-export');

  constructor(
    private readonly core: CoreClient,
    private readonly auth: AuthService,
    private readonly antiSpam: AntiSpamService,
    private readonly bus: EventBus,
    private readonly context: RequestContextService,
  ) {}

  @Post()
  @HttpCode(202)
  async start(@Req() req: { user?: UserClaims }, @Body() body: { password?: unknown } | undefined): Promise<{ export: DataExport }> {
    const user = this.person(req);
    if (this.antiSpam.throttle(`data-export:${user.userId}`, PASSWORD_TRIES, PASSWORD_WINDOW_MS)) {
      throw new HttpException('Too many attempts. Try again in 15 minutes.', HttpStatus.TOO_MANY_REQUESTS);
    }
    const account = await this.core.getUserById(user.userId);
    const password = typeof body?.password === 'string' ? body.password : '';
    // 403, not 401: the session is fine, and a 401 would sign the person out.
    if (!account || !password || !(await this.auth.verifyPassword(account.password_hash, password))) {
      throw new ForbiddenException('Current password is incorrect');
    }
    return { export: await this.adminOnly(this.core.startDataExport(this.tenant(), user.userId)) };
  }

  @Get()
  async latest(@Req() req: { user?: UserClaims }): Promise<{ export: DataExport | null }> {
    return { export: await this.adminOnly(this.core.getDataExport(this.tenant(), this.person(req).userId)) };
  }

  @Get(':id/download')
  async download(@Req() req: any, @Param('id') id: string, @Res() res: any): Promise<void> {
    const user = this.person(req);
    const tenantId = this.tenant();
    const ready = await this.adminOnly(this.core.getDataExport(tenantId, user.userId));
    if (!ready || ready.id !== id || ready.status !== 'ready') throw new NotFoundException('This export is no longer available. Start a new one.');

    // Read before any header is sent: a failure here is still a normal error answer.
    let part = await this.adminOnly(this.core.readDataExport(tenantId, user.userId, id, 0));
    this.audit(tenantId, user, id, req?.ip);
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', `attachment; filename="${ready.filename}"`);
    res.setHeader('Content-Length', String(ready.sizeBytes));
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    let closed = false;
    res.on('close', () => { closed = true; });
    try {
      for (let offset = 0; !closed; ) {
        offset += part.data.length;
        if (!res.write(part.data)) {
          await new Promise<void>((resolve) => {
            const go = () => { res.off('drain', go); res.off('close', go); resolve(); };
            res.once('drain', go);
            res.once('close', go);
          });
        }
        if (part.done) { res.end(); return; }
        part = await this.core.readDataExport(tenantId, user.userId, id, offset);
      }
    } catch (err) {
      // Too late for an error answer: cut the connection, so the browser reports a failed download and not a short file.
      this.log.error(`export download interrupted: ${(err as Error).message}`);
      res.destroy();
    }
  }

  private async adminOnly<T>(call: Promise<T>): Promise<T> {
    try {
      return await call;
    } catch (err) {
      if ((err as Error).message.includes(DATA_EXPORT_ADMIN_ONLY)) throw new ForbiddenException('Requires role: Admin');
      throw err;
    }
  }

  private tenant(): string {
    return this.context.get().tenantId;
  }

  private person(req: { user?: UserClaims }): UserClaims {
    const user = req.user as UserClaims;
    if (user.impersonatorId) throw new ForbiddenException('Sign in with your own account to export the database.');
    return user;
  }

  /** The POST is recorded by AuditInterceptor; a download is a GET, so it is recorded here. */
  private audit(tenantId: string, user: UserClaims, id: string, ip?: string): void {
    void this.bus
      .request({
        targetPlugin: 'audit', operation: 'record', version: 1, tenantId, source: 'gateway',
        correlationId: this.context.get().correlationId,
        payload: { userEmail: user.email, action: 'download', entityType: 'data-export', entityId: id, ...(ip ? { ip } : {}) },
      })
      .catch(() => undefined);
  }
}

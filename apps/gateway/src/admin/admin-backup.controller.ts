import { BadRequestException, Body, ConflictException, Controller, Get, HttpCode, Post, Req, UseGuards } from '@nestjs/common';
import { access, readFile, writeFile } from 'node:fs/promises';
import * as path from 'node:path';
import { BACKUP_ACTIONS, BackupAction, BackupActionSchema, BackupAgentStatus, BackupOverviewResponse, readBackupStatus } from '@eduscola/contracts';
import { AdminCapability, AdminCapabilityGuard } from '../auth/admin-capability.guard';
import { AuthGuard } from '../auth/auth.guard';
import { SuperAdminGuard } from '../auth/super-admin.guard';
import { CoreClient } from '../core-client.service';
import { actorOf, firstIssue, RequestWithUser } from './admin.util';

const stateDir = (): string => process.env.OFFSITE_BACKUP_STATE_DIR?.trim() || '/var/lib/eduscola-backup';
const requestFile = (action: BackupAction): string => path.join(stateDir(), 'requests', `${action}.json`);

/**
 * Super Admin — off-site backup (/admin/backup).
 *
 * Shows what the backup agent (deploy/backup) last published and passes it three fixed
 * requests, by leaving a file it looks for every minute. Nothing here runs a command,
 * restores anything or reads a credential: a restore is an operator's task, on the server.
 */
@Controller('admin/backup')
@UseGuards(AuthGuard, SuperAdminGuard, AdminCapabilityGuard)
@AdminCapability('backups')
export class AdminBackupController {
  constructor(private readonly core: CoreClient) {}

  @Get()
  async overview(): Promise<BackupOverviewResponse> {
    const pending: BackupAction[] = [];
    for (const action of BACKUP_ACTIONS) {
      if (await access(requestFile(action)).then(() => true, () => false)) pending.push(action);
    }
    return { status: await this.status(), pending };
  }

  @Post('actions')
  @HttpCode(202)
  async request(@Body() body: unknown, @Req() req: RequestWithUser): Promise<{ action: BackupAction }> {
    const parsed = BackupActionSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException(firstIssue(parsed.error));
    const { action } = parsed.data;
    if (!(await this.status())?.enabled) throw new ConflictException('Off-site backup is not enabled on this server');
    await this.core.adminAuditBackupAction(action, actorOf(req));
    try {
      await writeFile(requestFile(action), JSON.stringify({ requestedAt: new Date().toISOString() }), { flag: 'wx', mode: 0o600 });
    } catch (e) {
      // Already waiting: asking twice is asking once.
      if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw new ConflictException('The backup agent is not installed on this server');
    }
    return { action };
  }

  private async status(): Promise<BackupAgentStatus | null> {
    const raw = await readFile(path.join(stateDir(), 'status.json'), 'utf8').catch(() => null);
    return raw === null ? null : readBackupStatus(raw, new Date());
  }
}

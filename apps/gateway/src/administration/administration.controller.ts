import { Controller, Get, UseGuards } from '@nestjs/common';
import { readFile } from 'fs/promises';
import { RequestContextService } from '@eduscola/bus';
import { AuthGuard } from '../auth/auth.guard';
import { RolesGuard } from '../auth/roles.guard';
import { Roles } from '../auth/roles.decorator';
import { CoreClient, TenantDatabaseStatus } from '../core-client.service';

interface BackupStatus {
  status: 'success' | 'failed';
  timestamp: string;
  file: string;
  sizeBytes: number;
  retention: { dailyKept: number; weeklyKept: number; monthlyKept: number; dailyMax: number; weeklyMax: number; monthlyMax: number };
}

/**
 * Administration module (security-scoped, see CLAUDE.md Phase "Administration"):
 * read-only tenant-scoped introspection only. Deliberately does NOT expose a
 * SQL runner, a backup trigger/restore, or a migration run/rollback — those
 * would each be exploitable or destructive in a schema-per-tenant-in-one-
 * shared-Postgres-instance architecture. The one export of data is the school's
 * own, read-only, in data-export.controller.ts. Sits OUTSIDE /admin (Super-Admin
 * backoffice) — this is ordinary tenant-Admin territory.
 */
@Controller('administration')
@UseGuards(AuthGuard, RolesGuard)
@Roles('Admin')
export class AdministrationController {
  constructor(
    private readonly core: CoreClient,
    private readonly context: RequestContextService,
  ) {}

  /** Read-only DB metrics for the caller's OWN schema — no SQL input, ever. */
  @Get('database/status')
  async databaseStatus(): Promise<{ connected: boolean; status: TenantDatabaseStatus | null }> {
    try {
      const status = await this.core.getTenantDatabaseStatus(this.context.get().tenantId);
      return { connected: true, status };
    } catch {
      return { connected: false, status: null };
    }
  }

  /**
   * Read-only status of the ops-run cron backup (scripts/backup.sh, whole
   * cluster). No trigger, no restore — see the module-level comment above.
   * `configured: false` (not an error) when the status file doesn't exist yet,
   * e.g. a dev box that has never run the cron job.
   */
  @Get('backups/status')
  async backupsStatus(): Promise<{ configured: boolean; backup: BackupStatus | null }> {
    const path = process.env.BACKUP_STATUS_FILE ?? `${process.env.BACKUP_DIR ?? '/var/backups/eduscola'}/status.json`;
    try {
      const raw = await readFile(path, 'utf8');
      return { configured: true, backup: JSON.parse(raw) as BackupStatus };
    } catch {
      return { configured: false, backup: null };
    }
  }
}

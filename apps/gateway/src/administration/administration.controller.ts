import { BadRequestException, Body, Controller, Get, Post, UseGuards } from '@nestjs/common';
import { readFile } from 'fs/promises';
import { EventBus, RequestContextService } from '@eduscola/bus';
import { YearCopyRequestSchema, YearCopyResult } from '@eduscola/contracts';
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
 * own, read-only, in data-export.controller.ts. The one write here copies an
 * academic year's own rows into another year of the same school; it does not
 * take SQL and it does not delete the destination. Sits OUTSIDE /admin
 * (Super-Admin backoffice) — this is ordinary tenant-Admin territory.
 */
@Controller('administration')
@UseGuards(AuthGuard, RolesGuard)
@Roles('Admin')
export class AdministrationController {
  constructor(
    private readonly core: CoreClient,
    private readonly context: RequestContextService,
    private readonly bus: EventBus,
  ) {}

  /**
   * Copy selected data from one academic year into another existing year, or
   * into a year created for the copy. The new year is not made the active one.
   */
  @Post('year-copy')
  async copyYear(@Body() body: unknown): Promise<YearCopyResult> {
    const parsed = YearCopyRequestSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.issues[0]?.message ?? 'Invalid year copy');
    const tenantId = this.context.get().tenantId;
    const userId = this.context.get().userId;
    let destinationYearId = parsed.data.destinationYearId ?? '';
    if (parsed.data.newYear) {
      const created = await this.bus.request({
        targetPlugin: 'scheduling',
        operation: 'createYear',
        version: 1,
        tenantId,
        source: 'gateway',
        payload: { ...parsed.data.newYear, isActive: false },
      });
      if (!created.ok) throw new BadRequestException(created.error?.message ?? 'Could not create the academic year');
      destinationYearId = String((created.payload as { year?: { id?: string } } | undefined)?.year?.id ?? '');
      if (!destinationYearId) throw new BadRequestException('Could not create the academic year');
    }
    try {
      return await this.core.copyAcademicYear(tenantId, {
        userId: userId ?? '',
        sourceYearId: parsed.data.sourceYearId,
        destinationYearId,
        groups: parsed.data.groups,
      });
    } catch (err) {
      throw new BadRequestException((err as Error).message);
    }
  }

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

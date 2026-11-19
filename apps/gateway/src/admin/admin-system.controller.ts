import { BadRequestException, Controller, Get, Query, Req, Res, UseGuards } from '@nestjs/common';
import { ADMIN_PROFILE_CAPABILITIES, AdminProfile, ListAuditSchema, ServiceStatus, SystemHealthResponse } from '@eduscola/contracts';
import type { UserClaims } from '../auth/auth.service';
import { AuthGuard } from '../auth/auth.guard';
import { SuperAdminGuard } from '../auth/super-admin.guard';
import { CoreClient } from '../core-client.service';
import { firstIssue } from './admin.util';

/**
 * Super Admin — system health, stats and the cross-tenant audit log
 * (/admin/health, /admin/stats, /admin/audit). Read-only; guarded by
 * SuperAdminGuard.
 */
const EXPORT_MAX = 5000;

/** One CSV cell. A leading = + - @ would be run as a formula by a spreadsheet, so it is neutralised. */
function csvCell(v: unknown): string {
  let t = v === null || v === undefined ? '' : String(v);
  if (/^[=+\-@\t\r]/.test(t)) t = `'${t}`;
  return /[",\r\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t;
}

@Controller('admin')
@UseGuards(AuthGuard, SuperAdminGuard)
export class AdminSystemController {
  constructor(private readonly core: CoreClient) {}

  @Get('health')
  async health(): Promise<SystemHealthResponse> {
    // The gateway is 'up' by definition (it is answering this request). Core is
    // 'up' iff its health RPC round-trips; a failure means core — and the DB view
    // it reports — is unreachable.
    let core: ServiceStatus = 'up';
    let database: ServiceStatus = 'down';
    let nats: ServiceStatus = 'not_configured';
    let redis: ServiceStatus | undefined;
    try {
      const h = await this.core.getSystemHealth();
      database = h.database;
      nats = h.nats;
      redis = h.redis;
    } catch {
      core = 'down';
      database = 'down';
    }

    const services = { gateway: 'up' as ServiceStatus, core, database, nats, ...(redis ? { redis } : {}) };
    // Overall status keys ONLY off required services (gateway/core/database);
    // absent optional services (NATS on the in-memory bus, Redis) never degrade.
    const required: ServiceStatus[] = [services.gateway, services.core, services.database];
    const status: SystemHealthResponse['status'] = required.includes('down')
      ? 'down'
      : required.every((s) => s === 'up')
        ? 'ok'
        : 'degraded';
    return { status, services, checkedAt: new Date().toISOString() };
  }

  @Get('stats')
  async stats() {
    return { stats: await this.core.adminGetSystemStats() };
  }

  /**
   * The signed-in operator's administration profile, so the backoffice can hide
   * what the profile cannot reach instead of letting the click end in a 403.
   * `capabilities: null` = unrestricted (no profile, or super_admin).
   */
  @Get('me')
  async me(@Req() req: { user?: UserClaims }) {
    const claims = req.user as UserClaims;
    const user = await this.core.getUserById(claims.userId).catch(() => null);
    const profile = ((user as { admin_profile?: string | null } | null)?.admin_profile ?? null) as AdminProfile | null;
    const capabilities = profile ? (ADMIN_PROFILE_CAPABILITIES[profile] ?? null) : null;
    return { profile, capabilities: capabilities ? [...capabilities] : null, mfaEnabled: claims.mfaEnabled === true };
  }

  /**
   * CSV of the audit log under the same filters as GET /admin/audit, newest
   * first, capped at EXPORT_MAX rows (the response says when it was cut short).
   */
  @Get('audit/export')
  async auditExport(@Query() query: Record<string, unknown>, @Res() res: any) {
    const parsed = ListAuditSchema.safeParse({ ...query, limit: 200, offset: 0 });
    if (!parsed.success) throw new BadRequestException(firstIssue(parsed.error));
    const rows: Array<Record<string, any>> = [];
    let total = 0;
    for (let offset = 0; offset < EXPORT_MAX; offset += 200) {
      const page = await this.core.adminGetAuditLogs({ ...parsed.data, offset });
      total = page.total;
      rows.push(...(page.entries as unknown as Array<Record<string, any>>));
      if (rows.length >= total || page.entries.length === 0) break;
    }
    const out = rows.slice(0, EXPORT_MAX);
    const lines = [
      ['when', 'actor', 'action', 'target_type', 'target_id', 'tenant_id', 'detail'].join(','),
      ...out.map((e) =>
        [e.createdAt, e.actorEmail ?? e.actorUserId, e.action, e.targetType, e.targetId, e.tenantId, e.detail ? JSON.stringify(e.detail) : '']
          .map(csvCell)
          .join(','),
      ),
    ];
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="audit-log-${new Date().toISOString().slice(0, 10)}.csv"`);
    res.setHeader('Access-Control-Expose-Headers', 'Content-Disposition, X-Export-Total, X-Export-Rows');
    res.setHeader('X-Export-Total', String(total));
    res.setHeader('X-Export-Rows', String(out.length));
    res.send('\uFEFF' + lines.join('\r\n') + '\r\n');
  }

  @Get('audit')
  async audit(@Query() query: Record<string, unknown>) {
    const parsed = ListAuditSchema.safeParse(query);
    if (!parsed.success) throw new BadRequestException(firstIssue(parsed.error));
    return this.core.adminGetAuditLogs(parsed.data);
  }
}

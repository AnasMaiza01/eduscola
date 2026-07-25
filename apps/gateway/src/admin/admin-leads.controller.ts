import { BadRequestException, Body, Controller, Get, NotFoundException, Param, Patch, Query, Req, UseGuards } from '@nestjs/common';
import { UpdateLeadSchema, LEAD_KINDS, LEAD_STATUSES } from '@eduscola/contracts';
import { AuthGuard } from '../auth/auth.guard';
import { SuperAdminGuard } from '../auth/super-admin.guard';
import { CoreClient } from '../core-client.service';
import { actorOf, firstIssue, mapCoreError, RequestWithUser } from './admin.util';

/**
 * Super Admin — the commercial pipeline fed by the marketing site's contact and
 * demo forms (/admin/leads).
 *
 * Leads are PLATFORM data, not tenant data, so they belong here rather than in
 * any tenant's dashboard, and the same SuperAdminGuard that protects the rest of
 * the backoffice protects them. Reads are unaudited; the status/notes write is
 * audited by core alongside the change (no prospect PII in the audit detail).
 *
 * Without this, leads would be write-only — captured and unreadable — which is
 * the failure mode the whole fix exists to end.
 */
@Controller('admin/leads')
@UseGuards(AuthGuard, SuperAdminGuard)
export class AdminLeadsController {
  constructor(private readonly core: CoreClient) {}

  @Get()
  async list(@Query() query: Record<string, unknown>) {
    const kind = query.kind ? String(query.kind) : undefined;
    const status = query.status ? String(query.status) : undefined;
    if (kind && !(LEAD_KINDS as readonly string[]).includes(kind)) throw new BadRequestException('unknown lead kind');
    if (status && !(LEAD_STATUSES as readonly string[]).includes(status)) throw new BadRequestException('unknown lead status');
    const limit = query.limit !== undefined ? Number(query.limit) : undefined;
    const offset = query.offset !== undefined ? Number(query.offset) : undefined;
    if ((limit !== undefined && !Number.isFinite(limit)) || (offset !== undefined && !Number.isFinite(offset))) {
      throw new BadRequestException('limit and offset must be numbers');
    }
    return this.core.adminListLeads({ kind, status, limit, offset });
  }

  @Get(':id')
  async get(@Param('id') id: string) {
    const lead = await this.core.adminGetLead(id);
    if (!lead) throw new NotFoundException('lead not found');
    return { lead };
  }

  @Patch(':id')
  async update(@Param('id') id: string, @Body() body: unknown, @Req() req: RequestWithUser) {
    const parsed = UpdateLeadSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException(firstIssue(parsed.error));
    try {
      return { lead: await this.core.adminUpdateLead(id, parsed.data, actorOf(req)) };
    } catch (e) {
      mapCoreError(e);
    }
  }
}

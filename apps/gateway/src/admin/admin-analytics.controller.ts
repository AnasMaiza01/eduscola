import { BadRequestException, Controller, Get, Query, UseGuards } from '@nestjs/common';
import { AnalyticsQuerySchema } from '@eduscola/contracts';
import { AuthGuard } from '../auth/auth.guard';
import { SuperAdminGuard } from '../auth/super-admin.guard';
import { AdminCapability, AdminCapabilityGuard } from '../auth/admin-capability.guard';
import { CoreClient } from '../core-client.service';
import { firstIssue } from './admin.util';

/**
 * The §16 dashboard: «Nombre de visiteurs, sources d'acquisition, demandes de
 * démonstration, taux de conversion, pages les plus consultées, campagnes
 * performantes» — all six, from one call.
 *
 * Reachable by the Commercial, Content and Direction profiles as well as a full
 * super admin: §9 gives Direction «Tableaux de bord et indicateurs», and a
 * commercial operator who cannot see which campaign produced the demo requests
 * cannot do the job the events were collected for.
 */
@Controller('admin/analytics')
@UseGuards(AuthGuard, SuperAdminGuard, AdminCapabilityGuard)
@AdminCapability('analytics')
export class AdminAnalyticsController {
  constructor(private readonly core: CoreClient) {}

  @Get()
  async summary(@Query() query: Record<string, unknown>) {
    const parsed = AnalyticsQuerySchema.safeParse(query);
    if (!parsed.success) throw new BadRequestException(firstIssue(parsed.error));
    const { from, to } = parsed.data;
    // An inverted range returns nothing and looks like "no traffic", which is
    // the wrong diagnosis to hand someone. Refuse it instead.
    if (from && to && from > to) throw new BadRequestException('"from" must not be after "to"');
    return { summary: await this.core.siteAnalytics(from, to) };
  }
}

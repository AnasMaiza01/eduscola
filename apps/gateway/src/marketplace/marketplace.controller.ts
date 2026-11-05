import { BadRequestException, Body, Controller, Get, Param, Post, Put, Req, UseGuards } from '@nestjs/common';
import { AuthGuard } from '../auth/auth.guard';
import { RolesGuard } from '../auth/roles.guard';
import { Roles } from '../auth/roles.decorator';
import { CoreClient, AdminActor } from '../core-client.service';
import { actorOf, mapCoreError, RequestWithUser } from '../admin/admin.util';

const PLUGIN_ID = /^[a-z][a-z0-9-]*$/;
const OPERATIONS = ['install', 'activate', 'deactivate', 'update', 'uninstall'] as const;

@Controller('administration/marketplace')
@UseGuards(AuthGuard, RolesGuard)
@Roles('Admin')
export class MarketplaceController {
  constructor(private readonly core: CoreClient) {}

  @Get()
  async list(@Req() req: RequestWithUser) {
    const tenantId = req.user?.tenantId;
    if (!tenantId) throw new BadRequestException('tenant context is required');
    return { plugins: await this.core.marketplacePlugins(tenantId) };
  }

  @Post(':pluginId/:operation')
  async mutate(
    @Param('pluginId') pluginId: string,
    @Param('operation') operation: string,
    @Req() req: RequestWithUser,
  ) {
    if (!PLUGIN_ID.test(pluginId)) throw new BadRequestException('invalid plugin id');
    const lifecycleOperation = OPERATIONS.find((value) => value === operation);
    if (!lifecycleOperation) {
      throw new BadRequestException('unsupported plugin operation');
    }
    return this.run(req.user?.tenantId, pluginId, lifecycleOperation, actorOf(req));
  }

  @Put(':pluginId/configuration')
  async configure(
    @Param('pluginId') pluginId: string,
    @Body() body: unknown,
    @Req() req: RequestWithUser,
  ) {
    if (!PLUGIN_ID.test(pluginId)) throw new BadRequestException('invalid plugin id');
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      throw new BadRequestException('configuration must be a JSON object');
    }
    return this.run(req.user?.tenantId, pluginId, 'configure', actorOf(req), Object.fromEntries(Object.entries(body)));
  }

  private async run(
    tenantId: string | undefined,
    pluginId: string,
    operation: 'install' | 'activate' | 'deactivate' | 'configure' | 'update' | 'uninstall',
    actor: AdminActor,
    configuration?: Record<string, unknown>,
  ) {
    if (!tenantId) throw new BadRequestException('tenant context is required');
    try {
      await this.core.marketplaceLifecycle(tenantId, operation, pluginId, actor, configuration);
      return { ok: true };
    } catch (error) {
      mapCoreError(error);
    }
  }
}

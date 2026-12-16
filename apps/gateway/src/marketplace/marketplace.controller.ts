import { BadRequestException, Body, ConflictException, Controller, Get, Param, Post, Put, Req, UseGuards } from '@nestjs/common';
import { verifyPluginPackage } from '@eduscola/bus';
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

  /**
   * Check a signed package. The package names a plugin already built into this
   * process. It is never loaded as code.
   */
  @Post('packages/verify')
  async verify(@Body() body: unknown) {
    const checked = verifyPluginPackage(body, process.env.PLUGIN_REGISTRY_PUBLIC_KEY);
    if (!checked.ok) throw new BadRequestException(checked.error);
    return { ok: true, package: checked.package };
  }

  /**
   * Install or activate a signed package after the caller sets approved=true.
   * The version and dependencies must match the plugin registered in this
   * process. Uninstall stays on the existing route and does not drop tables.
   */
  @Post('packages/apply')
  async apply(@Body() body: unknown, @Req() req: RequestWithUser) {
    const raw = (body ?? {}) as Record<string, unknown>;
    if (raw.approved !== true) throw new BadRequestException('installation requires explicit approval');
    const operation = raw.operation === 'install' || raw.operation === 'activate' ? raw.operation : null;
    if (!operation) throw new BadRequestException('operation must be install or activate');
    const checked = verifyPluginPackage(body, process.env.PLUGIN_REGISTRY_PUBLIC_KEY);
    if (!checked.ok) throw new BadRequestException(checked.error);
    const tenantId = req.user?.tenantId;
    if (!tenantId) throw new BadRequestException('tenant context is required');
    const plugins = await this.core.marketplacePlugins(tenantId);
    const found = plugins.find((plugin) => plugin.id === checked.package.id);
    if (!found) throw new BadRequestException('plugin is not part of this installation');
    if (found.version !== checked.package.version) {
      throw new ConflictException('package version does not match this backend');
    }
    if (!found.compatible) throw new ConflictException('plugin is not compatible with this platform');
    const dependencies = [...found.dependencies].sort().join(',');
    const signed = [...checked.package.dependencies].sort().join(',');
    if (dependencies !== signed) throw new ConflictException('package dependencies do not match this backend');
    return this.run(tenantId, checked.package.id, operation, actorOf(req));
  }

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

import { Global, Module } from '@nestjs/common';
import { BusModule } from '@eduscola/bus';
import { Database } from './database/database.service';
import { TenantDbService } from './database/tenant-db.service';
import { ControlPlaneRepo } from './control-plane/control-plane.repo';
import { ControlPlaneRpc } from './control-plane/control-plane.rpc';
import { MigrationRunner } from './migrations/migration-runner.service';
import { ProvisioningService } from './tenancy/provisioning.service';
import { OutboxService } from './events/outbox.service';
import { PluginRuntime } from './plugins/plugin-runtime.service';

/**
 * The platform — the CORE service's providers. Everything here is horizontal
 * infrastructure that owns the database: tenancy, data, migrations, the plugin
 * runtime, the transactional outbox, and the control-plane RPC surface. There is
 * deliberately NO business logic; business capability arrives as plugins.
 *
 * The communication layer (EventBus, transports, context, logger, config) comes
 * from @eduscola/bus so this module — and the gateway — share it without sharing
 * each other. ControlPlaneRpc exposes the control-plane repo over the bus so the
 * gateway can read/write users + tenants WITHOUT importing this package.
 */
@Global()
@Module({
  imports: [BusModule],
  providers: [
    Database,
    TenantDbService,
    ControlPlaneRepo,
    ControlPlaneRpc,
    MigrationRunner,
    ProvisioningService,
    OutboxService,
    PluginRuntime,
  ],
  exports: [
    Database,
    TenantDbService,
    ControlPlaneRepo,
    MigrationRunner,
    ProvisioningService,
    OutboxService,
    PluginRuntime,
    BusModule,
  ],
})
export class PlatformModule {}

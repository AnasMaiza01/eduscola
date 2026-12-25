import { Global, Module } from '@nestjs/common';
import { join } from 'path';
import { BusModule } from '@eduscola/bus';
import { ConfigModule } from 'nestjs-config';
import { TenancyModule } from './tenancy/tenancy.module';
import { TenantSettingsService } from './config/tenant-settings.service';
import { MailService, NotificationsService, MailRpc } from './mail/mail.service';
import { EmailVerificationRpc } from './mail/email-verification.rpc';
import { DataExportService } from './export/data-export.service';
import { PasswordResetRpc } from './mail/password-reset.rpc';
import { Database } from './database/database.service';
import { TenantDbService } from './database/tenant-db.service';
import { ControlPlaneRepo } from './control-plane/control-plane.repo';
import { ControlPlaneRpc } from './control-plane/control-plane.rpc';
import { MigrationRunner } from './migrations/migration-runner.service';
import { MigrationService } from './migrations/migration.service';
import { ProvisioningService } from './tenancy/provisioning.service';
import { YearSchemaService } from './tenancy/year-schema.service';
import { YearDataCopyService } from './tenancy/year-data-copy.service';
import { OutboxService } from './events/outbox.service';
import { PluginRuntime } from './plugins/plugin-runtime.service';
import { TenantCacheService } from './cache/cache.service';
import { AiService } from './ai/ai.service';
import { AiRpc } from './ai/ai.rpc';
import { TeamsProvisioningService, TeamsRpc } from './teams/teams-provisioning.service';
import { LocalSetupService } from './setup/local-setup.service';
import { LocalWorkerService } from './jobs/local-worker.service';
import { StripeBillingService } from './billing/stripe-billing.service';
import { RegistrationRepo } from './registration/registration.repo';
import { DayStartedService } from './jobs/day-started.service';
import { BackupAlertService } from './jobs/backup-alert.service';
import { SelfRegistrationService } from './registration/self-registration.service';
import { SelfRegistrationRpc } from './registration/self-registration.rpc';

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
  imports: [
    BusModule,
    TenancyModule,
    // Environment-based tenant configuration (nestjs-config): loads the
    // config/ dir at the repo root (tenant-config.ts → YAML defaults+overrides).
    // An empty/missing dir yields an empty config; TenantSettingsService then
    // falls back to hard defaults, so every host boots regardless.
    // Local mode must not let nestjs-config read the repository .env. The
    // process has to export EDUSCOLA_DEPLOYMENT=local before Node starts,
    // because this argument is captured when the module is evaluated.
    // EDUSCOLA_CONFIG_GLOB points a compiled install at dist/config/*.js so
    // the process does not require the TypeScript sources.
    ConfigModule.load(
      process.env.EDUSCOLA_CONFIG_GLOB?.trim() || join(process.cwd(), 'config', '**/!(*.d).{ts,js}'),
      process.env.EDUSCOLA_DEPLOYMENT === 'local' ? (false as unknown as undefined) : undefined,
    ),
  ],
  providers: [
    Database,
    TenantDbService,
    ControlPlaneRepo,
    ControlPlaneRpc,
    MigrationRunner,
    MigrationService,
    ProvisioningService,
    YearSchemaService,
    YearDataCopyService,
    OutboxService,
    PluginRuntime,
    TenantCacheService,
    AiService,
    AiRpc,
    TenantSettingsService,
    MailService,
    NotificationsService,
    MailRpc,
    EmailVerificationRpc,
    PasswordResetRpc,
    DataExportService,
    TeamsProvisioningService,
    TeamsRpc,
    LocalSetupService,
    LocalWorkerService,
    DayStartedService,
    BackupAlertService,
    StripeBillingService,
    RegistrationRepo,
    SelfRegistrationService,
    SelfRegistrationRpc,
  ],
  exports: [
    Database,
    TenantDbService,
    ControlPlaneRepo,
    MigrationRunner,
    MigrationService,
    ProvisioningService,
    YearSchemaService,
    YearDataCopyService,
    OutboxService,
    PluginRuntime,
    TenantCacheService,
    AiService,
    TenantSettingsService,
    MailService,
    TeamsProvisioningService,
    LocalSetupService,
    LocalWorkerService,
    DayStartedService,
    SelfRegistrationService,
    BusModule,
    TenancyModule,
  ],
})
export class PlatformModule {}

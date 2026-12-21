/**
 * Core SDK surface. Plugins, the core service host, and test harnesses import
 * platform types/services from here; they never reach into deep module paths.
 *
 * The shared communication layer (@eduscola/bus) is re-exported so existing
 * importers of EventBus / RequestContextService / transports / loadDotenv keep
 * working unchanged after the extraction. The GATEWAY, by contrast, imports
 * @eduscola/bus directly and never imports this package.
 */
export * from '@eduscola/bus';
export * from './platform.module';
export * from './app.module';
export * from './database/database.service';
export * from './database/tenant-db.service';
export * from './control-plane/control-plane.repo';
export * from './control-plane/control-plane.rpc';
export * from './migrations/migration-runner.service';
export * from './migrations/migration.service';
export * from './tenancy/provisioning.service';
export * from './tenancy/year-schema.service';
export * from './tenancy/year-data-copy.service';
export * from './tenancy/tenancy.module';
export * from './tenancy/tenant-connection.factory';
export * from './events/outbox.service';
export * from './cache/cache.service';
export * from './config/tenant-settings.service';
export * from './mail/mail.service';
export * from './mail/email-verification.rpc';
export * from './mail/password-reset.rpc';
export * from './teams/teams-provisioning.service';
export * from './plugins/plugin-runtime.service';
export * from './ai/ai.service';
export * from './ai/ai.rpc';
export * from './ai/mock.provider';
export * from './database/year-schema.registry';
export * from './setup/local-setup.service';
export * from './jobs/local-worker.service';
export { DayStartedService } from './jobs/day-started.service';
export * from './jobs/file-job-queue';
export * from './billing/stripe-billing.service';
export * from './registration/registration.repo';
export * from './registration/self-registration.service';

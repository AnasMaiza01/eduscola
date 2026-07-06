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
export * from './tenancy/provisioning.service';
export * from './events/outbox.service';
export * from './plugins/plugin-runtime.service';

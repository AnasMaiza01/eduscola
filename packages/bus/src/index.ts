/**
 * @eduscola/bus — the shared communication layer.
 *
 * Imported by BOTH the core service and the gateway service so they can talk
 * over the transport (in-memory in one process, NATS across processes) without
 * importing each other. Depends only on @eduscola/contracts.
 */
export * from './config.service';
export * from './deployment';
export * from './file-token';
export * from './plugin-package';
export * from './request-context.service';
export * from './logger.service';
export * from './event-bus.service';
export * from './in-memory.transport';
export * from './nats.transport';
export * from './bus.module';
export * from './metrics';
export * from './sentry';

import { Injectable } from '@nestjs/common';
import pino, { Logger as Pino } from 'pino';
import { ConfigService } from './config.service';
import { RequestContextService } from './request-context.service';

/**
 * Structured, tenant-scoped logging. Every line is automatically stamped with
 * tenantId + correlationId from the ambient RequestContext, so logs and traces
 * are filterable per tenant and threadable across plugin hops.
 */
@Injectable()
export class LoggerService {
  private readonly root: Pino;

  constructor(
    config: ConfigService,
    private readonly context: RequestContextService,
  ) {
    this.root = pino({
      level: config.logLevel,
      base: { service: 'eduscola2-core' },
      transport: config.logPretty
        ? { target: 'pino-pretty', options: { colorize: true, translateTime: 'HH:MM:ss.l' } }
        : undefined,
    });
  }

  private bind(meta?: Record<string, unknown>) {
    const ctx = this.context.getOrNull();
    return {
      ...(ctx ? { tenantId: ctx.tenantId, correlationId: ctx.correlationId } : {}),
      ...meta,
    };
  }

  debug(msg: string, meta?: Record<string, unknown>): void {
    this.root.debug(this.bind(meta), msg);
  }
  info(msg: string, meta?: Record<string, unknown>): void {
    this.root.info(this.bind(meta), msg);
  }
  warn(msg: string, meta?: Record<string, unknown>): void {
    this.root.warn(this.bind(meta), msg);
  }
  error(msg: string, meta?: Record<string, unknown>): void {
    this.root.error(this.bind(meta), msg);
  }

  /** A logger view pre-scoped to a component (e.g. a plugin id). */
  forComponent(component: string) {
    return {
      debug: (m: string, meta?: Record<string, unknown>) => this.debug(m, { component, ...meta }),
      info: (m: string, meta?: Record<string, unknown>) => this.info(m, { component, ...meta }),
      warn: (m: string, meta?: Record<string, unknown>) => this.warn(m, { component, ...meta }),
      error: (m: string, meta?: Record<string, unknown>) => this.error(m, { component, ...meta }),
    };
  }
}

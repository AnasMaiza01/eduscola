import { Injectable } from '@nestjs/common';
import { AsyncLocalStorage } from 'async_hooks';
import { RequestContext, MissingTenantContextError } from '@eduscola/contracts';

/**
 * End-to-end context propagation. Every unit of work (HTTP request, event
 * handler, RPC handler) runs inside `run(ctx, fn)`, so tenantId + correlationId
 * are ambiently available to the logger and the tenant-routed data layer
 * without being threaded through every function signature.
 */
@Injectable()
export class RequestContextService {
  private readonly als = new AsyncLocalStorage<RequestContext>();

  run<T>(ctx: RequestContext, fn: () => T): T {
    return this.als.run(ctx, fn);
  }

  getOrNull(): RequestContext | undefined {
    return this.als.getStore();
  }

  get(): RequestContext {
    const ctx = this.als.getStore();
    if (!ctx) throw new MissingTenantContextError();
    return ctx;
  }

  get tenantId(): string {
    return this.get().tenantId;
  }
}

import { CallHandler, ExecutionContext, Injectable, NestInterceptor } from '@nestjs/common';
import { Observable, tap } from 'rxjs';
import { EventBus, RequestContextService } from '@eduscola/bus';

/**
 * Audit trail recorder — after every SUCCESSFUL mutating request (POST / PUT /
 * PATCH / DELETE) from an authenticated user, fire-and-forget an audit.record
 * to the Audit plugin. Never blocks or fails the user's request: recording
 * errors (including "audit plugin not enabled for this tenant") are swallowed.
 * Auth endpoints and the audit/error endpoints themselves are skipped.
 */
// /admin is skipped here on purpose: super-admin actions are cross-tenant and
// are audited in the CONTROL PLANE (super_admin_audit) by core, not in the
// per-tenant `audit` plugin this interceptor writes to.
// /leads is skipped for the mirror-image reason: a lead is a PROSPECT writing to
// the platform, stored in the control plane. Submitted from a tenant subdomain it
// would otherwise be filed as that school's own activity by an anonymous actor.
// /public is skipped for two reasons: it is anonymous (there is no actor worth
// recording) and POST /public/events is high-volume telemetry — auditing every
// page view would bury the tenant audit trail it is meant to keep readable.
// /mcp and /ai/assistant are skipped because they audit themselves with what
// actually happened (action prepared / approved / rejected / executed, and the
// route an approved action calls is audited as the user's own change); a
// generic "create mcp" line per protocol message would only bury that.
const SKIP_PREFIXES = ['/auth', '/audit', '/errors', '/health', '/feedback', '/admin', '/leads', '/public', '/mcp', '/ai/assistant', '/billing'];
const MUTATING = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

@Injectable()
export class AuditInterceptor implements NestInterceptor {
  constructor(
    private readonly bus: EventBus,
    private readonly context: RequestContextService,
  ) {}

  intercept(executionContext: ExecutionContext, next: CallHandler): Observable<unknown> {
    const req = executionContext.switchToHttp().getRequest();
    const method: string = req?.method ?? '';
    const path: string = req?.path ?? req?.url ?? '';

    if (!MUTATING.has(method) || SKIP_PREFIXES.some((p) => path.startsWith(p))) return next.handle();

    // Snapshot identity now — the async context is gone by the time tap() runs.
    let ctx: { tenantId: string; correlationId: string } | null = null;
    try {
      ctx = this.context.get();
    } catch {
      return next.handle(); // unauthenticated (e.g. public routes) — nothing to attribute
    }
    const tenantId = ctx?.tenantId;
    if (!tenantId) return next.handle();
    const correlationId = ctx?.correlationId ?? '';
    // "Log in as": the token is the impersonated person's, but the ACTOR is the
    // Admin behind it — the trail names the Admin and keeps whose view it was.
    const impersonatorEmail: string | undefined = req?.user?.impersonatorEmail || undefined;
    const userEmail: string | undefined = impersonatorEmail ?? req?.user?.email;
    const onBehalfOf: string | undefined = impersonatorEmail ? req?.user?.email : undefined;
    const ip: string | undefined = req?.ip;

    const segments = path.split('/').filter(Boolean);
    const entityType = segments[0] ?? 'unknown';
    const entityId = segments[1] && !/^(public|bulk|calculate|compute|save)/.test(segments[1]) ? segments[1] : undefined;
    const action = method === 'POST' ? 'create' : method === 'DELETE' ? 'delete' : 'update';

    return next.handle().pipe(
      tap(() => {
        this.bus
          .request({
            targetPlugin: 'audit',
            operation: 'record',
            version: 1,
            tenantId,
            source: 'gateway',
            correlationId,
            payload: {
              userEmail,
              action,
              entityType,
              ...(entityId ? { entityId } : {}),
              details: { method, path, ...(onBehalfOf ? { impersonating: onBehalfOf } : {}) },
              ip,
            },
          })
          .catch(() => undefined); // fire-and-forget
      }),
    );
  }
}

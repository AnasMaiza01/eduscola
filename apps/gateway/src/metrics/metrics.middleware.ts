import { Injectable, NestMiddleware } from '@nestjs/common';
import { httpConnStart, httpConnEnd, metricsEnabled, recordHttp } from '@eduscola/bus';

/**
 * Records per-request HTTP metrics (duration histogram, request/error counters,
 * in-flight gauge) — tenant-labelled from the verified `req.user`. No-op unless
 * PROMETHEUS_ENABLED. The route label prefers Express's matched pattern and
 * otherwise normalises ids out of the path, so cardinality stays bounded.
 */
function routeLabel(req: { route?: { path?: string }; path?: string; url?: string }): string {
  if (req.route?.path) return String(req.route.path);
  const path = String(req.path ?? req.url ?? '').split('?')[0];
  return (
    path
      .replace(/\/[0-9a-f]{8}-[0-9a-f-]{27,}/gi, '/:id') // uuids
      .replace(/\/\d+/g, '/:id') || '/'
  );
}

@Injectable()
export class MetricsMiddleware implements NestMiddleware {
  use(req: any, res: any, next: () => void): void {
    if (!metricsEnabled() || String(req.originalUrl ?? req.url ?? '').startsWith('/metrics')) return next();
    const start = process.hrtime.bigint();
    httpConnStart();
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      httpConnEnd();
      const durationSeconds = Number(process.hrtime.bigint() - start) / 1e9;
      recordHttp(req.method, routeLabel(req), res.statusCode, req.user?.tenantId, durationSeconds);
    };
    res.on('finish', finish);
    res.on('close', finish);
    next();
  }
}

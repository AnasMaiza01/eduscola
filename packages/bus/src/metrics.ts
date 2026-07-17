import * as promClient from 'prom-client';

/**
 * Prometheus metrics for the platform — shared by BOTH the gateway (HTTP) and
 * the core service (bus + DB), since both import @eduscola/bus.
 *
 * Everything is OPT-IN and fail-open: when PROMETHEUS_ENABLED !== 'true' the
 * registry is never created and every recorder below is a no-op, so instrumented
 * hot paths cost nothing and the platform behaves exactly as before. Metrics are
 * tenant-aware — HTTP and bus samples carry a `tenant` label where one is known.
 */

let registry: promClient.Registry | null = null;
let enabled = false;

interface Metrics {
  httpDuration: promClient.Histogram<string>;
  httpTotal: promClient.Counter<string>;
  httpErrors: promClient.Counter<string>;
  activeConnections: promClient.Gauge<string>;
  natsMessages: promClient.Counter<string>;
  dbDuration: promClient.Histogram<string>;
}
let M: Metrics | null = null;

export function metricsEnabled(): boolean {
  return enabled;
}
export function metricsContentType(): string {
  return registry?.contentType ?? promClient.register.contentType;
}
export async function renderMetrics(): Promise<string> {
  return registry ? registry.metrics() : '';
}

/**
 * Initialise the registry once per process. Idempotent and safe to call from
 * every entrypoint (gateway main, core main, combined dev server).
 * `service` labels every series so one Prometheus can tell gateway from core.
 */
export function initMetrics(service = process.env.SERVICE_NAME ?? 'eduscola'): void {
  if (registry) return;
  if (process.env.PROMETHEUS_ENABLED !== 'true') {
    enabled = false;
    return;
  }
  enabled = true;
  const prefix = `${(process.env.PROMETHEUS_NAMESPACE ?? 'eduscola').replace(/[^a-zA-Z0-9_]/g, '_')}_`;
  registry = new promClient.Registry();
  registry.setDefaultLabels({ service });

  // Node.js runtime: memory, CPU, GC stats, event loop lag, handles/requests.
  promClient.collectDefaultMetrics({ register: registry, prefix });

  M = {
    httpDuration: new promClient.Histogram({
      name: `${prefix}http_request_duration_seconds`,
      help: 'HTTP request duration in seconds',
      labelNames: ['method', 'route', 'status', 'tenant'],
      buckets: [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10],
      registers: [registry],
    }),
    httpTotal: new promClient.Counter({
      name: `${prefix}http_requests_total`,
      help: 'Total HTTP requests',
      labelNames: ['method', 'route', 'status', 'tenant'],
      registers: [registry],
    }),
    httpErrors: new promClient.Counter({
      name: `${prefix}http_errors_total`,
      help: 'HTTP responses with a 5xx status',
      labelNames: ['method', 'route', 'status', 'tenant'],
      registers: [registry],
    }),
    activeConnections: new promClient.Gauge({
      name: `${prefix}http_active_connections`,
      help: 'HTTP requests currently in flight',
      registers: [registry],
    }),
    natsMessages: new promClient.Counter({
      name: `${prefix}bus_messages_total`,
      help: 'Bus (NATS/in-memory) messages by kind',
      labelNames: ['kind', 'tenant'],
      registers: [registry],
    }),
    dbDuration: new promClient.Histogram({
      name: `${prefix}db_query_duration_seconds`,
      help: 'Database query duration in seconds',
      labelNames: ['scope'],
      buckets: [0.001, 0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5],
      registers: [registry],
    }),
  };
}

// --- recorders (all no-ops until initMetrics runs with the flag on) ----------

export function recordHttp(method: string, route: string, status: number, tenant: string | undefined, durationSeconds: number): void {
  if (!M) return;
  const labels = { method, route: route || 'unmatched', status: String(status), tenant: tenant || 'none' };
  M.httpDuration.observe(labels, durationSeconds);
  M.httpTotal.inc(labels);
  if (status >= 500) M.httpErrors.inc(labels);
}
export function httpConnStart(): void {
  M?.activeConnections.inc();
}
export function httpConnEnd(): void {
  M?.activeConnections.dec();
}
export function recordBusMessage(kind: 'publish' | 'request' | 'respond', tenant?: string): void {
  M?.natsMessages.inc({ kind, tenant: tenant || 'none' });
}
export function recordDbQuery(scope: 'control' | 'tenant', durationSeconds: number): void {
  M?.dbDuration.observe({ scope }, durationSeconds);
}

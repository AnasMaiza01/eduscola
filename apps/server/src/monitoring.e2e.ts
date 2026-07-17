import 'reflect-metadata';
// Metrics must be enabled BEFORE the app (and initMetrics) load.
process.env.PROMETHEUS_ENABLED = 'true';
process.env.PROMETHEUS_NAMESPACE = process.env.PROMETHEUS_NAMESPACE ?? 'eduscola';
import { existsSync } from 'fs';
import { join } from 'path';
import { Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { PlatformModule, loadDotenv, MigrationRunner, ProvisioningService, ControlPlaneRepo, initMetrics } from '@eduscola/core';
import * as jwt from 'jsonwebtoken';
import { GatewayModule } from '../../gateway/src/gateway.module';

/* eslint-disable no-console */
/**
 * Monitoring / observability e2e. Verifies the parts that are testable WITHOUT
 * bringing up the docker monitoring stack: the /metrics endpoint (format,
 * required metric families, tenant labelling, token protection) and the presence
 * of the stack's config files. Reachability of Grafana/Prometheus/Uptime Kuma is
 * probed best-effort and never fails the suite when the stack isn't running.
 */
@Module({ imports: [PlatformModule, GatewayModule] })
class TestBackendModule {}

const results: Record<string, boolean> = {};
function check(criterion: string, ok: boolean) {
  results[criterion] = ok;
  console.log(`${ok ? '✓ PASS' : '✗ FAIL'}  ${criterion}`);
}
function info(msg: string) {
  console.log(`  · ${msg}`);
}

const REQUIRED_METRICS = [
  'eduscola_http_request_duration_seconds',
  'eduscola_http_requests_total',
  'eduscola_http_errors_total',
  'eduscola_http_active_connections',
  'eduscola_bus_messages_total',
  'eduscola_db_query_duration_seconds',
  'eduscola_nodejs_eventloop_lag_seconds',
  'eduscola_nodejs_gc_duration_seconds',
  'eduscola_process_resident_memory_bytes',
];

async function main(): Promise<void> {
  loadDotenv(process.cwd());
  const secret = process.env.AUTH_SECRET;
  if (!secret) throw new Error('AUTH_SECRET must be set to run the monitoring e2e');
  initMetrics('eduscola-e2e');

  const app = await NestFactory.create(TestBackendModule, { logger: false });
  const migrations = app.get(MigrationRunner);
  const repo = app.get(ControlPlaneRepo);
  const provisioning = app.get(ProvisioningService);
  await migrations.runControlPlane();
  if (!(await repo.getTenant('acme'))) await provisioning.provisionTenant('acme', 'Acme Institute');

  const PORT = Number(process.env.E2E_MONITORING_PORT ?? 4112);
  await app.listen(PORT);
  const B = `http://localhost:${PORT}`;
  const get = async (path: string, headers: Record<string, string> = {}) => {
    const r = await fetch(`${B}${path}`, { headers });
    return { status: r.status, ct: r.headers.get('content-type') ?? '', body: await r.text() };
  };

  // Drive a tenant-scoped request so the tenant label appears (the token's
  // tenantId is stamped onto req.user regardless of the endpoint's own guard).
  const acmeToken = jwt.sign({ userId: 'mon-e2e', email: 'mon@acme.test', tenantId: 'acme', role: 'Admin' }, secret, {
    algorithm: 'HS256',
    expiresIn: 300,
  });
  await get('/auth/profile', { authorization: `Bearer ${acmeToken}` }).catch(() => undefined);
  await get('/health');

  console.log('\n▶ 1. /metrics endpoint');
  const m = await get('/metrics');
  check('/metrics returns 200', m.status === 200);
  check('/metrics content-type is text/plain', m.ct.includes('text/plain'));
  check('/metrics is valid Prometheus exposition (# HELP / # TYPE)', m.body.includes('# HELP') && m.body.includes('# TYPE'));
  for (const name of REQUIRED_METRICS) {
    check(`exposes ${name}`, m.body.includes(`# HELP ${name}`));
  }
  check('metrics are tenant-labelled (tenant="acme")', m.body.includes('tenant="acme"'));
  check('metrics carry the namespace prefix', m.body.includes('eduscola_'));

  console.log('\n▶ 2. /metrics protection (METRICS_TOKEN)');
  process.env.METRICS_TOKEN = 'e2e-metrics-secret';
  check('with a token set, no-token scrape → 401', (await get('/metrics')).status === 401);
  check('correct token → 200', (await get('/metrics', { authorization: 'Bearer e2e-metrics-secret' })).status === 200);
  delete process.env.METRICS_TOKEN;

  console.log('\n▶ 3. Monitoring stack config files present');
  const files = [
    'docker-compose.monitoring.yml',
    'deploy/monitoring/prometheus.yml',
    'deploy/monitoring/alert-rules.yml',
    'deploy/monitoring/alertmanager.yml',
    'deploy/monitoring/loki-config.yml',
    'deploy/monitoring/promtail-config.yml',
    'deploy/monitoring/grafana/provisioning/datasources/datasources.yml',
    'deploy/monitoring/grafana/dashboards/api-dashboard.json',
    'deploy/monitoring/grafana/dashboards/nodejs-dashboard.json',
  ];
  for (const f of files) check(`config exists: ${f}`, existsSync(join(process.cwd(), f)));

  console.log('\n▶ 4. Sentry wiring (optional — DSN not required to pass)');
  check('backend Sentry helper is wired (initSentry exported)', typeof (await import('@eduscola/bus')).initSentry === 'function');
  info(`SENTRY_DSN ${process.env.SENTRY_DSN ? 'is configured' : 'is not set (Sentry is a no-op until you add a DSN)'}`);

  console.log('\n▶ 5. Monitoring services reachability (best-effort; skipped when the stack is down)');
  for (const [name, url] of [
    ['Grafana', `http://localhost:${process.env.GRAFANA_PORT ?? 3000}/api/health`],
    ['Prometheus', `http://localhost:9090/-/healthy`],
    ['Uptime Kuma', `http://localhost:${process.env.UPTIME_KUMA_PORT ?? 3001}`],
  ] as const) {
    try {
      const r = await fetch(url, { signal: AbortSignal.timeout(1500) });
      info(`${name} reachable (HTTP ${r.status})`);
    } catch {
      info(`${name} not running here — bring up the monitoring profile to enable it`);
    }
  }

  console.log('\n' + '─'.repeat(72) + '\n▶ Monitoring — E2E');
  const allPass = Object.values(results).every(Boolean);
  for (const [k, v] of Object.entries(results)) console.log(`  ${v ? '✓' : '✗'} ${k}`);
  console.log(`\n${allPass ? '✅ MONITORING E2E VERIFIED' : '❌ SOME CHECKS FAILED'}\n`);

  await app.close();
  process.exit(allPass ? 0 : 1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

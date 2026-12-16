import 'reflect-metadata';
import * as http from 'http';
import { NestFactory } from '@nestjs/core';
import { initMetrics, metricsEnabled, metricsContentType, renderMetrics, initSentry } from '@eduscola/bus';

/**
 * Core has no Nest HTTP server (it answers over the bus). When metrics are on we
 * start a tiny standalone HTTP listener JUST for Prometheus to scrape, on
 * CORE_METRICS_PORT (default 4011), optionally token-protected by METRICS_TOKEN.
 */
function startCoreMetricsServer(): void {
  if (!metricsEnabled()) return;
  const port = Number(process.env.CORE_METRICS_PORT ?? 4011);
  const token = process.env.METRICS_TOKEN;
  http
    .createServer(async (req, res) => {
      if (!req.url || !req.url.startsWith('/metrics')) {
        res.statusCode = 404;
        return res.end('not found');
      }
      if (token) {
        const auth = req.headers['authorization'];
        const bearer = typeof auth === 'string' && auth.startsWith('Bearer ') ? auth.slice(7) : undefined;
        const provided = bearer ?? new URL(req.url, 'http://localhost').searchParams.get('token') ?? undefined;
        if (provided !== token) {
          res.statusCode = 401;
          return res.end('unauthorized');
        }
      }
      res.setHeader('Content-Type', metricsContentType());
      res.end(await renderMetrics());
    })
    .listen(port, () => process.stdout.write(`[core] metrics on :${port}/metrics\n`));
}
import {
  AppModule,
  loadDotenv,
  MigrationRunner,
  ProvisioningService,
  YearSchemaService,
  ControlPlaneRepo,
  PluginRuntime,
  OutboxService,
  LocalSetupService,
} from '@eduscola/core';
import { deploymentMode, assertLocalCoreConfig } from '@eduscola/bus';
import { PluginModule } from '@eduscola/contracts';
import students from '@eduscola/plugin-students';
import teachers from '@eduscola/plugin-teachers';
import courses from '@eduscola/plugin-courses';
import classes from '@eduscola/plugin-classes';
import grades from '@eduscola/plugin-grades';
import transcripts from '@eduscola/plugin-transcripts';
import attendance from '@eduscola/plugin-attendance';
import exams from '@eduscola/plugin-exams';
import programs from '@eduscola/plugin-programs';
import modules from '@eduscola/plugin-modules';
import payments from '@eduscola/plugin-payments';
import teacherPayments from '@eduscola/plugin-teacher-payments';
import admissions from '@eduscola/plugin-admissions';
import scheduling from '@eduscola/plugin-scheduling';
import parents from '@eduscola/plugin-parents';
import search from '@eduscola/plugin-search';
import analytics from '@eduscola/plugin-analytics';
import aiAssistant from '@eduscola/plugin-ai-assistant';
import isoCompetency from '@eduscola/plugin-iso-competency';
import blog from '@eduscola/plugin-blog';
import contact from '@eduscola/plugin-contact';
import complaints from '@eduscola/plugin-complaints';
import feedback from '@eduscola/plugin-feedback';
import messages from '@eduscola/plugin-messages';
import internships from '@eduscola/plugin-internships';
import healthInternships from '@eduscola/plugin-health-internships';
import documents from '@eduscola/plugin-documents';
import teacherSessions from '@eduscola/plugin-teacher-sessions';
import deliberation from '@eduscola/plugin-deliberation';
import audit from '@eduscola/plugin-audit';
import cash from '@eduscola/plugin-cash';
import notifications from '@eduscola/plugin-notifications';
import materials from '@eduscola/plugin-materials';
import planning from '@eduscola/plugin-planning';

/**
 * The CORE service host (`npm run core`).
 *
 * This is the composition root that OWNS the platform: the database, migrations,
 * tenant provisioning, the plugin runtime + business plugins, the transactional
 * outbox, and the control-plane RPC surface. It serves NO HTTP — it answers the
 * gateway (and any future service) purely over the bus.
 *
 * It deliberately lives in apps/server, not apps/core: the "no core → plugin"
 * boundary means the core LIBRARY must never import a business plugin, so the
 * concrete plugin list is wired here, in the host.
 */
const LOADED_PLUGINS: PluginModule[] = [students, teachers, courses, classes, grades, transcripts, attendance, exams, programs, modules, payments, teacherPayments, admissions, scheduling, parents, search, analytics, aiAssistant, isoCompetency, blog, contact, feedback, messages, internships, healthInternships, documents, teacherSessions, deliberation, audit, cash, notifications, materials, complaints, planning];

async function bootstrap(): Promise<void> {
  loadDotenv(process.cwd());
  if (deploymentMode() === 'local') assertLocalCoreConfig();
  initMetrics('core');
  initSentry('core'); // no-op unless SENTRY_DSN
  startCoreMetricsServer();

  // Application context = the platform with no HTTP server. Registering
  // ControlPlaneRpc (via PlatformModule) auto-binds the control-plane responders.
  const app = await NestFactory.createApplicationContext(AppModule, {
    logger: ['error', 'warn', 'log'],
  });
  app.enableShutdownHooks();

  // Ready the platform + a demo school so the gateway's login works out of the box.
  await app.get(MigrationRunner).runControlPlane();
  const repo = app.get(ControlPlaneRepo);
  const local = deploymentMode() === 'local';
  if (local) {
    const tokenFile = await app.get(LocalSetupService).ensureSetupToken();
    if (tokenFile) console.log(`[eduscola] first-run setup token file: ${tokenFile}`);
  } else if (!(await repo.getTenant('acme'))) {
    await app.get(ProvisioningService).provisionTenant('acme', 'Acme Institute');
  }

  // Load trusted local plugins; per-tenant activation remains persisted and is
  // never reset to enabled at process start.
  const runtime = app.get(PluginRuntime);
  for (const plugin of LOADED_PLUGINS) await runtime.register(plugin);
  runtime.validateRegistry();
  for (const tenant of await repo.listTenants()) {
    // Ensure the four default RBAC roles exist (idempotent) for every tenant.
    await repo.seedDefaultRoles(tenant.id);
    if ((await repo.listPluginInstallations(tenant.id)).length === 0) {
      await runtime.provisionDefaultPluginsForTenant(tenant.id);
    }
    await runtime.migrateEnabledForTenant(tenant.id);
    // A tenant split into per-year schemas: bring each year up to the freshly migrated base
    // (no-op for a tenant without any).
    await app.get(YearSchemaService).syncAll(tenant.id);
  }
  // If the demo admin already exists (seeded by the gateway over RPC), make sure
  // it carries the Admin role. Best-effort — harmless if the user isn't there yet.
  // Local installations have no demo account.
  if (!local) {
    const admin = await repo.getAccount('admin', 'acme');
    if (admin && admin.tenant_id && !admin.role) await repo.assignRoleByName(admin.tenant_id, admin.id, 'Admin');
  }

  // Outbox relay: drain once on boot (recover pre-crash events) then on a timer.
  const outbox = app.get(OutboxService);
  await outbox.relayPending();
  setInterval(() => void outbox.relayPending().catch(() => undefined), 5000);

  // Tenant soft-delete (0035): purge once on boot (recover a missed window)
  // then every 24h. Idempotent — no expired tenants → no-op.
  const provisioning = app.get(ProvisioningService);
  await provisioning.purgeExpiredTenants().catch(() => undefined);
  setInterval(() => void provisioning.purgeExpiredTenants().catch(() => undefined), 24 * 60 * 60 * 1000);

  const transport = process.env.EVENT_TRANSPORT ?? 'memory';
  // eslint-disable-next-line no-console
  console.log(`\n✅ Core service up (transport=${transport}). Answering over the bus; no HTTP.\n`);
}

bootstrap().catch((err) => {
  // eslint-disable-next-line no-console
  console.error(err);
  process.exit(1);
});

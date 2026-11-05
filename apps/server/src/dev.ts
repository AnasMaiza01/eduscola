import 'reflect-metadata';
import { Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import {
  PlatformModule,
  loadDotenv,
  MigrationRunner,
  ProvisioningService,
  YearSchemaService,
  ControlPlaneRepo,
  PluginRuntime,
  OutboxService,
} from '@eduscola/core';
import { HttpAdapterHost } from '@nestjs/core';
import { initMetrics, initSentry, sentryEnabled } from '@eduscola/bus';
import { SentryExceptionFilter } from '../../gateway/src/sentry/sentry-exception.filter';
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
import { v4 as uuid } from 'uuid';
import { json, urlencoded } from 'express';
import { GatewayModule } from '../../gateway/src/gateway.module';
import { AuthService } from '../../gateway/src/auth/auth.service';

/**
 * Combined DEV server (`npm run dev:server`, used by ./start.sh).
 *
 * Co-hosts the gateway (HTTP) and the core platform (DB + plugins + control-plane
 * RPC) in ONE process, so they share a single in-memory bus — no NATS broker
 * required. This is purely a local-dev convenience: the exact same GatewayModule
 * and PlatformModule that run as two independent services in production (over
 * NATS) run here in one process. For a real two-process run, use
 * `EVENT_TRANSPORT=nats npm run core` + `EVENT_TRANSPORT=nats npm run gateway`.
 */
const LOADED_PLUGINS: PluginModule[] = [students, teachers, courses, classes, grades, transcripts, attendance, exams, programs, modules, payments, teacherPayments, admissions, scheduling, parents, search, analytics, aiAssistant, isoCompetency, blog, contact, feedback, messages, internships, healthInternships, documents, teacherSessions, deliberation, audit, cash, notifications, materials, complaints, planning];

@Module({ imports: [PlatformModule, GatewayModule] })
class DevModule {}

async function bootstrap(): Promise<void> {
  loadDotenv(process.cwd());
  initMetrics('eduscola-dev'); // combined gateway+core; /metrics served on the gateway port
  // gateway/main.ts and server/main.ts both call initSentry — but THIS file is
  // what actually runs in prod (pm2 `eduscola2-prod` → `npm run dev:server`),
  // and it bootstraps DevModule directly rather than going through either
  // main.ts, so without this call Sentry silently never initialized on the
  // running stack no matter what SENTRY_DSN was set to.
  initSentry('eduscola-dev'); // no-op unless SENTRY_DSN

  const app = await NestFactory.create(DevModule, { logger: ['error', 'warn', 'log'], bodyParser: false });
  // Report 5xx to Sentry (only when enabled) — mirrors gateway/main.ts.
  if (sentryEnabled()) {
    app.useGlobalFilters(new SentryExceptionFilter(app.get(HttpAdapterHost).httpAdapter));
  }
  // CORS. Mirror main.ts EXACTLY, because THIS file is what the prod stack runs
  // (pm2 `eduscola2-prod` → `npm run dev:server`), not main.ts. When PUBLIC_DOMAIN
  // is set we must allow the apex AND every `*.PUBLIC_DOMAIN` tenant subdomain —
  // otherwise a tenant on {code}.PUBLIC_DOMAIN calling the apex /api is blocked by
  // CORS and its sign-in branding (and every other cross-origin call) fails. The
  // fixed-array fallback is for local dev, where the two SPAs sit on 5180/5190.
  // `credentials: true` so the httpOnly session cookie round-trips.
  const publicDomain = process.env.PUBLIC_DOMAIN?.trim();
  const corsOrigin = publicDomain
    ? (origin: string | undefined, cb: (err: Error | null, allow?: boolean) => void) => {
        if (!origin) return cb(null, true); // curl / server-to-server / same-origin
        try {
          const host = new URL(origin).hostname;
          return cb(null, host === publicDomain || host.endsWith(`.${publicDomain}`));
        } catch {
          return cb(null, false);
        }
      }
    // Local dev (PUBLIC_DOMAIN empty — prod NEVER takes this branch, it always
    // sets one). Comma-separated so the same stack can be reached both from the
    // box itself / an SSH tunnel (http://localhost:5180) AND from a browser on
    // another machine (http://<vps-ip>:5180): the array previously held exactly
    // one origin each, so making the second work meant breaking the first.
    : [
        ...(process.env.WEB_ORIGIN ?? 'http://localhost:5180').split(',').map((o) => o.trim()).filter(Boolean),
        ...(process.env.ADMIN_ORIGIN ?? 'http://localhost:5190').split(',').map((o) => o.trim()).filter(Boolean),
      ];
  app.enableCors({
    origin: corsOrigin,
    credentials: true,
    allowedHeaders: ['Authorization', 'Content-Type', 'X-Tenant-Code', 'X-Academic-Year', 'X-Correlation-Id'],
  });
  // Branding uploads carry base64 image data URIs, which blow past Express's
  // default 100 kB JSON limit — raise it (the payloads are still bounded by the
  // per-asset size checks in the branding contract).
  app.use(json({ limit: '5mb' }));
  app.use(urlencoded({ extended: true, limit: '5mb' }));

  // Platform bootstrap (same steps the core service does on boot).
  await app.get(MigrationRunner).runControlPlane();
  const repo = app.get(ControlPlaneRepo);
  if (!(await repo.getTenant('acme'))) {
    await app.get(ProvisioningService).provisionTenant('acme', 'Acme Institute');
  }
  const runtime = app.get(PluginRuntime);
  for (const plugin of LOADED_PLUGINS) await runtime.register(plugin);
  runtime.validateRegistry();
  for (const tenant of await repo.listTenants()) {
    // Ensure the four default RBAC roles exist (idempotent) — existing tenants
    // predate the roles migration, so provisionTenant alone wouldn't seed them.
    await repo.seedDefaultRoles(tenant.id);
    if ((await repo.listPluginInstallations(tenant.id)).length === 0) {
      await runtime.provisionDefaultPluginsForTenant(tenant.id);
    }
    await runtime.migrateEnabledForTenant(tenant.id);
    // A tenant split into per-year schemas: bring each year up to the freshly migrated base
    // (no-op for a tenant without any).
    await app.get(YearSchemaService).syncAll(tenant.id);
  }

  /**
   * Seed the demo admin (admin/admin) and give it the Admin role. Password
   * hashing is the gateway's AuthService.
   *
   * NEVER in production. This file is what the prod stack runs (pm2
   * `eduscola2-prod` → `npm run dev:server`), so an unguarded seed put a
   * working `admin`/`admin` Admin account on the live platform — a literal
   * credential fallback, exactly what the repo's hygiene rule forbids for
   * scripts. The guard is on NODE_ENV, and the password can be overridden with
   * DEV_ADMIN_PASSWORD; there is deliberately NO way to re-enable the literal
   * default under NODE_ENV=production.
   */
  if (process.env.NODE_ENV === 'production') {
    console.warn('[dev.ts] NODE_ENV=production — demo admin seed skipped (no default credentials).');
  } else {
    if (!(await repo.getUserByEmail('admin'))) {
      const passwordHash = await app.get(AuthService).hashPassword(process.env.DEV_ADMIN_PASSWORD ?? 'admin');
      await repo.insertUser(uuid(), 'admin', passwordHash, 'acme');
    }
    const admin = await repo.getUserByEmail('admin');
    if (admin && !admin.role) await repo.assignRoleByName('acme', admin.id, 'Admin');
  }

  const outbox = app.get(OutboxService);
  await outbox.relayPending();
  setInterval(() => void outbox.relayPending().catch(() => undefined), 5000);

  // Tenant soft-delete (0035): purge on boot + every 24h (idempotent no-op
  // when nothing is past its 15-day undo window).
  const provisioning = app.get(ProvisioningService);
  await provisioning.purgeExpiredTenants().catch(() => undefined);
  setInterval(() => void provisioning.purgeExpiredTenants().catch(() => undefined), 24 * 60 * 60 * 1000);

  const port = Number(process.env.GATEWAY_PORT ?? 3000);
  await app.listen(port, process.env.GATEWAY_HOST ?? "127.0.0.1");
  // eslint-disable-next-line no-console
  console.log(`\n✅ eduscola2 combined dev server on http://localhost:${port} (gateway + core, in-process)`);
  // eslint-disable-next-line no-console
  console.log('   Login: POST /auth/login {"username":"admin","password":"admin"}\n');
}

bootstrap().catch((err) => {
  // eslint-disable-next-line no-console
  console.error(err);
  process.exit(1);
});

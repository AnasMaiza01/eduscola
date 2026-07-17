import 'reflect-metadata';
import { Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import {
  PlatformModule,
  loadDotenv,
  MigrationRunner,
  ProvisioningService,
  ControlPlaneRepo,
  PluginRuntime,
  OutboxService,
} from '@eduscola/core';
import { initMetrics } from '@eduscola/bus';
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
import feedback from '@eduscola/plugin-feedback';
import messages from '@eduscola/plugin-messages';
import internships from '@eduscola/plugin-internships';
import documents from '@eduscola/plugin-documents';
import teacherSessions from '@eduscola/plugin-teacher-sessions';
import deliberation from '@eduscola/plugin-deliberation';
import audit from '@eduscola/plugin-audit';
import lms from '@eduscola/plugin-lms';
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
const LOADED_PLUGINS: PluginModule[] = [students, teachers, courses, classes, grades, transcripts, attendance, exams, programs, modules, payments, teacherPayments, admissions, scheduling, parents, search, analytics, aiAssistant, isoCompetency, blog, contact, feedback, messages, internships, documents, teacherSessions, deliberation, audit, lms];

@Module({ imports: [PlatformModule, GatewayModule] })
class DevModule {}

async function bootstrap(): Promise<void> {
  loadDotenv(process.cwd());
  initMetrics('eduscola-dev'); // combined gateway+core; /metrics served on the gateway port

  const app = await NestFactory.create(DevModule, { logger: ['error', 'warn', 'log'], bodyParser: false });
  // Mirror the gateway's production CORS: allow credentials so the httpOnly
  // session cookie (Phase 2) round-trips, and permit the auth/tenant headers.
  // Without `credentials: true` the browser blocks any `fetch(..., {credentials:
  // 'include'})` — which is what the login call now uses.
  app.enableCors({
    // Two dev SPAs on distinct origins: the tenant app (5180) and the Super Admin
    // backoffice (5190). Allow both so each can call the gateway with credentials.
    origin: [
      process.env.WEB_ORIGIN ?? 'http://localhost:5180',
      process.env.ADMIN_ORIGIN ?? 'http://localhost:5190',
    ],
    credentials: true,
    allowedHeaders: ['Authorization', 'Content-Type', 'X-Tenant-Code', 'X-Correlation-Id'],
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
  for (const tenant of await repo.listTenants()) {
    // Ensure the four default RBAC roles exist (idempotent) — existing tenants
    // predate the roles migration, so provisionTenant alone wouldn't seed them.
    await repo.seedDefaultRoles(tenant.id);
    for (const plugin of LOADED_PLUGINS) {
      await repo.grantEntitlement(tenant.id, plugin.manifest.entitlement);
      await runtime.enableForTenant(tenant.id, plugin.manifest.id);
    }
  }

  // Seed the demo admin (admin/admin) and give it the Admin role. Password hashing
  // is the gateway's AuthService.
  if (!(await repo.getUserByEmail('admin'))) {
    const passwordHash = await app.get(AuthService).hashPassword('admin');
    await repo.insertUser(uuid(), 'admin', passwordHash, 'acme');
  }
  const admin = await repo.getUserByEmail('admin');
  if (admin && !admin.role) await repo.assignRoleByName('acme', admin.id, 'Admin');

  const outbox = app.get(OutboxService);
  await outbox.relayPending();
  setInterval(() => void outbox.relayPending().catch(() => undefined), 5000);

  const port = Number(process.env.GATEWAY_PORT ?? 3000);
  await app.listen(port);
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

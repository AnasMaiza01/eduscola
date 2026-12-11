import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { HttpAdapterHost } from '@nestjs/core';
import { loadDotenv, initMetrics, initSentry, sentryEnabled } from '@eduscola/bus';
import { SentryExceptionFilter } from './sentry/sentry-exception.filter';
import { v4 as uuid } from 'uuid';
import { json, urlencoded } from 'express';
import { GatewayModule } from './gateway.module';
import { AuthService } from './auth/auth.service';
import { CoreClient } from './core-client.service';
import { mobileCompatPolicy } from './mobile/mobile-compat';

/**
 * Start the gateway SERVICE — the HTTP front door only. It owns no database and
 * no plugins: everything platform-side (migrations, provisioning, plugins,
 * outbox) belongs to the core service. The gateway talks to core exclusively
 * over the bus (CoreClient RPC), so run the core service alongside it — in one
 * process over in-memory, or as a separate process over NATS.
 */
async function bootstrap(): Promise<void> {
  loadDotenv(process.cwd());
  initMetrics('gateway'); // no-op unless PROMETHEUS_ENABLED — see /metrics controller
  initSentry('gateway'); // no-op unless SENTRY_DSN

  const app = await NestFactory.create(GatewayModule, { logger: ['error', 'warn', 'log'], bodyParser: false });
  // Report 5xx to Sentry (only when enabled, so error handling is unchanged off).
  if (sentryEnabled()) {
    app.useGlobalFilters(new SentryExceptionFilter(app.get(HttpAdapterHost).httpAdapter));
  }
  // CORS. In production the frontend lives on the apex + every tenant subdomain,
  // so when PUBLIC_DOMAIN is set we allow the apex and any `*.PUBLIC_DOMAIN`
  // origin. Otherwise (dev) we fall back to the single configured WEB_ORIGIN.
  const publicDomain = process.env.PUBLIC_DOMAIN?.trim();
  // In production the admin backoffice is just another `*.PUBLIC_DOMAIN` origin
  // (admin.PUBLIC_DOMAIN), already covered by the wildcard below. In dev the two
  // SPAs are distinct origins (tenant app 5180, admin backoffice 5190), so allow
  // both.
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
    : [process.env.WEB_ORIGIN ?? 'http://localhost:5180', process.env.ADMIN_ORIGIN ?? 'http://localhost:5190'];
  app.enableCors({
    origin: corsOrigin,
    credentials: true,
    allowedHeaders: ['Authorization', 'Content-Type', 'X-Tenant-Code', 'X-Academic-Year', 'X-Correlation-Id', 'X-App-Compat'],
  });
  // Raise the JSON limit above Express's 100 kB default so base64 branding
  // uploads fit (still bounded by the branding contract's per-asset size caps).
  // Internship paperwork travels as base64 JSON and a school may allow files up to
  // 10 MB (settings.uploads.defaultMaxMb), i.e. ~13.4 MB of base64: these routes get a
  // larger ceiling; the per-document-type limit is then enforced by the plugin.
  // The final report and the slides may reach 30 MB (STAGE_DELIVERABLE_MAX_MB), i.e. ~40 MB of
  // base64: only that one route shape gets the big ceiling, before the general one below.
  app.use(/^\/internships\/[^/]+\/files\/[^/]+$/, json({ limit: '42mb' }));
  app.use('/internships', json({ limit: '15mb' }));
  // Teacher CVs and files (feedback #734) use the same 10 MB ceiling as an internship agreement.
  app.use(/^\/teachers\/[^/]+\/files$/, json({ limit: '15mb' }));
  app.use(json({ limit: '5mb' }));
  app.use(urlencoded({ extended: true, limit: '5mb' }));

  // Seed the demo admin so the existing login (admin/admin) works out of the box.
  // Password hashing is auth logic and stays here; the row is written through the
  // core service (RPC), never a direct DB call. Best-effort: if core isn't up yet
  // it's a warning, not a crash — a later request (or restart) will seed it.
  const core = app.get(CoreClient);
  try {
    if (!(await core.getUserByEmail('admin'))) {
      const passwordHash = await app.get(AuthService).hashPassword('admin');
      await core.insertUser(uuid(), 'admin', passwordHash, 'acme');
    }
    // Give the demo admin the Admin role (roles are seeded by the core service).
    const admin = await core.getUserByEmail('admin');
    if (admin && !admin.role) await core.assignRoleByName('acme', admin.id, 'Admin');
  } catch (err) {
    // eslint-disable-next-line no-console
    console.warn(`⚠️  admin seed skipped (is the core service running?): ${(err as Error).message}`);
  }

  const port = Number(process.env.GATEWAY_PORT ?? 3000);
  const mobile = mobileCompatPolicy();
  await app.listen(port);
  // eslint-disable-next-line no-console
  console.log(`\n✅ Gateway (front door) on http://localhost:${port}`);
  // eslint-disable-next-line no-console
  console.log(`   mobile app lock: ${mobile.enforce ? 'on' : 'off'} (stamp ${mobile.stamp.slice(0, 12)})`);
  // eslint-disable-next-line no-console
  console.log('   GET /health · POST /auth/login {"username":"admin","password":"admin"} · GET /me\n');
}

bootstrap().catch((err) => {
  // eslint-disable-next-line no-console
  console.error(err);
  process.exit(1);
});

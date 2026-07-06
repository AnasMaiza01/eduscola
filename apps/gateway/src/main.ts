import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { loadDotenv } from '@eduscola/bus';
import { v4 as uuid } from 'uuid';
import { json, urlencoded } from 'express';
import { GatewayModule } from './gateway.module';
import { AuthService } from './auth/auth.service';
import { CoreClient } from './core-client.service';

/**
 * Start the gateway SERVICE — the HTTP front door only. It owns no database and
 * no plugins: everything platform-side (migrations, provisioning, plugins,
 * outbox) belongs to the core service. The gateway talks to core exclusively
 * over the bus (CoreClient RPC), so run the core service alongside it — in one
 * process over in-memory, or as a separate process over NATS.
 */
async function bootstrap(): Promise<void> {
  loadDotenv(process.cwd());

  const app = await NestFactory.create(GatewayModule, { logger: ['error', 'warn', 'log'], bodyParser: false });
  // Allow ONLY the configured frontend origin (not every site) to call this door.
  app.enableCors({ origin: process.env.WEB_ORIGIN ?? 'http://localhost:5180' });
  // Raise the JSON limit above Express's 100 kB default so base64 branding
  // uploads fit (still bounded by the branding contract's per-asset size caps).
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
  await app.listen(port);
  // eslint-disable-next-line no-console
  console.log(`\n✅ Gateway (front door) on http://localhost:${port}`);
  // eslint-disable-next-line no-console
  console.log('   GET /health · POST /auth/login {"username":"admin","password":"admin"} · GET /me\n');
}

bootstrap().catch((err) => {
  // eslint-disable-next-line no-console
  console.error(err);
  process.exit(1);
});

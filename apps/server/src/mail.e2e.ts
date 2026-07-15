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
  Database,
  MailService,
} from '@eduscola/core';
import messagesPlugin from '@eduscola/plugin-messages';
import * as jwt from 'jsonwebtoken';
import { GatewayModule } from '../../gateway/src/gateway.module';

/* eslint-disable no-console */
/**
 * Mail + notifications end-to-end suite (iteam-parity Phase 16).
 *
 * MAIL_HOST is unset in dev → the MailService runs in LOG-ONLY mode (like the
 * source system's fallback): sends are recorded, never transported. This suite
 * drives a real business event (message sent over HTTP) and asserts the
 * event → email notification pipeline fired.
 */
@Module({ imports: [PlatformModule, GatewayModule] })
class TestBackendModule {}

const results: Record<string, boolean> = {};
function check(criterion: string, ok: boolean) {
  results[criterion] = ok;
  console.log(`${ok ? '✓ PASS' : '✗ FAIL'}  ${criterion}`);
}
function banner(t: string) {
  console.log('\n' + '─'.repeat(72) + `\n▶ ${t}\n` + '─'.repeat(72));
}
async function waitFor(pred: () => boolean, timeoutMs = 5000): Promise<boolean> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (pred()) return true;
    await new Promise((r) => setTimeout(r, 40));
  }
  return false;
}

async function main(): Promise<void> {
  loadDotenv(process.cwd());
  delete process.env.MAIL_HOST; // force log-only mode regardless of local .env
  delete process.env.BREVO_API_KEY; // …and ignore any configured Brevo key
  const secret = process.env.AUTH_SECRET;
  if (!secret) throw new Error('AUTH_SECRET must be set to run the mail e2e');

  const app = await NestFactory.create(TestBackendModule, { logger: false });
  const migrations = app.get(MigrationRunner);
  const repo = app.get(ControlPlaneRepo);
  const provisioning = app.get(ProvisioningService);
  const runtime = app.get(PluginRuntime);
  const db = app.get(Database);
  const mail = app.get(MailService);

  await migrations.runControlPlane();
  if (!(await repo.getTenant('acme'))) await provisioning.provisionTenant('acme', 'Acme Institute');
  await runtime.register(messagesPlugin);
  await repo.updateSubscription('acme', 'enterprise');
  await repo.grantEntitlement('acme', messagesPlugin.manifest.entitlement);
  await runtime.enableForTenant('acme', 'messages');
  await db.tenantQuery('acme', 'DELETE FROM messages__message');

  const token = (email: string) =>
    jwt.sign({ userId: `e2e-${email}`, email, tenantId: 'acme' }, secret, { algorithm: 'HS256', expiresIn: 3600 });

  const PORT = Number(process.env.E2E_MAIL_PORT ?? 4131);
  await app.listen(PORT);
  const B = `http://localhost:${PORT}`;

  banner('1. Log-only mode');
  check('MAIL_HOST unset → not configured (log-only)', mail.configured === false);
  const direct = await mail.send({ to: 'someone@acme.test', subject: 'Hello', text: 'Direct send' });
  check('direct send is recorded but not transported', direct === false && mail.sentLog.some((m) => m.to === 'someone@acme.test' && !m.transported));

  banner('2. Event → email notification pipeline');
  const before = mail.sentLog.length;
  const res = await fetch(`${B}/messages`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token('alice@acme.test')}` },
    body: JSON.stringify({ recipientEmail: 'bob@acme.test', subject: 'Ping', body: 'Notification test' }),
  });
  check('message sent over HTTP', res.ok);
  const notified = await waitFor(() =>
    mail.sentLog.slice(before).some((m) => m.to === 'bob@acme.test' && m.subject === 'You have a new message'),
  );
  check('message.sent event produced a notification email to the recipient', notified);

  banner('Mail + notifications — E2E');
  const allPass = Object.values(results).every(Boolean);
  console.log(allPass ? '\nALL CHECKS PASSED ✅' : '\nSOME CHECKS FAILED ❌');
  await app.close();
  process.exit(allPass ? 0 : 1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

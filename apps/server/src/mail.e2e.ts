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
  await db.tenantQueryForTenant('acme', 'DELETE FROM messages__message');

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

  banner('3. Shared layout + signature (feedback: improve emails, add a signature)');
  const pre = mail.sentLog.length;
  await mail.send({ to: 'a@acme.test', subject: 'S', text: 'Bonjour Ada', school: { name: 'École <Test>', logoUrl: 'https://school.example/api/tenants/logo', color: '#112233' } });
  await mail.send({ to: 'b@acme.test', subject: 'S', text: 'Hello Bob', lang: 'en' });
  await mail.send({ to: 'c@acme.test', subject: 'S', text: 'internal alert', plain: true });
  await mail.send({ to: 'd@acme.test', subject: 'S', text: 'x', school: { name: 'Data', logoUrl: 'data:image/png;base64,AAAA' } });
  const fr = mail.sentLog.slice(pre).find((m) => m.to === 'a@acme.test');
  const en = mail.sentLog.slice(pre).find((m) => m.to === 'b@acme.test');
  const plain = mail.sentLog.slice(pre).find((m) => m.to === 'c@acme.test');
  const data = mail.sentLog.slice(pre).find((m) => m.to === 'd@acme.test');
  check('school mail is signed "L’équipe <school>" in text', !!fr && fr.text.includes('Cordialement,') && fr.text.includes('L’équipe École <Test>'));
  check('school name is HTML-escaped in the header and signature', !!fr?.html && !fr.html.includes('École <Test>') && fr.html.includes('École &lt;Test&gt;'));
  check('https logo is rendered as an <img>, accent colour applied', !!fr?.html && fr.html.includes('<img src="https://school.example/api/tenants/logo"') && fr.html.includes('#112233'));
  check('platform mail (no school) is signed by EduScola', !!en && en.text.includes('The EduScola team'));
  check('English mail gets the English sign-off', !!en && en.text.includes('Kind regards,'));
  // The footer asks not to reply only when no Reply-To inbox is configured (the env may set one).
  const noteShown = !!fr && fr.text.includes('Ceci est un message automatique');
  check('no-reply footer shown exactly when there is no Reply-To', noteShown === !process.env.BREVO_REPLY_TO);
  check('plain mails are sent exactly as given (no signature)', !!plain && plain.text === 'internal alert' && plain.html === undefined);
  check('a data: URI logo is never put in an email (text wordmark instead)', !!data?.html && !data.html.includes('data:image') && data.html.includes('>Data<'));

  banner('4. EduScola logo beside the school\'s (only when the app is published over https)');
  const LOGO = 'https://app.example/assets/images/png/eduscola_logo_transparent.png';
  check('no EduScola image without an https app URL', !/eduscola_logo/.test(fr?.html ?? '') || /^https:/i.test(process.env.PUBLIC_APP_URL ?? ''));
  const savedUrl = process.env.PUBLIC_APP_URL;
  process.env.PUBLIC_APP_URL = 'https://app.example/';
  const pre2 = mail.sentLog.length;
  await mail.send({ to: 'e@acme.test', subject: 'S', text: 'x', school: { name: 'Both', logoUrl: 'https://school.example/api/tenants/logo' } });
  await mail.send({ to: 'f@acme.test', subject: 'S', text: 'x', school: { name: 'NoLogo' } });
  await mail.send({ to: 'g@acme.test', subject: 'S', text: 'x' });
  process.env.PUBLIC_APP_URL = 'http://insecure.example';
  await mail.send({ to: 'h@acme.test', subject: 'S', text: 'x', school: { name: 'Plain' } });
  if (savedUrl === undefined) delete process.env.PUBLIC_APP_URL; else process.env.PUBLIC_APP_URL = savedUrl;
  const sent = (to: string) => mail.sentLog.slice(pre2).find((m) => m.to === to);
  const both = sent('e@acme.test'), noLogo = sent('f@acme.test'), platform = sent('g@acme.test'), insecure = sent('h@acme.test');
  check('a school with a logo: its logo AND the EduScola logo', !!both?.html && both.html.includes('<img src="https://school.example/api/tenants/logo"') && both.html.includes(`<img src="${LOGO}"`));
  check('a school without a logo: its name, plus the EduScola logo', !!noLogo?.html && noLogo.html.includes('>NoLogo<') && noLogo.html.includes(`<img src="${LOGO}"`) && (noLogo.html.match(/<img /g) ?? []).length === 1);
  check('platform mail: the EduScola logo heads the mail, once', !!platform?.html && (platform.html.match(/<img /g) ?? []).length === 1 && platform.html.includes(`<img src="${LOGO}"`));
  check('the text version still says "Envoyé via EduScola"', !!both && both.text.includes('Envoyé via EduScola'));
  check('an http app URL never yields an image', !!insecure?.html && !insecure.html.includes('<img '));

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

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
  EventBus,
  Database,
} from '@eduscola/core';
import { eventSubscriptionSubject, EventEnvelope } from '@eduscola/contracts';
import teachersPlugin from '@eduscola/plugin-teachers';
import messagesPlugin from '@eduscola/plugin-messages';
import * as jwt from 'jsonwebtoken';
import { GatewayModule } from '../../gateway/src/gateway.module';

/* eslint-disable no-console */
/**
 * Messages end-to-end suite (iteam-parity Phase 16).
 *
 * Internal user-to-user mail: send + inbox/sent folders + directory + thread +
 * markRead/star/archive + per-side soft delete + unread count + mailbox privacy
 * (a user can't read someone else's message) + tenant isolation + auth + events.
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
  const secret = process.env.AUTH_SECRET;
  if (!secret) throw new Error('AUTH_SECRET must be set to run the messages e2e');

  const app = await NestFactory.create(TestBackendModule, { logger: false });
  const migrations = app.get(MigrationRunner);
  const repo = app.get(ControlPlaneRepo);
  const provisioning = app.get(ProvisioningService);
  const runtime = app.get(PluginRuntime);
  const bus = app.get(EventBus);
  const db = app.get(Database);

  await migrations.runControlPlane();
  for (const [id, name] of [
    ['acme', 'Acme Institute'],
    ['globex', 'Globex Academy'],
  ] as const) {
    if (!(await repo.getTenant(id))) await provisioning.provisionTenant(id, name);
  }
  const plugins = [teachersPlugin, messagesPlugin];
  for (const p of plugins) await runtime.register(p);
  for (const t of ['acme', 'globex']) await repo.updateSubscription(t, 'enterprise');
  for (const t of ['acme', 'globex']) {
    for (const p of plugins) {
      await repo.grantEntitlement(t, p.manifest.entitlement);
      await runtime.enableForTenant(t, p.manifest.id);
    }
    for (const tbl of ['messages__message', 'teachers__teacher']) {
      await db.tenantQuery(t, `DELETE FROM ${tbl}`);
    }
  }

  const events: EventEnvelope[] = [];
  for (const type of ['messages.message.sent', 'messages.message.read']) {
    await bus.subscribe(eventSubscriptionSubject(type, 1), async (env) => {
      events.push(env);
    });
  }

  const token = (tenantId: string, email: string) =>
    jwt.sign({ userId: `e2e-${email}`, email, tenantId }, secret, { algorithm: 'HS256', expiresIn: 3600 });
  const alice = token('acme', 'alice@acme.test');
  const bob = token('acme', 'bob@acme.test');
  const eve = token('globex', 'eve@globex.test');

  const PORT = Number(process.env.E2E_MESSAGES_PORT ?? 4122);
  await app.listen(PORT);
  const B = `http://localhost:${PORT}`;
  const send = async (method: string, path: string, tok?: string, body?: unknown) => {
    const r = await fetch(`${B}${path}`, {
      method,
      headers: { 'Content-Type': 'application/json', ...(tok ? { Authorization: `Bearer ${tok}` } : {}) },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
    return { status: r.status, ok: r.ok, body: (await r.json().catch(() => ({}))) as any };
  };

  // ==========================================================================
  banner('1. Send + inbox/sent folders + read flag');
  const sent1 = await send('POST', '/messages', alice, {
    recipientEmail: 'bob@acme.test',
    subject: 'Welcome',
    body: 'Hello Bob, welcome to Acme.',
    attachments: [{ name: 'note.txt', type: 'text/plain', size: 11, dataUri: 'data:text/plain;base64,aGVsbG8gd29ybGQ=' }],
  });
  const m1 = sent1.body.message;
  check('send → 2xx + message with sender/recipient', sent1.ok && m1?.senderEmail === 'alice@acme.test' && m1?.recipientEmail === 'bob@acme.test');
  check('send keeps the attachment', Array.isArray(m1?.attachments) && m1.attachments[0]?.name === 'note.txt');

  const bobInbox = (await send('GET', '/messages/inbox', bob)).body.messages as any[];
  check('recipient sees it in inbox, unread', bobInbox.length === 1 && bobInbox[0].id === m1.id && bobInbox[0].isRead === false);
  const aliceInbox = (await send('GET', '/messages/inbox', alice)).body.messages as any[];
  const aliceSent = (await send('GET', '/messages/sent', alice)).body.messages as any[];
  check('sender sees it in sent, not inbox', aliceInbox.length === 0 && aliceSent.length === 1 && aliceSent[0].id === m1.id);

  const unread1 = (await send('GET', '/messages/unread-count', bob)).body.count;
  check('unread-count(bob) = 1', unread1 === 1);
  const read = await send('POST', `/messages/${m1.id}/read`, bob);
  const unread2 = (await send('GET', '/messages/unread-count', bob)).body.count;
  check('markRead → unread-count(bob) = 0', read.ok && unread2 === 0);

  // ==========================================================================
  banner('2. Mailbox privacy (another user cannot touch the message)');
  const carol = token('acme', 'carol@acme.test');
  check('outsider getById → 404', (await send('GET', `/messages/${m1.id}`, carol)).status === 404);
  check('outsider markRead → 404', (await send('POST', `/messages/${m1.id}/read`, carol)).status === 404);
  check('sender cannot markRead (recipient-only) → 404', (await send('POST', `/messages/${m1.id}/read`, alice)).status === 404);

  // ==========================================================================
  banner('3. Reply thread');
  const reply = await send('POST', '/messages', bob, {
    recipientEmail: 'alice@acme.test',
    subject: 'Re: Welcome',
    body: 'Thanks Alice!',
    parentMessageId: m1.id,
  });
  const m2 = reply.body.message;
  check('reply → 2xx with parentMessageId', reply.ok && m2.parentMessageId === String(m1.id));
  const thread = (await send('GET', `/messages/${m2.id}/thread`, alice)).body.messages as any[];
  check('thread from the reply returns both messages oldest-first', thread.length === 2 && thread[0].id === m1.id && thread[1].id === m2.id);
  check('reply to unknown parent → 404', (await send('POST', '/messages', bob, { recipientEmail: 'alice@acme.test', subject: 'x', body: 'y', parentMessageId: '999999' })).status === 404);

  // ==========================================================================
  banner('4. Star + archive are per side');
  const star = await send('POST', `/messages/${m1.id}/star`, bob, { starred: true });
  check('recipient stars the message', star.ok);
  const bobStarred = (await send('GET', '/messages/inbox?folder=starred', bob)).body.messages as any[];
  check('starred folder shows it for bob', bobStarred.length === 1 && bobStarred[0].starred === true);
  const aliceView = (await send('GET', '/messages/sent', alice)).body.messages as any[];
  check("bob's star does not star alice's copy", aliceView.find((m) => m.id === m1.id)?.starred === false);

  await send('POST', `/messages/${m1.id}/archive`, bob, { archived: true });
  const bobInboxAfter = (await send('GET', '/messages/inbox', bob)).body.messages as any[];
  const bobArchived = (await send('GET', '/messages/inbox?folder=archived', bob)).body.messages as any[];
  check('archive moves it out of inbox into archived (bob)', !bobInboxAfter.some((m) => m.id === m1.id) && bobArchived.some((m) => m.id === m1.id));
  check("alice's sent copy is untouched by bob's archive", ((await send('GET', '/messages/sent', alice)).body.messages as any[]).some((m) => m.id === m1.id));

  // ==========================================================================
  banner('5. Per-side soft delete');
  const del = await send('DELETE', `/messages/${m1.id}`, bob);
  check('recipient deletes their copy → 2xx', del.ok);
  check('deleted message gone from bob (getById 404)', (await send('GET', `/messages/${m1.id}`, bob)).status === 404);
  check('sender still sees their copy', (await send('GET', `/messages/${m1.id}`, alice)).status === 200);
  const rowStillThere = Number((await db.tenantQuery<{ c: string }>('acme', 'SELECT count(*)::int AS c FROM messages__message WHERE id = $1', [m1.id]))[0]?.c);
  check('row survives in the DB (soft delete)', rowStillThere === 1);

  // ==========================================================================
  banner('6. Directory aggregates over the bus');
  await send('POST', '/teachers', alice, { name: 'Teach One', email: 'teach1@acme.test' });
  const dir = (await send('GET', '/messages/directory', alice)).body.directory as any[];
  check('directory includes the teacher', dir.some((d) => d.email === 'teach1@acme.test' && d.kind === 'teacher'));

  // ==========================================================================
  banner('7. Tenant isolation');
  await send('POST', '/messages', eve, { recipientEmail: 'bob@acme.test', subject: 'cross?', body: 'globex mail' });
  const bobInboxFinal = (await send('GET', '/messages/inbox', bob)).body.messages as any[];
  check("globex mail to the same email never lands in acme's schema", !bobInboxFinal.some((m) => m.subject === 'cross?'));
  const globexCount = Number((await db.tenantQuery<{ c: string }>('globex', 'SELECT count(*)::int AS c FROM messages__message'))[0]?.c);
  check('globex row lives in t_globex', globexCount === 1);

  // ==========================================================================
  banner('8. Authentication');
  check('GET /messages/inbox without token → 401', (await send('GET', '/messages/inbox')).status === 401);
  check('POST /messages with forged token → 401', (await send('POST', '/messages', `${alice}TAMPER`, { recipientEmail: 'x@y.z', subject: 'a', body: 'b' })).status === 401);

  // ==========================================================================
  banner('9. Events emitted on the backbone');
  const gotSent = await waitFor(() => events.some((e) => e.type === 'messages.message.sent' && e.tenantId === 'acme'));
  const gotRead = await waitFor(() => events.some((e) => e.type === 'messages.message.read'));
  check('message.sent + message.read published', gotSent && gotRead);

  // ==========================================================================
  banner('Messages plugin — E2E');
  const allPass = Object.values(results).every(Boolean);
  console.log(allPass ? '\nALL CHECKS PASSED ✅' : '\nSOME CHECKS FAILED ❌');
  await app.close();
  process.exit(allPass ? 0 : 1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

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
import studentsPlugin from '@eduscola/plugin-students';
import coursesPlugin from '@eduscola/plugin-courses';
import classesPlugin from '@eduscola/plugin-classes';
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
  const plugins = [teachersPlugin, messagesPlugin, studentsPlugin, coursesPlugin, classesPlugin];
  for (const p of plugins) await runtime.register(p);
  for (const t of ['acme', 'globex']) await repo.updateSubscription(t, 'enterprise');
  for (const t of ['acme', 'globex']) {
    for (const p of plugins) {
      await repo.grantEntitlement(t, p.manifest.entitlement);
      await runtime.enableForTenant(t, p.manifest.id);
    }
    for (const tbl of ['messages__message', 'classes__class_student', 'classes__class', 'courses__course', 'students__student', 'teachers__teacher']) {
      await db.tenantQueryForTenant(t, `DELETE FROM ${tbl}`);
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
  const rowStillThere = Number((await db.tenantQueryForTenant<{ c: string }>('acme', 'SELECT count(*)::int AS c FROM messages__message WHERE id = $1', [m1.id]))[0]?.c);
  check('row survives in the DB (soft delete)', rowStillThere === 1);

  // ==========================================================================
  banner('6. Directory aggregates over the bus');
  await send('POST', '/teachers', alice, { name: 'Teach One', email: 'teach1@acme.test' });
  const dir = (await send('GET', '/messages/directory', alice)).body.directory as any[];
  check('directory includes the teacher', dir.some((d) => d.email === 'teach1@acme.test' && d.kind === 'teacher'));

  // Feedback #634: a staff account (no teacher/student/parent record) is findable too.
  const staffId = '00000000-0000-4000-8000-000000000634';
  await db.controlQuery('DELETE FROM user_tenants WHERE user_id = $1', [staffId]);
  await db.controlQuery('DELETE FROM users WHERE id = $1', [staffId]);
  await repo.insertUser(staffId, 'stages.office@acme.test', 'x', 'acme', 'Élodie Bureau-Stages');
  await repo.assignRoleByName('acme', staffId, 'Admin');
  const dir2 = (await send('GET', '/messages/directory', alice)).body.directory as any[];
  const staff = dir2.find((d) => d.email === 'stages.office@acme.test');
  check('#634: a staff account is in the directory, with its role', staff?.kind === 'staff' && staff?.role === 'Admin' && staff?.name === 'Élodie Bureau-Stages');
  check('#634: a record keeps its own entry (no duplicate e-mail)', dir2.filter((d) => d.email === 'teach1@acme.test').length === 1);
  await db.controlQuery('DELETE FROM user_tenants WHERE user_id = $1', [staffId]);
  await db.controlQuery('DELETE FROM users WHERE id = $1', [staffId]);

  // ==========================================================================
  banner('7. Tenant isolation');
  await send('POST', '/messages', eve, { recipientEmail: 'bob@acme.test', subject: 'cross?', body: 'globex mail' });
  const bobInboxFinal = (await send('GET', '/messages/inbox', bob)).body.messages as any[];
  check("globex mail to the same email never lands in acme's schema", !bobInboxFinal.some((m) => m.subject === 'cross?'));
  const globexCount = Number((await db.tenantQueryForTenant<{ c: string }>('globex', 'SELECT count(*)::int AS c FROM messages__message'))[0]?.c);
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
  banner('10. Audience sends (a class, its parents, a whole programme)');
  /*
   * The point of the fan-out model: an audience send is N ORDINARY messages,
   * so recipients read/star/archive their copy exactly as a 1:1 mail and never
   * learn who else was on the list — only the SENDER sees it as one entry.
   */
  const roled = (email: string, role: string) =>
    jwt.sign({ userId: `e2e-${email}`, email, tenantId: 'acme', role }, secret, { algorithm: 'HS256', expiresIn: 3600 });
  const adminTok = roled('admin@acme.test', 'Admin');
  const teacherTok = roled('t.aud@acme.test', 'Teacher');
  const otherTeacherTok = roled('t.other@acme.test', 'Teacher');
  const studentTok = roled('s.aud1@acme.test', 'Student');

  const tA = (await send('POST', '/teachers', adminTok, { name: 'Aud Teacher', email: 't.aud@acme.test', subject: 'Math' })).body.teacher;
  const tB = (await send('POST', '/teachers', adminTok, { name: 'Other Teacher', email: 't.other@acme.test', subject: 'Bio' })).body.teacher;
  const crs = (await send('POST', '/courses', adminTok, { name: 'Aud Course', code: 'AUDC1', credits: 2 })).body.course;
  const mkClass = async (name: string, teacherId: string) =>
    (await send('POST', '/classes', adminTok, {
      courseId: crs.id, teacherId, name, startDate: '2026-09-01', endDate: '2026-12-15', room: 'R', capacity: 30,
    })).body.class;
  const classA = await mkClass('Aud Class A', tA.id);
  const classB = await mkClass('Aud Class B', tB.id);
  const stu1 = (await send('POST', '/students', adminTok, { gender: 'F', name: 'Aud S1', email: 's.aud1@acme.test' })).body.student;
  const stu2 = (await send('POST', '/students', adminTok, { gender: 'F', name: 'Aud S2', email: 's.aud2@acme.test' })).body.student;
  await send('POST', `/classes/${classA.id}/students`, adminTok, { studentId: stu1.id });
  await send('POST', `/classes/${classA.id}/students`, adminTok, { studentId: stu2.id });

  const blast = await send('POST', '/messages/audience', adminTok, {
    audienceKind: 'class', audienceId: String(classA.id), subject: 'Sortie scolaire', body: 'Rendez-vous lundi 8h.',
  });
  check('audience send reaches every member of the class', blast.ok && blast.body.result?.recipientCount === 2);
  check('the send is labelled with the class NAME, not its id',
    String(blast.body.result?.audienceLabel ?? '').includes('Aud Class A'));

  const s1Inbox = (await send('GET', '/messages/inbox', roled('s.aud1@acme.test', 'Student'))).body.messages as any[];
  const s2Inbox = (await send('GET', '/messages/inbox', roled('s.aud2@acme.test', 'Student'))).body.messages as any[];
  check('each member gets their OWN copy, carrying the audience label',
    s1Inbox[0]?.subject === 'Sortie scolaire' && s2Inbox[0]?.subject === 'Sortie scolaire'
      && String(s1Inbox[0]?.audienceLabel ?? '').includes('Aud Class A'));
  check('a recipient is NOT told how many others received it',
    s1Inbox[0]?.recipientCount === undefined);
  check('the copies are independent: one member reading does not mark the other read',
    (await send('POST', `/messages/${s1Inbox[0].id}/read`, roled('s.aud1@acme.test', 'Student'))).ok
      && ((await send('GET', '/messages/inbox', roled('s.aud2@acme.test', 'Student'))).body.messages as any[])[0]?.isRead === false);

  const adminSent = (await send('GET', '/messages/sent', adminTok)).body.messages as any[];
  const batchRows = adminSent.filter((m) => m.audienceLabel);
  check('the sender sees ONE entry for the batch, not one per recipient', batchRows.length === 1);
  check('…and that entry reports how many people it reached', batchRows[0]?.recipientCount === 2);

  // -- who may address a group -------------------------------------------------
  check('a Teacher may write to a class they teach',
    (await send('POST', '/messages/audience', teacherTok, {
      audienceKind: 'class', audienceId: String(classA.id), subject: 'Devoir', body: 'Chapitre 3.',
    })).ok);
  check("a Teacher may NOT write to another teacher's class → 404 (its existence is not their business)",
    (await send('POST', '/messages/audience', teacherTok, {
      audienceKind: 'class', audienceId: String(classB.id), subject: 'x', body: 'y',
    })).status === 404);
  check('a Teacher may NOT address a tenant-wide audience → 403',
    (await send('POST', '/messages/audience', teacherTok, { audienceKind: 'all-students', subject: 'x', body: 'y' })).status === 403);
  check('a Teacher may NOT address a whole programme → 403',
    (await send('POST', '/messages/audience', teacherTok, { audienceKind: 'program', audienceId: '1', subject: 'x', body: 'y' })).status === 403);
  check('a Student may not broadcast at all → 403',
    (await send('POST', '/messages/audience', studentTok, {
      audienceKind: 'class', audienceId: String(classA.id), subject: 'x', body: 'y',
    })).status === 403);
  check('sending to an audience without a token → 401',
    (await send('POST', '/messages/audience', undefined, { audienceKind: 'all-students', subject: 'x', body: 'y' })).status === 401);

  // -- the compose picker only offers what the caller may actually send to ------
  const adminOpts = (await send('GET', '/messages/audiences', adminTok)).body.audiences as any[];
  const teacherOpts = (await send('GET', '/messages/audiences', teacherTok)).body.audiences as any[];
  const otherOpts = (await send('GET', '/messages/audiences', otherTeacherTok)).body.audiences as any[];
  check('Admin is offered the tenant-wide audiences',
    ['all-teachers', 'all-students', 'all-parents'].every((k) => adminOpts.some((o) => o.kind === k)));
  check('a Teacher is offered only their own classes',
    teacherOpts.length > 0
      && teacherOpts.every((o) => o.kind === 'class' || o.kind === 'class-parents')
      && teacherOpts.every((o) => String(o.id) === String(classA.id)));
  check('…and a different teacher is offered a different set',
    otherOpts.every((o) => String(o.id) === String(classB.id)));
  check('a Student is not offered any audience at all → 403',
    (await send('GET', '/messages/audiences', studentTok)).status === 403);

  // -- refusals that protect the mailbox ---------------------------------------
  check('a targeted audience without an id → 400',
    (await send('POST', '/messages/audience', adminTok, { audienceKind: 'class', subject: 'x', body: 'y' })).status === 400);
  const emptyClass = await mkClass('Aud Empty', tA.id);
  check('an audience with nobody in it is refused, not silently sent to no one',
    (await send('POST', '/messages/audience', adminTok, {
      audienceKind: 'class', audienceId: String(emptyClass.id), subject: 'x', body: 'y',
    })).status === 400);

  check('every delivered copy emitted messages.message.sent (this is what mails the recipients)',
    events.filter((e) => e.type === 'messages.message.sent' && (e.payload as any)?.recipientEmail === 's.aud2@acme.test').length >= 1);

  // ==========================================================================
  banner('11. Writing to several individually-picked people');
  /*
   * The other half of "more than one recipient": here the SENDER names the
   * people, so it is ordinary mail every role may send — the cap is what keeps
   * it from becoming a broadcast, not a role check. The recipients must never
   * learn about each other, which is why the batch label is neutral.
   */
  const multi = await send('POST', '/messages/people', adminTok, {
    recipients: [
      { email: 's.aud1@acme.test', name: 'Aud S1' },
      { email: 's.aud2@acme.test', name: 'Aud S2' },
      { email: 't.aud@acme.test', name: 'Aud Teacher' },
    ],
    subject: 'Réunion mardi',
    body: 'Merci de confirmer votre présence.',
  });
  check('a message to several named people reaches each of them', multi.ok && multi.body.result?.recipientCount === 3);

  const s2Box = (await send('GET', '/messages/inbox', roled('s.aud2@acme.test', 'Student'))).body.messages as any[];
  const s2Copy = s2Box.find((m) => m.subject === 'Réunion mardi');
  check('each named person gets their OWN ordinary copy', !!s2Copy);
  check('the copy is filed under a NEUTRAL label — a recipient never learns who else got it',
    s2Copy?.audienceLabel === 'Plusieurs destinataires'
      && !JSON.stringify(s2Copy ?? {}).includes('s.aud1@acme.test')
      && s2Copy?.recipientCount === undefined);

  const sentAfterMulti = (await send('GET', '/messages/sent', adminTok)).body.messages as any[];
  const multiRows = sentAfterMulti.filter((m) => m.subject === 'Réunion mardi');
  check('the sender sees ONE entry for it, reporting how many people it reached',
    multiRows.length === 1 && multiRows[0]?.recipientCount === 3);

  check('a Student may write to several people — this is mail, not a broadcast',
    (await send('POST', '/messages/people', studentTok, {
      recipients: [{ email: 't.aud@acme.test' }, { email: 't.other@acme.test' }],
      subject: 'Question de cours', body: 'Bonjour, …',
    })).ok);

  const oneOnly = await send('POST', '/messages/people', adminTok, {
    recipients: [{ email: 's.aud1@acme.test', name: 'Aud S1' }, { email: 's.aud1@acme.test' }, { email: 'admin@acme.test' }],
    subject: 'Convocation', body: 'Passez au secrétariat.',
  });
  check('duplicates and the sender themselves are dropped from the list',
    oneOnly.ok && oneOnly.body.result?.recipientCount === 1);
  const s1AfterOne = ((await send('GET', '/messages/inbox', roled('s.aud1@acme.test', 'Student'))).body.messages as any[])
    .find((m) => m.subject === 'Convocation');
  check('…and a single remaining recipient is ordinary 1:1 mail, not a batch of one',
    !!s1AfterOne && s1AfterOne.audienceLabel === null && oneOnly.body.result?.batchId === null);

  check('writing to yourself only is refused rather than silently sent to nobody',
    (await send('POST', '/messages/people', adminTok, {
      recipients: [{ email: 'admin@acme.test' }], subject: 'x', body: 'y',
    })).status === 400);
  check('an empty recipient list → 400',
    (await send('POST', '/messages/people', adminTok, { recipients: [], subject: 'x', body: 'y' })).status === 400);
  check('a malformed address → 400',
    (await send('POST', '/messages/people', adminTok, { recipients: [{ email: 'not-an-email' }], subject: 'x', body: 'y' })).status === 400);
  check('more than 25 recipients → 400 (a wider send is a group send)',
    (await send('POST', '/messages/people', adminTok, {
      recipients: Array.from({ length: 26 }, (_, i) => ({ email: `bulk${i}@acme.test` })), subject: 'x', body: 'y',
    })).status === 400);
  check('writing to several people without a token → 401',
    (await send('POST', '/messages/people', undefined, {
      recipients: [{ email: 's.aud1@acme.test' }], subject: 'x', body: 'y',
    })).status === 401);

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

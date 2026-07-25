import 'reflect-metadata';
import { Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { PlatformModule, loadDotenv, MigrationRunner, ControlPlaneRepo, Database, MailService } from '@eduscola/core';
import { GatewayModule } from '../../gateway/src/gateway.module';

/* eslint-disable no-console */
/**
 * Demo-request form end-to-end suite (Phase 1, cahier des charges §6).
 *
 * The CDC specifies TEN qualification answers. This suite asserts that all ten
 * survive the round trip — a demo form that quietly drops "number of sites" or
 * "modules of interest" is worse than none, because sales believes it has
 * qualification data it does not.
 *
 * Also covers what separates a demo lead from a contact lead: the comment is
 * genuinely optional here (the qualification answers ARE the substance), the
 * module list is a CLOSED enum, and every optional field left blank must stay
 * absent rather than becoming a zero or a false.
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

const HUMAN_MS = 12_000;
const TAG = `demotest-${Date.now()}`;

async function main(): Promise<void> {
  loadDotenv(process.cwd());
  if (!process.env.AUTH_SECRET) throw new Error('AUTH_SECRET must be set to run the demo e2e');

  process.env.LEADS_RATE_LIMIT = '500';
  process.env.LEADS_NOTIFY_EMAIL = 'leads-e2e@eduscola.test';
  delete process.env.PUBLIC_TENANT_CODE;

  const app = await NestFactory.create(TestBackendModule, { logger: false });
  const repo = app.get(ControlPlaneRepo);
  const db = app.get(Database);
  const mail = app.get(MailService);
  await app.get(MigrationRunner).runControlPlane();

  const PORT = Number(process.env.E2E_DEMO_PORT ?? 4151);
  await app.listen(PORT);
  const B = `http://localhost:${PORT}`;

  const post = async (body: unknown) => {
    const r = await fetch(`${B}/leads`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    return { status: r.status, body: (await r.json().catch(() => ({}))) as any };
  };
  const findLead = async (email: string) =>
    (await repo.listLeads({ kind: 'demo', limit: 200 })).leads.find((l) => l.email === email.toLowerCase()) ?? null;

  try {
    // ========================================================================
    banner('1. A complete demo request — all ten CDC answers survive the round trip');
    const email = `${TAG}-full@example.test`;
    const res = await post({
      kind: 'demo',
      // 1. Nom et type de l'établissement
      organization: 'Université Privée de Sfax',
      orgType: 'university',
      // 2. Pays
      country: 'TN',
      // 3. Nombre approximatif d'étudiants
      studentCount: 3400,
      // 4. Nombre de sites
      siteCount: 3,
      // 5. Système actuellement utilisé
      currentSystem: 'Tableurs Excel et un outil interne',
      // 6. Modules recherchés
      modules: ['assessment', 'planning', 'finance', 'quality'],
      // 7. Besoin de migration
      migrationNeeded: true,
      // 8. Période souhaitée
      timeframe: '3_to_6_months',
      // 9. Coordonnées du demandeur
      name: 'Mohamed Ben Salah',
      email,
      phone: '+216 74 000 000',
      // 10. Commentaire complémentaire
      message: `${TAG} — nous préparons la rentrée 2026.`,
      consent: true,
      elapsedMs: HUMAN_MS,
    });
    check('POST /leads accepts a demo request', res.status === 201 || res.status === 200);
    check('the response reports the kind back', res.body?.kind === 'demo');

    const lead = await findLead(email);
    check('the demo request is persisted', lead !== null);
    check('1. institution name', lead?.organization === 'Université Privée de Sfax');
    check('1. institution type', lead?.details.orgType === 'university');
    check('2. country', lead?.country === 'TN');
    check('3. approximate student count', lead?.details.studentCount === 3400);
    check('4. number of sites', lead?.details.siteCount === 3);
    check('5. current system', lead?.details.currentSystem === 'Tableurs Excel et un outil interne');
    check('6. modules of interest (order preserved)', JSON.stringify(lead?.details.modules) === JSON.stringify(['assessment', 'planning', 'finance', 'quality']));
    check('7. migration needed', lead?.details.migrationNeeded === true);
    check('8. desired timeframe', lead?.details.timeframe === '3_to_6_months');
    check('9. requester name / email / phone', lead?.name === 'Mohamed Ben Salah' && lead?.email === email && lead?.phone === '+216 74 000 000');
    check('10. additional comment', (lead?.message ?? '').includes('rentrée 2026'));
    check('consent is server-stamped', lead?.consent_at != null);

    // ========================================================================
    banner('2. A minimal demo request — only name and email are required');
    const minEmail = `${TAG}-min@example.test`;
    const minimal = await post({ kind: 'demo', name: 'Sonia K.', email: minEmail, elapsedMs: HUMAN_MS });
    check('a demo request with no comment is accepted', minimal.status === 201 || minimal.status === 200);
    const minLead = await findLead(minEmail);
    check('it is stored', minLead !== null);
    check('the comment stays null rather than an empty string', minLead?.message === null);
    check('unanswered qualification fields are ABSENT, not zeroed', minLead?.details.studentCount === undefined && minLead?.details.siteCount === undefined);
    check('an unanswered migration question is not recorded as "no"', minLead?.details.migrationNeeded === undefined);
    check('no modules selected means no modules stored', minLead?.details.modules === undefined);

    // ========================================================================
    banner('3. Validation — the qualification fields are closed and bounded');
    const bad = (over: Record<string, unknown>) => post({ kind: 'demo', name: 'X', email: `${TAG}-bad@example.test`, elapsedMs: HUMAN_MS, ...over });
    check('an unknown module key is refused', (await bad({ modules: ['blockchain'] })).status === 400);
    check('an unknown institution type is refused', (await bad({ orgType: 'starship' })).status === 400);
    check('an unknown timeframe is refused', (await bad({ timeframe: 'someday' })).status === 400);
    check('a negative student count is refused', (await bad({ studentCount: -5 })).status === 400);
    check('an absurd student count is refused', (await bad({ studentCount: 999_999_999 })).status === 400);
    check('a non-integer student count is refused', (await bad({ studentCount: 12.5 })).status === 400);
    check('an over-long "current system" is refused', (await bad({ currentSystem: 'x'.repeat(201) })).status === 400);

    // ========================================================================
    banner('4. Anti-spam applies to this form too');
    check('honeypot', (await bad({ website: 'http://spam.test' })).status === 400);
    check('timing', (await bad({ elapsedMs: 10 })).status === 400);

    // ========================================================================
    banner('5. Notification carries the qualification, not just the name');
    // Pick the notification for THIS request by its prospect address — §2 sends
    // a second (minimal) one, so `.at(-1)` would assert against the wrong lead.
    const notified = mail.sentLog.find((m) => m.to === 'leads-e2e@eduscola.test' && (m.text ?? '').includes(email));
    check('the team was notified', notified !== undefined);
    const body = notified?.text ?? '';
    check('the notification is labelled a demonstration request', /démonstration/i.test(notified?.subject ?? '') || /démonstration/i.test(body));
    check('it carries the student count', body.includes('3400'));
    check('it carries the modules', body.includes('assessment'));
    check('it carries a readable timeframe, not the raw enum key', body.includes('3 à 6 mois'));

    const confirmation = mail.sentLog.filter((m) => m.to === email);
    check('the prospect gets a demo-specific confirmation', confirmation.length === 1 && /démonstration/i.test(confirmation[0].subject));

    // ========================================================================
    banner('6. Demo and contact leads share one pipeline but stay distinguishable');
    const contactEmail = `${TAG}-contact@example.test`;
    await post({ kind: 'contact', name: 'A', email: contactEmail, message: 'hello', elapsedMs: HUMAN_MS });
    const demos = await repo.listLeads({ kind: 'demo', limit: 200 });
    check('filtering by kind=demo excludes contact leads', !demos.leads.some((l) => l.email === contactEmail));
    check('and includes the demo ones', demos.leads.some((l) => l.email === email));
    const contacts = await repo.listLeads({ kind: 'contact', limit: 200 });
    check('a contact lead carries no qualification details', Object.keys(contacts.leads.find((l) => l.email === contactEmail)?.details ?? { x: 1 }).length === 0);

    // ========================================================================
    banner('Demo request E2E — summary');
    const allPass = Object.values(results).every(Boolean);
    for (const [k, v] of Object.entries(results)) console.log(`  ${v ? '✓' : '✗'} ${k}`);
    console.log(`\n${allPass ? '✅ DEMO REQUEST VERIFIED' : '❌ SOME CHECKS FAILED'}\n`);
    process.exitCode = allPass ? 0 : 1;
  } finally {
    await db.controlQuery(`DELETE FROM leads WHERE email LIKE $1`, [`${TAG}%`]);
    await app.close();
  }
}

main()
  .then(() => process.exit(process.exitCode ?? 0))
  .catch((err) => {
    console.error(err);
    process.exit(1);
  });

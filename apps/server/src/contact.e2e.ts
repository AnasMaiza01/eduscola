import 'reflect-metadata';
import { Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import {
  PlatformModule,
  loadDotenv,
  MigrationRunner,
  ControlPlaneRepo,
  Database,
  MailService,
} from '@eduscola/core';
import * as jwt from 'jsonwebtoken';
import { v4 as uuid } from 'uuid';
import { GatewayModule } from '../../gateway/src/gateway.module';
import { AuthService } from '../../gateway/src/auth/auth.service';

/* eslint-disable no-console */
/**
 * Contact form / lead capture end-to-end suite (Phase 1).
 *
 * THE BUG THIS SUITE EXISTS TO KEEP FIXED: the marketing site's contact form
 * POSTed to /contact, which routes to the per-tenant `contact` plugin and needs
 * a tenant to file the inquiry under. Served from the apex there is none and
 * PUBLIC_TENANT_CODE was unset, so production answered 400 and every enquiry the
 * site ever collected was discarded. Leads now go to a control-plane store.
 *
 * Covers:
 *  1. Public submission → 200, persisted, with each field in its OWN column
 *     (the old form put "Organization" in `subject` and "Role" in `phone`).
 *  2. UTM attribution and root-relative pageUrl are stored.
 *  3. Consent is server-stamped; an explicit `false` is refused.
 *  4. Anti-spam: honeypot, timing, per-IP quota.
 *  5. Both emails are dispatched (MailService log-only mode makes them visible).
 *  6. POST /contact with NO resolvable tenant no longer 400s — it falls back to
 *     the same central store.
 *  7. /admin/leads is super-admin-only, lists, filters, and updates status.
 *  8. Validation: closed schema, length caps, required fields.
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

/** Above LEAD_MIN_FILL_MS (2500) so the timing heuristic passes. */
const HUMAN_MS = 9000;
const SUPER_EMAIL = 'lead-owner@eduscola.test';
const TAG = `leadtest-${Date.now()}`;

async function main(): Promise<void> {
  loadDotenv(process.cwd());
  const secret = process.env.AUTH_SECRET;
  if (!secret) throw new Error('AUTH_SECRET must be set to run the contact e2e');

  // The per-IP quota is deliberately always-on (spam protection must not be
  // opt-in), so raise it for the run and exercise it explicitly in §5.
  process.env.LEADS_RATE_LIMIT = '500';
  // Never let a test run page the real sales inbox.
  process.env.LEADS_NOTIFY_EMAIL = 'leads-e2e@eduscola.test';
  // No tenant may resolve, or §6 would test the tenant path instead of the
  // apex fallback it is actually about.
  delete process.env.PUBLIC_TENANT_CODE;

  const app = await NestFactory.create(TestBackendModule, { logger: false });
  const repo = app.get(ControlPlaneRepo);
  const db = app.get(Database);
  const mail = app.get(MailService);
  const auth = app.get(AuthService);
  await app.get(MigrationRunner).runControlPlane();

  await db.controlQuery(`DELETE FROM users WHERE email = $1`, [SUPER_EMAIL]);
  const superId = uuid();
  await repo.insertUser(superId, SUPER_EMAIL, await auth.hashPassword('SuperOwnerPassword-1'), 'acme');
  await repo.setSuperAdmin(superId, true);
  const superToken = jwt.sign(
    { userId: superId, email: SUPER_EMAIL, tenantId: 'acme', role: 'Admin', isSuperAdmin: true },
    secret,
    { algorithm: 'HS256', expiresIn: 3600 },
  );
  const plainToken = jwt.sign(
    { userId: uuid(), email: 'plain@acme.test', tenantId: 'acme', role: 'Admin' },
    secret,
    { algorithm: 'HS256', expiresIn: 3600 },
  );

  const PORT = Number(process.env.E2E_CONTACT_PORT ?? 4150);
  await app.listen(PORT);
  const B = `http://localhost:${PORT}`;

  const send = async (method: string, path: string, body?: unknown, tok?: string, headers: Record<string, string> = {}) => {
    const r = await fetch(`${B}${path}`, {
      method,
      headers: { 'Content-Type': 'application/json', ...(tok ? { Authorization: `Bearer ${tok}` } : {}), ...headers },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
    return { status: r.status, ok: r.ok, body: (await r.json().catch(() => ({}))) as any };
  };
  /** A valid contact submission, overridable per test. */
  const contactLead = (over: Record<string, unknown> = {}) => ({
    kind: 'contact',
    name: 'Amina Trabelsi',
    email: `${TAG}-${Math.random().toString(36).slice(2, 8)}@example.test`,
    message: `Bonjour, ${TAG} — nous souhaitons des informations.`,
    elapsedMs: HUMAN_MS,
    ...over,
  });
  /** Read a lead straight from the control plane (decrypted by the repo). */
  const findLead = async (email: string) =>
    (await repo.listLeads({ limit: 200 })).leads.find((l) => l.email === email.toLowerCase()) ?? null;

  try {
    // ========================================================================
    banner('1. Public submission stores the lead, with each field in its own column');
    const fullEmail = `${TAG}-full@example.test`;
    const full = await send('POST', '/leads', contactLead({
      email: fullEmail,
      phone: '+216 71 000 000',
      organization: 'Institut Supérieur de Tunis',
      jobTitle: 'Directrice des études',
      country: 'TN',
    }));
    check('POST /leads accepts an anonymous submission', full.status === 201 || full.status === 200);
    check('response acknowledges receipt without echoing stored data', full.body?.received === true && full.body?.name === undefined);

    const stored = await findLead(fullEmail);
    check('the lead is persisted in the control plane', stored !== null);
    check('name is stored (and decrypted on read)', stored?.name === 'Amina Trabelsi');
    check('organization is its OWN column, not `subject`', stored?.organization === 'Institut Supérieur de Tunis');
    check('jobTitle is its OWN column, not `phone`', stored?.job_title === 'Directrice des études');
    check('phone holds an actual phone number', stored?.phone === '+216 71 000 000');
    check('country is stored', stored?.country === 'TN');
    check('kind is "contact"', stored?.kind === 'contact');
    check('status starts at "new"', stored?.status === 'new');

    // Encryption at rest is opt-in; when it IS on, the raw column must not be
    // readable. When off, the passthrough must not have corrupted anything.
    const raw = await db.controlQuery<{ name: string }>(`SELECT name FROM leads WHERE email=$1`, [fullEmail]);
    const encrypted = process.env.ENCRYPTION_AT_REST === 'true';
    check(
      encrypted ? 'name is ciphertext at rest (ENCRYPTION_AT_REST=true)' : 'name round-trips unchanged (encryption off)',
      encrypted ? raw[0]?.name.startsWith('enc:v1:') === true : raw[0]?.name === 'Amina Trabelsi',
    );

    // ========================================================================
    banner('2. Campaign attribution and page context');
    const utmEmail = `${TAG}-utm@example.test`;
    await send('POST', '/leads', contactLead({
      email: utmEmail,
      utm: { source: 'linkedin', medium: 'cpc', campaign: 'rentree-2026' },
      pageUrl: '/contact',
    }));
    const utmLead = await findLead(utmEmail);
    check('utm_source is stored', utmLead?.utm_source === 'linkedin');
    check('utm_medium is stored', utmLead?.utm_medium === 'cpc');
    check('utm_campaign is stored', utmLead?.utm_campaign === 'rentree-2026');
    check('an unset utm column stays null', utmLead?.utm_term === null);
    check('pageUrl is stored', utmLead?.page_url === '/contact');

    const absUrl = await send('POST', '/leads', contactLead({ pageUrl: 'https://evil.test/x' }));
    check('an absolute pageUrl is rejected (root-relative only)', absUrl.status === 400);

    // ========================================================================
    banner('3. Consent is server-stamped, and a refusal is never recorded as one');
    const consentEmail = `${TAG}-consent@example.test`;
    await send('POST', '/leads', contactLead({ email: consentEmail, consent: true }));
    const consentLead = await findLead(consentEmail);
    check('an accepted consent is timestamped', consentLead?.consent_at != null);
    check(
      'the timestamp comes from the SERVER clock (within a minute of now)',
      Math.abs(Date.now() - new Date(consentLead?.consent_at ?? 0).getTime()) < 60_000,
    );

    const noConsentEmail = `${TAG}-noconsent@example.test`;
    await send('POST', '/leads', contactLead({ email: noConsentEmail }));
    check('omitting consent is allowed and records no acceptance', (await findLead(noConsentEmail))?.consent_at === null);

    const refused = await send('POST', '/leads', contactLead({ consent: false }));
    check('an explicit consent:false is a 400, never a silent acceptance', refused.status === 400);

    // ========================================================================
    banner('4. Validation — the schema is closed and every string is capped');
    check('a contact lead with no message is refused', (await send('POST', '/leads', contactLead({ message: '' }))).status === 400);
    check('an invalid email is refused', (await send('POST', '/leads', contactLead({ email: 'not-an-email' }))).status === 400);
    check('a missing name is refused', (await send('POST', '/leads', { kind: 'contact', email: 'a@b.test', message: 'hi', elapsedMs: HUMAN_MS })).status === 400);
    check('an over-long message is refused', (await send('POST', '/leads', contactLead({ message: 'x'.repeat(5001) }))).status === 400);
    check('an unknown country code is refused', (await send('POST', '/leads', contactLead({ country: 'ZZ' }))).status === 400);
    check('an unknown lead kind is refused', (await send('POST', '/leads', contactLead({ kind: 'phishing' }))).status === 400);

    // ========================================================================
    banner('5. Anti-spam');
    const before = (await repo.listLeads({ limit: 200 })).total;
    const honeypotEmail = `${TAG}-bot@example.test`;
    const pot = await send('POST', '/leads', contactLead({ email: honeypotEmail, website: 'http://spam.example' }));
    check('a filled honeypot is rejected', pot.status === 400);
    check('and nothing is written', (await findLead(honeypotEmail)) === null);

    const fastEmail = `${TAG}-fast@example.test`;
    const fast = await send('POST', '/leads', contactLead({ email: fastEmail, elapsedMs: 40 }));
    check('a form submitted in 40ms is rejected', fast.status === 400);
    check('and nothing is written', (await findLead(fastEmail)) === null);

    const noTiming = await send('POST', '/leads', { ...contactLead(), elapsedMs: undefined });
    check('a missing elapsedMs is tolerated (heuristic, not authorisation)', noTiming.status === 201 || noTiming.status === 200);
    check('valid submissions still land while bots are refused', (await repo.listLeads({ limit: 200 })).total > before);

    // The quota is PER IP and the loopback bucket already holds this run's
    // traffic, so drive it from a distinct address. nginx sets X-Real-IP and the
    // gateway trusts it only from a loopback peer — which is exactly what this
    // in-process harness is (see client-ip.ts).
    process.env.LEADS_RATE_LIMIT = '2';
    process.env.LEADS_RATE_WINDOW_MS = '60000';
    const quotaIp = { 'X-Real-IP': '203.0.113.7' };
    const quota: number[] = [];
    for (let i = 0; i < 4; i++) quota.push((await send('POST', '/leads', contactLead(), undefined, quotaIp)).status);
    check('the first two submissions from an IP are accepted', quota[0] !== 400 && quota[1] !== 400);
    check('the third and fourth are refused by the per-IP quota', quota[2] === 400 && quota[3] === 400);
    check('a different IP is unaffected', (await send('POST', '/leads', contactLead(), undefined, { 'X-Real-IP': '203.0.113.8' })).status !== 400);
    process.env.LEADS_RATE_LIMIT = '500';

    // ========================================================================
    banner('6. Emails — prospect confirmation + Neivos notification');
    // MailService runs LOG-ONLY without a provider, and records every attempt in
    // sentLog, so this asserts real dispatch without sending anything.
    const mailEmail = `${TAG}-mail@example.test`;
    await send('POST', '/leads', contactLead({ email: mailEmail, organization: 'Centre de formation Ariana' }));
    const sentTo = (addr: string) => mail.sentLog.filter((m) => m.to === addr);
    const confirmation = sentTo(mailEmail);
    check('a confirmation is sent to the prospect', confirmation.length === 1);
    check('the confirmation is in French', /reçu|démonstration/i.test(confirmation[0]?.subject ?? ''));
    const notification = sentTo('leads-e2e@eduscola.test');
    check('the Neivos team is notified', notification.length >= 1);
    check('the notification subject carries the organisation', /Centre de formation Ariana/.test(notification.at(-1)?.subject ?? ''));
    check('the notification body carries the prospect email', (notification.at(-1)?.text ?? '').includes(mailEmail));

    // ========================================================================
    banner('7. POST /contact with no resolvable tenant no longer 400s');
    const legacyEmail = `${TAG}-legacy@example.test`;
    const legacy = await send('POST', '/contact', {
      name: 'Legacy Client',
      email: legacyEmail,
      subject: 'Lycée Pilote',
      message: 'Sent through the old endpoint.',
    });
    check('POST /contact does NOT return 400 on the apex', legacy.status !== 400);
    check('it succeeds', legacy.status === 201 || legacy.status === 200);
    check('the legacy { inquiry } envelope is preserved', typeof legacy.body?.inquiry?.id === 'string');
    const legacyLead = await findLead(legacyEmail);
    check('the enquiry is captured centrally instead of being lost', legacyLead !== null);
    check('the legacy `subject` field is mapped to organization', legacyLead?.organization === 'Lycée Pilote');
    check('the returned id is the real stored id, not a fabricated one', legacy.body?.inquiry?.id === legacyLead?.id);

    // ========================================================================
    banner('8. /admin/leads — super-admin only, readable, triageable');
    check('anonymous is 401', (await send('GET', '/admin/leads')).status === 401);
    check('an ordinary tenant Admin is 403', (await send('GET', '/admin/leads', undefined, plainToken)).status === 403);

    const list = await send('GET', '/admin/leads?limit=200', undefined, superToken);
    check('a super admin can list leads', list.status === 200 && Array.isArray(list.body?.leads));
    check('the list includes this run’s leads', list.body.leads.some((l: any) => l.email === fullEmail));
    check('total is reported', typeof list.body?.total === 'number');

    const byKind = await send('GET', '/admin/leads?kind=demo', undefined, superToken);
    check('filtering by kind works', byKind.status === 200 && byKind.body.leads.every((l: any) => l.kind === 'demo'));
    check('an unknown kind filter is refused', (await send('GET', '/admin/leads?kind=bogus', undefined, superToken)).status === 400);

    const one = await send('GET', `/admin/leads/${stored!.id}`, undefined, superToken);
    check('a single lead can be read', one.status === 200 && one.body?.lead?.email === fullEmail);
    check('the API response decrypts PII for the platform owner', one.body?.lead?.name === 'Amina Trabelsi');
    const utmOne = (await send('GET', `/admin/leads/${(await findLead(utmEmail))!.id}`, undefined, superToken)).body?.lead;
    check('the API collapses the five utm columns into one object', utmOne?.utm?.source === 'linkedin');
    check('and omits the keys that were never set, rather than sending nulls', utmOne?.utm && !('term' in utmOne.utm));
    check('direct traffic yields an empty utm object', JSON.stringify(one.body?.lead?.utm) === '{}');
    check('an unknown id is 404', (await send('GET', '/admin/leads/999999999', undefined, superToken)).status === 404);

    const patched = await send('PATCH', `/admin/leads/${stored!.id}`, { status: 'contacted', notes: 'Called back.' }, superToken);
    check('status can be advanced', patched.status === 200 && patched.body?.lead?.status === 'contacted');
    check('notes are stored', patched.body?.lead?.notes === 'Called back.');
    check('an unknown status is refused', (await send('PATCH', `/admin/leads/${stored!.id}`, { status: 'won-ish' }, superToken)).status === 400);

    const audit = await db.controlQuery<{ c: number }>(
      `SELECT count(*)::int AS c FROM super_admin_audit WHERE action='lead.update' AND target_id=$1`,
      [stored!.id],
    );
    check('the update is written to the platform audit trail', (audit[0]?.c ?? 0) >= 1);
    const auditDetail = await db.controlQuery<{ detail: Record<string, unknown> }>(
      `SELECT detail FROM super_admin_audit WHERE action='lead.update' AND target_id=$1 ORDER BY id DESC LIMIT 1`,
      [stored!.id],
    );
    check('the audit detail carries no prospect PII', !JSON.stringify(auditDetail[0]?.detail ?? {}).includes('Amina'));

    // ========================================================================
    banner('Contact / lead capture E2E — summary');
    const allPass = Object.values(results).every(Boolean);
    for (const [k, v] of Object.entries(results)) console.log(`  ${v ? '✓' : '✗'} ${k}`);
    console.log(`\n${allPass ? '✅ CONTACT / LEAD CAPTURE VERIFIED' : '❌ SOME CHECKS FAILED'}\n`);
    process.exitCode = allPass ? 0 : 1;
  } finally {
    // Always leave the shared dev control plane as we found it.
    await db.controlQuery(`DELETE FROM super_admin_audit WHERE actor_email = $1`, [SUPER_EMAIL]);
    await db.controlQuery(`DELETE FROM leads WHERE email LIKE $1`, [`${TAG}%`]);
    await db.controlQuery(`DELETE FROM users WHERE email = $1`, [SUPER_EMAIL]);
    await app.close();
  }
}

main()
  .then(() => process.exit(process.exitCode ?? 0))
  .catch((err) => {
    console.error(err);
    process.exit(1);
  });

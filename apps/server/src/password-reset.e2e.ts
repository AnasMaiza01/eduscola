import 'reflect-metadata';
import { Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { createHash } from 'crypto';
import {
  PlatformModule,
  loadDotenv,
  MigrationRunner,
  ProvisioningService,
  ControlPlaneRepo,
  Database,
  MailService,
} from '@eduscola/core';
import { v4 as uuid } from 'uuid';
import { GatewayModule } from '../../gateway/src/gateway.module';
import { AuthService } from '../../gateway/src/auth/auth.service';

/* eslint-disable no-console */
/**
 * Self-service password reset E2E (Phase 2, cahier des charges §8 «Mot de passe
 * oublié»).
 *
 * The interesting assertions here are the NEGATIVE ones — a reset flow is a
 * credential-issuing endpoint exposed to anonymous callers, so most of what can
 * go wrong is something it must refuse to do:
 *
 *  1. It never reveals whether an address has an account (no enumeration).
 *  2. The emailed link lands on the account's OWN tenant host, and is built from
 *     server-side config — never from a caller-supplied Origin/Host (reset
 *     poisoning).
 *  3. The stored token is a SHA-256 verifier, not the token itself.
 *  4. A token is single-use, time-bounded, and rotated by a new request.
 *  5. Redeeming kills every session that existed before it.
 *  6. A suspended account cannot reset its way back in.
 *  7. The password policy still applies.
 *  8. Both endpoints are throttled per IP even with RATE_LIMIT off.
 */
@Module({ imports: [PlatformModule, GatewayModule] })
class TestBackendModule {}

const results: Record<string, boolean> = {};
function check(c: string, ok: boolean) {
  results[c] = ok;
  console.log(`${ok ? '✓ PASS' : '✗ FAIL'}  ${c}`);
}
function banner(t: string) {
  console.log('\n' + '─'.repeat(72) + `\n▶ ${t}\n` + '─'.repeat(72));
}

const TAG = `pwreset-${Date.now()}`;
const USER = `${TAG}-user@example.test`;
const SUSPENDED = `${TAG}-suspended@example.test`;
const OLD_PW = 'OriginalPassword-1';
const NEW_PW = 'BrandNewPassword-2';

/** Pull the reset link out of the most recent mail sent to an address. */
function linkFor(mail: MailService, to: string): string | null {
  const last = mail.sentLog.filter((m) => m.to === to).at(-1);
  return /https?:\/\/\S*?\/reset-password\?token=[A-Za-z0-9%]+/.exec(last?.text ?? '')?.[0] ?? null;
}
const tokenOf = (link: string | null): string =>
  link ? decodeURIComponent(new URL(link).searchParams.get('token') ?? '') : '';

async function main(): Promise<void> {
  loadDotenv(process.cwd());
  const secret = process.env.AUTH_SECRET;
  if (!secret) throw new Error('AUTH_SECRET must be set to run the password-reset e2e');

  // Generous throttles for the run; §8 lowers them and exercises the limit.
  process.env.RESET_REQUESTS_PER_IP = '500';
  process.env.RESET_ATTEMPTS_PER_IP = '500';
  // The OPT-IN RateLimitMiddleware puts every POST /auth/* in a 5-per-15-min
  // bucket, and this suite makes far more than five. Turn it off so §8 proves
  // the ALWAYS-ON throttle is doing the work — which is the claim under test.
  const savedRateLimit = process.env.RATE_LIMIT;
  process.env.RATE_LIMIT = 'false';
  // PUBLIC_DOMAIN drives the reset link's host. Pin it so §2 asserts a known value
  // rather than whatever the developer's .env happens to say.
  const savedDomain = process.env.PUBLIC_DOMAIN;
  process.env.PUBLIC_DOMAIN = 'e2e-reset.example';

  const app = await NestFactory.create(TestBackendModule, { logger: false });
  const repo = app.get(ControlPlaneRepo);
  const db = app.get(Database);
  const mail = app.get(MailService);
  const auth = app.get(AuthService);
  const provisioning = app.get(ProvisioningService);
  await app.get(MigrationRunner).runControlPlane();
  if (!(await repo.getTenant('acme'))) await provisioning.provisionTenant('acme', 'Acme Institute');

  await db.controlQuery(`DELETE FROM users WHERE email = ANY($1)`, [[USER, SUSPENDED]]);
  const userId = uuid();
  await repo.insertUser(userId, USER, await auth.hashPassword(OLD_PW), 'acme');
  await db.controlQuery(`UPDATE users SET email_verified = true WHERE id = $1`, [userId]);
  const suspendedId = uuid();
  await repo.insertUser(suspendedId, SUSPENDED, await auth.hashPassword(OLD_PW), 'acme');
  await db.controlQuery(`UPDATE users SET email_verified = true, is_suspended = true WHERE id = $1`, [suspendedId]);

  const PORT = Number(process.env.E2E_RESET_PORT ?? 4156);
  await app.listen(PORT);
  const B = `http://localhost:${PORT}`;
  const send = async (path: string, body: unknown, headers: Record<string, string> = {}) => {
    const r = await fetch(`${B}${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...headers },
      body: JSON.stringify(body),
    });
    return { status: r.status, body: (await r.json().catch(() => ({}))) as any };
  };
  const login = (email: string, password: string) => send('/auth/login', { username: email, password });

  try {
    // ======================================================================
    banner('1. The request endpoint never reveals whether an account exists');
    const known = await send('/auth/forgot-password', { email: USER });
    const unknown = await send('/auth/forgot-password', { email: `${TAG}-nobody@example.test` });
    const suspended = await send('/auth/forgot-password', { email: SUSPENDED });
    check('a known address answers 200 { ok: true }', known.status === 200 && known.body.ok === true);
    check('an UNKNOWN address answers identically', unknown.status === 200 && JSON.stringify(unknown.body) === JSON.stringify(known.body));
    check('a SUSPENDED account answers identically', suspended.status === 200 && JSON.stringify(suspended.body) === JSON.stringify(known.body));
    check('a malformed address is a 400 (a format error, not an account signal)', (await send('/auth/forgot-password', { email: 'nope' })).status === 400);
    check('no email is sent to an unknown address', mail.sentLog.filter((m) => m.to === `${TAG}-nobody@example.test`).length === 0);
    check('no email is sent to a suspended account', mail.sentLog.filter((m) => m.to === SUSPENDED).length === 0);
    check('an email IS sent to the real account', mail.sentLog.filter((m) => m.to === USER).length === 1);

    // ======================================================================
    banner('2. The reset link is built server-side, from the account’s own tenant');
    const link = linkFor(mail, USER);
    check('the email carries a /reset-password link', link !== null);
    check('it points at the account’s OWN tenant subdomain', link!.startsWith('https://acme.e2e-reset.example/reset-password'));
    check('it carries a token in the query string', tokenOf(link).length >= 32);
    check('the mail is in French', /Réinitialisation/.test(mail.sentLog.filter((m) => m.to === USER).at(-1)?.subject ?? ''));

    // Reset poisoning: a caller-supplied Origin/Host must not steer the link.
    await send('/auth/forgot-password', { email: USER }, { Origin: 'https://evil.example', Host: 'evil.example' });
    const poisoned = linkFor(mail, USER);
    check('a forged Origin/Host does NOT change the link host', poisoned!.startsWith('https://acme.e2e-reset.example/'));
    check('and an extra field in the body cannot either', (await send('/auth/forgot-password', { email: USER, tenantCode: 'evil', appUrl: 'https://evil.example' })).status === 200);
    check('the link host is still ours after that', linkFor(mail, USER)!.startsWith('https://acme.e2e-reset.example/'));

    // ======================================================================
    banner('3. The database stores a VERIFIER, not the token');
    const current = linkFor(mail, USER);
    const currentToken = tokenOf(current);
    const stored = await db.controlQuery<{ reset_token: string | null }>(`SELECT reset_token FROM users WHERE id=$1`, [userId]);
    check('reset_token is not the emailed token', stored[0]?.reset_token !== currentToken);
    check('reset_token is its sha256', stored[0]?.reset_token === createHash('sha256').update(currentToken).digest('hex'));
    const expiry = await db.controlQuery<{ e: string | null }>(`SELECT reset_token_expires_at AS e FROM users WHERE id=$1`, [userId]);
    const ttlMin = (new Date(expiry[0]!.e!).getTime() - Date.now()) / 60000;
    check('the token expires in about an hour', ttlMin > 55 && ttlMin <= 61);

    // ======================================================================
    banner('4. A new request ROTATES the token — the older link dies');
    const olderToken = currentToken;
    // The per-account throttle is 60s, so age the last request out of the window.
    await db.controlQuery(`UPDATE users SET reset_requested_at = now() - interval '5 minutes' WHERE id=$1`, [userId]);
    await send('/auth/forgot-password', { email: USER });
    const rotated = tokenOf(linkFor(mail, USER));
    check('a second request issues a DIFFERENT token', rotated !== olderToken && rotated.length >= 32);
    check('the superseded token no longer works', (await send('/auth/reset-password', { token: olderToken, newPassword: NEW_PW })).body.result === 'invalid');

    // ======================================================================
    banner('5. Redemption sets the password and kills prior sessions');
    const before = await login(USER, OLD_PW);
    check('the old password still works before the reset', before.status === 200 || before.status === 201);
    const oldToken: string | undefined = before.body?.token;

    const done = await send('/auth/reset-password', { token: rotated, newPassword: NEW_PW });
    check('redeeming a valid token returns ok', done.status === 200 && done.body.result === 'ok');
    check('and names the account it changed', done.body.email === USER);
    check('the NEW password signs in', [200, 201].includes((await login(USER, NEW_PW)).status));
    check('the OLD password no longer signs in', (await login(USER, OLD_PW)).status === 401);

    if (oldToken) {
      const r = await fetch(`${B}/auth/me`, { headers: { Authorization: `Bearer ${oldToken}` } });
      check('a session opened BEFORE the reset is now refused', r.status === 401);
    }

    // ======================================================================
    banner('6. A token is single-use, and an expired one says so');
    check('reusing the redeemed token fails', (await send('/auth/reset-password', { token: rotated, newPassword: 'AnotherPassword-3' })).body.result === 'invalid');
    check('the token row was cleared', (await db.controlQuery<{ t: string | null }>(`SELECT reset_token AS t FROM users WHERE id=$1`, [userId]))[0]?.t === null);

    await db.controlQuery(`UPDATE users SET reset_requested_at = now() - interval '5 minutes' WHERE id=$1`, [userId]);
    await send('/auth/forgot-password', { email: USER });
    const freshToken = tokenOf(linkFor(mail, USER));
    await db.controlQuery(`UPDATE users SET reset_token_expires_at = now() - interval '1 minute' WHERE id=$1`, [userId]);
    const expired = await send('/auth/reset-password', { token: freshToken, newPassword: 'AnotherPassword-3' });
    check('an expired token is reported as expired, not invalid', expired.body.result === 'expired');
    check('and it is burned, so a second try is merely invalid', (await send('/auth/reset-password', { token: freshToken, newPassword: 'AnotherPassword-3' })).body.result === 'invalid');
    check('the password was NOT changed by the expired attempt', [200, 201].includes((await login(USER, NEW_PW)).status));

    // ======================================================================
    banner('7. Validation and policy still apply');
    check('a garbage token is invalid, not an error', (await send('/auth/reset-password', { token: 'a'.repeat(64), newPassword: NEW_PW })).body.result === 'invalid');
    check('a too-short token is a 400', (await send('/auth/reset-password', { token: 'abc', newPassword: NEW_PW })).status === 400);
    check('a missing password is a 400', (await send('/auth/reset-password', { token: 'a'.repeat(64) })).status === 400);
    // The policy is opt-in; when it is active a weak password must be refused
    // BEFORE the token is spent, so the user can retry with the same link.
    const savedPolicy = process.env.PASSWORD_POLICY;
    process.env.PASSWORD_POLICY = 'strong';
    await db.controlQuery(`UPDATE users SET reset_requested_at = now() - interval '5 minutes' WHERE id=$1`, [userId]);
    await send('/auth/forgot-password', { email: USER });
    const policyToken = tokenOf(linkFor(mail, USER));
    const weak = await send('/auth/reset-password', { token: policyToken, newPassword: 'abc' });
    check('a weak password is refused by the policy', weak.status === 400);
    const strong = await send('/auth/reset-password', { token: policyToken, newPassword: 'Str0ng-Passw0rd!x' });
    check('the SAME link still works afterwards (the token was not spent)', strong.body.result === 'ok');
    if (savedPolicy === undefined) delete process.env.PASSWORD_POLICY;
    else process.env.PASSWORD_POLICY = savedPolicy;

    // ======================================================================
    banner('8. Both endpoints are throttled per IP, with RATE_LIMIT off');
    check('RATE_LIMIT is not what is protecting these', process.env.RATE_LIMIT !== 'true');
    process.env.RESET_REQUESTS_PER_IP = '2';
    const ipA = { 'X-Real-IP': '198.51.100.11' };
    const codes: number[] = [];
    for (let i = 0; i < 4; i++) codes.push((await send('/auth/forgot-password', { email: USER }, ipA)).status);
    // Over-quota still answers 200 — the throttle must not become a signal either.
    check('over-quota requests still answer 200 (no signal)', codes.every((c) => c === 200));
    const mailsFromA = mail.sentLog.filter((m) => m.to === USER).length;
    await send('/auth/forgot-password', { email: USER }, ipA);
    check('but no further mail is actually sent', mail.sentLog.filter((m) => m.to === USER).length === mailsFromA);

    process.env.RESET_ATTEMPTS_PER_IP = '2';
    const ipB = { 'X-Real-IP': '198.51.100.12' };
    const attempts: number[] = [];
    for (let i = 0; i < 4; i++) attempts.push((await send('/auth/reset-password', { token: 'b'.repeat(64), newPassword: NEW_PW }, ipB)).status);
    check('redemption attempts are throttled to a 400 after the limit', attempts[0] === 200 && attempts[3] === 400);

    // ======================================================================
    banner('9. A suspended account still cannot get in');
    check('no reset token was ever issued for the suspended user', (await db.controlQuery<{ t: string | null }>(`SELECT reset_token AS t FROM users WHERE id=$1`, [suspendedId]))[0]?.t === null);

    banner('Password reset E2E — summary');
    const allPass = Object.values(results).every(Boolean);
    for (const [k, v] of Object.entries(results)) console.log(`  ${v ? '✓' : '✗'} ${k}`);
    console.log(`\n${allPass ? '✅ PASSWORD RESET VERIFIED' : '❌ SOME CHECKS FAILED'}\n`);
    process.exitCode = allPass ? 0 : 1;
  } finally {
    await db.controlQuery(`DELETE FROM users WHERE email = ANY($1)`, [[USER, SUSPENDED]]);
    if (savedDomain === undefined) delete process.env.PUBLIC_DOMAIN;
    else process.env.PUBLIC_DOMAIN = savedDomain;
    if (savedRateLimit === undefined) delete process.env.RATE_LIMIT;
    else process.env.RATE_LIMIT = savedRateLimit;
    await app.close();
  }
}

main()
  .then(() => process.exit(process.exitCode ?? 0))
  .catch((err) => {
    console.error(err);
    process.exit(1);
  });

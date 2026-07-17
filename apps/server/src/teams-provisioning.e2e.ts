import 'reflect-metadata';
import { createServer, Server } from 'http';
import { Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import {
  PlatformModule,
  loadDotenv,
  MigrationRunner,
  ProvisioningService,
  ControlPlaneRepo,
  Database,
} from '@eduscola/core';
import { GatewayModule } from '../../gateway/src/gateway.module';

/* eslint-disable no-console */
/**
 * Teams provisioning E2E — Azure AD / Microsoft Graph against a LOCAL MOCK (no
 * real API calls; the mock's token + Graph URLs are injected via TEAMS_* env).
 * Covers: the not-configured fallback (non-breaking for existing tenants),
 * auto-provisioning on signup (user created in AAD + licensed + status active),
 * the failed → Retry → active path, "Sync All Users to Teams", adopting a
 * pre-existing AAD account, and auth guards on the admin endpoints.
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
/** Poll until fn() is truthy (fire-and-forget provisioning is async). */
async function until<T>(fn: () => Promise<T | null | undefined | false>, ms = 8000): Promise<T | null> {
  const deadline = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v) return v as T;
    if (Date.now() > deadline) return null;
    await new Promise((r) => setTimeout(r, 150));
  }
}

async function main(): Promise<void> {
  loadDotenv(process.cwd());
  if (!process.env.AUTH_SECRET) throw new Error('AUTH_SECRET must be set');
  for (const k of ['MFA_ENFORCED', 'DEVICE_FINGERPRINTING_ENABLED', 'EMAIL_VERIFICATION_ENFORCED']) delete process.env[k];
  // Boot UNCONFIGURED to prove the fallback; enable later in the run.
  for (const k of Object.keys(process.env)) if (k.startsWith('TEAMS_')) delete process.env[k];

  // --- mock Microsoft Graph -------------------------------------------------
  const directory = new Map<string, string>(); // upn → AAD object id
  const createCalls: Array<Record<string, unknown>> = [];
  const licenseCalls: Array<{ aadId: string; body: Record<string, unknown> }> = [];
  let failMode = false;
  let aadSeq = 0;
  const MOCK_PORT = Number(process.env.E2E_TEAMS_MOCK_PORT ?? 4131);
  const mock: Server = createServer((req, res) => {
    const send = (status: number, body: unknown) => {
      res.writeHead(status, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(body));
    };
    let raw = '';
    req.on('data', (c) => (raw += c));
    req.on('end', () => {
      const url = req.url ?? '';
      if (req.method === 'POST' && url.startsWith('/token')) {
        return send(200, { access_token: 'mock-graph-token', token_type: 'Bearer', expires_in: 3600 });
      }
      if (!/^Bearer mock-graph-token$/.test(String(req.headers.authorization ?? ''))) {
        return send(401, { error: { message: 'missing bearer token' } });
      }
      const licenseMatch = /^\/v1\.0\/users\/([^/]+)\/assignLicense$/.exec(url);
      if (req.method === 'POST' && licenseMatch) {
        if (failMode) return send(500, { error: { message: 'license backend down' } });
        licenseCalls.push({ aadId: decodeURIComponent(licenseMatch[1]), body: JSON.parse(raw || '{}') });
        return send(200, {});
      }
      const userMatch = /^\/v1\.0\/users\/([^/]+)$/.exec(url);
      if (req.method === 'GET' && userMatch) {
        const upn = decodeURIComponent(userMatch[1]);
        const id = directory.get(upn);
        return id ? send(200, { id, userPrincipalName: upn }) : send(404, { error: { message: 'not found' } });
      }
      if (req.method === 'POST' && url === '/v1.0/users') {
        if (failMode) return send(500, { error: { message: 'graph unavailable' } });
        const body = JSON.parse(raw || '{}') as Record<string, unknown>;
        const id = `aad-${++aadSeq}`;
        directory.set(String(body.userPrincipalName), id);
        createCalls.push(body);
        return send(201, { id });
      }
      return send(404, { error: { message: `no mock route for ${req.method} ${url}` } });
    });
  });
  await new Promise<void>((r) => mock.listen(MOCK_PORT, r));
  const MOCK = `http://localhost:${MOCK_PORT}`;

  const app = await NestFactory.create(TestBackendModule, { logger: false });
  const migrations = app.get(MigrationRunner);
  const provisioning = app.get(ProvisioningService);
  const repo = app.get(ControlPlaneRepo);
  const db = app.get(Database);
  await migrations.runControlPlane();

  const PORT = Number(process.env.E2E_TEAMS_PORT ?? 4130);
  await app.listen(PORT);
  const B = `http://localhost:${PORT}`;

  const ORGS = ['teamsone', 'teamstwo', 'teamsthree', 'teamsfour'];
  // Unique local-parts: the mock AAD keys accounts by UPN = <local-part>@domain.
  const EMAILS = ORGS.map((o) => `admin.${o}@${o}.test`);
  const upnOf = (org: string) => `admin.${org}@eduscola.onmicrosoft.com`;
  const cleanup = async () => {
    for (const org of ORGS) await provisioning.deprovisionTenant(org).catch(() => undefined);
    for (const em of EMAILS) await db.controlQuery('DELETE FROM users WHERE email=$1', [em]);
  };
  await cleanup();

  const register = async (org: string) => {
    const res = await fetch(`${B}/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: `admin.${org}@${org}.test`,
        password: `pw-${org}-12345`,
        tenantName: `Org ${org}`,
        tenantCode: org,
        userFullName: `Admin ${org}`,
      }),
    });
    const body = (await res.json()) as { token?: string; user?: { userId?: string } };
    if (!res.ok || !body.token || !body.user?.userId) throw new Error(`register ${org} failed (${res.status})`);
    return { token: body.token, userId: body.user.userId };
  };
  const authed = (token: string) => ({ Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' });
  const getUsers = async (token: string) => {
    const res = await fetch(`${B}/users`, { headers: authed(token) });
    return { status: res.status, body: (await res.json().catch(() => ({}))) as { users?: Array<Record<string, unknown>>; teamsConfigured?: boolean } };
  };

  // ==========================================================================
  banner('1. NOT CONFIGURED — everything works, status falls back');
  const one = await register('teamsone');
  check('org registration succeeds with no TEAMS_* env', !!one.userId);
  const u1 = await getUsers(one.token);
  check('GET /users lists the tenant users (Admin)', u1.status === 200 && (u1.body.users ?? []).length === 1);
  check('teamsConfigured=false is reported to the UI', u1.body.teamsConfigured === false);
  check('user Teams status stays "pending" (no provisioning attempted)', u1.body.users?.[0]?.teamsStatus === 'pending');
  const cfg0 = await fetch(`${B}/users/teams/config`, { headers: authed(one.token) });
  check('GET /users/teams/config → configured:false', cfg0.ok && ((await cfg0.json()) as { configured: boolean }).configured === false);
  const sync0 = await fetch(`${B}/users/teams/sync`, { method: 'POST', headers: authed(one.token) });
  check('sync while unconfigured → 400', sync0.status === 400);
  const retry0 = await fetch(`${B}/users/${one.userId}/teams/retry`, { method: 'POST', headers: authed(one.token) });
  check('retry while unconfigured → 400', retry0.status === 400);
  check('no Graph call was ever made', createCalls.length === 0 && licenseCalls.length === 0);
  check('GET /users without a token → 401', (await fetch(`${B}/users`)).status === 401);

  // ==========================================================================
  banner('2. CONFIGURED — retry provisions: AAD user + license + active');
  process.env.TEAMS_TENANT_ID = 'mock-aad-tenant';
  process.env.TEAMS_CLIENT_ID = 'mock-client-id';
  process.env.TEAMS_CLIENT_SECRET = 'mock-secret';
  process.env.TEAMS_TOKEN_URL = `${MOCK}/token`;
  process.env.TEAMS_GRAPH_URL = `${MOCK}/v1.0`;
  process.env.TEAMS_LICENSE_SKU_ID = 'sku-teams-e2e';
  process.env.TEAMS_USER_DOMAIN = 'eduscola.onmicrosoft.com';

  const cfg1 = await fetch(`${B}/users/teams/config`, { headers: authed(one.token) });
  check('GET /users/teams/config → configured:true', cfg1.ok && ((await cfg1.json()) as { configured: boolean }).configured === true);
  const retry1 = await fetch(`${B}/users/${one.userId}/teams/retry`, { method: 'POST', headers: authed(one.token) });
  const retry1Body = (await retry1.json()) as { result?: { status?: string }; user?: { teamsStatus?: string; teamsAadId?: string } };
  check('retry → provisioning result "active"', retry1.ok && retry1Body.result?.status === 'active');
  check('user row now Active with the AAD object id', retry1Body.user?.teamsStatus === 'active' && !!retry1Body.user?.teamsAadId);
  check(
    'AAD user was created with the UPN on the configured domain',
    createCalls.length === 1 && createCalls[0].userPrincipalName === upnOf('teamsone') && createCalls[0].accountEnabled === true,
  );
  check(
    'Teams license was assigned (configured SKU)',
    licenseCalls.length === 1 &&
      (licenseCalls[0].body.addLicenses as Array<{ skuId: string }>)[0]?.skuId === 'sku-teams-e2e',
  );
  const row1 = await repo.getUserById(one.userId);
  check('teams_provisioned_at is stamped', !!row1?.teams_provisioned_at);

  // ==========================================================================
  banner('3. AUTO-PROVISION — a new signup gets a Teams account by itself');
  const two = await register('teamstwo');
  const auto = await until(async () => {
    const row = await repo.getUserById(two.userId);
    return row?.teams_status === 'active' ? row : null;
  });
  check('new user is provisioned automatically after signup', auto?.teams_status === 'active');
  check('signup provisioning created a second AAD user + license', createCalls.length === 2 && licenseCalls.length === 2);
  const u2 = await getUsers(two.token);
  check('GET /users shows the new tenant user as Active', u2.body.users?.[0]?.teamsStatus === 'active');

  // ==========================================================================
  banner('4. FAILURE → status "failed" with error → Retry heals it');
  failMode = true;
  const three = await register('teamsthree');
  const failedRow = await until(async () => {
    const row = await repo.getUserById(three.userId);
    return row?.teams_status === 'failed' ? row : null;
  });
  check('Graph outage → user lands in "failed" (signup unaffected)', failedRow?.teams_status === 'failed');
  check('the failure reason is stored for the admin UI', !!failedRow?.teams_error);
  failMode = false;
  const retry3 = await fetch(`${B}/users/${three.userId}/teams/retry`, { method: 'POST', headers: authed(three.token) });
  const retry3Body = (await retry3.json()) as { user?: { teamsStatus?: string; teamsError?: string | null } };
  check('Retry after the outage → Active, error cleared', retry3.ok && retry3Body.user?.teamsStatus === 'active' && !retry3Body.user?.teamsError);

  // ==========================================================================
  banner('5. SYNC ALL + adopting a pre-existing AAD account');
  failMode = true;
  const four = await register('teamsfour');
  await until(async () => (await repo.getUserById(four.userId))?.teams_status === 'failed');
  failMode = false;
  // Pre-seed the directory: the account already exists in AAD → adopt, not create.
  directory.set(upnOf('teamsfour'), 'aad-preexisting');
  const createsBefore = createCalls.length;
  const sync4 = await fetch(`${B}/users/teams/sync`, { method: 'POST', headers: authed(four.token) });
  const sync4Body = (await sync4.json()) as { summary?: { total?: number; active?: number; failed?: number } };
  check(
    'Sync All → the failed user is provisioned (1 total, 1 active, 0 failed)',
    sync4.ok && sync4Body.summary?.total === 1 && sync4Body.summary?.active === 1 && sync4Body.summary?.failed === 0,
  );
  check(
    'sync ADOPTED the existing AAD account instead of creating a duplicate',
    createCalls.length === createsBefore,
  );
  const u4 = await getUsers(four.token);
  check('tenant listing confirms Active after sync', u4.body.users?.[0]?.teamsStatus === 'active');
  const row4 = await repo.getUserById(four.userId);
  check('the adopted AAD object id is stored on the user', row4?.teams_aad_id === 'aad-preexisting');
  const syncAgain = await fetch(`${B}/users/teams/sync`, { method: 'POST', headers: authed(four.token) });
  const syncAgainBody = (await syncAgain.json()) as { summary?: { total?: number } };
  check('re-sync is a no-op once everyone is Active', syncAgain.ok && syncAgainBody.summary?.total === 0);

  // ==========================================================================
  banner('6. Tenant isolation — retry on another tenant\'s user is refused');
  const cross = await fetch(`${B}/users/${one.userId}/teams/retry`, { method: 'POST', headers: authed(four.token) });
  check('retrying a foreign user id → 404', cross.status === 404);

  // ==========================================================================
  banner('Teams provisioning E2E — summary');
  const allPass = Object.values(results).every(Boolean);
  for (const [k, v] of Object.entries(results)) console.log(`  ${v ? '✓' : '✗'} ${k}`);
  console.log(`\n${allPass ? '✅ TEAMS PROVISIONING E2E VERIFIED' : '❌ SOME CHECKS FAILED'}\n`);

  await cleanup();
  mock.close();
  await app.close();
  process.exit(allPass ? 0 : 1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

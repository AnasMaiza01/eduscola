import 'reflect-metadata';
import { Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { createServer, Server } from 'http';
import { execSync, execFile } from 'child_process';
import { promisify } from 'util';
import { existsSync, readFileSync, rmSync, mkdirSync } from 'fs';
import { join, extname } from 'path';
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
 * Frontend Teams E2E — verifies the PROFILE PAGE's Teams status + "Open Teams"
 * button in a REAL rendered DOM (system chromium, headless), on top of the
 * /auth/profile API. The SPA is authenticated by the same #session= hash the
 * SSO/subdomain handoff uses. Graph is mocked locally (as in
 * teams-provisioning.e2e). Covers: the "Not configured" fallback, Pending,
 * Active (with the Open Teams link), and Failed (error shown, no link).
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
async function until<T>(fn: () => Promise<T | null | undefined | false>, ms = 8000): Promise<T | null> {
  const deadline = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v) return v as T;
    if (Date.now() > deadline) return null;
    await new Promise((r) => setTimeout(r, 150));
  }
}

const MIME: Record<string, string> = {
  '.html': 'text/html', '.js': 'application/javascript', '.css': 'text/css', '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon', '.json': 'application/json', '.png': 'image/png', '.woff2': 'font/woff2', '.map': 'application/json',
};
function serveSpa(distDir: string): Server {
  const indexHtml = readFileSync(join(distDir, 'index.html'), 'utf8');
  return createServer((req, res) => {
    const urlPath = decodeURIComponent((req.url ?? '/').split('?')[0]);
    const filePath = join(distDir, urlPath);
    if (urlPath !== '/' && existsSync(filePath) && filePath.startsWith(distDir)) {
      res.writeHead(200, { 'Content-Type': MIME[extname(filePath)] ?? 'application/octet-stream' });
      res.end(readFileSync(filePath));
      return;
    }
    res.writeHead(200, { 'Content-Type': 'text/html' });
    res.end(indexHtml);
  });
}

const CHROMIUM = process.env.E2E_CHROMIUM ?? 'chromium-browser';
/** Async on purpose: the SPA + gateway run in THIS process — a sync spawn
 *  would freeze the event loop and deadlock the page load. */
async function renderDom(url: string, profileDir: string): Promise<string> {
  const { stdout } = await promisify(execFile)(
    CHROMIUM,
    [
      '--headless', '--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage',
      `--user-data-dir=${profileDir}`,
      '--virtual-time-budget=15000',
      '--dump-dom',
      url,
    ],
    { encoding: 'utf8', timeout: 120_000, maxBuffer: 32 * 1024 * 1024 },
  );
  if (process.env.E2E_DUMP_DOM_DIR) {
    const { writeFileSync } = await import('fs');
    writeFileSync(join(process.env.E2E_DUMP_DOM_DIR, `dom-${Date.now()}.html`), stdout);
  }
  return stdout;
}

async function main(): Promise<void> {
  loadDotenv(process.cwd());
  if (!process.env.AUTH_SECRET) throw new Error('AUTH_SECRET must be set');
  for (const k of ['MFA_ENFORCED', 'DEVICE_FINGERPRINTING_ENABLED', 'EMAIL_VERIFICATION_ENFORCED']) delete process.env[k];
  for (const k of Object.keys(process.env)) if (k.startsWith('TEAMS_')) delete process.env[k];

  const PORT = Number(process.env.E2E_FTEAMS_PORT ?? 4150);
  const MOCK_PORT = Number(process.env.E2E_FTEAMS_MOCK_PORT ?? 4151);
  const SPA_PORT = Number(process.env.E2E_FTEAMS_SPA_PORT ?? 4152);
  const B = `http://localhost:${PORT}`;
  const MOCK = `http://localhost:${MOCK_PORT}`;

  // --- build + serve the SPA against this suite's gateway --------------------
  const webRoot = join(process.cwd(), 'apps/web');
  const distDir = join(webRoot, 'dist-e2e', 'teams');
  rmSync(distDir, { recursive: true, force: true });
  console.log('Building SPA variant "teams"…');
  execSync(`npm run build --workspace @eduscola/web -- --outDir ${JSON.stringify(distDir)} --emptyOutDir`, {
    stdio: 'inherit',
    env: { ...process.env, VITE_GATEWAY_URL: B },
  });

  // --- mock Microsoft Graph (as in teams-provisioning.e2e) -------------------
  const directory = new Map<string, string>();
  let failMode = false;
  let aadSeq = 0;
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
      if (req.method === 'POST' && /^\/v1\.0\/users\/[^/]+\/assignLicense$/.test(url)) {
        return failMode ? send(500, { error: { message: 'license backend down' } }) : send(200, {});
      }
      const userMatch = /^\/v1\.0\/users\/([^/]+)$/.exec(url);
      if (req.method === 'GET' && userMatch) {
        const id = directory.get(decodeURIComponent(userMatch[1]));
        return id ? send(200, { id }) : send(404, { error: { message: 'not found' } });
      }
      if (req.method === 'POST' && url === '/v1.0/users') {
        if (failMode) return send(500, { error: { message: 'graph unavailable' } });
        const body = JSON.parse(raw || '{}') as Record<string, unknown>;
        const id = `aad-${++aadSeq}`;
        directory.set(String(body.userPrincipalName), id);
        return send(201, { id });
      }
      return send(404, { error: { message: `no mock route for ${req.method} ${url}` } });
    });
  });
  await new Promise<void>((r) => mock.listen(MOCK_PORT, r));

  const app = await NestFactory.create(TestBackendModule, { logger: false });
  // The real gateway enables CORS in main.ts's bootstrap, which this in-process
  // harness bypasses — without it the browser blocks every SPA → gateway fetch.
  app.enableCors({
    origin: `http://localhost:${SPA_PORT}`,
    credentials: true,
    allowedHeaders: ['Authorization', 'Content-Type', 'X-Tenant-Code', 'X-Academic-Year', 'X-Correlation-Id'],
  });
  const provisioning = app.get(ProvisioningService);
  const repo = app.get(ControlPlaneRepo);
  const db = app.get(Database);
  await app.get(MigrationRunner).runControlPlane();
  await app.listen(PORT);

  const spa = serveSpa(distDir);
  await new Promise<void>((r) => spa.listen(SPA_PORT, r));
  const profileDir = join(webRoot, 'dist-e2e/chromium-profile-teams');
  rmSync(profileDir, { recursive: true, force: true });
  mkdirSync(profileDir, { recursive: true });

  const ORGS = ['fteamsa', 'fteamsb'];
  const cleanup = async () => {
    for (const org of ORGS) await provisioning.deprovisionTenant(org).catch(() => undefined);
    for (const org of ORGS) await db.controlQuery('DELETE FROM users WHERE email=$1', [`admin.${org}@${org}.test`]);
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
      }),
    });
    const body = (await res.json()) as { token?: string; user?: { userId?: string } };
    if (!res.ok || !body.token || !body.user?.userId) throw new Error(`register ${org} failed (${res.status})`);
    return { token: body.token, userId: body.user.userId, user: body.user as Record<string, unknown> };
  };
  const authed = (token: string) => ({ Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' });
  const getProfile = async (token: string) => {
    const res = await fetch(`${B}/auth/profile`, { headers: authed(token) });
    return {
      status: res.status,
      body: (await res.json().catch(() => ({}))) as { teams?: { configured?: boolean; status?: string; error?: string | null } },
    };
  };
  // The app opens in French; these checks read the English source texts.
  const profileUrl = (s: { token: string; user: Record<string, unknown> }) =>
    `http://localhost:${SPA_PORT}/dashboard/profile?lang=en#session=${encodeURIComponent(JSON.stringify({ token: s.token, user: s.user }))}`;

  // ==========================================================================
  banner('1. NOT CONFIGURED — profile API + page degrade gracefully');
  const a = await register('fteamsa');
  const p0 = await getProfile(a.token);
  check('GET /auth/profile → 200 for any authenticated user', p0.status === 200);
  check('profile reports teams.configured=false + status pending', p0.body.teams?.configured === false && p0.body.teams?.status === 'pending');
  const dom0 = await renderDom(profileUrl(a), profileDir);
  check('profile page renders the Microsoft Teams card', dom0.includes('Microsoft Teams'));
  check('page shows "Not configured" (no status badge, no button)', dom0.includes('Not configured') && !dom0.includes('teams.microsoft.com'));

  // ==========================================================================
  banner('2. ACTIVE — status badge + "Open Teams" button');
  process.env.TEAMS_TENANT_ID = 'mock-aad-tenant';
  process.env.TEAMS_CLIENT_ID = 'mock-client-id';
  process.env.TEAMS_CLIENT_SECRET = 'mock-secret';
  process.env.TEAMS_TOKEN_URL = `${MOCK}/token`;
  process.env.TEAMS_GRAPH_URL = `${MOCK}/v1.0`;
  process.env.TEAMS_USER_DOMAIN = 'eduscola.onmicrosoft.com';

  const retryA = await fetch(`${B}/users/${a.userId}/teams/retry`, { method: 'POST', headers: authed(a.token) });
  check('admin retry provisions the account', retryA.ok);
  const p1 = await getProfile(a.token);
  check('profile API now reports teams.status=active', p1.body.teams?.configured === true && p1.body.teams?.status === 'active');
  const dom1 = await renderDom(profileUrl(a), profileDir);
  check('page shows the Active status badge', /Active\s*<\/span>/.test(dom1));
  const openTeams = /href="(https:\/\/teams\.microsoft\.com[^"]*)"/.exec(dom1)?.[1];
  check('"Open Teams" button renders and points at teams.microsoft.com', dom1.includes('Open Teams') && !!openTeams);

  // ==========================================================================
  banner('3. FAILED — error surfaced, no "Open Teams" button');
  failMode = true;
  const b = await register('fteamsb');
  const failed = await until(async () => {
    const row = await repo.getUserById(b.userId);
    return row?.teams_status === 'failed' ? row : null;
  });
  check('signup during a Graph outage → status failed (signup unaffected)', failed?.teams_status === 'failed');
  const p2 = await getProfile(b.token);
  check('profile API reports failed + the error message', p2.body.teams?.status === 'failed' && !!p2.body.teams?.error);
  const dom2 = await renderDom(profileUrl(b), profileDir);
  check('page shows the Failed badge + provisioning error', dom2.includes('Failed') && dom2.includes('Provisioning failed'));
  check('no "Open Teams" button for a failed account', !dom2.includes('Open Teams'));
  failMode = false;

  // ==========================================================================
  banner('Frontend Teams E2E — summary');
  const allPass = Object.values(results).every(Boolean);
  for (const [k, v] of Object.entries(results)) console.log(`  ${v ? '✓' : '✗'} ${k}`);
  console.log(`\n${allPass ? '✅ FRONTEND TEAMS E2E VERIFIED' : '❌ SOME CHECKS FAILED'}\n`);

  await cleanup();
  mock.close();
  spa.close();
  await app.close();
  process.exit(allPass ? 0 : 1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

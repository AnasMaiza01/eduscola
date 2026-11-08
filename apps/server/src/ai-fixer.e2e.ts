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
} from '@eduscola/core';
import feedbackPlugin from '@eduscola/plugin-feedback';
import * as jwt from 'jsonwebtoken';
import { spawn, ChildProcess } from 'child_process';
import { mkdtempSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { GatewayModule } from '../../gateway/src/gateway.module';

/* eslint-disable no-console */
/**
 * AI Fixer (Phase 14) end-to-end suite — the AutoFeed architecture.
 *
 * Boots core+gateway in-process, then spawns the REAL standalone watcher
 * (automation/src/index.js) as a child process with the Claude CLI mocked
 * (CLAUDE_BIN=test-mock / test-fail — no real spawn, no network):
 *  - Availability: feedback routes work on EVERY tier (no @Feature gate).
 *  - Any authenticated user submits feedback (201) and lists only their own.
 *  - Admin triage: /feedback/admin list, PATCH status, GET resolution log,
 *    GET next-pending (the watcher's poll target).
 *  - Manual "Fix Now" → watcher polls it up → fixing → RESOLVED.
 *  - Failure path: test-fail watcher → retry on a later poll → FAILED.
 *  - AUTO_FIX=true watcher: fresh 'pending' feedback resolves with no trigger.
 *  - Tenant isolation + auth (401 / 403).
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
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function waitFor<T>(fn: () => Promise<T | null>, timeoutMs = 10000): Promise<T | null> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const v = await fn();
    if (v !== null) return v;
    await sleep(150);
  }
  return null;
}

// A 1x1 transparent PNG — exercises the data-URI screenshot materialization.
const TINY_PNG =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';

async function main(): Promise<void> {
  loadDotenv(process.cwd());
  const secret = process.env.AUTH_SECRET;
  if (!secret) throw new Error('AUTH_SECRET must be set to run the ai-fixer e2e');
  const repoRoot = process.cwd();
  const scratch = mkdtempSync(join(tmpdir(), 'ai-fixer-e2e-')); // watcher PROJECT_PATH (log/prompt artifacts)

  const app = await NestFactory.create(TestBackendModule, { logger: false });
  const migrations = app.get(MigrationRunner);
  const repo = app.get(ControlPlaneRepo);
  const provisioning = app.get(ProvisioningService);
  const runtime = app.get(PluginRuntime);
  const db = app.get(Database);

  await migrations.runControlPlane();
  for (const [id, name] of [
    ['acme', 'Acme Institute'],
    ['globex', 'Globex Academy'],
  ] as const) {
    if (!(await repo.getTenant(id))) await provisioning.provisionTenant(id, name);
  }
  for (const t of ['acme', 'globex']) {
    await repo.grantEntitlement(t, feedbackPlugin.manifest.entitlement);
  }
  await runtime.register(feedbackPlugin);
  for (const t of ['acme', 'globex']) {
    await runtime.enableForTenant(t, feedbackPlugin.manifest.id);
    await db.tenantQueryForTenant(t, `DELETE FROM feedback__feedback`);
    await repo.updateSubscription(t, 'starter');
  }

  const token = (tenantId: string, role: string, userId: string) =>
    jwt.sign({ userId, email: `${userId}@${tenantId}.test`, tenantId, role }, secret, { algorithm: 'HS256', expiresIn: 3600 });
  const acmeAdmin = token('acme', 'Admin', 'admin-acme');
  const acmeTeacher = token('acme', 'Teacher', 'teacher-acme');
  const acmeTeacher2 = token('acme', 'Teacher', 'teacher2-acme');
  const globexAdmin = token('globex', 'Admin', 'admin-globex');

  const PORT = Number(process.env.E2E_AI_FIXER_PORT ?? 4120);
  await app.listen(PORT);
  const B = `http://localhost:${PORT}`;
  const send = async (method: string, path: string, opts: { tok?: string; body?: unknown } = {}) => {
    const r = await fetch(`${B}${path}`, {
      method,
      headers: {
        'Content-Type': 'application/json',
        ...(opts.tok ? { Authorization: `Bearer ${opts.tok}` } : {}),
      },
      ...(opts.body !== undefined ? { body: JSON.stringify(opts.body) } : {}),
    });
    return { status: r.status, ok: r.ok, body: (await r.json().catch(() => ({}))) as any };
  };
  const waitForStatus = (id: string, status: string, tok = acmeAdmin) =>
    waitFor(async () => {
      const res = await send('GET', `/feedback/${id}/log`, { tok });
      return res.ok && res.body.status === status ? res.body : null;
    });

  // --- The REAL watcher, spawned like PM2 would (fast poll, mocked CLI) -------
  let watcher: ChildProcess | null = null;
  const startWatcher = (env: Record<string, string>) => {
    watcher = spawn('node', [join(repoRoot, 'automation', 'src', 'index.js')], {
      cwd: repoRoot,
      stdio: ['ignore', 'ignore', 'inherit'], // surface watcher errors, hide its chatter
      env: {
        ...process.env,
        API_URL: B,
        PROJECT_PATH: scratch,
        POLL_INTERVAL: '300',
        TENANTS: 'acme',
        AUTH_SECRET: secret,
        REDEPLOY: 'false',
        ...env,
      },
    });
  };
  const stopWatcher = async () => {
    if (!watcher) return;
    const w = watcher;
    watcher = null;
    await new Promise<void>((resolve) => {
      w.once('exit', () => resolve());
      w.kill('SIGINT');
      setTimeout(() => {
        w.kill('SIGKILL');
        resolve();
      }, 2000).unref();
    });
  };

  // ==========================================================================
  banner('1. Available on EVERY tier + auth');
  check('no token: POST /feedback → 401', (await send('POST', '/feedback', { body: { type: 'bug', description: 'x' } })).status === 401);
  // Feedback is deliberately NOT feature-gated: even starter tenants can use it.
  check('starter acme: GET /feedback → 200 (no tier gate)', (await send('GET', '/feedback', { tok: acmeTeacher })).ok);
  check('starter acme: admin GET /feedback/admin → 200 (no tier gate)', (await send('GET', '/feedback/admin', { tok: acmeAdmin })).ok);

  // ==========================================================================
  banner('2. Submit + list (user-scoped) + admin triage');
  const created = await send('POST', '/feedback', {
    tok: acmeTeacher,
    body: { type: 'bug', description: 'The save button is misaligned', pageUrl: '/dashboard/students', screenshotUrl: TINY_PNG },
  });
  check('teacher POST /feedback → 201, status pending', created.status === 201 && created.body.feedback?.status === 'pending');
  check('created feedback carries userId + screenshot', created.body.feedback?.userId === 'teacher-acme' && created.body.feedback?.screenshotUrl === TINY_PNG);
  const fbId = created.body.feedback?.id as string;

  check('bad type → 400', (await send('POST', '/feedback', { tok: acmeTeacher, body: { type: 'rant', description: 'x' } })).status === 400);
  check('missing description → 400', (await send('POST', '/feedback', { tok: acmeTeacher, body: { type: 'bug' } })).status === 400);

  // --- input hardening against injection / SSRF (see SECURITY.md); all rejected, so nothing persists ---
  check('screenshotUrl as external URL → 400', (await send('POST', '/feedback', { tok: acmeTeacher, body: { type: 'bug', description: 'x', screenshotUrl: 'https://attacker.example/x.png' } })).status === 400);
  check('screenshotUrl as file path → 400', (await send('POST', '/feedback', { tok: acmeTeacher, body: { type: 'bug', description: 'x', screenshotUrl: '/root/eduscola2/.env' } })).status === 400);
  check('screenshotUrl as data:text/html → 400', (await send('POST', '/feedback', { tok: acmeTeacher, body: { type: 'bug', description: 'x', screenshotUrl: 'data:text/html;base64,PHNjcmlwdD4=' } })).status === 400);
  check('pageUrl with scheme/host → 400', (await send('POST', '/feedback', { tok: acmeTeacher, body: { type: 'bug', description: 'x', pageUrl: 'https://evil.example/steal' } })).status === 400);
  check('whitespace-only description → 400', (await send('POST', '/feedback', { tok: acmeTeacher, body: { type: 'bug', description: '   \n\t  ' } })).status === 400);
  check('description with control chars → 400', (await send('POST', '/feedback', { tok: acmeTeacher, body: { type: 'bug', description: 'a\u0007b' } })).status === 400);

  const mine = await send('GET', '/feedback', { tok: acmeTeacher });
  check('teacher GET /feedback → own 1', mine.ok && mine.body.feedbacks?.length === 1);
  const other = await send('GET', '/feedback', { tok: acmeTeacher2 });
  check('another user GET /feedback → 0 (only own feedback visible)', other.ok && other.body.feedbacks?.length === 0);

  check('teacher GET /feedback/admin → 403', (await send('GET', '/feedback/admin', { tok: acmeTeacher })).status === 403);
  const adminList = await send('GET', '/feedback/admin', { tok: acmeAdmin });
  check('admin GET /feedback/admin → 1', adminList.ok && adminList.body.feedbacks?.length === 1);

  const patched = await send('PATCH', `/feedback/${fbId}/status`, { tok: acmeAdmin, body: { status: 'analyzing' } });
  check('admin PATCH status → 200, status analyzing', patched.ok && patched.body.feedback?.status === 'analyzing');
  check('admin PATCH invalid status → 400', (await send('PATCH', `/feedback/${fbId}/status`, { tok: acmeAdmin, body: { status: 'wontfix' } })).status === 400);
  check('teacher PATCH status → 403', (await send('PATCH', `/feedback/${fbId}/status`, { tok: acmeTeacher, body: { status: 'pending' } })).status === 403);

  // next-pending: 'analyzing' items are queued; fresh 'pending' only with includePending.
  const np1 = await send('GET', '/feedback/next-pending', { tok: acmeAdmin });
  check('GET /feedback/next-pending → the analyzing item', np1.ok && np1.body.feedback?.id === fbId);
  await send('PATCH', `/feedback/${fbId}/status`, { tok: acmeAdmin, body: { status: 'pending' } });
  const np2 = await send('GET', '/feedback/next-pending', { tok: acmeAdmin });
  check('next-pending without includePending ignores fresh submissions → null', np2.ok && np2.body.feedback === null);
  const np3 = await send('GET', '/feedback/next-pending?includePending=true', { tok: acmeAdmin });
  check('next-pending?includePending=true → the pending item', np3.ok && np3.body.feedback?.id === fbId);

  // ==========================================================================
  banner('3. Manual "Fix Now" → watcher (mocked Claude) → RESOLVED');
  startWatcher({ CLAUDE_BIN: 'test-mock', AUTO_FIX: 'false' });
  check('teacher POST /feedback/:id/fix → 403', (await send('POST', `/feedback/${fbId}/fix`, { tok: acmeTeacher })).status === 403);
  const fixRes = await send('POST', `/feedback/${fbId}/fix`, { tok: acmeAdmin });
  check('admin POST /feedback/:id/fix → 200, queued', fixRes.status === 200 && fixRes.body.queued === true);
  const resolved = await waitForStatus(fbId, 'resolved');
  check('watcher picks it up → RESOLVED', resolved !== null);
  check('resolution log recorded (MOCK_FIX + resolved-by-AI note)', typeof resolved?.resolutionLog === 'string' && resolved.resolutionLog.includes('MOCK_FIX') && resolved.resolutionLog.includes('Automatically resolved by AI'));
  check('GET /:id/log for unknown id → 404', (await send('GET', '/feedback/999999/log', { tok: acmeAdmin })).status === 404);
  await stopWatcher();

  // ==========================================================================
  banner('4. Failure path → retry on a later poll → FAILED');
  startWatcher({ CLAUDE_BIN: 'test-fail', AUTO_FIX: 'false' });
  const bad = await send('POST', '/feedback', { tok: acmeTeacher, body: { type: 'bug', description: 'Unfixable bug' } });
  const badId = bad.body.feedback?.id as string;
  await send('POST', `/feedback/${badId}/fix`, { tok: acmeAdmin });
  const failed = await waitForStatus(badId, 'failed');
  check('feedback reaches FAILED after retries', failed !== null);
  check('failure log records exhausted retries', typeof failed?.resolutionLog === 'string' && failed.resolutionLog.includes('Exceeded max retries'));
  await stopWatcher();

  // ==========================================================================
  banner('5. AUTO_FIX watcher — fresh feedback resolves with no trigger');
  startWatcher({ CLAUDE_BIN: 'test-mock', AUTO_FIX: 'true' });
  const auto = await send('POST', '/feedback', { tok: acmeTeacher, body: { type: 'bug', description: 'Auto-fix me' } });
  const autoId = auto.body.feedback?.id as string;
  const autoResolved = await waitForStatus(autoId, 'resolved');
  check('AUTO_FIX=true: new feedback auto-resolves', autoResolved !== null);
  await stopWatcher();

  // ==========================================================================
  banner('6. Tenant isolation');
  const globexList = await send('GET', '/feedback/admin', { tok: globexAdmin });
  check('globex admin list → 0 (acme feedback not leaked)', globexList.ok && globexList.body.feedbacks?.length === 0);
  check('globex admin cannot read acme log → 404', (await send('GET', `/feedback/${fbId}/log`, { tok: globexAdmin })).status === 404);

  // ==========================================================================
  banner('AI Fixer — E2E');
  const allPass = Object.values(results).every(Boolean);
  for (const [k, v] of Object.entries(results)) console.log(`  ${v ? '✓' : '✗'} ${k}`);
  console.log(`\n${allPass ? '✅ AI FIXER E2E VERIFIED' : '❌ SOME CHECKS FAILED'}\n`);

  await stopWatcher();
  await app.close();
  process.exit(allPass ? 0 : 1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

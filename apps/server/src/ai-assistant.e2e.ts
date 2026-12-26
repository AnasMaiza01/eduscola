import 'reflect-metadata';
import { Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { PlatformModule, loadDotenv, MigrationRunner, ProvisioningService, ControlPlaneRepo, PluginRuntime, Database, AiService } from '@eduscola/core';
import teachersPlugin from '@eduscola/plugin-teachers';
import coursesPlugin from '@eduscola/plugin-courses';
import classesPlugin from '@eduscola/plugin-classes';
import studentsPlugin from '@eduscola/plugin-students';
import aiPlugin from '@eduscola/plugin-ai-assistant';
import * as jwt from 'jsonwebtoken';
import { GatewayModule } from '../../gateway/src/gateway.module';

/* eslint-disable no-console */
/**
 * AI Assistant e2e. Runs OFFLINE: core's AI service has deterministic hooks —
 * an API key of 'test-mock' echoes the prompt (so we can assert what data was
 * included), 'test-invalid' simulates an API failure (→ 500). No network.
 */
@Module({ imports: [PlatformModule, GatewayModule] })
class TestBackendModule {}

const results: Record<string, boolean> = {};
const check = (c: string, ok: boolean) => { results[c] = ok; console.log(`${ok ? '✓ PASS' : '✗ FAIL'}  ${c}`); };
const banner = (t: string) => console.log('\n' + '─'.repeat(72) + `\n▶ ${t}\n` + '─'.repeat(72));

async function main(): Promise<void> {
  loadDotenv(process.cwd());
  const secret = process.env.AUTH_SECRET;
  if (!secret) throw new Error('AUTH_SECRET must be set');
  // Deterministic, offline. The suite owns the AI configuration: an empty value is
  // "defined", so nothing from .env (a real key, a provider choice) leaks back in.
  for (const k of ['AI_MODEL', 'AI_MONTHLY_CAP_USD', 'AI_RATE_LIMIT']) process.env[k] = '';
  process.env.ANTHROPIC_API_KEY = 'test-mock';

  const app = await NestFactory.create(TestBackendModule, { logger: false });
  const migrations = app.get(MigrationRunner);
  const repo = app.get(ControlPlaneRepo);
  const provisioning = app.get(ProvisioningService);
  const runtime = app.get(PluginRuntime);
  const db = app.get(Database);

  await migrations.runControlPlane();
  for (const [id, name] of [['acme', 'Acme'], ['globex', 'Globex']] as const) {
    if (!(await repo.getTenant(id))) await provisioning.provisionTenant(id, name);
  }
  const plugins = [teachersPlugin, coursesPlugin, classesPlugin, studentsPlugin, aiPlugin];
  for (const p of plugins) await runtime.register(p);
  for (const t of ['acme', 'globex']) {
    for (const p of plugins) { await repo.grantEntitlement(t, p.manifest.entitlement); await runtime.enableForTenant(t, p.manifest.id); }
    await repo.updateSubscription(t, 'enterprise'); // AI is @Feature('ai')
    for (const tbl of ['classes__class_student', 'classes__class', 'courses__course', 'students__student', 'teachers__teacher']) {
      await db.tenantQueryForTenant(t, `DELETE FROM ${tbl}`);
    }
  }

  const startedAt = new Date();
  const token = (tenantId: string) => jwt.sign({ userId: `u-${tenantId}`, email: `${tenantId}@e2e.test`, tenantId, role: 'Admin' }, secret, { algorithm: 'HS256', expiresIn: 3600 });
  const acme = token('acme');
  const globex = token('globex');

  const PORT = Number(process.env.E2E_AI_PORT ?? 4106);
  await app.listen(PORT);
  const B = `http://localhost:${PORT}`;
  const send = async (method: string, path: string, tok?: string, body?: unknown) => {
    const r = await fetch(`${B}${path}`, { method, headers: { 'Content-Type': 'application/json', ...(tok ? { Authorization: `Bearer ${tok}` } : {}) }, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
    return { status: r.status, ok: r.ok, body: (await r.json().catch(() => ({}))) as any };
  };

  // Fixtures
  await send('POST', '/students', acme, { gender: 'F', name: 'Alan Turing', email: 'alan@acme.test' });
  await send('POST', '/students', acme, { gender: 'F', name: 'Grace Hopper', email: 'grace@acme.test' });
  await send('POST', '/teachers', acme, { name: 'Ada Lovelace', email: 'ada@acme.test', subject: 'Math' });
  await send('POST', '/students', globex, { gender: 'F', name: 'Gina Globex', email: 'gina@globex.test' });

  banner('1. Answers a question (mock provider, offline)');
  const r1 = await send('POST', '/ai/ask', acme, { question: 'How many students do we have?', context: 'general' });
  check('ask → 200 + non-empty answer', r1.status === 200 && typeof r1.body.answer === 'string' && r1.body.answer.length > 0);
  check('answer echoes the question (prompt built)', r1.body.answer.includes('How many students'));
  check('sources reflect the context', Array.isArray(r1.body.sources) && r1.body.sources.includes('general'));
  check('missing question → 400', (await send('POST', '/ai/ask', acme, { context: 'general' })).status === 400);

  banner('1b. Knows the page, tab and link the user is on');
  const page = {
    url: 'https://iteam-sante.eduscola.net/dashboard/health-plugin/hospitals?q=rabta',
    path: '/dashboard/health-plugin/hospitals?q=rabta',
    title: 'Stages santé — EduScola',
    heading: 'Stages santé',
    tabs: ['Hôpitaux'],
    dialog: 'Ajouter un encadrant',
  };
  const onPage = await send('POST', '/ai/ask', acme, { question: 'What is the link of this page?', page });
  const pageAnswer = String(onPage.body.answer);
  check('ask with the page → 200', onPage.status === 200);
  check('the prompt carries the link, path and title', pageAnswer.includes(`Link: ${page.url}`) && pageAnswer.includes(`Path: ${page.path}`) && pageAnswer.includes('Page title: Stages santé — EduScola'));
  check('the prompt carries the heading, the active tab and the open dialog', pageAnswer.includes('Heading: Stages santé') && pageAnswer.includes('Active tab: Hôpitaux') && pageAnswer.includes('Open dialog: Ajouter un encadrant'));
  check('the system prompt tells the model what "this page" means', /"This page", "here", "this tab"/.test(pageAnswer));
  check('no page sent → "Not provided."', String(r1.body.answer).includes('Where the staff member is right now:\nNot provided.'));
  const badPage = await send('POST', '/ai/ask', acme, { question: 'Where am I?', page: { path: 'no-slash', heading: 'a\nInjected: line' } });
  check('an invalid page is dropped, the question is still answered', badPage.status === 200 && String(badPage.body.answer).includes('Not provided.') && !String(badPage.body.answer).includes('Injected: line'));
  const dollars = await send('POST', '/ai/ask', acme, { question: 'Cost is $& and $1?', page: { path: '/dashboard/payments', heading: 'Pay $` here' } });
  check('"$" in the question or page is kept literally', String(dollars.body.answer).includes('Cost is $& and $1?') && String(dollars.body.answer).includes('Heading: Pay $` here'));

  banner('2. Context filtering (students → only student data in the prompt)');
  const st = (await send('POST', '/ai/ask', acme, { question: 'List students', context: 'students' })).body.answer as string;
  check('students context includes the student data', st.includes('Alan Turing') && st.includes('Students ('));
  check('students context does NOT include the Teachers section', !st.includes('Teachers ('));

  banner('3. Empty data handled gracefully');
  const empty = await send('POST', '/ai/ask', globex, { question: 'Any grades?', context: 'grades' });
  check('empty data → still 200 with an answer', empty.status === 200 && typeof empty.body.answer === 'string');

  banner('4. Tenant isolation (data scoped)');
  const acmeAns = (await send('POST', '/ai/ask', acme, { question: 'students', context: 'students' })).body.answer as string;
  const globexAns = (await send('POST', '/ai/ask', globex, { question: 'students', context: 'students' })).body.answer as string;
  check('acme prompt has acme students, not globex', acmeAns.includes('Alan Turing') && !acmeAns.includes('Gina Globex'));
  check('globex prompt has globex students, not acme', globexAns.includes('Gina Globex') && !globexAns.includes('Alan Turing'));

  banner('5. Auth + feature gating + error handling');
  check('no token → 401', (await send('POST', '/ai/ask', undefined, { question: 'hi' })).status === 401);
  await repo.updateSubscription('acme', 'professional'); // no ai feature
  check('non-enterprise tenant → 403 (feature gated)', (await send('POST', '/ai/ask', acme, { question: 'hi' })).status === 403);
  await repo.updateSubscription('acme', 'enterprise');
  process.env.ANTHROPIC_API_KEY = 'test-invalid';
  check('invalid API key → 500', (await send('POST', '/ai/ask', acme, { question: 'hi' })).status === 500);
  process.env.ANTHROPIC_API_KEY = 'test-mock';

  banner('7. Metered per tenant and user; budget and missing key are handled');
  const usage = await db.controlQuery<{ tenant_id: string; user_id: string | null; feature: string; status: string }>(
    `SELECT tenant_id, user_id, feature, status FROM ai_usage WHERE tenant_id = ANY($1::text[]) AND created_at >= $2 ORDER BY id`,
    [['acme', 'globex'], startedAt],
  );
  check('every answered question wrote a usage row', usage.filter((u) => u.status === 'ok').length >= 5);
  check('rows carry the tenant and the asking user', usage.some((u) => u.tenant_id === 'acme' && u.user_id === 'u-acme' && u.feature === 'assistant') && usage.some((u) => u.tenant_id === 'globex' && u.user_id === 'u-globex'));
  check('the failed call is logged as a failure', usage.some((u) => u.status === 'auth'));
  await db.controlQuery(
    `INSERT INTO ai_tenant_limits (tenant_id, monthly_cap_micro_usd) VALUES ('acme', 0)
     ON CONFLICT (tenant_id) DO UPDATE SET monthly_cap_micro_usd = 0`,
  );
  try {
    const capped = await send('POST', '/ai/ask', acme, { question: 'hi' });
    check('monthly AI budget spent → 429 with a clear message', capped.status === 429 && /monthly AI budget/i.test(String(capped.body.message)));
    check('the budget is per school: globex still answers', (await send('POST', '/ai/ask', globex, { question: 'hi' })).status === 200);
  } finally {
    // acme is the shared demo tenant: never leave it capped at zero.
    await db.controlQuery(`DELETE FROM ai_tenant_limits WHERE tenant_id = 'acme'`);
  }
  process.env.ANTHROPIC_API_KEY = '';
  const unconfigured = await send('POST', '/ai/ask', acme, { question: 'hi' });
  check('no provider key → 200 with a "not configured" answer, not an error', unconfigured.status === 200 && /isn't configured/.test(String(unconfigured.body.answer)));
  check('no provider key → nothing is active', app.get(AiService).activeProvider() === null);
  process.env.ANTHROPIC_API_KEY = 'test-mock';
  // Leave no test spend behind on the shared demo tenants.
  await db.controlQuery(`DELETE FROM ai_usage WHERE tenant_id = ANY($1::text[]) AND provider = 'mock' AND created_at >= $2`, [['acme', 'globex'], startedAt]);

  banner('AI Assistant — E2E');
  const allPass = Object.values(results).every(Boolean);
  for (const [k, v] of Object.entries(results)) console.log(`  ${v ? '✓' : '✗'} ${k}`);
  console.log(`\n${allPass ? '✅ AI ASSISTANT E2E VERIFIED' : '❌ SOME CHECKS FAILED'}\n`);
  await app.close();
  process.exit(allPass ? 0 : 1);
}

main().catch((err) => { console.error(err); process.exit(1); });

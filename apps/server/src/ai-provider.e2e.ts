import 'reflect-metadata';
import { Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { AiError } from '@eduscola/contracts';
import { PlatformModule, loadDotenv, MigrationRunner, Database, AiService, MockAiProvider, ControlPlaneRepo, EventBus } from '@eduscola/core';
import * as jwt from 'jsonwebtoken';
import { v4 as uuid } from 'uuid';
import { GatewayModule } from '../../gateway/src/gateway.module';
import { AuthService } from '../../gateway/src/auth/auth.service';
import { estimateCostMicroUsd } from '../../core/src/ai/pricing';

/* eslint-disable no-console */
/**
 * AI provider layer e2e (core `AiService`). Runs OFFLINE: an API key of
 * `test-mock` selects the mock provider, `test-invalid` simulates a provider
 * failure. Covers provider resolution, the usage log, the monthly caps, the
 * price estimate, the `core.ai*` RPCs and the backoffice assistant that uses them. Uses tenant ids that exist nowhere else and removes its rows.
 */
@Module({ imports: [PlatformModule, GatewayModule] })
class TestBackendModule {}

const T1 = 'ai_e2e_one';
const T2 = 'ai_e2e_two';
const AI_ENV = [
  'AI_PROVIDER', 'AI_MODEL', 'ANTHROPIC_API_KEY', 'MISTRAL_API_KEY', 'MISTRAL_MODEL',
  'AI_MONTHLY_CAP_USD', 'AI_IMPORT_MONTHLY_CAP_USD', 'AI_PRICE_INPUT_PER_MTOK', 'AI_PRICE_OUTPUT_PER_MTOK',
];

const results: Record<string, boolean> = {};
const check = (c: string, ok: boolean) => { results[c] = ok; console.log(`${ok ? '✓ PASS' : '✗ FAIL'}  ${c}`); };
const banner = (t: string) => console.log('\n' + '─'.repeat(72) + `\n▶ ${t}\n` + '─'.repeat(72));

async function codeOf(fn: () => Promise<unknown>): Promise<string> {
  try {
    await fn();
    return 'ok';
  } catch (err) {
    return err instanceof AiError ? err.code : `not-an-AiError:${(err as Error).name}`;
  }
}

async function main(): Promise<void> {
  loadDotenv(process.cwd());
  // The suite owns the AI configuration: blank every variable (an empty value is
  // "defined", so nothing from .env leaks back in) and set them per scenario.
  for (const k of AI_ENV) process.env[k] = '';

  const secret = process.env.AUTH_SECRET;
  if (!secret) throw new Error('AUTH_SECRET must be set');
  process.env.ADMIN_AI_BUDGET = '1000';

  const app = await NestFactory.create(TestBackendModule, { logger: false });
  await app.init(); // RPC responders register on init; the HTTP listener starts later
  const db = app.get(Database);
  const ai = app.get(AiService);
  await app.get(MigrationRunner).runControlPlane();
  const repo = app.get(ControlPlaneRepo);
  const bus = app.get(EventBus);
  const SUPER_EMAIL = 'ai-e2e-super@platform.test';
  const superId = uuid();
  const cleanup = async () => {
    await db.controlQuery(`DELETE FROM ai_usage WHERE tenant_id = ANY($1::text[])`, [[T1, T2]]);
    await db.controlQuery(`DELETE FROM ai_tenant_limits WHERE tenant_id = ANY($1::text[])`, [[T1, T2]]);
    await db.controlQuery(`DELETE FROM ai_usage WHERE user_id IN (SELECT id::text FROM users WHERE email = $1)`, [SUPER_EMAIL]);
    await db.controlQuery(`DELETE FROM users WHERE email = $1`, [SUPER_EMAIL]);
  };
  await cleanup();
  const rows = (tenant: string) =>
    db.controlQuery<{ user_id: string | null; feature: string; provider: string; model: string; input_tokens: number; output_tokens: number; cost_micro_usd: string; status: string }>(
      `SELECT user_id, feature, provider, model, input_tokens, output_tokens, cost_micro_usd::text, status FROM ai_usage WHERE tenant_id = $1 ORDER BY id`,
      [tenant],
    );
  const ask = (tenant: string | null, feature: 'assistant' | 'data-import' = 'assistant') =>
    ai.complete(tenant, { feature, system: 'SYSTEM-RULES', prompt: 'the question', userId: 'user-7' });

  try {
    banner('1. Provider resolution');
    check('no key → no active provider', ai.activeProvider() === null);
    check('no key → AiError not_configured', (await codeOf(() => ask(T1))) === 'not_configured');
    check('not_configured writes no usage row', (await rows(T1)).length === 0);

    process.env.MISTRAL_API_KEY = 'test-mock';
    check('only the Mistral key → a provider is active (fallback keeps working)', ai.activeProvider() !== null);
    process.env.AI_PROVIDER = 'anthropic';
    check('AI_PROVIDER=anthropic without its key → not configured (no silent vendor switch)', ai.activeProvider() === null);
    process.env.AI_PROVIDER = '';

    process.env.MISTRAL_API_KEY = 'sk-not-a-real-key';
    process.env.ANTHROPIC_API_KEY = 'sk-ant-not-a-real-key';
    check('both keys → Anthropic, model claude-haiku-5-5', ai.activeProvider()?.name === 'anthropic' && ai.activeProvider()?.model === 'claude-haiku-5-5');
    process.env.AI_MODEL = 'claude-sonnet-5-5';
    check('AI_MODEL overrides the model', ai.activeProvider()?.model === 'claude-sonnet-5-5');
    process.env.AI_MODEL = '';
    process.env.AI_PROVIDER = 'mistral';
    check('AI_PROVIDER=mistral forces the fallback', ai.activeProvider()?.name === 'mistral' && ai.activeProvider()?.model === 'mistral-small-latest');
    process.env.AI_PROVIDER = '';
    process.env.MISTRAL_API_KEY = '';

    banner('2. A call is answered and logged (metadata only)');
    process.env.ANTHROPIC_API_KEY = 'test-mock';
    const r = await ask(T1);
    check('mock answer echoes system + prompt', r.text.includes('SYSTEM-RULES') && r.text.includes('the question'));
    check('result names provider and usage', r.provider === 'mock' && r.usage.inputTokens > 0 && r.usage.outputTokens > 0);
    const one = await rows(T1);
    check('one usage row for the tenant', one.length === 1);
    check('row carries feature, user, provider, tokens, status', one[0]?.feature === 'assistant' && one[0]?.user_id === 'user-7' && one[0]?.provider === 'mock' && one[0]?.input_tokens === r.usage.inputTokens && one[0]?.output_tokens === r.usage.outputTokens && one[0]?.status === 'ok');
    check('row carries an estimated cost > 0', Number(one[0]?.cost_micro_usd) > 0);
    const columns = await db.controlQuery<{ column_name: string }>(
      `SELECT column_name FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = 'ai_usage'`,
    );
    check('usage table has no column for prompt or answer text', !columns.some((c) => /prompt|answer|content|text|message/i.test(c.column_name)));
    check('another tenant has no rows (per-tenant log)', (await rows(T2)).length === 0);

    banner('3. Structured output goes through the tool, never free text');
    check('extract with no tool answer → no_tool_call', (await codeOf(() => ai.extract(T1, { feature: 'data-import', system: 's', prompt: 'p', tool: { name: 'submit', description: 'd', inputSchema: { type: 'object' } } }))) === 'no_tool_call');
    MockAiProvider.setExtractHandler((_req, tool) => ({ tool: tool.name, rows: 2 }));
    const ex = await ai.extract(T1, { feature: 'data-import', system: 's', prompt: 'p', tool: { name: 'submit', description: 'd', inputSchema: { type: 'object' } } });
    check('extract returns the tool input as an object', ex.input.tool === 'submit' && ex.input.rows === 2);
    const strictTool = {
      name: 'submit',
      description: 'd',
      inputSchema: {
        type: 'object',
        additionalProperties: false,
        required: ['rows', 'kind'],
        properties: {
          kind: { type: 'string', enum: ['students', 'teachers'] },
          rows: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['name', 'email'], properties: { name: { type: 'string' }, email: { type: ['string', 'null'] } } } },
        },
      },
    };
    const extractWith = (answer: Record<string, unknown>) => {
      MockAiProvider.setExtractHandler(() => answer);
      return codeOf(() => ai.extract(T1, { feature: 'data-import', system: 's', prompt: 'p', tool: strictTool }));
    };
    check('an answer matching the schema is accepted (null allowed where the schema says so)', (await extractWith({ kind: 'students', rows: [{ name: 'A', email: null }] })) === 'ok');
    check('missing required field → invalid_output', (await extractWith({ kind: 'students' })) === 'invalid_output');
    check('wrong type in a nested row → invalid_output', (await extractWith({ kind: 'students', rows: [{ name: 7, email: null }] })) === 'invalid_output');
    check('value outside the enum → invalid_output', (await extractWith({ kind: 'spaceships', rows: [] })) === 'invalid_output');
    check('invented extra property → invalid_output', (await extractWith({ kind: 'students', rows: [{ name: 'A', email: null, phone: '1' }] })) === 'invalid_output');
    const rejected = (await rows(T1)).filter((r) => r.status === 'invalid_output');
    check('a rejected answer is logged WITH the tokens it cost', rejected.length === 4 && rejected.every((r) => r.input_tokens > 0 && Number(r.cost_micro_usd) > 0));
    MockAiProvider.setExtractHandler(null);

    banner('4. A provider failure is typed and logged');
    process.env.ANTHROPIC_API_KEY = 'test-invalid';
    check('failing provider → AiError auth', (await codeOf(() => ask(T2))) === 'auth');
    const failed = await rows(T2);
    check('failure is logged with its status and zero tokens', failed.length === 1 && failed[0]?.status === 'auth' && failed[0]?.input_tokens === 0 && Number(failed[0]?.cost_micro_usd) === 0);
    process.env.ANTHROPIC_API_KEY = 'test-mock';

    banner('5. Monthly cap per tenant');
    const spent = await ai.monthSpendMicroUsd(T1);
    check('month spend sums the tenant rows', spent > 0);
    await db.controlQuery(`INSERT INTO ai_tenant_limits (tenant_id, monthly_cap_micro_usd) VALUES ($1, $2)`, [T1, spent]);
    const rowsAtCap = (await rows(T1)).length;
    check('at the cap → cap_exceeded', (await codeOf(() => ask(T1))) === 'cap_exceeded');
    check('a refused call is not billed (no new row)', (await rows(T1)).length === rowsAtCap);
    check('the cap is per tenant: another school still answers', (await codeOf(() => ask(T2))) === 'ok');
    await db.controlQuery(`UPDATE ai_tenant_limits SET monthly_cap_micro_usd = NULL, import_monthly_cap_micro_usd = 1 WHERE tenant_id = $1`, [T1]);
    check('import cap blocks data-import…', (await codeOf(() => ask(T1, 'data-import'))) === 'cap_exceeded');
    check('…but not the assistant', (await codeOf(() => ask(T1))) === 'ok');
    await db.controlQuery(`DELETE FROM ai_tenant_limits WHERE tenant_id = $1`, [T1]);
    process.env.AI_MONTHLY_CAP_USD = '0';
    check('AI_MONTHLY_CAP_USD=0 blocks every call (default cap from env)', (await codeOf(() => ask(T1))) === 'cap_exceeded');
    process.env.AI_MONTHLY_CAP_USD = 'off';
    check("AI_MONTHLY_CAP_USD=off removes the cap", (await codeOf(() => ask(T1))) === 'ok');
    process.env.AI_MONTHLY_CAP_USD = 'nonsense';
    check('an unparseable cap falls back to the default, not to "no cap"', (await ai.capsFor(T1)).monthly === 5_000_000);
    process.env.AI_MONTHLY_CAP_USD = '';
    check('platform calls (no tenant) are not capped', (await codeOf(() => ask(null))) === 'ok');

    banner('6. Price estimate (Claude Haiku 5.5 list prices)');
    const u = (inputTokens: number, outputTokens: number, cacheReadTokens = 0, cacheWriteTokens = 0) => ({ inputTokens, outputTokens, cacheReadTokens, cacheWriteTokens });
    check('1M input tokens ≈ $0.10 (in ≤100K-token requests: 50K in = $0.005)', estimateCostMicroUsd('anthropic', 'claude-haiku-5-5', u(50_000, 0)) === 5_000);
    check('100K output tokens = $0.05', estimateCostMicroUsd('anthropic', 'claude-haiku-5-5', u(0, 100_000)) === 50_000);
    check('cache read is a tenth of input', estimateCostMicroUsd('anthropic', 'claude-haiku-5-5', u(0, 0, 50_000)) === 500);
    check('a prompt over 100K tokens is billed 5x', estimateCostMicroUsd('anthropic', 'claude-haiku-5-5', u(200_000, 0)) === 100_000);
    check('Mistral Small: 1M in + 1M out = $0.15 + $0.60', estimateCostMicroUsd('mistral', 'mistral-small-latest', u(1_000_000, 1_000_000)) === 750_000);
    check('Ministral 8B (and the retired nemo id it now serves): $0.15 + $0.15', estimateCostMicroUsd('mistral', 'ministral-8b-2512', u(1_000_000, 1_000_000)) === 300_000 && estimateCostMicroUsd('mistral', 'open-mistral-nemo', u(1_000_000, 1_000_000)) === 300_000);
    check('an unlisted Mistral model is priced as Large, never free', estimateCostMicroUsd('mistral', 'mistral-future', u(1_000_000, 1_000_000)) === 2_000_000);
    check('an unknown model is never free', estimateCostMicroUsd('anthropic', 'some-future-model', u(1_000, 1_000)) > 0);

    banner('7. core.ai* RPCs (the door the gateway uses)');
    const rpc = (tenantId: string, operation: string, payload: Record<string, unknown>) =>
      bus.request({ targetPlugin: 'core', operation, version: 1, tenantId, source: 'gateway', payload });
    const before = (await rows(T2)).length;
    const viaRpc = await rpc(T2, 'aiComplete', { feature: 'assistant', system: 'S', prompt: 'P', userId: 'rpc-user', tenantId: T1 });
    check('aiComplete → status ok with the answer', viaRpc.ok && viaRpc.payload?.status === 'ok' && String(viaRpc.payload?.text).includes('P'));
    const afterRows = await rows(T2);
    check('the call is billed to the ENVELOPE tenant, not a tenantId in the payload', afterRows.length === before + 1 && afterRows[afterRows.length - 1]?.user_id === 'rpc-user');
    check('unknown feature is rejected', !(await rpc(T2, 'aiComplete', { feature: 'whatever', system: 'S', prompt: 'P' })).ok);
    const status = await rpc('platform', 'aiStatus', {});
    check('aiStatus reports the active provider without calling it', status.ok && status.payload?.configured === true && status.payload?.provider === 'mock');

    banner('8. Backoffice assistant (POST /admin/assistant) through core');
    await repo.insertUser(superId, SUPER_EMAIL, await app.get(AuthService).hashPassword('SuperOwnerPassword-1'), 'acme');
    await repo.setSuperAdmin(superId, true);
    await db.controlQuery(`UPDATE users SET email_verified = true WHERE id = $1`, [superId]);
    const sign = (claims: Record<string, unknown>) => jwt.sign(claims, secret, { algorithm: 'HS256', expiresIn: 3600 });
    const superToken = sign({ userId: superId, email: SUPER_EMAIL, tenantId: 'acme', role: 'Admin', isSuperAdmin: true });
    const PORT = Number(process.env.E2E_AI_PROVIDER_PORT ?? 4191);
    await app.listen(PORT);
    const post = async (tok: string, body: unknown) => {
      const r = await fetch(`http://localhost:${PORT}/admin/assistant`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tok}` }, body: JSON.stringify(body) });
      return { status: r.status, body: (await r.json().catch(() => ({}))) as { answer?: string; configured?: boolean } };
    };
    check('a school admin (not super admin) is refused', (await post(sign({ userId: 'x', email: 'a@acme.test', tenantId: 'acme', role: 'Admin' }), { question: 'hi' })).status === 403);
    const answered = await post(superToken, { question: 'How many schools are there?' });
    check('super admin gets an answer built from platform data + the question', answered.status === 200 && answered.body.configured === true && String(answered.body.answer).includes('PLATFORM DATA') && String(answered.body.answer).includes('How many schools are there?'));
    const platformRows = await db.controlQuery<{ tenant_id: string | null; feature: string }>(`SELECT tenant_id, feature FROM ai_usage WHERE user_id = $1`, [superId]);
    check('logged as admin-assistant with NO tenant, under the super admin', platformRows.length === 1 && platformRows[0]?.tenant_id === null && platformRows[0]?.feature === 'admin-assistant');
    process.env.ANTHROPIC_API_KEY = 'test-invalid';
    check('provider failure → 502, not a crash', (await post(superToken, { question: 'hi' })).status === 502);
    process.env.ANTHROPIC_API_KEY = '';
    const off = await post(superToken, { question: 'hi' });
    check('no provider key → friendly "not configured" answer', off.status === 200 && off.body.configured === false && /isn't configured/.test(String(off.body.answer)));
    process.env.ANTHROPIC_API_KEY = 'test-mock';
    check('the removed /i18n/translate endpoint is gone', (await fetch(`http://localhost:${PORT}/i18n/translate`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${superToken}` }, body: '{"texts":["Save"],"target":"fr"}' })).status === 404);
  } finally {
    MockAiProvider.setExtractHandler(null);
    await db.controlQuery(`DELETE FROM ai_usage WHERE tenant_id IS NULL AND user_id = 'user-7' AND provider = 'mock'`);
    await cleanup();
  }

  banner('AI provider layer — E2E');
  const allPass = Object.values(results).every(Boolean);
  for (const [k, v] of Object.entries(results)) console.log(`  ${v ? '✓' : '✗'} ${k}`);
  console.log(`\n${allPass ? '✅ AI PROVIDER E2E VERIFIED' : '❌ SOME CHECKS FAILED'}\n`);
  await app.close();
  process.exit(allPass ? 0 : 1);
}

main().catch((err) => { console.error(err); process.exit(1); });

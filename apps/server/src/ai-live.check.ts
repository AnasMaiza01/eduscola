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
import { v4 as uuid } from 'uuid';
import { GatewayModule } from '../../gateway/src/gateway.module';
import { AuthService } from '../../gateway/src/auth/auth.service';

/* eslint-disable no-console */
/**
 * LIVE check — run by hand (`npm run ai:live`), never in CI: it calls the real
 * provider configured in .env (AI_PROVIDER + its key) and costs a fraction of a
 * cent. It asks the school assistant and the backoffice assistant one real
 * question each, makes one structured (`extract`) call, and prints the ai_usage
 * rows those calls wrote. It reads the dev database's `acme` school as it is and
 * changes no school data; the usage rows stay (they are real spend). The API key
 * is never printed.
 *
 * Calls are spaced by AI_LIVE_PAUSE_MS (default 31 s): a low-tier Mistral key
 * allows 2 requests per minute, and a 429 there clears only when the minute does.
 */
@Module({ imports: [PlatformModule, GatewayModule] })
class LiveModule {}

const results: Record<string, boolean> = {};
const check = (c: string, ok: boolean) => { results[c] = ok; console.log(`${ok ? '✓ PASS' : '✗ FAIL'}  ${c}`); };
const banner = (t: string) => console.log('\n' + '─'.repeat(72) + `\n▶ ${t}\n` + '─'.repeat(72));

async function main(): Promise<void> {
  loadDotenv(process.cwd());
  const secret = process.env.AUTH_SECRET;
  if (!secret) throw new Error('AUTH_SECRET must be set');
  process.env.ADMIN_AI_BUDGET = '1000';
  process.env.AI_RATE_LIMIT = '';

  const app = await NestFactory.create(LiveModule, { logger: false });
  const repo = app.get(ControlPlaneRepo);
  const runtime = app.get(PluginRuntime);
  const db = app.get(Database);
  const ai = app.get(AiService);
  await app.get(MigrationRunner).runControlPlane();

  const active = ai.activeProvider();
  if (!active || active.name === 'mock') {
    console.log(`No real provider is configured (AI_PROVIDER=${process.env.AI_PROVIDER || '<unset>'}): set the provider's key in .env first.`);
    await app.close();
    process.exit(2);
  }
  console.log(`Provider: ${active.name}   model: ${active.model}`);

  if (!(await repo.getTenant('acme'))) await app.get(ProvisioningService).provisionTenant('acme', 'Acme');
  const plugins = [teachersPlugin, coursesPlugin, classesPlugin, studentsPlugin, aiPlugin];
  for (const p of plugins) await runtime.register(p);
  for (const p of plugins) { await repo.grantEntitlement('acme', p.manifest.entitlement); await runtime.enableForTenant('acme', p.manifest.id); }
  const tier = (await repo.getTenant('acme'))?.subscription_tier ?? 'enterprise';
  await repo.updateSubscription('acme', 'enterprise'); // the assistant is @Feature('ai')

  const SUPER_EMAIL = 'ai-live-super@platform.test';
  const superId = uuid();
  const adminId = `ai-live-${Date.now()}`;
  const startedAt = new Date();
  try {
    await db.controlQuery(`DELETE FROM users WHERE email = $1`, [SUPER_EMAIL]);
    await repo.insertUser(superId, SUPER_EMAIL, await app.get(AuthService).hashPassword(uuid() + 'Aa1!'), 'acme');
    await repo.setSuperAdmin(superId, true);
    await db.controlQuery(`UPDATE users SET email_verified = true WHERE id = $1`, [superId]);
    const sign = (claims: Record<string, unknown>) => jwt.sign(claims, secret, { algorithm: 'HS256', expiresIn: 600 });
    const PORT = Number(process.env.AI_LIVE_PORT ?? 4192);
    await app.listen(PORT);
    const post = async (path: string, tok: string, body: unknown) => {
      const r = await fetch(`http://localhost:${PORT}${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tok}` }, body: JSON.stringify(body) });
      return { status: r.status, body: (await r.json().catch(() => ({}))) as { answer?: string; configured?: boolean } };
    };
    const pauseMs = Number(process.env.AI_LIVE_PAUSE_MS ?? 31_000);
    const pause = async () => {
      console.log(`  (waiting ${Math.round(pauseMs / 1000)} s for the provider's rate limit)`);
      await new Promise((resolve) => setTimeout(resolve, pauseMs));
    };
    const show = (answer: unknown) => console.log(`  answer: ${String(answer ?? '').replace(/\s+/g, ' ').slice(0, 300)}`);

    banner('1. School assistant — POST /ai/ask (real call)');
    const school = await post('/ai/ask', sign({ userId: adminId, email: 'ai-live@acme.test', tenantId: 'acme', role: 'Admin' }), { question: 'How many students and how many teachers do we have? Answer in one sentence.', context: 'general' });
    show(school.body.answer);
    check('200 with a real answer (not the "not configured" message)', school.status === 200 && String(school.body.answer).length > 0 && !/isn't configured/.test(String(school.body.answer)));

    await pause();
    banner('2. Backoffice assistant — POST /admin/assistant (real call)');
    const back = await post('/admin/assistant', sign({ userId: superId, email: SUPER_EMAIL, tenantId: 'acme', role: 'Admin', isSuperAdmin: true }), { question: 'How many schools are on the platform? Answer in one sentence.' });
    show(back.body.answer);
    check('200, configured, with a real answer', back.status === 200 && back.body.configured === true && String(back.body.answer).length > 0);

    await pause();
    banner('3. Structured output — AiService.extract (real call, fake data)');
    const tool = {
      name: 'submit_rows',
      description: 'Submit the people found in the text.',
      inputSchema: {
        type: 'object',
        additionalProperties: false,
        required: ['rows'],
        properties: {
          rows: {
            type: 'array',
            items: {
              type: 'object',
              additionalProperties: false,
              required: ['name', 'email', 'birthYear'],
              properties: { name: { type: 'string' }, email: { type: ['string', 'null'] }, birthYear: { type: ['integer', 'null'] } },
            },
          },
        },
      },
    };
    const ex = await ai.extract('acme', {
      feature: 'data-import',
      userId: adminId,
      system: 'You copy people from a text into rows. Use only what the text states. When a value is absent, use null: never invent one.',
      prompt: 'Text:\nNom;Courriel;Naissance\nLina Fictive;lina.fictive@example.test;2004\nOmar Exemple;;2003\nSara Test;sara.test@example.test;',
      tool,
    });
    const rows = (ex.input.rows ?? []) as Array<{ name: string; email: string | null; birthYear: number | null }>;
    console.log(`  rows: ${JSON.stringify(rows)}`);
    check('three rows, matching the schema (validated by the service)', rows.length === 3);
    check('values copied exactly', rows[0]?.name === 'Lina Fictive' && rows[0]?.email === 'lina.fictive@example.test' && rows[0]?.birthYear === 2004);
    check('absent values are null, not invented', rows[1]?.email === null && rows[2]?.birthYear === null);

    banner('4. ai_usage rows written by these calls');
    const usage = await db.controlQuery<{ tenant_id: string | null; feature: string; provider: string; model: string; input_tokens: number; output_tokens: number; cost_micro_usd: string; status: string; latency_ms: number }>(
      `SELECT tenant_id, feature, provider, model, input_tokens, output_tokens, cost_micro_usd::text, status, latency_ms
         FROM ai_usage WHERE user_id = ANY($1::text[]) AND created_at >= $2 ORDER BY id`,
      [[adminId, superId], startedAt],
    );
    for (const u of usage) {
      console.log(`  ${u.feature.padEnd(16)} tenant=${String(u.tenant_id).padEnd(5)} ${u.provider}/${u.model}  in=${u.input_tokens} out=${u.output_tokens}  cost=$${(Number(u.cost_micro_usd) / 1e6).toFixed(6)}  ${u.status}  ${u.latency_ms}ms`);
    }
    const ok = (feature: string) => usage.find((u) => u.feature === feature && u.status === 'ok');
    check('one ok row per call, all with the real provider', usage.filter((u) => u.status === 'ok').length === 3 && usage.every((u) => u.provider === active.name));
    check('tokens and an estimated cost on every row', usage.every((u) => u.status !== 'ok' || (u.input_tokens > 0 && u.output_tokens > 0 && Number(u.cost_micro_usd) > 0)));
    check('school assistant billed to acme; backoffice assistant to no school', ok('assistant')?.tenant_id === 'acme' && ok('admin-assistant')?.tenant_id === null && ok('data-import')?.tenant_id === 'acme');
  } finally {
    await repo.updateSubscription('acme', tier as 'starter');
    await db.controlQuery(`DELETE FROM users WHERE email = $1`, [SUPER_EMAIL]);
  }

  const allPass = Object.values(results).every(Boolean);
  console.log(`\n${allPass ? '✅ AI LIVE CHECK PASSED' : '❌ SOME CHECKS FAILED'}\n`);
  await app.close();
  process.exit(allPass ? 0 : 1);
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});

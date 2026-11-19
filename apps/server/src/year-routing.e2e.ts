import 'reflect-metadata';
import { Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { v4 as uuid } from 'uuid';
import {
  PlatformModule,
  loadDotenv,
  ProvisioningService,
  MigrationService,
  Database,
  TenantDbService,
  RequestContextService,
  EventBus,
} from '@eduscola/core';
import { ContextMiddleware } from '../../gateway/src/context/context.middleware';

/* eslint-disable no-console */
/**
 * Schema-per-academic-year ROUTING (phase 1 - docs/architecture/year-schemas.md).
 *
 * Builds a throwaway tenant by hand: shared tables in `t_yrlab`, per-year tables
 * in `t_yrlab_y1` / `t_yrlab_y2`, registered in control_plane.tenant_year_schemas.
 * Proves, against real Postgres, that:
 *   - a tenant with no registered year schemas ignores the year (zero behaviour change),
 *   - a split tenant resolves search_path to "<year>", "<base>",
 *   - year A's rows are invisible from year B, shared rows visible from both,
 *   - no year = the tenant's active year, an unknown year is refused (never a silent fallback),
 *   - ctx.db.forYear() reaches another year explicitly,
 *   - transactions are year-routed too,
 *   - the bus carries the year (and does NOT leak it to another tenant),
 *   - the gateway refuses a malformed X-Academic-Year header.
 */
process.env.YEAR_SCHEMAS = 'true';

@Module({ imports: [PlatformModule] })
class TestBackendModule {}

const results: Record<string, boolean> = {};
function check(criterion: string, ok: boolean) {
  results[criterion] = ok;
  console.log(`${ok ? '✓ PASS' : '✗ FAIL'}  ${criterion}`);
}
function banner(t: string) {
  console.log('\n' + '─'.repeat(72) + `\n▶ ${t}\n` + '─'.repeat(72));
}

const TENANT = 'yrlab';
const BASE = `t_${TENANT}`;
const Y1 = `t_${TENANT}_y1`;
const Y2 = `t_${TENANT}_y2`;

async function rejects(p: Promise<unknown>): Promise<string | null> {
  try {
    await p;
    return null;
  } catch (e) {
    return (e as Error).message;
  }
}

async function main(): Promise<void> {
  loadDotenv(process.cwd());
  const app = await NestFactory.create(TestBackendModule, { logger: false });
  await app.init();
  const db = app.get(Database);
  const tenantDb = app.get(TenantDbService);
  const ctx = app.get(RequestContextService);
  const prov = app.get(ProvisioningService);
  const bus = app.get(EventBus);
  // control_plane.tenant_year_schemas (0050) - dev.ts applies it on boot, a bare Nest app does not.
  await app.get(MigrationService).upControlPlane();

  const cleanup = async () => {
    await prov.deprovisionTenant(TENANT).catch(() => undefined);
    await db.withClient(async (c) => {
      await c.query(`DROP SCHEMA IF EXISTS "${Y1}" CASCADE`);
      await c.query(`DROP SCHEMA IF EXISTS "${Y2}" CASCADE`);
    });
    db.yearSchemas.invalidate(TENANT);
  };

  try {
    await cleanup();
    await prov.provisionTenant(TENANT, 'Year Lab');

    banner('Fixture: shared tables in the base schema, per-year tables in two year schemas');
    await db.withClient(async (c) => {
      await c.query(`CREATE SCHEMA "${Y1}"`);
      await c.query(`CREATE SCHEMA "${Y2}"`);
      await c.query(`SET search_path TO "${BASE}"`);
      await c.query(`CREATE TABLE scheduling__academic_year (id BIGSERIAL PRIMARY KEY, name TEXT, is_active BOOLEAN NOT NULL DEFAULT false, deleted_at TIMESTAMPTZ)`);
      await c.query(`INSERT INTO scheduling__academic_year (id, name, is_active) VALUES (1, '2024/25', false), (2, '2025/26', true)`);
      await c.query(`CREATE TABLE programs__program (id BIGSERIAL PRIMARY KEY, name TEXT)`);
      await c.query(`INSERT INTO programs__program (name) VALUES ('shared-programme')`);
      // The pre-split layout: the per-year table still lives in the base schema.
      await c.query(`CREATE TABLE students__student (id BIGSERIAL PRIMARY KEY, name TEXT)`);
      await c.query(`INSERT INTO students__student (name) VALUES ('legacy-base-row')`);
      for (const [schema, who] of [[Y1, 'ali-2024'], [Y2, 'sara-2025']]) {
        await c.query(`SET search_path TO "${schema}"`);
        await c.query(`CREATE TABLE students__student (id BIGSERIAL PRIMARY KEY, name TEXT)`);
        await c.query(`INSERT INTO students__student (name) VALUES ($1)`, [who]);
      }
    });
    const names = async (year?: string) =>
      (await db.tenantQueryForTenant<{ name: string }>(TENANT, 'SELECT name FROM students__student ORDER BY name', [], year)).map((r) => r.name);

    banner('Tenant NOT split: the year is ignored');
    check('no tenant_year_schemas rows -> base schema, any year', (await names('1')).join() === 'legacy-base-row' && (await names()).join() === 'legacy-base-row');

    banner('Tenant split: search_path = "<year>", "<base>"');
    await db.controlQuery(
      `INSERT INTO tenant_year_schemas (tenant_id, academic_year_id, schema_name) VALUES ($1,'1',$2), ($1,'2',$3)`,
      [TENANT, Y1, Y2],
    );
    db.yearSchemas.invalidate(TENANT);
    check('year 1 sees only year 1 rows', (await names('1')).join() === 'ali-2024');
    check('year 2 sees only year 2 rows', (await names('2')).join() === 'sara-2025');
    check('legacy base copy is shadowed, never read, once split', !(await names('1')).includes('legacy-base-row'));
    check('no year = the active year (2)', (await names()).join() === 'sara-2025');
    const shared = async (y: string) =>
      (await db.tenantQueryForTenant<{ name: string }>(TENANT, 'SELECT name FROM programs__program', [], y)).map((r) => r.name).join();
    check('shared tables resolve from the base schema in every year', (await shared('1')) === 'shared-programme' && (await shared('2')) === 'shared-programme');
    const unknown = await rejects(names('9'));
    check('year "*" reads the base schema alone', (await names('*')).join() === 'legacy-base-row');
    check('a year with no schema is refused, not silently routed to base', !!unknown && /does not exist|no schema/.test(unknown));

    // A burst wider than the pool, on a cold routing cache: each query resolves its year while it
    // already holds a client, so the lookup must not need a client from that same pool (prod outage 2026-11-19).
    db.yearSchemas.invalidate(TENANT);
    const burst = await Promise.race([
      Promise.all(Array.from({ length: 40 }, () => names())).then((r) => r.every((n) => n.join() === 'sara-2025')),
      new Promise<boolean>((resolve) => setTimeout(() => resolve(false), 15_000).unref()),
    ]);
    check('40 concurrent tenant queries on a cold year cache do not starve the pool', burst);

    banner('Ambient context + forYear');
    const viaCtx = (year: string | undefined) =>
      ctx.run({ tenantId: TENANT, correlationId: uuid(), academicYearId: year }, async () =>
        (await tenantDb.query<{ name: string }>('SELECT name FROM students__student')).map((r) => r.name).join(),
      );
    check('ambient ctx.academicYearId picks the schema', (await viaCtx('1')) === 'ali-2024' && (await viaCtx('2')) === 'sara-2025');
    check('ambient ctx without a year -> active year', (await viaCtx(undefined)) === 'sara-2025');
    const crossYear = await ctx.run({ tenantId: TENANT, correlationId: uuid(), academicYearId: '2' }, async () =>
      (await tenantDb.forYear('1').query<{ name: string }>('SELECT name FROM students__student')).map((r) => r.name).join(),
    );
    check('forYear() reads another year explicitly', crossYear === 'ali-2024');
    const bound = await ctx.run({ tenantId: TENANT, correlationId: uuid() }, () => tenantDb.forTenant(TENANT, '1'));
    const boundName = await ctx.run({ tenantId: TENANT, correlationId: uuid() }, async () =>
      (await bound.query<{ name: string }>('SELECT name FROM students__student'))[0]?.name,
    );
    check('forTenant(tenant, year) is bound to that year', boundName === 'ali-2024');
    const rebound = await rejects(ctx.run({ tenantId: 'other_tenant', correlationId: uuid() }, () =>
      Promise.resolve().then(() => bound.query('SELECT 1')),
    ));
    check('a tenant handle cannot be reused under another context', !!rebound && /does not match the authenticated tenant context/.test(rebound));
    const wrongTenant = await rejects(ctx.run({ tenantId: TENANT, correlationId: uuid() }, () =>
      Promise.resolve().then(() => tenantDb.forTenant('other_tenant', '1')),
    ));
    check('forTenant rejects an ID outside authenticated context', !!wrongTenant && /authenticated tenant context/.test(wrongTenant));
    const invalidTenant = await rejects(ctx.run({ tenantId: 'bad-tenant', correlationId: uuid() }, () =>
      db.tenantQueryFromContext('SELECT 1'),
    ));
    check('invalid tenant IDs are rejected before database access', !!invalidTenant && /Invalid tenantId/.test(invalidTenant));
    const invalidSql = await rejects(ctx.run({ tenantId: TENANT, correlationId: uuid() }, () =>
      tenantDb.query('SET search_path TO t_other_tenant'),
    ));
    check('tenant SQL cannot override the centrally routed search_path', !!invalidSql && /may not reference or alter search_path/.test(invalidSql));
    const qualifiedSql = await rejects(ctx.run({ tenantId: TENANT, correlationId: uuid() }, () =>
      tenantDb.query('SELECT * FROM t_other_tenant.students__student'),
    ));
    check('tenant SQL cannot bypass routing with a qualified schema', !!qualifiedSql && /may not qualify tables/.test(qualifiedSql));
    const crossTenantPath = await rejects(ctx.run({ tenantId: TENANT, correlationId: uuid() }, () =>
      db.withClient((client) => db.setTenantSearchPathForTenant(client, 'other_tenant', '1')),
    ));
    check('search_path setter refuses a cross-tenant schema', !!crossTenantPath && /authenticated tenant context/.test(crossTenantPath));

    banner('Transactions');
    await db.withTenantTxForTenant(TENANT, (tx) => tx.query(`INSERT INTO students__student (name) VALUES ('tx-year1')`), '1');
    check('withTenantTx(year 1) writes into year 1 only', (await names('1')).includes('tx-year1') && !(await names('2')).includes('tx-year1'));
    const ctrl = await db.withTenantTxForTenant(TENANT, (tx) => tx.query<{ n: number }>(`SELECT count(*)::int AS n FROM tenants WHERE id = $1`, [TENANT]), '1');
    check('control_plane is still reachable inside a year transaction (outbox)', ctrl[0].n === 1);

    banner('Bus carries the year');
    await bus.respond('yrlab-echo', 'echo', 1, async (req) => ({
      id: uuid(), correlationId: req.correlationId, ok: true, payload: { year: req.academicYearId ?? null },
    }));
    const echo = (tenantId: string, year?: string) =>
      bus.request({ targetPlugin: 'yrlab-echo', operation: 'echo', version: 1, tenantId, source: 'test', payload: {}, academicYearId: year })
        .then((r) => (r.payload as { year: string | null }).year);
    check('explicit year travels in the request envelope', (await echo(TENANT, '1')) === '1');
    const inherited = await ctx.run({ tenantId: TENANT, correlationId: uuid(), academicYearId: '2' }, () => echo(TENANT));
    check('ambient year is inherited by a same-tenant request', inherited === '2');
    const leaked = await ctx.run({ tenantId: TENANT, correlationId: uuid(), academicYearId: '2' }, () => echo('other_tenant'));
    check('ambient year is NOT leaked to another tenant', leaked === null);
    const named = await ctx.run({ tenantId: TENANT, correlationId: uuid(), academicYearId: '2' }, () =>
      bus.request({ targetPlugin: 'yrlab-echo', operation: 'echo', version: 1, tenantId: TENANT, source: 'test', payload: { academicYearId: '1' } })
        .then((r) => (r.payload as { year: string | null }).year));
    check('a payload that names its year beats the year being browsed', named === '1');
    const nullYear = await ctx.run({ tenantId: TENANT, correlationId: uuid(), academicYearId: '2' }, () =>
      bus.request({ targetPlugin: 'yrlab-echo', operation: 'echo', version: 1, tenantId: TENANT, source: 'test', payload: { academicYearId: null } })
        .then((r) => (r.payload as { year: string | null }).year));
    check('an explicit null (permanent rows) falls back to the browsed year', nullYear === '2');
    const env = bus.buildEnvelope({ type: 'a.b.c', version: 1, tenantId: TENANT, source: 'test', payload: {}, academicYearId: '1' }).envelope;
    check('event envelope keeps academicYearId through validation', env.academicYearId === '1');

    banner('Gateway: X-Academic-Year');
    const claims = { userId: 'u', email: 'a@b.c', tenantId: TENANT, role: 'Admin', jti: 'j', iat: 1 };
    const mw = new ContextMiddleware({ verifyToken: () => claims } as never, ctx, { isRevoked: () => false, isStale: () => false } as never);
    const run = (yearHeader: string | undefined) => {
      let status = 0;
      let seen: string | undefined = 'untouched';
      const res = { status: (s: number) => { status = s; return { json: () => undefined }; } };
      const req = { headers: { authorization: 'Bearer x', ...(yearHeader !== undefined ? { 'x-academic-year': yearHeader } : {}) }, cookies: {} };
      mw.use(req, res, () => { seen = ctx.getOrNull()?.academicYearId; });
      return { status, seen };
    };
    check('valid header lands in the request context', run('7').seen === '7');
    check('no header -> no year in context (core falls back to the active year)', run(undefined).seen === undefined);
    const bad = run('2; DROP SCHEMA');
    check('malformed header is refused with 400, request not run', bad.status === 400 && bad.seen === 'untouched');
  } finally {
    await cleanup();
    await app.close();
  }

  const failed = Object.entries(results).filter(([, ok]) => !ok);
  console.log(`\n${Object.keys(results).length - failed.length}/${Object.keys(results).length} checks passed`);
  process.exit(failed.length ? 1 : 0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

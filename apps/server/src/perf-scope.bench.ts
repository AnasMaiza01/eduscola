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
import teachersPlugin from '@eduscola/plugin-teachers';
import studentsPlugin from '@eduscola/plugin-students';
import coursesPlugin from '@eduscola/plugin-courses';
import classesPlugin from '@eduscola/plugin-classes';
import * as jwt from 'jsonwebtoken';
import { GatewayModule } from '../../gateway/src/gateway.module';

/* eslint-disable no-console */
/**
 * Scoped-request latency benchmark (performance pass, 2026-11-20).
 *
 * Runs core + gateway in-process against the DEV database, on a SYNTHETIC
 * tenant `perfbench` (never real school data): 2 000 students, 200 teachers,
 * 40 classes of 50. It times the requests a Student and a Teacher make all day
 * — each one goes through ScopeService.resolve() — and prints p50/p95/p99 plus
 * throughput at concurrency 10. Seeding is idempotent; the tenant is left in
 * place for the next run (drop it with `--drop`).
 *
 *   npm run bench:scope            # measure
 *   npm run bench:scope -- --drop  # remove the synthetic tenant
 */
@Module({ imports: [PlatformModule, GatewayModule] })
class BenchModule {}

const TENANT = 'perfbench';
const N_STUDENTS = 2000;
const N_TEACHERS = 200;
const N_CLASSES = 40;
const SEQ = Number(process.env.BENCH_SEQ ?? 200);
const CONC = Number(process.env.BENCH_CONC ?? 10);

function pct(sorted: number[], p: number): number {
  if (!sorted.length) return NaN;
  const i = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1);
  return sorted[Math.max(0, i)];
}

async function main(): Promise<void> {
  loadDotenv(process.cwd());
  process.env.RATE_LIMIT_AUTH = '1000000';
  process.env.RATE_LIMIT_AUTH_IP = '1000000';
  const secret = process.env.AUTH_SECRET;
  if (!secret) throw new Error('AUTH_SECRET must be set');

  const app = await NestFactory.create(BenchModule, { logger: false });
  const repo = app.get(ControlPlaneRepo);
  const db = app.get(Database);
  await app.get(MigrationRunner).runControlPlane();

  if (process.argv.includes('--drop')) {
    await db.controlQuery('DELETE FROM tenants WHERE id = $1', [TENANT]).catch(() => undefined);
    await db.controlQuery(`DROP SCHEMA IF EXISTS t_${TENANT} CASCADE`);
    console.log('dropped synthetic tenant', TENANT);
    await app.close();
    return;
  }

  if (!(await repo.getTenant(TENANT))) await app.get(ProvisioningService).provisionTenant(TENANT, 'Perf Bench (synthetic)');
  const runtime = app.get(PluginRuntime);
  const plugins = [teachersPlugin, studentsPlugin, coursesPlugin, classesPlugin];
  for (const p of plugins) await runtime.register(p);
  await repo.updateSubscription(TENANT, 'enterprise');
  for (const p of plugins) {
    await repo.grantEntitlement(TENANT, p.manifest.entitlement);
    await runtime.enableForTenant(TENANT, p.manifest.id);
  }

  // --- synthetic data (idempotent) -------------------------------------------------
  const q = (sql: string, params: unknown[] = []) => db.tenantQueryForTenant(TENANT, sql, params);
  const count = async (tbl: string) => Number((await q(`SELECT count(*)::int AS c FROM ${tbl}`))[0]?.c ?? 0);
  if ((await count('students__student')) < N_STUDENTS) {
    for (const tbl of ['classes__class_student', 'classes__class', 'students__student', 'teachers__teacher']) await q(`DELETE FROM ${tbl}`);
    await q(
      `INSERT INTO students__student (name, email, first_name, last_name)
       SELECT 'Perf' || g || ' STUDENT', 'perf.student.' || g || '@perf.test', 'Perf' || g, 'STUDENT'
         FROM generate_series(1, $1::int) g`,
      [N_STUDENTS],
    );
    await q(
      `INSERT INTO teachers__teacher (name, email) SELECT 'Perf Teacher ' || g, 'perf.teacher.' || g || '@perf.test' FROM generate_series(1, $1::int) g`,
      [N_TEACHERS],
    );
    await q(
      `INSERT INTO classes__class (course_id, teacher_id, name, start_date, end_date, capacity)
       SELECT '', (SELECT id::text FROM teachers__teacher WHERE email = 'perf.teacher.' || (((g - 1) % 20) + 1) || '@perf.test'),
              'Perf class ' || g, '2026-09-01', '2027-06-30', 60
         FROM generate_series(1, $1::int) g`,
      [N_CLASSES],
    );
    await q(
      `INSERT INTO classes__class_student (class_id, student_id)
       SELECT c.id, s.id::text
         FROM students__student s
         JOIN classes__class c ON c.name = 'Perf class ' || ((substring(s.email from 'perf\\.student\\.(\\d+)@')::int % $1::int) + 1)`,
      [N_CLASSES],
    );
  }
  console.log(`synthetic tenant ${TENANT}: ${await count('students__student')} students, ${await count('teachers__teacher')} teachers, ${await count('classes__class')} classes, ${await count('classes__class_student')} enrolments`);

  const PORT = Number(process.env.BENCH_PORT ?? 4199);
  await app.listen(PORT);
  const B = `http://localhost:${PORT}`;
  const mint = (email: string, role: string) =>
    jwt.sign({ userId: `bench-${email}`, email, tenantId: TENANT, role }, secret, { algorithm: 'HS256', expiresIn: 3600 });
  const student = mint('perf.student.1000@perf.test', 'Student');
  const teacher = mint('perf.teacher.5@perf.test', 'Teacher');
  const admin = mint('perf.admin@perf.test', 'Admin');

  const hit = async (path: string, tok: string): Promise<{ ms: number; status: number; bytes: number }> => {
    const t0 = process.hrtime.bigint();
    const res = await fetch(B + path, { headers: { Authorization: `Bearer ${tok}`, 'X-Tenant-Code': TENANT } });
    const body = await res.arrayBuffer();
    return { ms: Number(process.hrtime.bigint() - t0) / 1e6, status: res.status, bytes: body.byteLength };
  };

  if (process.argv.includes('--trace')) {
    // One request per scenario with every bus call timed — where does the time go?
    const { EventBus } = await import('@eduscola/core');
    const bus = app.get(EventBus) as any;
    const orig = bus.request.bind(bus);
    let trace: string[] = [];
    bus.request = async (req: any) => {
      const t0 = process.hrtime.bigint();
      const res = await orig(req);
      const ms = Number(process.hrtime.bigint() - t0) / 1e6;
      const n = Array.isArray(res?.payload?.students) ? ` rows=${res.payload.students.length}` : Array.isArray(res?.payload?.teachers) ? ` rows=${res.payload.teachers.length}` : '';
      trace.push(`${ms.toFixed(1).padStart(7)} ms  ${req.targetPlugin}.${req.operation}${n}`);
      return res;
    };
    for (const [label, path, tok] of [['Student GET /classes', '/classes', student], ['Teacher GET /classes', '/classes', teacher], ['Admin GET /classes', '/classes', admin]] as const) {
      await hit(path, tok);
      trace = [];
      const r = await hit(path, tok);
      console.log(`\n${label}: ${r.ms.toFixed(1)} ms total, ${trace.length} bus calls`);
      for (const l of trace) console.log(l);
    }
    await app.close();
    return;
  }

  const scenarios: Array<[string, string, string]> = [
    ['Student GET /classes', '/classes', student],
    ['Student GET /students/me-like (GET /students)', '/students', student],
    ['Teacher GET /classes', '/classes', teacher],
    ['Teacher GET /students', '/students', teacher],
    ['Admin GET /classes (unscoped control)', '/classes', admin],
  ];
  const rows: Array<Record<string, string | number>> = [];
  for (const [label, path, tok] of scenarios) {
    for (let i = 0; i < 15; i++) await hit(path, tok); // warm-up
    const seq: number[] = [];
    let status = 0;
    let bytes = 0;
    for (let i = 0; i < SEQ; i++) {
      const r = await hit(path, tok);
      seq.push(r.ms);
      status = r.status;
      bytes = r.bytes;
    }
    seq.sort((a, b) => a - b);
    const t0 = Date.now();
    let next = 0;
    await Promise.all(Array.from({ length: CONC }, async () => {
      while (next < SEQ) { next++; await hit(path, tok); }
    }));
    const rps = SEQ / ((Date.now() - t0) / 1000);
    rows.push({
      scenario: label, status, bytes,
      p50: +pct(seq, 50).toFixed(1), p95: +pct(seq, 95).toFixed(1), p99: +pct(seq, 99).toFixed(1),
      [`rps@${CONC}`]: +rps.toFixed(0),
    });
  }
  console.table(rows);
  console.log(JSON.stringify({ when: new Date().toISOString(), seq: SEQ, conc: CONC, rows }));
  await app.close();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

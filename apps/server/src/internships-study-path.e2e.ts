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
import studentsPlugin from '@eduscola/plugin-students';
import teachersPlugin from '@eduscola/plugin-teachers';
import internshipsPlugin from '@eduscola/plugin-internships';
import documentsPlugin from '@eduscola/plugin-documents';
import programsPlugin from '@eduscola/plugin-programs';
import * as jwt from 'jsonwebtoken';
import { GatewayModule } from '../../gateway/src/gateway.module';

/* eslint-disable no-console */
/**
 * Internship study path end-to-end suite (2026-11-30).
 *
 * A type may name a cycle (programme level) and a year of study; it then opens to a student of
 * that year and cycle only. Covers: the Tunisian preset (creates, never overwrites, staff-only),
 * the new type fields, the student's standing read from their records (`/internships/my-path`),
 * and the server refusing a locked type on the student's own declare / edit — while a type off
 * the path and a student whose year is unknown are never blocked.
 *
 * Runs on the shared `acme` tenant and touches only its own rows (students `@path.e2e`, its
 * programmes, the preset types IT created), removed in `finally`.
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

/** First day of the month `ahead` months from now, and the last day `months` months later (day-exact length). */
function span(ahead: number, months: number): { startDate: string; endDate: string } {
  const now = new Date();
  const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + ahead, 1));
  const end = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + months, 0));
  return { startDate: start.toISOString().slice(0, 10), endDate: end.toISOString().slice(0, 10) };
}

const PRESET_CODES = ['lic-initiation', 'lic-perfectionnement', 'lic-pfe', 'ing-initiation', 'ing-technicien', 'ing-pfe'];

async function main(): Promise<void> {
  loadDotenv(process.cwd());
  process.env.MAIL_ENABLED = 'false';
  const secret = process.env.AUTH_SECRET;
  if (!secret) throw new Error('AUTH_SECRET must be set to run the internships-study-path e2e');

  const app = await NestFactory.create(TestBackendModule, { logger: false });
  const migrations = app.get(MigrationRunner);
  const repo = app.get(ControlPlaneRepo);
  const provisioning = app.get(ProvisioningService);
  const runtime = app.get(PluginRuntime);
  const db = app.get(Database);

  await migrations.runControlPlane();
  if (!(await repo.getTenant('acme'))) await provisioning.provisionTenant('acme', 'Acme Institute');
  const plugins = [studentsPlugin, teachersPlugin, internshipsPlugin, documentsPlugin, programsPlugin];
  for (const p of plugins) await runtime.register(p);
  await repo.updateSubscription('acme', 'enterprise');
  for (const p of plugins) {
    await repo.grantEntitlement('acme', p.manifest.entitlement);
    await runtime.enableForTenant('acme', p.manifest.id);
  }

  const q = <T = any>(sql: string, params: unknown[] = []) => db.tenantQueryForTenant('acme', sql, params) as Promise<T[]>;
  /** Remove this suite's rows; preset types only when this run created them and nothing else uses them. */
  const createdTypes: string[] = [];
  const programIds: string[] = [];
  const cleanup = async () => {
    const mine = (await q<{ id: string }>(`SELECT id::text AS id FROM students__student WHERE email LIKE '%@path.e2e'`)).map((r) => r.id);
    if (mine.length) {
      await q(`DELETE FROM internships__document WHERE internship_id IN (SELECT id FROM internships__internship WHERE student_id = ANY($1::text[]))`, [mine]);
      await q(`DELETE FROM internships__internship WHERE student_id = ANY($1::text[])`, [mine]);
      await q(`DELETE FROM students__student WHERE id::text = ANY($1::text[])`, [mine]);
    }
    for (const code of [...createdTypes, 'e2e-path-free']) {
      await q(`DELETE FROM internships__type t WHERE code = $1 AND NOT EXISTS (SELECT 1 FROM internships__internship i WHERE i.type_id = t.id)`, [code]);
    }
    for (const id of programIds) await q(`DELETE FROM programs__program WHERE id::text = $1`, [id]).catch(() => undefined);
  };
  await cleanup();
  const preexisting = new Set((await q<{ code: string }>(`SELECT code FROM internships__type WHERE code = ANY($1::text[])`, [PRESET_CODES])).map((r) => r.code));

  const PORT = Number(process.env.E2E_INTERNSHIPS_PATH_PORT ?? 4127);
  await app.listen(PORT);
  const B = `http://localhost:${PORT}`;
  const send = async (method: string, path: string, tok?: string, body?: unknown) => {
    const r = await fetch(`${B}${path}`, {
      method,
      headers: { 'Content-Type': 'application/json', ...(tok ? { Authorization: `Bearer ${tok}` } : {}) },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
    return { status: r.status, ok: r.ok, body: (await r.json().catch(() => ({}))) as any };
  };
  const tok = (userId: string, email: string, role: string) => jwt.sign({ userId, email, tenantId: 'acme', role }, secret, { algorithm: 'HS256', expiresIn: 3600 });
  const adminT = tok('path-admin', 'admin@acme.test', 'Admin');
  const managerT = tok('path-manager', 'manager@acme.test', 'Manager');
  const plain = tok('path-plain', 'acme@e2e.test', '');
  const salmaT = tok('path-salma', 'salma@path.e2e', 'Student');
  const youssefT = tok('path-youssef', 'youssef@path.e2e', 'Student');
  const nourT = tok('path-nour', 'nour@path.e2e', 'Student');

  try {
    banner('1. The Tunisian preset (configuration)');
    check('Manager cannot apply a preset → 403', (await send('POST', '/internships/types/preset', managerT, { preset: 'tn-university' })).status === 403);
    check('a student cannot apply a preset → 403', (await send('POST', '/internships/types/preset', salmaT, { preset: 'tn-university' })).status === 403);
    check('unknown preset → 400', (await send('POST', '/internships/types/preset', adminT, { preset: 'nowhere' })).status === 400);
    const applied = await send('POST', '/internships/types/preset', adminT, { preset: 'tn-university' });
    createdTypes.push(...((applied.body.created ?? []) as string[]));
    check('Admin applies it: the missing types are created, existing ones skipped',
      applied.ok && createdTypes.length + (applied.body.skipped?.length ?? 0) === 6 && createdTypes.every((c) => !preexisting.has(c)));
    const again = await send('POST', '/internships/types/preset', adminT, { preset: 'tn-university' });
    check('applying it again changes nothing (0 created, 6 skipped)', again.ok && again.body.created.length === 0 && again.body.skipped.length === 6);

    const types = (await send('GET', '/internships/types', adminT)).body.types as any[];
    const byCode = (c: string) => types.find((t) => t.code === c);
    if (!preexisting.has('lic-pfe')) {
      const p = byCode('lic-pfe');
      check('Licence PFE: year 3, S2, 4 months, academic supervisor, PFE workflow',
        p?.cycle === 'Licence' && p.studyYear === 3 && p.period === 's2' && p.minMonths === 4 && p.maxMonths === 4 && p.requiresAcademicSupervisor === true && p.pfeWorkflow === true);
    }
    if (!preexisting.has('lic-initiation')) {
      const i = byCode('lic-initiation');
      check('Licence initiation: year 1, summer, 1 month, no academic supervisor',
        i?.studyYear === 1 && i.period === 'summer' && i.minMonths === 1 && i.requiresAcademicSupervisor === false);
    }
    if (!preexisting.has('ing-pfe')) check('Ingénieur PFE lasts 4 to 6 months', byCode('ing-pfe')?.minMonths === 4 && byCode('ing-pfe')?.maxMonths === 6);

    // Type fields round-trip on a type of this suite's own.
    const free = await send('POST', '/internships/types', adminT, { code: 'e2e-path-free', label: 'E2E path type', cycle: 'Licence', studyYear: 3, period: 'year' });
    check('a type is created with cycle / year / period', free.ok && free.body.type.cycle === 'Licence' && free.body.type.studyYear === 3 && free.body.type.period === 'year');
    check('a year outside 1-8 → 400', (await send('PATCH', `/internships/types/${free.body.type.id}`, adminT, { studyYear: 12 })).status === 400);
    check('an unknown period → 400', (await send('PATCH', `/internships/types/${free.body.type.id}`, adminT, { period: 'winter' })).status === 400);

    banner('2. Where a student stands (read from their records)');
    const lic = (await send('POST', '/programs', adminT, { name: 'E2E Licence Info', code: 'E2E-PATH-LIC', durationYears: 3, level: 'Licence' })).body.program;
    const ing = (await send('POST', '/programs', adminT, { name: 'E2E Génie logiciel', code: 'E2E-PATH-ING', durationYears: 3, level: 'Ingénieur' })).body.program;
    programIds.push(String(lic?.id), String(ing?.id));
    check('two programmes with a level exist', !!lic?.id && !!ing?.id);
    await send('POST', '/students', plain, { name: 'Salma Licence', email: 'salma@path.e2e', programId: String(lic.id), year: 'L2' });
    await send('POST', '/students', plain, { name: 'Youssef Ingénieur', email: 'youssef@path.e2e', programId: String(ing.id), year: '2A' });
    await send('POST', '/students', plain, { name: 'Nour Sans Niveau', email: 'nour@path.e2e', year: '2024-2025' });

    const salma = await send('GET', '/internships/my-path', salmaT);
    check('my-path: Licence student in year 2', salma.ok && salma.body.standing?.cycle === 'Licence' && salma.body.standing?.studyYear === 2 && salma.body.standing?.programName === 'E2E Licence Info');
    const youssef = await send('GET', '/internships/my-path', youssefT);
    check('my-path: Ingénieur student in year 2 ("2A")', youssef.ok && youssef.body.standing?.cycle === 'Ingénieur' && youssef.body.standing?.studyYear === 2);
    const nour = await send('GET', '/internships/my-path', nourT);
    check('my-path: an academic year is not a level → year unknown (null), no programme → cycle null',
      nour.ok && nour.body.standing?.studyYear === null && nour.body.standing?.cycle === null);
    check('my-path is a student route → staff get 403', (await send('GET', '/internships/my-path', adminT)).status === 403);

    banner('3. The server refuses a locked type on the student’s own request');
    const id = (c: string) => String(byCode(c)?.id ?? '');
    const d1 = span(2, 1);
    const pfeTry = await send('POST', '/internships/declare', salmaT, { typeId: id('lic-pfe'), company: 'Vermeg', subject: 'PFE', ...span(2, 4) });
    check('year-2 Licence student declaring the year-3 PFE → 400 "opens in year 3"', pfeTry.status === 400 && /opens in year 3/.test(String(pfeTry.body.message)));
    const otherCycle = await send('POST', '/internships/declare', salmaT, { typeId: id('ing-technicien'), company: 'Vermeg', subject: 'Stage', ...d1 });
    check('a Licence student declaring an Ingénieur-cycle type → 400 (cycle)', otherCycle.status === 400 && /cycle/.test(String(otherCycle.body.message)));
    const ok2 = await send('POST', '/internships/declare', salmaT, { typeId: id('lic-perfectionnement'), company: 'Sofrecom', subject: 'Perfectionnement', ...d1 });
    check('the type of her own year is accepted (draft)', ok2.ok && ok2.body.internship?.status === 'draft');
    const sneak = await send('PATCH', `/internships/${ok2.body.internship?.id}`, salmaT, { typeId: id('lic-pfe') });
    check('switching her draft to the PFE afterwards → 400 too', sneak.status === 400 && /opens in year 3/.test(String(sneak.body.message)));
    const yOk = await send('POST', '/internships/declare', youssefT, { typeId: id('ing-technicien'), company: 'Telnet', subject: 'Technicien', ...d1 });
    check('the Ingénieur year-2 student declares his own year’s stage', yOk.ok);
    const unknown = await send('POST', '/internships/declare', nourT, { typeId: id('lic-initiation'), company: 'Poulina', subject: 'Initiation', ...d1 });
    check('a student whose year is unknown is not blocked by the path', unknown.ok);

    const offPath = await send('PATCH', `/internships/types/${free.body.type.id}`, adminT, { studyYear: null });
    check('a type taken off the path (year cleared) …', offPath.ok && offPath.body.type.studyYear === null);
    const freeDecl = await send('POST', '/internships/declare', salmaT, { typeId: free.body.type.id, company: 'Free Co', subject: 'Libre', ...span(4, 1) });
    check('… is open to any student again', freeDecl.ok || !/opens in year|cycle/.test(String(freeDecl.body.message)));

    const office = await send('POST', '/internships', adminT, { studentId: (await q<{ id: string }>(`SELECT id::text AS id FROM students__student WHERE email = 'salma@path.e2e'`))[0]?.id, typeId: id('lic-pfe'), company: 'Office Co', subject: 'Rattrapage', ...span(3, 4) });
    check('the office may file any type for a student (the path is not applied to staff)', !/opens in year|belongs to the .* cycle/.test(String(office.body.message ?? '')));
  } finally {
    await cleanup();
  }

  banner('Internship study path — E2E');
  const failed = Object.entries(results).filter(([, ok]) => !ok).map(([k]) => k);
  const allPass = failed.length === 0;
  console.log(allPass ? `\nALL ${Object.keys(results).length} CHECKS PASSED ✅` : `\nSOME CHECKS FAILED ❌ (${failed.length})`);
  await app.close();
  process.exit(allPass ? 0 : 1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

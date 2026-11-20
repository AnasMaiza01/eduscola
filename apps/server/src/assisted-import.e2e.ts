import 'reflect-metadata';
import { Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { AiError, FEATURES_MAP } from '@eduscola/contracts';
import {
  PlatformModule, loadDotenv, MigrationRunner, ProvisioningService, ControlPlaneRepo, PluginRuntime, Database, MockAiProvider,
} from '@eduscola/core';
import studentsPlugin from '@eduscola/plugin-students';
import teachersPlugin from '@eduscola/plugin-teachers';
import * as XLSX from 'xlsx';
import * as jwt from 'jsonwebtoken';
import { GatewayModule } from '../../gateway/src/gateway.module';
import { chunkText } from '../../gateway/src/import/assisted-import.parse';
import { cleanFields, normaliseDate, readTableDescription } from '../../gateway/src/import/assisted-import.ai';

/* eslint-disable no-console */
/**
 * AI-assisted import e2e (feedback #626). Runs OFFLINE: the mock provider
 * answers through a handler this suite registers, so it asserts both what was
 * SENT to the model (only the first rows of a sheet) and what the platform does
 * with the answer (cleaning, duplicates, review, apply, pacing, budget).
 * Works on the shared `acme` tenant but only ever touches its own
 * `@assist.test` rows.
 */
@Module({ imports: [PlatformModule, GatewayModule] })
class TestBackendModule {}

const AI_ENV = [
  'AI_PROVIDER', 'AI_MODEL', 'ANTHROPIC_API_KEY', 'MISTRAL_API_KEY', 'MISTRAL_MODEL',
  'AI_MONTHLY_CAP_USD', 'AI_IMPORT_MONTHLY_CAP_USD', 'AI_PRICE_INPUT_PER_MTOK', 'AI_PRICE_OUTPUT_PER_MTOK',
];

const results: Record<string, boolean> = {};
const check = (c: string, ok: boolean) => { results[c] = ok; console.log(`${ok ? '✓ PASS' : '✗ FAIL'}  ${c}`); };
const banner = (t: string) => console.log('\n' + '─'.repeat(72) + `\n▶ ${t}\n` + '─'.repeat(72));
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const b64 = (s: string | Buffer) => Buffer.from(s).toString('base64');

async function main(): Promise<void> {
  loadDotenv(process.cwd());
  for (const k of AI_ENV) process.env[k] = '';
  process.env.AI_PROVIDER = 'mistral';
  process.env.MISTRAL_API_KEY = 'test-mock';
  process.env.AI_MONTHLY_CAP_USD = 'off';
  process.env.AI_IMPORT_MONTHLY_CAP_USD = 'off';
  // The real default is 2 calls a minute; the suite must not take minutes.
  process.env.AI_IMPORT_REQUESTS_PER_MINUTE = '6000';
  process.env.AI_IMPORT_BACKOFF_MS = '300';
  const secret = process.env.AUTH_SECRET;
  if (!secret) throw new Error('AUTH_SECRET must be set to run the assisted import e2e');

  const app = await NestFactory.create(TestBackendModule, { logger: false });
  const repo = app.get(ControlPlaneRepo);
  const provisioning = app.get(ProvisioningService);
  const runtime = app.get(PluginRuntime);
  const db = app.get(Database);
  await app.get(MigrationRunner).runControlPlane();
  for (const [id, name] of [['acme', 'Acme Institute'], ['globex', 'Globex School']] as const) {
    if (!(await repo.getTenant(id))) await provisioning.provisionTenant(id, name);
  }
  const plugins = [studentsPlugin, teachersPlugin];
  for (const p of plugins) await runtime.register(p);
  for (const p of plugins) {
    await repo.grantEntitlement('acme', p.manifest.entitlement);
    await runtime.enableForTenant('acme', p.manifest.id);
  }
  const cleanup = async () => {
    await db.tenantQueryForTenant('acme', `DELETE FROM students__student WHERE email LIKE '%@assist.test'`);
    await db.tenantQueryForTenant('acme', `DELETE FROM teachers__teacher WHERE email LIKE '%@assist.test'`);
    await db.controlQuery(`DELETE FROM ai_usage WHERE tenant_id = 'acme' AND feature = 'data-import' AND provider = 'mock'`);
    await db.controlQuery(`DELETE FROM ai_tenant_limits WHERE tenant_id = 'acme' AND import_monthly_cap_micro_usd = 0`);
  };
  await cleanup();

  const token = (tenantId: string, role: string) =>
    jwt.sign({ userId: 'e2e-assist', email: `assist@${tenantId}.test`, tenantId, role }, secret, { algorithm: 'HS256', expiresIn: 3600 });
  const admin = token('acme', 'Admin');
  const PORT = Number(process.env.E2E_ASSIST_PORT ?? 4131);
  await app.listen(PORT);
  const send = async (method: string, path: string, tok?: string, body?: unknown) => {
    const r = await fetch(`http://localhost:${PORT}${path}`, {
      method,
      headers: { 'Content-Type': 'application/json', ...(tok ? { Authorization: `Bearer ${tok}` } : {}) },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
    return { status: r.status, ok: r.ok, body: (await r.json().catch(() => ({}))) as any };
  };
  /** Poll a job until it is done or failed; records every status seen on the way. */
  const settle = async (id: string, seen: string[] = []) => {
    for (let i = 0; i < 200; i++) {
      const j = await send('GET', `/import/assist/${id}`, admin);
      seen.push(j.body.waiting ? `${j.body.status}:${j.body.waiting}` : j.body.status);
      if (j.body.status === 'done' || j.body.status === 'failed') return j.body;
      await sleep(50);
    }
    throw new Error('the analysis never finished');
  };

  try {
    // ========================================================================
    banner('0. Pure helpers');
    check('dates: day-first, ISO and Excel serials become YYYY-MM-DD', normaliseDate('05/03/2004') === '2004-03-05' && normaliseDate('2004-3-5') === '2004-03-05' && normaliseDate('38051') === '2004-03-05');
    check('impossible or implausible dates are dropped', normaliseDate('31/02/2004') === '' && normaliseDate('01/01/2999') === '' && normaliseDate('soon') === '');
    const cleaned = cleanFields('students', { firstName: ' Ada ', lastName: 'Lovelace', email: 'ADA@Assist.Test', parentEmail: 'not an email', gender: 'Féminin', cin: 'N/A', hacker: 'x' });
    check('cleaning: name built from first + last, e-mail lower-cased, bad e-mail and placeholders dropped', cleaned.name === 'Ada Lovelace' && cleaned.email === 'ada@assist.test' && !('parentEmail' in cleaned) && !('cin' in cleaned) && cleaned.gender === 'F');
    check('cleaning: a key the entity does not have never passes', !('hacker' in cleaned) && !('className' in cleanFields('teachers', { name: 'T', className: 'X' })));
    const desc = readTableDescription({ entity: 'students', headerRow: 2, columns: [{ index: 0, field: 'name' }, { index: 1, field: 'name' }, { index: 9, field: 'email' }, { index: 2, field: 'subject' }] }, 3);
    check('table answer: a repeated field, an out-of-range column and a foreign field are ignored', desc.columns.size === 1 && desc.columns.get(0) === 'name');
    const chunks = chunkText(Array.from({ length: 300 }, (_, i) => `line ${i} — some text about a person`).join('\n'), 500);
    check('text is cut on line boundaries, within the size', chunks.length > 5 && chunks.every((c) => c.length <= 500 && !c.startsWith('\n')));
    check('the feature key is on every tier', (['starter', 'professional', 'enterprise'] as const).every((t) => FEATURES_MAP[t].includes('ai-import')));

    // ========================================================================
    banner('1. A chaotic spreadsheet: one AI call, rows converted in code');
    const seedStudent = await send('POST', '/students', admin, { name: 'Already Here', email: 'already@assist.test' });
    check('seed: an existing student', seedStudent.ok);
    const lines = [
      'LISTE DES INSCRITS 2019,,,,',
      ',,,,',
      'Nom & Prénom,Courriel étudiant,N° CIN,Né(e) le,Groupe',
      'Ada Lovelace,ADA@assist.test,01234567,05/03/2004,L1 Info',
      'Alan Turing,,07654321,23/06/2003,L1 Info',
      'Already Here,already@assist.test,,,',
      'Ada Twin,ada@assist.test,,,',
      ',,,,',
      'Total: 4,,,,',
      ...Array.from({ length: 30 }, (_, i) => `Bulk Student ${i},bulk${i}@assist.test,,,`),
    ];
    const prompts: string[] = [];
    MockAiProvider.setExtractHandler((req, tool) => {
      prompts.push(req.prompt);
      if (tool.name !== 'describe_table') throw new AiError('provider_error', 'unexpected tool');
      return { entity: 'students', headerRow: 1, columns: [{ index: 0, field: 'name' }, { index: 1, field: 'email' }, { index: 2, field: 'cin' }, { index: 3, field: 'dateOfBirth' }, { index: 4, field: 'className' }] };
    });
    const started = await send('POST', '/import/assist', admin, { filename: 'inscrits.csv', contentBase64: b64(lines.join('\n')) });
    check('start → 2xx with a job id, nothing proposed yet', started.ok && typeof started.body.id === 'string' && started.body.records.length === 0);
    const job1 = await settle(started.body.id);
    const recs = job1.records as any[];
    const byName = (n: string) => recs.find((r) => r.fields.name === n);
    check('done after ONE AI call for the whole sheet', job1.status === 'done' && job1.totalCalls === 1 && prompts.length === 1);
    check('only the first rows were sent to the model, not the whole file', prompts[0].includes('Ada Lovelace') && !prompts[0].includes('Bulk Student 25'));
    check('every data row became a record; the title above the header did not', recs.length === 35 && !recs.some((r) => /LISTE|Nom & Prénom/.test(r.fields.name ?? '')));
    check('a stray line (a total) is proposed but blocked for the Admin to discard', byName('Total: 4')?.issues.includes('missing_email'));
    check('values are cleaned: e-mail lower-cased, CIN keeps its leading zero, date as ISO', byName('Ada Lovelace')?.fields.email === 'ada@assist.test' && byName('Ada Lovelace')?.fields.cin === '01234567' && byName('Ada Lovelace')?.fields.dateOfBirth === '2004-03-05');
    check('a row without e-mail is flagged, not dropped', byName('Alan Turing')?.issues.includes('missing_email'));
    check('a student the school already has is flagged', byName('Already Here')?.issues.includes('exists'));
    check('the second row with the same e-mail is the duplicate, the first is not', byName('Ada Twin')?.issues.includes('duplicate_in_file') && !byName('Ada Lovelace')?.issues.includes('duplicate_in_file'));
    check('an unknown class is reported but does not block', byName('Ada Lovelace')?.issues.join() === 'class_not_found');
    check('each record says where it was read', byName('Ada Lovelace')?.source.row === 4 && typeof byName('Ada Lovelace')?.source.sheet === 'string');
    const before = Number((await db.tenantQueryForTenant<{ c: number }>('acme', `SELECT count(*)::int AS c FROM students__student WHERE email LIKE '%@assist.test'`))[0]?.c);
    check('NOTHING is written by the analysis', before === 1);
    const usage = await db.controlQuery<{ feature: string; status: string }>(`SELECT feature, status FROM ai_usage WHERE tenant_id = 'acme' AND feature = 'data-import' AND provider = 'mock'`);
    check('the call is metered under data-import for the school', usage.length === 1 && usage[0].status === 'ok');

    // ========================================================================
    banner('2. Apply: only what the Admin kept, judged again by the server');
    const pick = ['Ada Lovelace', 'Alan Turing', 'Already Here', 'Ada Twin', 'Bulk Student 0'].map(byName);
    const applied = await send('POST', `/import/assist/${job1.id}/apply`, admin, {
      records: [
        { key: pick[0].key },
        { key: pick[1].key, fields: { ...pick[1].fields, email: 'Alan@assist.test' } }, // the Admin typed the missing e-mail
        { key: pick[2].key },
        { key: pick[3].key },
        { key: pick[4].key },
        { key: 'not-a-key' },
      ],
    });
    check('apply → 3 students created (incl. the corrected row)', applied.ok && applied.body.created.students === 3 && applied.body.created.teachers === 0);
    const failed = applied.body.failed as any[];
    check('the existing student and the in-file duplicate are refused with their reason', failed.length === 2 && failed.some((f) => f.key === pick[2].key && f.issue === 'exists') && failed.some((f) => f.key === pick[3].key && f.issue === 'duplicate_in_file'));
    const rows = await db.tenantQueryForTenant<{ name: string; email: string; cin: string | null; dob: string | null }>('acme', `SELECT name, email, cin, date_of_birth::text AS dob FROM students__student WHERE email LIKE '%@assist.test' ORDER BY email`);
    check('rows landed with their cleaned values', rows.length === 4 && rows.some((r) => r.email === 'ada@assist.test' && r.cin === '01234567' && r.dob === '2004-03-05') && rows.some((r) => r.email === 'alan@assist.test' && r.name === 'Alan Turing'));
    const after = await send('GET', `/import/assist/${job1.id}`, admin);
    check('imported records leave the review list', after.body.records.length === 32 && !after.body.records.some((r: any) => r.key === pick[0].key));
    const again = await send('POST', `/import/assist/${job1.id}/apply`, admin, { records: [{ key: pick[0].key }] });
    check('an already-imported record cannot be applied twice', again.status === 400);
    check('an empty selection → 400', (await send('POST', `/import/assist/${job1.id}/apply`, admin, { records: [] })).status === 400);

    // ========================================================================
    banner('3. Excel: several sheets, teachers, an unrecognised sheet');
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['Prénom', 'Nom', 'Mail', 'Matière'], ['Grace', 'Hopper', 'grace@assist.test', 'Compilers'], ['Edsger', 'Dijkstra', 'edsger@assist.test', 'Algorithms']]), 'Profs');
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['Salle', 'Capacité'], ['A1', 30]]), 'Salles');
    MockAiProvider.setExtractHandler((req) =>
      req.prompt.includes('"Profs"')
        ? { entity: 'teachers', headerRow: 0, columns: [{ index: 0, field: 'firstName' }, { index: 1, field: 'lastName' }, { index: 2, field: 'email' }, { index: 3, field: 'subject' }] }
        : { entity: 'unknown', headerRow: -1, columns: [] });
    const x = await send('POST', '/import/assist', admin, { filename: 'ecole.xlsx', contentBase64: b64(XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer) });
    const job3 = await settle(x.body.id);
    check('one call per sheet; teachers proposed with a built full name', job3.status === 'done' && job3.totalCalls === 2 && job3.records.length === 2 && job3.records.every((r: any) => r.entity === 'teachers') && job3.records.some((r: any) => r.fields.name === 'Grace Hopper'));
    check('the sheet that holds no people is reported, not guessed', job3.warnings.some((w: any) => w.code === 'sheet_not_recognised' && w.sheet === 'Salles'));
    check('a new upload replaced the previous finished job', (await send('GET', `/import/assist/${job1.id}`, admin)).status === 404);
    const tApplied = await send('POST', `/import/assist/${job3.id}/apply`, admin, { records: job3.records.map((r: any) => ({ key: r.key })) });
    const teachers = await db.tenantQueryForTenant<{ name: string; subject: string | null }>('acme', `SELECT name, subject FROM teachers__teacher WHERE email LIKE '%@assist.test' ORDER BY name`);
    check('both teachers are created with their subject', tApplied.ok && tApplied.body.created.teachers === 2 && teachers.length === 2 && teachers[1].name === 'Grace Hopper' && teachers[1].subject === 'Compilers');

    // ========================================================================
    banner('4. Free text: chunks, a busy provider, an answer that is cut off');
    const text = Array.from({ length: 120 }, (_, i) => `Fiche ${i}: l'étudiant Text Person ${i} (mail text${i}@assist.test) est inscrit en L2.`).join('\n');
    let calls = 0;
    let rateLimited = 0;
    let truncated = 0;
    MockAiProvider.setExtractHandler((req, tool) => {
      calls++;
      if (tool.name !== 'extract_people') throw new AiError('provider_error', 'unexpected tool');
      if (calls === 2) { rateLimited++; throw new AiError('rate_limited', 'busy'); }
      const passage = req.prompt.slice(req.prompt.indexOf('<<<'));
      if (truncated === 0 && calls > 2 && passage.length > 2000) { truncated++; throw new AiError('truncated', 'cut off'); }
      const students = [...passage.matchAll(/Text Person (\d+) \(mail (\S+?)\)/g)].map((m) => ({
        name: `Text Person ${m[1]}`, email: m[2], cin: '', passport: '', phone1: '', dateOfBirth: '', placeOfBirth: '', gender: '', nationality: '', address: '',
        className: '', fatherName: '', motherName: '', parentPhone: '', parentEmail: '',
      }));
      return { students, teachers: [] };
    });
    const t = await send('POST', '/import/assist', admin, { filename: 'fiches.txt', contentBase64: b64(text) });
    const busy = await send('POST', '/import/assist', admin, { filename: 'other.txt', contentBase64: b64('x y z, some words here to read') });
    check('a second analysis for the same school while one runs → 409', busy.status === 409);
    const seen: string[] = [];
    const job4 = await settle(t.body.id, seen);
    check('a rate-limited call is a WAIT ("waiting for AI capacity"), then the job finishes', rateLimited === 1 && seen.includes('waiting:capacity') && job4.status === 'done');
    check('a cut-off answer makes the passage be split and read again', truncated === 1 && job4.totalCalls > 3);
    const names = new Set((job4.records as any[]).map((r) => r.fields.name));
    check('every person of the document is proposed exactly once', job4.records.length === 120 && names.size === 120 && job4.warnings.length === 0);
    check('progress is complete', job4.doneCalls === job4.totalCalls);

    // ========================================================================
    banner('5. Budget, configuration and bad files');
    await db.controlQuery(`INSERT INTO ai_tenant_limits (tenant_id, import_monthly_cap_micro_usd) VALUES ('acme', 0) ON CONFLICT (tenant_id) DO UPDATE SET import_monthly_cap_micro_usd = 0`);
    const capped = await send('POST', '/import/assist', admin, { filename: 'a.txt', contentBase64: b64('Student Cap One, cap1@assist.test, L1') });
    const job5 = await settle(capped.body.id);
    check('a spent AI budget fails the job with a clear code and proposes nothing', job5.status === 'failed' && job5.error === 'cap_exceeded' && job5.records.length === 0);
    await db.controlQuery(`DELETE FROM ai_tenant_limits WHERE tenant_id = 'acme' AND import_monthly_cap_micro_usd = 0`);
    process.env.MISTRAL_API_KEY = '';
    check('no AI provider → 400 before anything is read', (await send('POST', '/import/assist', admin, { filename: 'a.txt', contentBase64: b64('hello world') })).status === 400);
    process.env.MISTRAL_API_KEY = 'test-mock';
    check('an unsupported file → 400', (await send('POST', '/import/assist', admin, { filename: 'photo.png', contentBase64: b64(Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3])) })).status === 400);
    check('a file whose content does not match its name → 400', (await send('POST', '/import/assist', admin, { filename: 'list.xlsx', contentBase64: b64('just text') })).status === 400);
    check('an empty upload → 400', (await send('POST', '/import/assist', admin, { filename: 'a.csv', contentBase64: '' })).status === 400);
    process.env.AI_IMPORT_MAX_CALLS = '2';
    check('a document needing more AI calls than allowed → 400', (await send('POST', '/import/assist', admin, { filename: 'big.txt', contentBase64: b64(text) })).status === 400);
    process.env.AI_IMPORT_MAX_CALLS = '';

    // ========================================================================
    banner('6. Access');
    check('no token → 401', (await send('POST', '/import/assist', undefined, { contentBase64: b64('x') })).status === 401);
    check('a non-admin role → 403', (await send('POST', '/import/assist', token('acme', 'Teacher'), { contentBase64: b64('x') })).status === 403);
    calls = 10; // past the simulated busy / cut-off answers
    const live = await settle((await send('POST', '/import/assist', admin, { filename: 'one.txt', contentBase64: b64("Fiche: l'étudiant Text Person 900 (mail text900@assist.test) est inscrit.") })).body.id);
    check('a job to test access on', live.status === 'done' && live.records.length === 1 && (await send('GET', `/import/assist/${live.id}`, admin)).ok);
    check("another school's Admin cannot read the job", (await send('GET', `/import/assist/${live.id}`, token('globex', 'Admin'))).status === 404);
    check("another school's Admin cannot apply it", (await send('POST', `/import/assist/${live.id}/apply`, token('globex', 'Admin'), { records: [{ key: live.records[0].key }] })).status === 404);
    check("another school's Admin cannot discard it", (await send('DELETE', `/import/assist/${live.id}`, token('globex', 'Admin'))).status === 404 && (await send('GET', `/import/assist/${live.id}`, admin)).ok);
    check('discarding the job removes it', (await send('DELETE', `/import/assist/${live.id}`, admin)).ok && (await send('GET', `/import/assist/${live.id}`, admin)).status === 404);
  } finally {
    MockAiProvider.setExtractHandler(null);
    await cleanup();
  }

  banner('AI-assisted import — E2E');
  const allPass = Object.values(results).every(Boolean);
  for (const [k, v] of Object.entries(results)) if (!v) console.log(`  ✗ ${k}`);
  console.log(allPass ? '\nALL CHECKS PASSED ✅' : '\nSOME CHECKS FAILED ❌');
  await app.close();
  process.exit(allPass ? 0 : 1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

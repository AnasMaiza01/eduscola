import 'reflect-metadata';
import { Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { PlatformModule, loadDotenv, MigrationRunner, ProvisioningService, ControlPlaneRepo, PluginRuntime, AiService } from '@eduscola/core';
import studentsPlugin from '@eduscola/plugin-students';
import teachersPlugin from '@eduscola/plugin-teachers';
import * as jwt from 'jsonwebtoken';
import { GatewayModule } from '../../gateway/src/gateway.module';

/* eslint-disable no-console */
/**
 * LIVE check of the assisted import — run by hand (`npm run ai:live:import`),
 * never in CI: it makes TWO real calls to the provider configured in .env (a
 * messy sheet, then a passage of text), with invented people only. It goes
 * through the real routes on the dev `acme` school, shows what the model
 * proposed, and imports NOTHING (the analysis is discarded at the end). The
 * calls are paced like production, so it takes about a minute.
 */
@Module({ imports: [PlatformModule, GatewayModule] })
class LiveModule {}

const results: Record<string, boolean> = {};
const check = (c: string, ok: boolean) => { results[c] = ok; console.log(`${ok ? '✓ PASS' : '✗ FAIL'}  ${c}`); };
const banner = (t: string) => console.log('\n' + '─'.repeat(72) + `\n▶ ${t}\n` + '─'.repeat(72));
const b64 = (s: string) => Buffer.from(s).toString('base64');

async function main(): Promise<void> {
  loadDotenv(process.cwd());
  const secret = process.env.AUTH_SECRET;
  if (!secret) throw new Error('AUTH_SECRET must be set');
  const app = await NestFactory.create(LiveModule, { logger: false });
  const repo = app.get(ControlPlaneRepo);
  const runtime = app.get(PluginRuntime);
  await app.get(MigrationRunner).runControlPlane();
  const active = app.get(AiService).activeProvider();
  if (!active || active.name === 'mock') {
    console.log('No real provider is configured: set AI_PROVIDER and its key in .env first.');
    await app.close();
    process.exit(2);
  }
  console.log(`Provider: ${active.name}   model: ${active.model}`);
  if (!(await repo.getTenant('acme'))) await app.get(ProvisioningService).provisionTenant('acme', 'Acme');
  for (const p of [studentsPlugin, teachersPlugin]) {
    await runtime.register(p);
    await repo.grantEntitlement('acme', p.manifest.entitlement);
    await runtime.enableForTenant('acme', p.manifest.id);
  }
  const admin = jwt.sign({ userId: 'ai-live-import', email: 'ai-live-import@acme.test', tenantId: 'acme', role: 'Admin' }, secret, { algorithm: 'HS256', expiresIn: 900 });
  const PORT = Number(process.env.AI_LIVE_PORT ?? 4193);
  await app.listen(PORT);
  const send = async (method: string, path: string, body?: unknown) => {
    const r = await fetch(`http://localhost:${PORT}${path}`, { method, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${admin}` }, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
    return { status: r.status, body: (await r.json().catch(() => ({}))) as any };
  };
  const analyse = async (filename: string, content: string) => {
    const started = await send('POST', '/import/assist', { filename, contentBase64: b64(content) });
    if (started.status >= 300) throw new Error(`start failed: ${started.status} ${JSON.stringify(started.body)}`);
    let last = '';
    for (;;) {
      const j = (await send('GET', `/import/assist/${started.body.id}`)).body;
      const state = j.waiting ? `${j.status} (${j.waiting})` : j.status;
      if (state !== last) console.log(`  … ${state}`);
      last = state;
      if (j.status === 'done' || j.status === 'failed') return j;
      await new Promise((r) => setTimeout(r, 2000));
    }
  };
  const show = (job: any) => {
    for (const r of job.records) console.log(`  ${r.entity.padEnd(8)} ${JSON.stringify(r.fields)}  ${r.issues.join(',') || 'ready'}`);
    for (const w of job.warnings) console.log(`  warning: ${JSON.stringify(w)}`);
  };

  let lastId = '';
  try {
    banner('1. A messy sheet (title lines, odd French headers, split names)');
    const sheet = [
      'ECOLE EXEMPLE - ANNEE 2018/2019;;;;;;',
      'Liste des inscrits (export ancien logiciel);;;;;;',
      ';;;;;;',
      'N°;NOM;Prenom;Adr. mail;Date naiss.;Groupe;Tel pere',
      '1;FICTIVE;Lina;Lina.Fictive@example.test;05/03/2004;L1 INFO A;+216 20 000 001',
      '2;EXEMPLE;Omar;;23/06/2003;L1 INFO A;',
      '3;TEST;Sara;sara.test@example.test;11/11/2004;L1 INFO B;+216 20 000 003',
    ].join('\n');
    const j1 = await analyse('inscrits-2018.csv', sheet);
    lastId = j1.id;
    show(j1);
    const lina = (j1.records as any[]).find((r) => /lina/i.test(r.fields.name ?? ''));
    check('the sheet is recognised as students: 3 records, no title line', j1.status === 'done' && j1.records.length === 3 && j1.records.every((r: any) => r.entity === 'students'));
    check('split name columns, e-mail, birth date and class are placed in the right fields', !!lina && /fictive/i.test(lina.fields.name) && lina.fields.email === 'lina.fictive@example.test' && lina.fields.dateOfBirth === '2004-03-05' && /L1 INFO A/i.test(lina.fields.className ?? ''));
    check('the row without e-mail is flagged, with nothing invented', (j1.records as any[]).some((r) => /omar/i.test(r.fields.name ?? '') && !r.fields.email && r.issues.includes('missing_email')));

    banner('2. A passage of free text');
    const text = [
      'Procès-verbal de la réunion pédagogique du 12 septembre 2018.',
      'Présents : Mme Nadia Inventee, enseignante de mathématiques (nadia.inventee@example.test), et M. Karim Factice, formateur en réseaux (karim.factice@example.test).',
      "Le directeur signale l'inscription tardive de l'étudiant Youssef Imaginaire, né le 2 janvier 2003, CIN 09876543, joignable à youssef.imaginaire@example.test, affecté en L2 Réseaux.",
      "L'étudiante Amel Supposee (sans adresse e-mail connue) rejoint le même groupe.",
    ].join('\n');
    const j2 = await analyse('pv-reunion.txt', text);
    lastId = j2.id;
    show(j2);
    const recs = j2.records as any[];
    check('two teachers and two students are found', j2.status === 'done' && recs.filter((r) => r.entity === 'teachers').length === 2 && recs.filter((r) => r.entity === 'students').length === 2);
    check('values are copied exactly (e-mail, CIN, birth date)', recs.some((r) => r.fields.email === 'youssef.imaginaire@example.test' && r.fields.cin === '09876543' && r.fields.dateOfBirth === '2003-01-02'));
    check('a missing e-mail stays missing', recs.some((r) => /amel/i.test(r.fields.name ?? '') && !r.fields.email));
  } finally {
    if (lastId) await send('DELETE', `/import/assist/${lastId}`);
  }

  const allPass = Object.values(results).every(Boolean);
  console.log(`\n${allPass ? '✅ ASSISTED IMPORT LIVE CHECK PASSED' : '❌ SOME CHECKS FAILED'}\n`);
  await app.close();
  process.exit(allPass ? 0 : 1);
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});

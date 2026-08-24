import 'reflect-metadata';
import { Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { json } from 'express';
import {
  PlatformModule,
  loadDotenv,
  MigrationRunner,
  ProvisioningService,
  ControlPlaneRepo,
  PluginRuntime,
  EventBus,
  Database,
} from '@eduscola/core';
import { eventSubscriptionSubject, EventEnvelope } from '@eduscola/contracts';
import studentsPlugin from '@eduscola/plugin-students';
import parentsPlugin from '@eduscola/plugin-parents';
import transcriptsPlugin from '@eduscola/plugin-transcripts';
import documentsPlugin from '@eduscola/plugin-documents';
import * as jwt from 'jsonwebtoken';
import { GatewayModule } from '../../gateway/src/gateway.module';

/* eslint-disable no-console */
/**
 * Documents end-to-end suite (iteam-parity Phase 16).
 *
 * Type catalogue CRUD + request lifecycle (requested → ready → delivered,
 * invalid transitions rejected) + parent e-signature (child-link enforced) +
 * student portal self-request + SERVER-RENDERED PDF (magic bytes) + tenant
 * isolation + auth + events.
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
async function waitFor(pred: () => boolean, timeoutMs = 5000): Promise<boolean> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (pred()) return true;
    await new Promise((r) => setTimeout(r, 40));
  }
  return false;
}

async function main(): Promise<void> {
  loadDotenv(process.cwd());
  const secret = process.env.AUTH_SECRET;
  if (!secret) throw new Error('AUTH_SECRET must be set to run the documents e2e');

  const app = await NestFactory.create(TestBackendModule, { logger: false, bodyParser: false });
  // The production gateway raises the JSON limit to 5 MB (main.ts); in-process
  // the default 100 kB parser would reject the base64 upload probes below. Raise
  // it further (10 MB) so the CONTROLLER's own 5 MB cap is what answers, which is
  // the behaviour the gateway would show with a decoded-bytes-over-limit body.
  app.use(json({ limit: '10mb' }));
  const migrations = app.get(MigrationRunner);
  const repo = app.get(ControlPlaneRepo);
  const provisioning = app.get(ProvisioningService);
  const runtime = app.get(PluginRuntime);
  const bus = app.get(EventBus);
  const db = app.get(Database);

  await migrations.runControlPlane();
  for (const [id, name] of [
    ['acme', 'Acme Institute'],
    ['globex', 'Globex Academy'],
  ] as const) {
    if (!(await repo.getTenant(id))) await provisioning.provisionTenant(id, name);
  }
  const plugins = [studentsPlugin, parentsPlugin, transcriptsPlugin, documentsPlugin];
  for (const p of plugins) await runtime.register(p);
  for (const t of ['acme', 'globex']) await repo.updateSubscription(t, 'enterprise');
  for (const t of ['acme', 'globex']) {
    for (const p of plugins) {
      await repo.grantEntitlement(t, p.manifest.entitlement);
      await runtime.enableForTenant(t, p.manifest.id);
    }
    for (const tbl of ['documents__document_request', 'documents__document_type', 'transcripts__transcript', 'parents__student_parent', 'parents__parent', 'students__student']) {
      await db.tenantQuery(t, `DELETE FROM ${tbl}`);
    }
  }

  const events: EventEnvelope[] = [];
  for (const type of ['documents.request.created', 'documents.request.status-changed', 'documents.request.signed']) {
    await bus.subscribe(eventSubscriptionSubject(type, 1), async (env) => {
      events.push(env);
    });
  }

  const token = (tenantId: string, email = `${tenantId}@e2e.test`, role?: string) =>
    jwt.sign({ userId: `e2e-${email}`, email, tenantId, ...(role ? { role } : {}) }, secret, { algorithm: 'HS256', expiresIn: 3600 });
  const acme = token('acme', undefined, 'Admin');
  const globex = token('globex', undefined, 'Admin');

  const PORT = Number(process.env.E2E_DOCUMENTS_PORT ?? 4124);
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

  const ada = (await send('POST', '/students', acme, { name: 'Ada Lovelace', email: 'ada@acme.test' })).body.student;

  // ==========================================================================
  banner('1. Document type catalogue');
  const typeRes = await send('POST', '/documents/types', acme, {
    name: 'Certificat de scolarité',
    description: 'Enrollment certificate',
    requiresSignature: false,
    pdfKind: 'enrollment-certificate',
  });
  const certType = typeRes.body.type;
  check('createType → 2xx with pdfKind', typeRes.ok && certType?.pdfKind === 'enrollment-certificate');
  // `invoice` is the single-charge FACTURE — the leftmost action on a payments
  // row, and for a long time the only payment kind MISSING from this enum, so a
  // school could not link a template to it and always got the built-in layout
  // however many templates it had uploaded. Reported by a real tenant as "the
  // generated document isn't like the template".
  const invoiceType = await send('POST', '/documents/types', acme, { name: 'Facture de frais', pdfKind: 'invoice' });
  check('a template can be linked to the invoice kind', invoiceType.ok && invoiceType.body.type?.pdfKind === 'invoice');
  await send('DELETE', `/documents/types/${invoiceType.body.type.id}`, acme);
  const signType = (await send('POST', '/documents/types', acme, { name: 'Autorisation de sortie', requiresSignature: true })).body.type;
  check('createType with requiresSignature', signType?.requiresSignature === true);
  check('duplicate type name → 400', (await send('POST', '/documents/types', acme, { name: 'Certificat de scolarité' })).status === 400);
  const updType = await send('PATCH', `/documents/types/${certType.id}`, acme, { description: 'Certificat officiel' });
  check('updateType patches description', updType.ok && updType.body.type.description === 'Certificat officiel');
  const types = (await send('GET', '/documents/types', acme)).body.types as any[];
  check('listTypes returns both', types.length === 2);

  // ==========================================================================
  banner('2. Request lifecycle');
  const reqRes = await send('POST', '/documents/requests', acme, { studentId: ada.id, typeId: certType.id, notes: 'urgent' });
  const request = reqRes.body.request;
  check('request → 2xx, status=requested, name resolved', reqRes.ok && request.status === 'requested' && request.studentName === 'Ada Lovelace');
  check('request copies requiresSignature from type', request.requiresSignature === false);
  check('request for unknown student → 404', (await send('POST', '/documents/requests', acme, { studentId: '999999', typeId: certType.id })).status === 404);
  check('request for unknown type → 404', (await send('POST', '/documents/requests', acme, { studentId: ada.id, typeId: '999999' })).status === 404);

  check('invalid transition requested→delivered → 400', (await send('PATCH', `/documents/requests/${request.id}/status`, acme, { status: 'delivered' })).status === 400);
  const ready = await send('PATCH', `/documents/requests/${request.id}/status`, acme, { status: 'ready' });
  check('requested→ready OK', ready.ok && ready.body.request.status === 'ready');
  const delivered = await send('PATCH', `/documents/requests/${request.id}/status`, acme, { status: 'delivered' });
  check('ready→delivered OK', delivered.ok && delivered.body.request.status === 'delivered');
  check('delivered→ready → 400', (await send('PATCH', `/documents/requests/${request.id}/status`, acme, { status: 'ready' })).status === 400);

  // ==========================================================================
  banner('3. Parent e-signature (child link enforced)');
  const parent = (await send('POST', '/parents', acme, { name: 'Mother Lovelace', email: 'mother@acme.test', studentIds: [String(ada.id)] })).body.parent;
  await send('POST', `/parents/${parent.id}/students`, acme, { studentId: ada.id });
  const signReq = (await send('POST', '/documents/requests', acme, { studentId: ada.id, typeId: signType.id })).body.request;
  check('signature request created awaiting signature', signReq.requiresSignature === true && signReq.signedBy === null);

  const motherToken = token('acme', 'mother@acme.test');
  const parentDocs = await send('GET', '/portal/parent/documents', motherToken);
  check('parent portal lists the child documents', parentDocs.status === 200 && (parentDocs.body.requests as any[]).some((r) => r.id === signReq.id));
  const signed = await send('POST', `/portal/parent/documents/${signReq.id}/sign`, motherToken);
  check('parent signs → signedBy + signedAt recorded', signed.ok && String(signed.body.request.signedBy).includes('mother@acme.test') && !!signed.body.request.signedAt);
  check('double-sign → 400', (await send('POST', `/portal/parent/documents/${signReq.id}/sign`, motherToken)).status === 400);
  check('signing a non-signature doc → 400', (await send('POST', `/portal/parent/documents/${request.id}/sign`, motherToken)).status === 400);

  // A parent NOT linked to the student cannot sign.
  // A parent must now have a child, so give the stranger their OWN child —
  // linking them to Ada would defeat the check on the next lines.
  const otherKid = (await send('POST', '/students', acme, { name: 'Unrelated Kid', email: 'unrelated@acme.test' })).body.student;
  await send('POST', '/parents', acme, { name: 'Stranger', email: 'stranger@acme.test', studentIds: [String(otherKid.id)] });
  const strangerToken = token('acme', 'stranger@acme.test');
  const unsigned = (await send('POST', '/documents/requests', acme, { studentId: ada.id, typeId: signType.id })).body.request;
  check('unlinked parent sign → 403', (await send('POST', `/portal/parent/documents/${unsigned.id}/sign`, strangerToken)).status === 403);

  // ==========================================================================
  banner('4. Student portal self-request');
  const adaToken = token('acme', 'ada@acme.test');
  const selfReq = await send('POST', '/portal/student/documents', adaToken, { typeId: certType.id });
  check('student requests a document for herself', selfReq.ok && String(selfReq.body.request.studentId) === String(ada.id));
  const myDocs = await send('GET', '/portal/student/documents', adaToken);
  check('student sees her own requests', myDocs.status === 200 && (myDocs.body.requests as any[]).length >= 2);

  // ==========================================================================
  banner('5. Server-rendered PDFs (pdfkit)');
  const pdfRes = await fetch(`${B}/documents/pdf/enrollment-certificate?studentId=${ada.id}`, {
    headers: { Authorization: `Bearer ${acme}` },
  });
  const pdfBytes = Buffer.from(await pdfRes.arrayBuffer());
  check('PDF endpoint → 200 application/pdf', pdfRes.status === 200 && String(pdfRes.headers.get('content-type')).includes('application/pdf'));
  check('PDF starts with %PDF magic bytes', pdfBytes.subarray(0, 4).toString() === '%PDF');
  check('PDF has real content (> 1KB)', pdfBytes.length > 1024);
  const badKind = await send('GET', `/documents/pdf/nonsense?studentId=${ada.id}`, acme);
  check('unknown pdf kind → 400', badKind.status === 400);
  check('transcript pdf without transcript → 404', (await send('GET', `/documents/pdf/transcript?studentId=${ada.id}`, acme)).status === 404);

  // ==========================================================================
  banner('6. Student file uploads (BYTEA round-trip)');
  const bytes = 'eduscola-file-upload-probe';
  const dataBase64 = Buffer.from(bytes).toString('base64');
  const up = await send('POST', `/documents/student/${ada.id}/files`, acme, {
    category: 'cin',
    originalName: 'ada-cin.pdf',
    mimeType: 'application/pdf',
    dataBase64,
  });
  const file = up.body.document;
  check(
    'upload → 2xx + metadata (bytes stored, no data echoed back)',
    up.ok && file?.category === 'cin' && file?.originalName === 'ada-cin.pdf' && file?.sizeBytes === bytes.length && file?.dataBase64 === undefined,
  );
  check('upload without category → 400', (await send('POST', `/documents/student/${ada.id}/files`, acme, { originalName: 'x.pdf', dataBase64 })).status === 400);
  const tooBig = Buffer.alloc(5 * 1024 * 1024 + 1).toString('base64');
  check('upload over 5MB → 400', (await send('POST', `/documents/student/${ada.id}/files`, acme, { category: 'other', originalName: 'big.bin', dataBase64: tooBig })).status === 400);
  const badCategory = await send('POST', `/documents/student/${ada.id}/files`, acme, { category: 'nonsense', originalName: 'x.pdf', dataBase64 });
  check('upload with an unknown category → 400', badCategory.status === 400);

  const listed = await send('GET', `/documents/student/${ada.id}/files`, acme);
  check('list returns the uploaded file', listed.ok && (listed.body.documents as any[]).some((d) => d.id === file.id));

  const dl = await fetch(`${B}/documents/student/files/${file.id}`, { headers: { Authorization: `Bearer ${acme}` } });
  const dlBytes = Buffer.from(await dl.arrayBuffer());
  check(
    'download round-trips the exact bytes with a content-type header',
    dl.status === 200 && String(dl.headers.get('content-type')).includes('application/pdf') && dlBytes.toString() === bytes,
  );

  // The owner (student) may read her own file; a DIFFERENT student may not.
  // Both tokens carry role=Student so the scope actually resolves to a student
  // (the gate is scope-driven, not name-driven).
  const adaToken2 = token('acme', 'ada@acme.test', 'Student');
  const own = await fetch(`${B}/documents/student/files/${file.id}`, { headers: { Authorization: `Bearer ${adaToken2}` } });
  check('the student can download her own file', own.status === 200);
  const otherKidToken = token('acme', 'unrelated@acme.test', 'Student');
  const other = await fetch(`${B}/documents/student/files/${file.id}`, { headers: { Authorization: `Bearer ${otherKidToken}` } });
  check('a different student downloading → 404 (owner-only; denials report as missing)', other.status === 404);

  const del = await send('DELETE', `/documents/student/files/${file.id}`, acme);
  check('staff delete → 2xx', del.ok);
  const afterDel = await send('GET', `/documents/student/${ada.id}/files`, acme);
  check('deleted file is gone from the list', afterDel.ok && !(afterDel.body.documents as any[]).some((d) => d.id === file.id));
  const dlGone = await send('GET', `/documents/student/files/${file.id}`, acme);
  check('download after delete → 404', dlGone.status === 404);

  // ==========================================================================
  banner('7. Tenant isolation');
  await send('POST', '/documents/types', globex, { name: 'Globex Doc' });
  const acmeTypes = (await send('GET', '/documents/types', acme)).body.types as any[];
  const globexTypes = (await send('GET', '/documents/types', globex)).body.types as any[];
  check('each tenant sees only its own types', globexTypes.length === 1 && !acmeTypes.some((t) => t.name === 'Globex Doc'));

  // ==========================================================================
  banner('8. Authentication');
  check('GET /documents/types without token → 401', (await send('GET', '/documents/types')).status === 401);
  check('PDF without token → 401', (await send('GET', `/documents/pdf/enrollment-certificate?studentId=${ada.id}`)).status === 401);

  // ==========================================================================
  banner('9. Events emitted on the backbone');
  const gotCreated = await waitFor(() => events.some((e) => e.type === 'documents.request.created' && e.tenantId === 'acme'));
  check(
    'request.created + status-changed + signed all published',
    gotCreated && events.some((e) => e.type === 'documents.request.status-changed') && events.some((e) => e.type === 'documents.request.signed'),
  );

  // ==========================================================================
  banner('Documents plugin — E2E');
  const allPass = Object.values(results).every(Boolean);
  console.log(allPass ? '\nALL CHECKS PASSED ✅' : '\nSOME CHECKS FAILED ❌');
  await app.close();
  process.exit(allPass ? 0 : 1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

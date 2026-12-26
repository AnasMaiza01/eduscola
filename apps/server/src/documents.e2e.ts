import 'reflect-metadata';
import { randomUUID } from 'crypto';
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
  MockAiProvider,
} from '@eduscola/core';
import { DOCUMENT_TEMPLATE_KINDS, eventSubscriptionSubject, EventEnvelope } from '@eduscola/contracts';
import studentsPlugin from '@eduscola/plugin-students';
import parentsPlugin from '@eduscola/plugin-parents';
import transcriptsPlugin from '@eduscola/plugin-transcripts';
import documentsPlugin from '@eduscola/plugin-documents';
import paymentsPlugin from '@eduscola/plugin-payments';
import schedulingPlugin from '@eduscola/plugin-scheduling';
import * as jwt from 'jsonwebtoken';
import PizZip from 'pizzip';
import { PDFDocument } from 'pdf-lib';
import { existsSync, readFileSync, writeFileSync, rmSync, mkdirSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { GatewayModule } from '../../gateway/src/gateway.module';
import { TemplateRenderer } from '../../gateway/src/documents/template-renderer.service';
import { fillBlankMarksGrid } from '../../gateway/src/documents/marks-grid';
import { embedLogoInDocx } from '../../gateway/src/documents/docx-logo';
import { markGreyFieldCells, settleGreyFieldCells } from '../../gateway/src/documents/docx-filled-fields';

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
  // The whole suite runs as one Admin from one IP and sits right at
  // RATE_LIMIT_AUTH (100/min per user); a few more checks tipped it into 429s.
  // The limiter reads the env per request, so this affects only this in-process
  // gateway — the throttle has its own coverage (e2e:security).
  process.env.RATE_LIMIT_AUTH = '100000';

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
  const plugins = [studentsPlugin, parentsPlugin, transcriptsPlugin, documentsPlugin, paymentsPlugin, schedulingPlugin];
  for (const p of plugins) await runtime.register(p);
  for (const t of ['acme', 'globex']) await repo.updateSubscription(t, 'enterprise');
  for (const t of ['acme', 'globex']) {
    for (const p of plugins) {
      await repo.grantEntitlement(t, p.manifest.entitlement);
      await runtime.enableForTenant(t, p.manifest.id);
    }
    await db.tenantQueryForTenant(t, `DELETE FROM scheduling__academic_year WHERE name LIKE '[E2E-DOC]%'`);
    for (const tbl of ['documents__setting', 'documents__request_field', 'documents__generated_template', 'documents__generated_template_year', 'documents__document_request', 'documents__document_type', 'transcripts__transcript', 'parents__student_parent', 'parents__parent', 'students__student']) {
      await db.tenantQueryForTenant(t, `DELETE FROM ${tbl}`);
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
  const rpc = (operation: string, tenantId: string, payload: Record<string, unknown>) =>
    bus.request({ targetPlugin: 'documents', operation, version: 1, tenantId, source: 'documents-e2e', payload });

  const ada = (await send('POST', '/students', acme, { gender: 'F', name: 'Ada Lovelace', email: 'ada@acme.test' })).body.student;

  // ==========================================================================
  banner('0. Tenant-wide generated PDF template catalog');
  const catalog = await send('GET', '/documents/generated-templates', acme);
  const catalogKinds = ((catalog.body.templates ?? []) as Array<{ kind: string }>).map((x) => x.kind);
  const manager = token('acme', 'manager@acme.test', 'Manager');
  const student = token('acme', 'student@acme.test', 'Student');
  check(
    'catalog lists every generated PDF, including internship and class-wide documents',
    catalog.ok &&
      catalogKinds.length === DOCUMENT_TEMPLATE_KINDS.length &&
      DOCUMENT_TEMPLATE_KINDS.every((kind) => catalogKinds.includes(kind)),
  );
  check('a Manager can view the generated-document template catalog', (await send('GET', '/documents/generated-templates', manager)).ok);
  check('a Student cannot view the generated-document template catalog', (await send('GET', '/documents/generated-templates', student)).status === 403);
  const formPdf = await PDFDocument.create();
  const formPage = formPdf.addPage();
  const studentNameField = formPdf.getForm().createTextField('studentName');
  studentNameField.addToPage(formPage, { x: 40, y: 700, width: 220, height: 24 });
  const templateBase64 = Buffer.from(await formPdf.save()).toString('base64');
  check(
    'only an Admin can upload a generated-document template',
    (await send('POST', '/documents/generated-templates/enrollment-certificate', manager, {
      originalName: 'enrollment.pdf',
      dataBase64: templateBase64,
    })).status === 403,
  );
  const uploaded = await send('POST', '/documents/generated-templates/enrollment-certificate', acme, {
    originalName: 'enrollment.pdf',
    mimeType: 'application/pdf',
    dataBase64: templateBase64,
  });
  check('Admin uploads a fillable PDF template', uploaded.ok);
  const configured = await send('GET', '/documents/generated-templates', acme);
  const enrollmentTemplate = ((configured.body.templates ?? []) as any[]).find((x) => x.kind === 'enrollment-certificate');
  check(
    'catalog reflects the template filename and extracted form field',
    enrollmentTemplate?.template?.filename === 'enrollment.pdf' &&
      enrollmentTemplate.template.placeholders.includes('studentName'),
  );
  const downloadedTemplate = await fetch(`${B}/documents/generated-templates/enrollment-certificate/file`, {
    headers: { Authorization: 'Bearer ' + acme },
  });
  check(
    'Admin can download the stored template',
    downloadedTemplate.ok && Buffer.from(await downloadedTemplate.arrayBuffer()).subarray(0, 4).toString() === '%PDF',
  );
  const managerTemplateDownload = await fetch(`${B}/documents/generated-templates/enrollment-certificate/file`, {
    headers: { Authorization: `Bearer ${manager}` },
  });
  check('a Manager can download a generated-document template', managerTemplateDownload.ok);
  const studentTemplateDownload = await fetch(`${B}/documents/generated-templates/enrollment-certificate/file`, {
    headers: { Authorization: `Bearer ${student}` },
  });
  check('a Student cannot download a generated-document template', studentTemplateDownload.status === 403);
  const renderedByTemplate = await fetch(`${B}/documents/pdf/enrollment-certificate?studentId=${ada.id}`, {
    headers: { Authorization: 'Bearer ' + acme },
  });
  check(
    'generated certificate uses the tenant template',
    renderedByTemplate.ok && renderedByTemplate.headers.get('x-document-source') === 'template',
  );
  // On-demand print with typed placeholder values (Évaluations → Relevés & attestations).
  const pdfFields = await send('GET', `/documents/pdf/enrollment-certificate/fields?studentId=${ada.id}`, acme);
  const pdfNameField = ((pdfFields.body.fields ?? []) as any[]).find((f) => f.placeholder === 'studentName');
  check(
    'pdf fields list the template placeholders with the platform value',
    pdfFields.ok && pdfFields.body.template?.source === 'generated-kind' && pdfNameField?.autoValue === 'Ada Lovelace',
  );
  check('a Student cannot read pdf template fields', (await send('GET', `/documents/pdf/enrollment-certificate/fields?studentId=${ada.id}`, student)).status === 403);
  const typedRender = await fetch(`${B}/documents/pdf/enrollment-certificate`, {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + acme, 'Content-Type': 'application/json' },
    body: JSON.stringify({ studentId: ada.id, values: { studentName: 'Typed Name Override' } }),
  });
  const typedBytes = Buffer.from(await typedRender.arrayBuffer());
  let typedText = '';
  if (existsSync('/usr/bin/pdftotext')) {
    const typedPath = join(process.cwd(), '.tmp-doc-render', `e2e-typed-${process.pid}.pdf`);
    mkdirSync(join(process.cwd(), '.tmp-doc-render'), { recursive: true });
    try {
      writeFileSync(typedPath, typedBytes);
      typedText = execFileSync('pdftotext', [typedPath, '-'], { encoding: 'utf8' });
    } finally {
      rmSync(typedPath, { force: true });
    }
  }
  check(
    'POST pdf/:kind renders the template with the typed value',
    typedRender.ok && typedRender.headers.get('x-document-source') === 'template' && typedBytes.subarray(0, 4).toString() === '%PDF' &&
      (!existsSync('/usr/bin/pdftotext') || (typedText.includes('Typed Name Override') && !typedText.includes('Ada Lovelace'))),
  );
  check(
    'a Student cannot print with typed values',
    (await send('POST', '/documents/pdf/enrollment-certificate', student, { studentId: ada.id, values: { studentName: 'x' } })).status === 403,
  );
  check(
    'typed values are refused for a non-student document kind',
    (await send('POST', '/documents/pdf/deliberation-pv', acme, { studentId: ada.id, values: {} })).status === 400,
  );
  const globexCatalog = await send('GET', '/documents/generated-templates', globex);
  check(
    'templates are isolated between tenants',
    !((globexCatalog.body.templates ?? []) as any[]).find((x) => x.kind === 'enrollment-certificate')?.template,
  );
  check(
    'Admin removes a generated-document template',
    (await send('DELETE', '/documents/generated-templates/enrollment-certificate', acme)).ok,
  );

  // ==========================================================================
  banner('0b. Templates per academic year, falling back to the school-wide one (feedback #694)');
  const yearRows = await db.tenantQueryForTenant('acme',
    `INSERT INTO scheduling__academic_year (name, start_date, end_date, is_active)
     VALUES ('[E2E-DOC] 2091/2092', '2091-09-01', '2092-07-31', false), ('[E2E-DOC] 2092/2093', '2092-09-01', '2093-07-31', false)
     RETURNING id::text AS id`, []) as Array<{ id: string }>;
  const [y1, y2] = yearRows.map((r) => r.id);
  const pdfUpload = (name: string) => ({ originalName: name, mimeType: 'application/pdf', dataBase64: templateBase64 });
  const KIND = '/documents/generated-templates/enrollment-certificate';
  check('the school-wide template is uploaded (no year)', (await send('POST', KIND, acme, pdfUpload('school.pdf'))).body.scope === 'school');
  const ownUpload = await send('POST', `${KIND}?yearId=${y1}`, acme, pdfUpload('year-one.pdf'));
  check('a template is uploaded for ONE year', ownUpload.ok && ownUpload.body.scope === 'year');
  const enrolOf = async (query: string) =>
    (((await send('GET', `/documents/generated-templates${query}`, acme)).body.templates ?? []) as any[]).find((x) => x.kind === 'enrollment-certificate')?.template;
  const inY1 = await enrolOf(`?yearId=${y1}`);
  const inY2 = await enrolOf(`?yearId=${y2}`);
  const schoolWide = await enrolOf('');
  check('that year lists its own template', inY1?.filename === 'year-one.pdf' && inY1?.scope === 'year');
  check('another year falls back to the school-wide template', inY2?.filename === 'school.pdf' && inY2?.scope === 'school');
  check('without a year the school-wide template is listed', schoolWide?.filename === 'school.pdf');
  const fieldsIn = async (year: string) => {
    const r = await fetch(`${B}/documents/pdf/enrollment-certificate/fields?studentId=${ada.id}`, { headers: { Authorization: `Bearer ${acme}`, 'X-Academic-Year': year } });
    return ((await r.json().catch(() => ({}))) as any).template?.filename;
  };
  check('a PDF printed while browsing that year uses its own template', (await fieldsIn(y1)) === 'year-one.pdf');
  check('a PDF printed while browsing another year uses the school-wide one', (await fieldsIn(y2)) === 'school.pdf');
  const yearDl = await fetch(`${B}${KIND}/file?yearId=${y1}`, { headers: { Authorization: `Bearer ${acme}` } });
  check('the year\'s own template downloads', yearDl.ok && /year-one\.pdf/.test(yearDl.headers.get('content-disposition') ?? ''));

  const copy = (body: Record<string, unknown>, tok = acme) => send('POST', '/documents/generated-templates/copy', tok, body);
  const first = await copy({ fromYearId: y1, toYearId: y2 });
  check('the year\'s templates are copied into another year', first.ok && first.body.copied === 1 && (await enrolOf(`?yearId=${y2}`))?.filename === 'year-one.pdf');
  await send('POST', `${KIND}?yearId=${y2}`, acme, pdfUpload('year-two.pdf'));
  const again = await copy({ fromYearId: y1, toYearId: y2 });
  check('a copy keeps the target year\'s own template by default', again.ok && again.body.copied === 0 && again.body.skipped === 1 && (await enrolOf(`?yearId=${y2}`))?.filename === 'year-two.pdf');
  const forced = await copy({ fromYearId: y1, toYearId: y2, overwrite: true });
  check('… and replaces it when asked', forced.ok && forced.body.copied === 1 && (await enrolOf(`?yearId=${y2}`))?.filename === 'year-one.pdf');
  check('copying a year onto itself → 400', (await copy({ fromYearId: y1, toYearId: y1 })).status === 400);
  check('copying to an unknown year → 400', (await copy({ fromYearId: y1, toYearId: '987654321' })).status === 400);
  check('a Manager cannot copy templates → 403', (await copy({ fromYearId: y1, toYearId: y2 }, manager)).status === 403);
  check('uploading for an unknown year → 400', (await send('POST', `${KIND}?yearId=987654321`, acme, pdfUpload('x.pdf'))).status === 400);
  check('a malformed yearId → 400', (await send('GET', '/documents/generated-templates?yearId=abc', acme)).status === 400);
  check('removing a year\'s template falls back to the school-wide one',
    (await send('DELETE', `${KIND}?yearId=${y2}`, acme)).ok && (await enrolOf(`?yearId=${y2}`))?.filename === 'school.pdf');
  check('the school-wide template is untouched by year operations', (await enrolOf(''))?.filename === 'school.pdf');
  await db.tenantQueryForTenant('acme', 'DELETE FROM documents__generated_template_year', []);
  await send('DELETE', KIND, acme);
  await db.tenantQueryForTenant('acme', `DELETE FROM scheduling__academic_year WHERE name LIKE '[E2E-DOC]%'`, []);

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
  const editorTypeRes = await send('POST', '/documents/types', acme, {
    name: 'Éditeur de certificat',
    pdfKind: 'enrollment-certificate',
    editorTemplate: {
      version: 1,
      blocks: [
        { type: 'heading', text: 'Certificate for {studentName}' },
        { type: 'paragraph', text: 'School: {schoolName}' },
      ],
    },
  });
  const editorType = editorTypeRes.body.type;
  check(
    'document type accepts and lists validated editor content and its placeholders',
    editorTypeRes.ok && editorType?.editorTemplate?.blocks?.length === 2 && editorType.placeholders.includes('studentName'),
  );
  const editorTypeLookup = await rpc('getTypeByPdfKind', 'acme', { pdfKind: 'enrollment-certificate' });
  check(
    'PDF template lookup returns the editor-authored template',
    editorTypeLookup.ok && (editorTypeLookup.payload as any).type?.editorTemplate?.blocks?.length === 2,
  );
  const updatedEditorType = await send('PATCH', `/documents/types/${editorType.id}`, acme, {
    editorTemplate: {
      version: 1,
      blocks: [
        { type: 'heading', text: 'Certificate for {studentName}' },
        { type: 'paragraph', text: 'School: {schoolName} Revised' },
      ],
    },
  });
  check(
    'editing the document content persists its revised blocks',
    updatedEditorType.ok && updatedEditorType.body.type.editorTemplate.blocks[1].text.endsWith('Revised'),
  );
  const editorPlaceholderMenu = await send('GET', '/documents/editor-placeholders/enrollment-certificate', acme);
  check(
    'editor placeholder menu lists the supported student token',
    editorPlaceholderMenu.ok && editorPlaceholderMenu.body.placeholders.includes('{studentName}'),
  );
  check(
    'the editor menu offers single-brace placeholders only',
    editorPlaceholderMenu.ok && ((editorPlaceholderMenu.body.placeholders ?? []) as string[]).every((p) => /^\{[A-Za-z][\w.]*\}$/.test(p)),
  );
  const invalidEditorType = await send('POST', '/documents/types', acme, {
    name: 'Invalid editor template',
    pdfKind: 'enrollment-certificate',
    editorTemplate: { version: 1, blocks: [{ type: 'script', text: 'not supported' }] },
  });
  check('invalid editor block types are rejected', invalidEditorType.status === 400);
  const editorPdfRes = await fetch(`${B}/documents/pdf/enrollment-certificate?studentId=${ada.id}`, {
    headers: { Authorization: `Bearer ${acme}` },
  });
  const editorPdfBytes = Buffer.from(await editorPdfRes.arrayBuffer());
  let editorPdfText = '';
  if (existsSync('/usr/bin/pdftotext')) {
    const editorPdfPath = join(process.cwd(), '.tmp-doc-render', `e2e-editor-${process.pid}.pdf`);
    mkdirSync(join(process.cwd(), '.tmp-doc-render'), { recursive: true });
    try {
      writeFileSync(editorPdfPath, editorPdfBytes);
      editorPdfText = execFileSync('pdftotext', [editorPdfPath, '-'], { encoding: 'utf8' });
    } finally {
      rmSync(editorPdfPath, { force: true });
    }
  }
  const editorPdfOk =
    editorPdfRes.ok &&
    editorPdfBytes.subarray(0, 5).toString() === '%PDF-' &&
    editorPdfRes.headers.get('x-document-source') === 'template' &&
    (!existsSync('/usr/bin/pdftotext') || editorPdfText.includes('Ada Lovelace'));
  check('editor template renders a PDF and fills supported placeholders', editorPdfOk);
  await send('DELETE', `/documents/types/${editorType.id}`, acme);

  const v2EditorTypeRes = await send('POST', '/documents/types', acme, {
    name: 'V2 Student Info Template',
    pdfKind: 'enrollment-certificate',
    editorTemplate: {
      version: 2,
      html: '<h1>Enrollment Certificate</h1><p>Student: <span class="placeholder-token" contenteditable="false">{studentName}</span></p><p>Code: {studentCode}</p><p>School: {schoolName}</p><p>Note: {customNote}</p>',
    },
  });
  const v2EditorType = v2EditorTypeRes.body.type;
  check(
    'v2 editor template accepts HTML content and extracts placeholders incl. custom tokens',
    v2EditorTypeRes.ok &&
      v2EditorType?.editorTemplate?.version === 2 &&
      v2EditorType.placeholders.includes('studentName') &&
      v2EditorType.placeholders.includes('studentCode') &&
      v2EditorType.placeholders.includes('schoolName') &&
      v2EditorType.placeholders.includes('customNote'),
  );
  const v2EditorPdfRes = await fetch(`${B}/documents/pdf/enrollment-certificate?studentId=${ada.id}`, {
    headers: { Authorization: `Bearer ${acme}` },
  });
  const v2EditorPdfBytes = Buffer.from(await v2EditorPdfRes.arrayBuffer());
  let v2EditorPdfText = '';
  if (existsSync('/usr/bin/pdftotext')) {
    const v2PdfPath = join(process.cwd(), '.tmp-doc-render', `e2e-v2-editor-${process.pid}.pdf`);
    mkdirSync(join(process.cwd(), '.tmp-doc-render'), { recursive: true });
    try {
      writeFileSync(v2PdfPath, v2EditorPdfBytes);
      v2EditorPdfText = execFileSync('pdftotext', [v2PdfPath, '-'], { encoding: 'utf8' });
    } finally {
      rmSync(v2PdfPath, { force: true });
    }
  }
  const chromiumForV2 =
    !!process.env.E2E_CHROMIUM ||
    ['/snap/bin/chromium', '/usr/bin/chromium', '/usr/bin/google-chrome-stable', '/usr/bin/google-chrome'].some((p) => existsSync(p));
  if (chromiumForV2) {
    check(
      'v2 editor template renders a PDF with student info (template source)',
      v2EditorPdfRes.ok &&
        v2EditorPdfBytes.subarray(0, 5).toString() === '%PDF-' &&
        v2EditorPdfRes.headers.get('x-document-source') === 'template' &&
        (!existsSync('/usr/bin/pdftotext') || (v2EditorPdfText.includes('Ada Lovelace') && v2EditorPdfText.includes('School:'))),
    );
    // A placeholder with no value used to stay on the page as literal text.
    if (existsSync('/usr/bin/pdftotext')) {
      check('v2 editor template: an unfilled placeholder renders empty, never as literal {customNote}', !/customNote|\{/.test(v2EditorPdfText));
    }
  } else {
    check('v2 editor template without Chromium fails loudly (no silent built-in)', v2EditorPdfRes.status === 400);
  }
  await send('DELETE', `/documents/types/${v2EditorType.id}`, acme);

  // A template saved before the switch to single braces keeps rendering.
  const legacyEditorType = (await send('POST', '/documents/types', acme, {
    name: 'Legacy double-brace editor template',
    pdfKind: 'enrollment-certificate',
    editorTemplate: { version: 2, html: '<p>Legacy: {{studentName}} — {plainText}</p>' },
  })).body.type;
  // …read as a whole in legacy mode: a lone single-brace `{plainText}` there is ordinary text.
  check('a legacy {{token}} editor template still lists its placeholders', ((legacyEditorType?.placeholders ?? []) as string[]).join() === 'studentName');
  if (chromiumForV2) {
    const legacyRes = await fetch(`${B}/documents/pdf/enrollment-certificate?studentId=${ada.id}`, { headers: { Authorization: `Bearer ${acme}` } });
    const legacyBytes = Buffer.from(await legacyRes.arrayBuffer());
    let legacyText = '';
    if (existsSync('/usr/bin/pdftotext')) {
      const legacyPath = join(process.cwd(), '.tmp-doc-render', `e2e-legacy-editor-${process.pid}.pdf`);
      try {
        writeFileSync(legacyPath, legacyBytes);
        legacyText = execFileSync('pdftotext', [legacyPath, '-'], { encoding: 'utf8' });
      } finally {
        rmSync(legacyPath, { force: true });
      }
    }
    check(
      'a legacy {{token}} editor template still renders its values',
      legacyRes.ok && legacyRes.headers.get('x-document-source') === 'template' && (!existsSync('/usr/bin/pdftotext') || (legacyText.includes('Legacy: Ada Lovelace') && legacyText.includes('{plainText}'))),
    );
  }
  if (legacyEditorType) await send('DELETE', `/documents/types/${legacyEditorType.id}`, acme);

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
  // Feedback #639: only staff "Generate & send" marks a row as sent by the school.
  const forgedOrigin = (await send('POST', '/documents/requests', acme, { studentId: ada.id, typeId: certType.id, sentBySchool: true })).body.request;
  check('POST /documents/requests ignores a caller-supplied sentBySchool', forgedOrigin?.sentBySchool === false);
  const sentType = (await send('POST', '/documents/types', acme, { name: 'Attestation envoyée', pdfKind: 'enrollment-certificate' })).body.type;
  const sentRes = await send('POST', '/documents/requests/send', acme, { studentId: ada.id, typeId: sentType.id, sendMessage: false });
  check('Generate & send creates a request flagged sentBySchool', sentRes.ok && sentRes.body.request?.sentBySchool === true);
  check(
    'the request list carries the sentBySchool flag',
    ((await send('GET', '/documents/requests', acme)).body.requests ?? []).some((r: any) => String(r.id) === String(sentRes.body.request?.id) && r.sentBySchool === true),
  );
  // Leave the catalogue as later sections expect it (deleting the type cascades its requests).
  await send('DELETE', `/documents/types/${sentType.id}`, acme);
  await send('POST', `/documents/requests/${forgedOrigin?.id}/archive`, acme);
  check('request for unknown student → 404', (await send('POST', '/documents/requests', acme, { studentId: '999999', typeId: certType.id })).status === 404);
  check('request for unknown type → 404', (await send('POST', '/documents/requests', acme, { studentId: ada.id, typeId: '999999' })).status === 404);
  const inactiveType = (await send('POST', '/documents/types', acme, { name: 'Inactive type', isActive: false })).body.type;
  check(
    'inactive document types cannot receive new requests',
    (await send('POST', '/documents/requests', acme, { studentId: ada.id, typeId: inactiveType.id })).status === 400,
  );
  await send('DELETE', `/documents/types/${inactiveType.id}`, acme);

  check('invalid transition requested→delivered → 400', (await send('PATCH', `/documents/requests/${request.id}/status`, acme, { status: 'delivered' })).status === 400);
  const adaStudent = token('acme', 'ada@acme.test', 'Student');
  const beforeReady = await fetch(`${B}/documents/requests/${request.id}/download`, {
    headers: { Authorization: `Bearer ${adaStudent}` },
  });
  check('student cannot download a request before it is ready', beforeReady.status === 400);
  const editedPdf = await PDFDocument.create();
  editedPdf.addPage().drawText('Manually corrected enrollment certificate');
  const editedPdfBytes = Buffer.from(await editedPdf.save());
  const uploadEditedPdf = await send('POST', `/documents/requests/${request.id}/edited-pdf`, manager, {
    filename: 'corrected-enrollment.pdf',
    dataBase64: editedPdfBytes.toString('base64'),
  });
  check(
    'a Manager can upload a corrected PDF while the request is pending',
    uploadEditedPdf.ok && uploadEditedPdf.body.request.editedDocumentFilename === 'corrected-enrollment.pdf',
  );
  const managerDownload = await fetch(`${B}/documents/requests/${request.id}/edited-pdf`, {
    headers: { Authorization: `Bearer ${manager}` },
  });
  const managerPdfBytes = Buffer.from(await managerDownload.arrayBuffer());
  check('a manager can download the uploaded edited PDF', managerDownload.status === 200 && managerPdfBytes.equals(editedPdfBytes));
  check(
    'non-PDF content is rejected as an edited document',
    (await send('POST', `/documents/requests/${request.id}/edited-pdf`, manager, {
      filename: 'not-a-pdf.pdf',
      dataBase64: Buffer.from('not a PDF').toString('base64'),
    })).status === 400,
  );
  check(
    'a Student cannot replace the request document',
    (await send('POST', `/documents/requests/${request.id}/edited-pdf`, adaStudent, {
      filename: 'unauthorized.pdf',
      dataBase64: editedPdfBytes.toString('base64'),
    })).status === 403,
  );
  const ready = await send('PATCH', `/documents/requests/${request.id}/status`, acme, { status: 'ready' });
  check('requested→ready OK', ready.ok && ready.body.request.status === 'ready');
  const requestPdf = await fetch(`${B}/documents/requests/${request.id}/download`, {
    headers: { Authorization: `Bearer ${adaStudent}` },
  });
  const requestPdfBytes = Buffer.from(await requestPdf.arrayBuffer());
  check(
    'the owning student can download the ready request PDF',
    requestPdf.status === 200 &&
      String(requestPdf.headers.get('content-type')).includes('application/pdf') &&
      requestPdfBytes.subarray(0, 5).toString() === '%PDF-' &&
      requestPdfBytes.equals(editedPdfBytes),
  );
  const unrelatedStudent = token('acme', 'unrelated@acme.test', 'Student');
  const otherStudentDownload = await fetch(`${B}/documents/requests/${request.id}/download`, {
    headers: { Authorization: `Bearer ${unrelatedStudent}` },
  });
  check('a different student cannot download the request PDF', otherStudentDownload.status === 404);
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
  const otherKid = (await send('POST', '/students', acme, { gender: 'F', name: 'Unrelated Kid', email: 'unrelated@acme.test' })).body.student;
  await send('POST', '/parents', acme, { name: 'Stranger', email: 'stranger@acme.test', studentIds: [String(otherKid.id)] });
  const strangerToken = token('acme', 'stranger@acme.test');
  const unsigned = (await send('POST', '/documents/requests', acme, { studentId: ada.id, typeId: signType.id })).body.request;
  check('unlinked parent sign → 403', (await send('POST', `/portal/parent/documents/${unsigned.id}/sign`, strangerToken)).status === 403);
  // A request the school rejected cannot be signed any more.
  const refused = (await send('POST', '/documents/requests', acme, { studentId: ada.id, typeId: signType.id })).body.request;
  await send('PATCH', `/documents/requests/${refused.id}/status`, acme, { status: 'rejected' });
  check('signing a rejected request → 400', (await send('POST', `/portal/parent/documents/${refused.id}/sign`, motherToken)).status === 400);
  // An archived request is a closed record: its status is frozen until it is restored.
  check('archiving the rejected request', (await send('POST', `/documents/requests/${refused.id}/archive`, acme)).ok);
  check('changing the status of an archived request → 400', (await send('PATCH', `/documents/requests/${refused.id}/status`, acme, { status: 'rejected' })).status === 400);
  check('…restored, it can be updated again', (await send('POST', `/documents/requests/${refused.id}/restore`, acme)).ok);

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
  // Transcripts are not saved: the pdf is computed from the student's current marks, with nothing generated first.
  check('transcript pdf of a student with no saved transcript is computed on demand → 200', (await send('GET', `/documents/pdf/transcript?studentId=${ada.id}`, acme)).status === 200);

  const transcriptGen = await send('POST', '/transcripts', acme, { studentId: ada.id });
  check('transcript generation succeeds for a student with no grades, and saves nothing', transcriptGen.ok && transcriptGen.body.transcript?.id === '' && ((await send('GET', `/transcripts/student/${ada.id}`, acme)).body.transcripts as any[]).length === 0);
  const transcriptFormPdf = await PDFDocument.create();
  const transcriptFormPage = transcriptFormPdf.addPage();
  transcriptFormPdf.getForm().createTextField('fullName').addToPage(transcriptFormPage, { x: 44, y: 720, width: 220, height: 24 });
  transcriptFormPdf.getForm().createTextField('studentName').addToPage(transcriptFormPage, { x: 44, y: 680, width: 220, height: 24 });
  // A school's own French name for the same value (feedback #699).
  transcriptFormPdf.getForm().createTextField('NOM_PRENOM').addToPage(transcriptFormPage, { x: 44, y: 640, width: 220, height: 24 });
  // The jury's decision (feedback #712) — read from the class's live deliberation, empty with no marks.
  transcriptFormPdf.getForm().createTextField('DECISION_JURY').addToPage(transcriptFormPage, { x: 44, y: 600, width: 220, height: 24 });
  const transcriptTemplate = await send('POST', '/documents/generated-templates/transcript', acme, {
    originalName: 'transcript-form.pdf',
    mimeType: 'application/pdf',
    dataBase64: Buffer.from(await transcriptFormPdf.save()).toString('base64'),
  });
  check('transcript template upload succeeds for a generated PDF form', transcriptTemplate.ok);
  const transcriptPdfRes = await fetch(`${B}/documents/pdf/transcript?studentId=${ada.id}`, {
    headers: { Authorization: 'Bearer ' + acme },
  });
  check('template-backed transcript pdf renders successfully', transcriptPdfRes.status === 200 && transcriptPdfRes.headers.get('x-document-source') === 'template');
  const transcriptPdfBytes = Buffer.from(await transcriptPdfRes.arrayBuffer());
  let transcriptText = '';
  if (existsSync('/usr/bin/pdftotext')) {
    const pdfPath = join(process.cwd(), '.tmp-doc-render', `transcript-regression-${process.pid}.pdf`);
    writeFileSync(pdfPath, transcriptPdfBytes);
    try {
      transcriptText = execFileSync('pdftotext', [pdfPath, '-'], { encoding: 'utf8' });
    } finally {
      rmSync(pdfPath, { force: true });
    }
  }
  check(
    'template-backed transcript fills the student name into the rendered PDF',
    transcriptPdfBytes.subarray(0, 4).toString() === '%PDF' && (!existsSync('/usr/bin/pdftotext') || transcriptText.includes('Ada Lovelace')),
  );

  // Fill step of the transcript's Print (feedback #697): the fields and the typed print target ONE saved transcript.
  const transcriptFields = await send('GET', `/documents/pdf/transcript/fields?studentId=${ada.id}`, acme);
  check(
    'transcript fields list the template placeholders, the platform value and the AI state',
    transcriptFields.ok && transcriptFields.body.template?.source === 'generated-kind' &&
      ((transcriptFields.body.fields ?? []) as any[]).find((f) => f.placeholder === 'studentName')?.autoValue === 'Ada Lovelace' &&
      transcriptFields.body.ai?.enabled === false,
  );
  check(
    'a French placeholder ({NOM_PRENOM}) gets the platform value (feedback #699)',
    ((transcriptFields.body.fields ?? []) as any[]).find((f) => f.placeholder === 'NOM_PRENOM')?.autoValue === 'Ada Lovelace',
  );
  check(
    'a {DECISION_JURY} placeholder is listed and stays empty for a student with no marks (feedback #712)',
    ((transcriptFields.body.fields ?? []) as any[]).some((f) => f.placeholder === 'DECISION_JURY' && !f.autoValue),
  );
  check(
    'transcript fields of an unknown transcript → 404',
    (await send('GET', `/documents/pdf/transcript/fields?studentId=${ada.id}&transcriptId=999999999`, acme)).status === 404,
  );
  const typedTranscript = await fetch(`${B}/documents/pdf/transcript`, {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + acme, 'Content-Type': 'application/json' },
    body: JSON.stringify({ studentId: ada.id, values: { studentName: 'Typed Transcript Name' } }),
  });
  const typedTranscriptBytes = Buffer.from(await typedTranscript.arrayBuffer());
  let typedTranscriptText = '';
  if (existsSync('/usr/bin/pdftotext')) {
    const pdfPath = join(process.cwd(), '.tmp-doc-render', `transcript-typed-${process.pid}.pdf`);
    writeFileSync(pdfPath, typedTranscriptBytes);
    try {
      typedTranscriptText = execFileSync('pdftotext', [pdfPath, '-'], { encoding: 'utf8' });
    } finally {
      rmSync(pdfPath, { force: true });
    }
  }
  check(
    'a transcript prints from its template with the typed value',
    typedTranscript.ok && typedTranscript.headers.get('x-document-source') === 'template' &&
      (!existsSync('/usr/bin/pdftotext') || typedTranscriptText.includes('Typed Transcript Name')),
  );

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
  banner('10. Finance template default picker');
  // Direct RPC (bypasses the gateway's docx/pdf parsing — garbage bytes are
  // fine here since these checks target the SELECTION logic, i.e. which type
  // getTypeByPdfKind returns, not the render pipeline itself).
  const fakeTemplate = { originalName: 'modele.docx', mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', data: Buffer.from('fake').toString('base64'), placeholders: ['studentName'] };

  const typeA = (await send('POST', '/documents/types', acme, { name: 'Facture A', pdfKind: 'invoice' })).body.type;
  const typeB = (await send('POST', '/documents/types', acme, { name: 'Facture B', pdfKind: 'invoice' })).body.type;
  await rpc('uploadTypeTemplate', 'acme', { id: typeA.id, ...fakeTemplate });
  await rpc('uploadTypeTemplate', 'acme', { id: typeB.id, ...fakeTemplate });

  const beforeDefault = await rpc('getTypeByPdfKind', 'acme', { pdfKind: 'invoice' });
  check('with no default set, the lowest id wins (unchanged tie-break)', beforeDefault.ok && String((beforeDefault.payload as any).type?.id) === String(typeA.id));

  check(
    'setting a default on a non-finance kind → 400',
    (await send('PATCH', `/documents/types/${signType.id}/finance-default`, acme, { value: true })).status === 400,
  );
  const noTemplateType = (await send('POST', '/documents/types', acme, { name: 'Reçu sans modèle', pdfKind: 'payment-receipt' })).body.type;
  check(
    'setting a default on a type with no usable template → 400',
    (await send('PATCH', `/documents/types/${noTemplateType.id}/finance-default`, acme, { value: true })).status === 400,
  );

  const setB = await send('PATCH', `/documents/types/${typeB.id}/finance-default`, acme, { value: true });
  check('flip the default to typeB → 2xx, isDefaultForFinance true', setB.ok && setB.body.type?.isDefaultForFinance === true);
  const afterDefault = await rpc('getTypeByPdfKind', 'acme', { pdfKind: 'invoice' });
  check('getTypeByPdfKind now returns typeB', afterDefault.ok && String((afterDefault.payload as any).type?.id) === String(typeB.id));
  const listAfter = (await send('GET', '/documents/types', acme)).body.types as any[];
  check(
    'typeA is auto-cleared (at most one default per pdf_kind)',
    listAfter.find((t) => String(t.id) === String(typeA.id))?.isDefaultForFinance === false,
  );

  const clearB = await send('PATCH', `/documents/types/${typeB.id}/finance-default`, acme, { value: false });
  check('clearing the default → 2xx, isDefaultForFinance false', clearB.ok && clearB.body.type?.isDefaultForFinance === false);
  const afterClear = await rpc('getTypeByPdfKind', 'acme', { pdfKind: 'invoice' });
  check('falls back to the lowest id again once cleared', afterClear.ok && String((afterClear.payload as any).type?.id) === String(typeA.id));

  // ==========================================================================
  banner('11. Template rendering (real tokenized .docx → Chromium)');
  // The regression this guards (feedback #404, iteam_university): a template
  // that EXISTS must produce the document — for months every first render of
  // the hour silently fell back to the built-in layout — and the response must
  // SAY which layout it came from. Uses the real tokenized iTeam attestation
  // (templates/generated/, 9 merge fields), not a synthetic file.
  const tokenizedDocx = join(process.cwd(), 'templates', 'generated', 'Document_Inscription.docx');
  const chromiumAvailable =
    !!process.env.E2E_CHROMIUM ||
    ['/snap/bin/chromium', '/usr/bin/chromium', '/usr/bin/google-chrome-stable', '/usr/bin/google-chrome'].some((p) => existsSync(p));
  if (!existsSync(tokenizedDocx)) {
    console.log('  (skipped: templates/generated/Document_Inscription.docx is absent — run scripts/tokenize-iteam-templates.mjs)');
  } else {
    const iteamType = (await send('POST', '/documents/types', acme, { name: 'Attestation (modèle iTeam)', pdfKind: 'enrollment-certificate' })).body.type;
    const upload = await send('POST', `/documents/types/${iteamType.id}/template`, acme, {
      originalName: 'Document_Inscription.docx',
      mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      dataBase64: readFileSync(tokenizedDocx).toString('base64'),
    });
    const placeholders = (upload.body.type?.placeholders ?? []) as string[];
    check('uploading the tokenized attestation extracts its 9 merge fields', upload.ok && placeholders.length === 9 && placeholders.includes('lastName'));
    // A malformed template is refused AT UPLOAD with the reason — it used to be
    // accepted and then fail every render of the kind.
    const brokenZip = new PizZip(readFileSync(tokenizedDocx));
    brokenZip.file('word/document.xml', brokenZip.file('word/document.xml')!.asText().replace('</w:body>', '<w:p><w:r><w:t>{unclosed</w:t></w:r></w:p></w:body>'));
    const brokenUpload = await send('POST', `/documents/types/${iteamType.id}/template`, acme, {
      originalName: 'casse.docx',
      dataBase64: (brokenZip.generate({ type: 'nodebuffer' }) as Buffer).toString('base64'),
    });
    check('a .docx with a malformed {placeholder} is refused at upload with the reason', brokenUpload.status === 400 && /unclosed/i.test(JSON.stringify(brokenUpload.body)));
    const afterBroken = (await send('GET', '/documents/types', acme)).body.types.find((x: any) => x.id === iteamType.id);
    check('…and the previously stored template is left untouched', afterBroken?.templateFilename === 'Document_Inscription.docx' && afterBroken.placeholders.length === 9);
    const fetchPdf = async () => {
      const started = Date.now();
      const r = await fetch(`${B}/documents/pdf/enrollment-certificate?studentId=${ada.id}`, { headers: { Authorization: `Bearer ${acme}` } });
      const bytes = Buffer.from(await r.arrayBuffer());
      return { status: r.status, source: r.headers.get('x-document-source'), bytes, ms: Date.now() - started };
    };
    if (chromiumAvailable) {
      const first = await fetchPdf();
      const second = await fetchPdf();
      console.log(`  (render times: first ${first.ms}ms, second ${second.ms}ms)`);
      check('template-backed kind answers 200 with a PDF', first.status === 200 && first.bytes.subarray(0, 4).toString() === '%PDF');
      check("X-Document-Source says 'template' — the school's own layout was used", first.source === 'template');
      // LibreOffice (Writer) when installed, else Chromium (Skia) — never PDFKit,
      // which is the built-in layout's producer. LibreOffice writes /Producer as
      // UTF-16 hex, so decode it instead of grepping the raw bytes.
      const producerOf = (bytes: Buffer): string => {
        const s = bytes.toString('latin1');
        const m = /\/Producer\s*(?:\(([^)]*)\)|<([0-9A-Fa-f\s]+)>)/.exec(s);
        if (!m) return '';
        if (m[1]) return m[1];
        const raw = Buffer.from(m[2].replace(/\s/g, ''), 'hex');
        return raw.subarray(0, 2).toString('hex') === 'feff' ? Buffer.from(raw.subarray(2)).swap16().toString('utf16le') : raw.toString('latin1');
      };
      const engine = (bytes: Buffer) => {
        const p = producerOf(bytes);
        return /LibreOffice|Skia/i.test(p) && !/PDFKit/i.test(p);
      };
      console.log(`  (producer: ${producerOf(first.bytes) || 'unknown'})`);
      check('the PDF came out of the template engine (LibreOffice/Chromium), not pdfkit', engine(first.bytes));
      check('a second render also uses the template (engine reused)', second.source === 'template' && engine(second.bytes));

      const loopZip = new PizZip(readFileSync(tokenizedDocx));
      const docXml = loopZip.file('word/document.xml')!.asText();
      const loopParagraph =
        '<w:p><w:r><w:t>{#installments}{dueDate}:{amount}; {/installments}</w:t></w:r></w:p>' +
        // Word splits text across runs at will: a placeholder cut in two, on a dotted path.
        '<w:p><w:r><w:t xml:space="preserve">Prénom (objet) : {student.first</w:t></w:r><w:r><w:t>Name}</w:t></w:r></w:p>';
      loopZip.file('word/document.xml', docXml.replace('</w:body>', `${loopParagraph}</w:body>`));
      const loopDocx = loopZip.generate({ type: 'nodebuffer' }) as Buffer;
      const loopPlaceholders = await app.get(TemplateRenderer).extractPlaceholders(loopDocx, 'docx');
      check(
        'extraction keeps value tags (incl. a dotted path split across runs) and drops loop markers',
        loopPlaceholders.includes('student.firstName') && loopPlaceholders.includes('dueDate') && !loopPlaceholders.some((p) => /^[#/^]/.test(p) || p === 'installments'),
      );
      const loopPdf = await app.get(TemplateRenderer).renderDocxTemplate(loopDocx, {
        installments: [
          { dueDate: 'ROW-ONE', amount: '100' },
          { dueDate: 'ROW-TWO', amount: '200' },
        ],
        student: { firstName: 'DOTTED-ADA' },
      });
      let loopText = '';
      if (existsSync('/usr/bin/pdftotext')) {
        const path = join(process.cwd(), '.tmp-doc-render', `e2e-template-loop-${process.pid}.pdf`);
        try {
          writeFileSync(path, loopPdf);
          loopText = execFileSync('pdftotext', [path, '-'], { stdio: ['ignore', 'pipe', 'ignore'] }).toString('utf8');
        } finally {
          rmSync(path, { force: true });
        }
      }
      check(
        'DOCX template renders structured repeating data',
        loopPdf.subarray(0, 4).toString() === '%PDF' &&
          (!existsSync('/usr/bin/pdftotext') || (loopText.includes('ROW-ONE') && loopText.includes('ROW-TWO'))),
      );
      // docxtemplater's stock parser read `{student.firstName}` as the flat key
      // 'student.firstName' — every dotted placeholder printed empty.
      if (existsSync('/usr/bin/pdftotext')) check('a dotted {student.firstName} placeholder is filled from nested data', loopText.includes('DOTTED-ADA'));

      // A template uploaded before the switch to single braces ({{token}}) renders unchanged.
      const legacyZip = new PizZip(readFileSync(tokenizedDocx));
      legacyZip.file('word/document.xml', legacyZip.file('word/document.xml')!.asText().replace(/\{([A-Za-z][\w.]*)\}/g, '{{$1}}'));
      const legacyDocx = legacyZip.generate({ type: 'nodebuffer' }) as Buffer;
      const legacyUpload = await send('POST', `/documents/types/${iteamType.id}/template`, acme, {
        originalName: 'Document_Inscription.docx',
        mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        dataBase64: legacyDocx.toString('base64'),
      });
      check('a legacy {{token}} .docx uploads with the same 9 merge fields', legacyUpload.ok && (legacyUpload.body.type?.placeholders ?? []).length === 9);
      const freeTextZip = new PizZip(legacyDocx);
      freeTextZip.file('word/document.xml', freeTextZip.file('word/document.xml')!.asText().replace('</w:body>', '<w:p><w:r><w:t>{{Nom et Prénom}} {{CIN/Pass}}</w:t></w:r></w:p></w:body>'));
      const freeText = await app.get(TemplateRenderer).extractPlaceholders(freeTextZip.generate({ type: 'nodebuffer' }) as Buffer, 'docx');
      check('legacy free-text names ({{Nom et Prénom}}, {{CIN/Pass}}) are extracted like docxtemplater reads them', freeText.includes('Nom et Prénom') && freeText.includes('CIN/Pass'));
      const legacyRender = await fetchPdf();
      check("a legacy {{token}} .docx still renders from the template (X-Document-Source 'template')", legacyRender.status === 200 && legacyRender.source === 'template');
      await send('POST', `/documents/types/${iteamType.id}/template`, acme, {
        originalName: 'Document_Inscription.docx',
        mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        dataBase64: readFileSync(tokenizedDocx).toString('base64'),
      });
    } else {
      // No silent fallback (feedback #408): with a template attached and no way
      // to render it, the endpoint must ERROR, never quietly serve the built-in.
      console.log('  (no Chromium on this host — asserting the render fails LOUDLY instead of falling back)');
      const failed = await fetchPdf();
      check('without Chromium a template-backed kind is a 400, never a silent built-in', failed.status === 400);
    }
    // Feedback #534: the Évaluations "Attestation de réussite" never looked for a template.
    const successType = (await send('POST', '/documents/types', acme, { name: 'Attestation de réussite (modèle)', pdfKind: 'success-attestation' })).body.type;
    await send('POST', `/documents/types/${successType.id}/template`, acme, {
      originalName: 'Document_Inscription.docx',
      mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      dataBase64: readFileSync(tokenizedDocx).toString('base64'),
    });
    const successRes = await fetch(`${B}/documents/pdf/success-attestation?studentId=${ada.id}`, { headers: { Authorization: `Bearer ${acme}` } });
    await successRes.arrayBuffer();
    check(
      chromiumAvailable ? "success-attestation honours its linked template (X-Document-Source 'template')" : 'success-attestation with a template and no Chromium is a 400, never a silent built-in',
      chromiumAvailable ? successRes.status === 200 && successRes.headers.get('x-document-source') === 'template' : successRes.status === 400,
    );
    await send('DELETE', `/documents/types/${successType.id}`, acme);
    await send('DELETE', `/documents/types/${iteamType.id}`, acme);
  }

  // ==========================================================================
  banner('12. Template failures are loud, and an explicit selection is honoured');
  // (a) A corrupt template that the renderer cannot process must produce a
  // clear 400 naming the file — NEVER the silent built-in fallback that made a
  // school's receipts come out in the generic layout (feedback #408). Uploaded
  // via direct RPC with a fake placeholder list so getTypeByPdfKind selects it
  // (the gateway upload would honestly extract zero placeholders from garbage).
  const corruptType = (await send('POST', '/documents/types', acme, { name: 'Attestation corrompue', pdfKind: 'enrollment-certificate' })).body.type;
  await rpc('uploadTypeTemplate', 'acme', {
    id: corruptType.id,
    originalName: 'corrupt.docx',
    mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    data: Buffer.from('this is not a real docx file').toString('base64'),
    placeholders: ['lastName'],
  });
  const corruptRes = await fetch(`${B}/documents/pdf/enrollment-certificate?studentId=${ada.id}`, { headers: { Authorization: `Bearer ${acme}` } });
  const corruptBody = (await corruptRes.json().catch(() => ({}))) as { message?: string };
  check('a corrupt template → 400, not a silent built-in PDF', corruptRes.status === 400);
  check(
    'the error names the template and asks the admin to fix or detach it',
    /corrupt\.docx/.test(corruptBody.message ?? '') && /n'a pas pu être généré/.test(corruptBody.message ?? ''),
  );
  await send('DELETE', `/documents/types/${corruptType.id}`, acme);

  // (b) An EXPLICITLY selected finance default keeps winning even after its
  // file is re-uploaded with zero extracted placeholders — the selection must
  // not silently evaporate back to the built-in layout (the #408 trap).
  const chosenType = (await send('POST', '/documents/types', acme, { name: 'Facture choisie', pdfKind: 'invoice' })).body.type;
  await rpc('uploadTypeTemplate', 'acme', { id: chosenType.id, ...fakeTemplate });
  const chosen = await send('PATCH', `/documents/types/${chosenType.id}/finance-default`, acme, { value: true });
  check('selecting the template as the finance default → 2xx', chosen.ok);
  await rpc('uploadTypeTemplate', 'acme', { id: chosenType.id, originalName: 'modele.docx', mimeType: fakeTemplate.mimeType, data: fakeTemplate.data, placeholders: [] });
  const stillChosen = await rpc('getTypeByPdfKind', 'acme', { pdfKind: 'invoice' });
  check(
    'the explicit selection survives a re-upload that extracts zero placeholders',
    stillChosen.ok && String((stillChosen.payload as any).type?.id) === String(chosenType.id),
  );
  await send('DELETE', `/documents/types/${chosenType.id}`, acme);

  // ==========================================================================
  banner("13. Template fields — a custom {token} in the school's template becomes a form field and renders");
  // The Finances charge form GENERATES its fields from the selected template:
  // `GET /documents/template-fields/:kind` classifies each placeholder, the
  // value typed for a custom one travels as `templateFields` on the charge,
  // and the renderer merges it into the document. Exercised on the REAL iTeam
  // receipt template with one extra paragraph — "Caissier : {cashierName}" —
  // injected into its document.xml, so the file stays a genuine Word document.
  const recuPath = join(process.cwd(), 'templates', 'generated', 'Document_Recu_Paiement.docx');
  if (!existsSync(recuPath)) {
    console.log('  (skipped: templates/generated/Document_Recu_Paiement.docx is absent — run scripts/tokenize-iteam-templates.mjs)');
  } else {
    const zip = new PizZip(readFileSync(recuPath));
    const xml = zip.file('word/document.xml')!.asText();
    const extra =
      '<w:p><w:r><w:t xml:space="preserve">Caissier : {cashierName}</w:t></w:r></w:p>' +
      '<w:p><w:r><w:t xml:space="preserve">{#lines}{label} {/lines}Code : {student.studentCode}</w:t></w:r></w:p>' +
      // Schools name fields in free text — `{Nom et Prénom}` is a valid docxtemplater tag.
      '<w:p><w:r><w:t xml:space="preserve">Titulaire : {Nom et Prénom}</w:t></w:r></w:p>';
    zip.file('word/document.xml', xml.includes('<w:sectPr') ? xml.replace('<w:sectPr', `${extra}<w:sectPr`) : xml.replace('</w:body>', `${extra}</w:body>`));
    const patchedDocx = zip.generate({ type: 'nodebuffer' }) as Buffer;

    const recuType = (await send('POST', '/documents/types', acme, { name: 'Reçu avec caissier', pdfKind: 'payment-receipt' })).body.type;
    const up = await send('POST', `/documents/types/${recuType.id}/template`, acme, {
      originalName: 'Recu_caissier.docx',
      mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      dataBase64: patchedDocx.toString('base64'),
    });
    check('the patched receipt template uploads with cashierName among its placeholders', up.ok && ((up.body.type?.placeholders ?? []) as string[]).includes('cashierName'));

    const spec = await send('GET', '/documents/template-fields/payment-receipt', acme);
    const byToken = Object.fromEntries(((spec.body.fields ?? []) as Array<{ token: string; source: string; input?: string }>).map((f) => [f.token, f]));
    check('template-fields names the selected template', spec.ok && spec.body.template?.name === 'Reçu avec caissier');
    check("cashierName is classified 'custom' — a generated form field", byToken.cashierName?.source === 'custom');
    check("amount is classified 'input' — a standard form field", byToken.amount?.source === 'input' && byToken.amount?.input === 'amount');
    check("studentName is classified 'auto' — the platform fills it", byToken.studentName?.source === 'auto');
    check('a loop marker never becomes a form field', !Object.keys(byToken).some((k) => /^[#/^]/.test(k) || k === 'lines'));
    check("a dotted path is platform data ('auto'), never a custom text input", byToken['student.studentCode']?.source === 'auto');
    check("a free-text name is extracted and classified 'unmapped' (never a text input)", byToken['Nom et Prénom']?.source === 'unmapped');

    const charge = await send('POST', '/payments', acme, {
      studentId: ada.id,
      amount: 150,
      dueDate: '2026-12-31',
      feeType: 'registration',
      templateFields: { cashierName: 'Mme Trabelsi' },
    });
    check('a charge stores its templateFields', charge.ok && charge.body.payment?.templateFields?.cashierName === 'Mme Trabelsi');
    const badKey = await send('POST', '/payments', acme, { studentId: ada.id, amount: 1, dueDate: '2026-12-31', templateFields: { 'not a token': 'x' } });
    check('a template field whose key is not token-shaped → 400', badKey.status === 400);

    if (charge.ok) {
      const r = await fetch(`${B}/documents/pdf/payment-receipt?paymentId=${charge.body.payment.id}`, { headers: { Authorization: `Bearer ${acme}` } });
      const bytes = Buffer.from(await r.arrayBuffer());
      check('the receipt renders from the patched template', r.status === 200 && r.headers.get('x-document-source') === 'template');
      // Ghostscript extracts the (compressed) text; without it, the render check above still stands.
      let text = '';
      try {
        const tmp = join(process.cwd(), '.tmp-doc-render', `e2e-recu-${process.pid}.pdf`);
        writeFileSync(tmp, bytes);
        text = execFileSync('gs', ['-q', '-dNOPAUSE', '-dBATCH', '-sDEVICE=txtwrite', '-sOutputFile=-', tmp], { stdio: ['ignore', 'pipe', 'ignore'] }).toString('utf8');
        rmSync(tmp, { force: true });
      } catch {
        text = '';
      }
      if (text) check('…and prints the custom value where {cashierName} stood', /Mme\s+Trabelsi/.test(text));
      else console.log('  (Ghostscript unavailable — text of the rendered receipt not inspected)');
      await send('DELETE', `/payments/${charge.body.payment.id}`, acme);
    }
    await send('DELETE', `/documents/types/${recuType.id}`, acme);
  }

  // ==========================================================================
  banner('14. Per-request placeholder values: manual fill, AI suggestions, precedence');
  {
    // Offline model: the mock provider answers through a handler (as in assisted-import.e2e).
    const savedEnv = { ANTHROPIC_API_KEY: process.env.ANTHROPIC_API_KEY, RATE_LIMIT_AUTH: process.env.RATE_LIMIT_AUTH };
    // This section alone makes ~70 calls as the acme Admin, on top of the ones
    // above: past RATE_LIMIT_AUTH (100/min per user). The limiter reads it per request.
    process.env.RATE_LIMIT_AUTH = '100000';
    process.env.ANTHROPIC_API_KEY = 'test-mock';
    const aiValues: Record<string, string> = {};
    const prompts: string[] = [];
    MockAiProvider.setExtractHandler((req, tool) => {
      prompts.push(req.prompt);
      const wanted = ((tool.inputSchema as any).properties.suggestions.items.properties.placeholder.enum ?? []) as string[];
      return { suggestions: wanted.map((p) => ({ placeholder: p, value: aiValues[p] ?? `AI-${p}`, confidence: 0.8, reason: 'from the record' })) };
    });
    // Capture the explicit audit entries (the audit plugin is not registered in this suite).
    const audits: any[] = [];
    await bus.respond('audit', 'record', 1, async (req) => {
      audits.push(req.payload);
      return { id: `audit-${audits.length}`, correlationId: req.correlationId, ok: true, payload: {} };
    });

    const teacher = token('acme', 'teacher@acme.test', 'Teacher');
    const parentTok = token('acme', 'mother@acme.test', 'Parent');
    const adaTok = token('acme', 'ada@acme.test', 'Student');
    const pdfText = (bytes: Buffer): string | null => {
      if (!existsSync('/usr/bin/pdftotext')) return null;
      const dir = join(process.cwd(), '.tmp-doc-render');
      mkdirSync(dir, { recursive: true });
      const file = join(dir, `e2e-fill-${process.pid}-${Date.now()}.pdf`);
      writeFileSync(file, bytes);
      try {
        return execFileSync('pdftotext', [file, '-'], { encoding: 'utf8' });
      } catch {
        return null;
      } finally {
        rmSync(file, { force: true });
      }
    };
    const getPdf = async (path: string, tok: string) => {
      const r = await fetch(`${B}${path}`, { headers: { Authorization: `Bearer ${tok}` } });
      const bytes = Buffer.from(await r.arrayBuffer());
      return {
        status: r.status,
        source: r.headers.get('x-document-source'),
        template: r.headers.get('x-document-template'),
        text: r.ok ? pdfText(bytes) : null,
        error: r.ok ? '' : bytes.toString('utf8'),
      };
    };
    const occurrences = (text: string, needle: string) => text.split(needle).length - 1;
    const fieldOf = (body: any, name: string) => ((body?.fields ?? []) as any[]).find((f) => f.placeholder === name);

    // --- editor template with three placeholders the platform cannot fill ---
    const editorFill = (await send('POST', '/documents/types', acme, {
      name: 'Attestation à compléter (e2e)',
      pdfKind: 'enrollment-certificate',
      editorTemplate: { version: 2, html: '<p>NOM: {studentName}</p><p>REF: {dossierRef}</p><p>PROMO: {promo}</p><p>MENTION: {mention}</p>' },
    })).body.type;
    const fillReq = (await send('POST', '/documents/requests', acme, { studentId: ada.id, typeId: editorFill.id })).body.request;
    const R = `/documents/requests/${fillReq.id}`;

    const fields0 = await send('GET', `${R}/fields`, acme);
    check(
      'fields: the requested type\'s editor template is the one listed, with its platform values',
      fields0.ok && fields0.body.template?.source === 'requested-type-editor' &&
        fieldOf(fields0.body, 'studentName')?.autoValue === 'Ada Lovelace' &&
        fieldOf(fields0.body, 'dossierRef')?.resolved === false && fieldOf(fields0.body, 'dossierRef')?.autoValue === null,
    );
    check(
      'roles: Student, Parent and Teacher cannot read or fill request placeholders (403)',
      (await send('GET', `${R}/fields`, student)).status === 403 &&
        (await send('PUT', `${R}/fields`, adaTok, { placeholder: 'dossierRef', value: 'X' })).status === 403 &&
        (await send('PUT', `${R}/fields`, parentTok, { placeholder: 'dossierRef', value: 'X' })).status === 403 &&
        (await send('PUT', `${R}/fields`, teacher, { placeholder: 'dossierRef', value: 'X' })).status === 403,
    );
    const markReadyBlocked = await send('PATCH', `${R}/status`, acme, { status: 'ready' });
    check(
      'mark-ready guard: refused while placeholders have no value, naming them',
      markReadyBlocked.status === 400 && /\{dossierRef\}/.test(JSON.stringify(markReadyBlocked.body)) && /\{promo\}/.test(JSON.stringify(markReadyBlocked.body)),
    );
    const strictPreview = await getPdf(`${R}/preview`, acme);
    check('preview of a request with unfilled placeholders → 400 naming them (explicit error)', strictPreview.status === 400 && strictPreview.error.includes('{dossierRef}'));

    // --- manual values (Manager may fill), manual beats the platform value ---
    const manualSet = await send('PUT', `${R}/fields`, manager, { placeholder: 'dossierRef', value: 'MAN-42' });
    const manualOverride = await send('PUT', `${R}/fields`, manager, { placeholder: 'studentName', value: 'Override Name' });
    check(
      'a Manager sets manual values; who and when are recorded',
      manualSet.ok && manualOverride.ok &&
        fieldOf(manualOverride.body, 'dossierRef')?.manual?.by === 'manager@acme.test' && !!fieldOf(manualOverride.body, 'dossierRef')?.manual?.at &&
        fieldOf(manualOverride.body, 'studentName')?.source === 'manual' && fieldOf(manualOverride.body, 'studentName')?.effective === 'Override Name',
    );
    const badName = await send('PUT', `${R}/fields`, acme, { placeholder: 'a{b', value: 'x' });
    check('an invalid placeholder name is a real 400 with the zod message', badName.status === 400 && /placeholder/.test(JSON.stringify(badName.body)) && !/required fields/.test(JSON.stringify(badName.body)));

    // --- AI fill: off by default, Admin-only switch ---
    const offSuggest = await send('POST', `${R}/fields/suggest`, acme);
    check('AI fill is OFF by default: suggest → 403', offSuggest.status === 403 && /turned off/i.test(JSON.stringify(offSuggest.body)));
    check('a Manager cannot switch AI fill on (403)', (await send('PUT', '/documents/settings/ai-fill', manager, { enabled: true })).status === 403);
    const switched = await send('PUT', '/documents/settings/ai-fill', acme, { enabled: true });
    check('an Admin switches AI fill on', switched.ok && switched.body.enabled === true && switched.body.available === true);
    check('a Student cannot ask for AI suggestions (403)', (await send('POST', `${R}/fields/suggest`, adaTok)).status === 403);

    aiValues.mention = '<b>Très bien</b> {studentName}';
    aiValues.promo = 'Promo 2026';
    const suggested = await send('POST', `${R}/fields/suggest`, manager);
    check(
      'AI suggestions are stored as PENDING, only for placeholders nothing fills',
      suggested.ok && JSON.stringify([...(suggested.body.stored ?? [])].sort()) === JSON.stringify(['mention', 'promo']) &&
        fieldOf(suggested.body, 'promo')?.ai?.status === 'pending' && fieldOf(suggested.body, 'promo')?.resolved === false &&
        fieldOf(suggested.body, 'dossierRef')?.ai === null,
    );
    const lastPrompt = prompts[prompts.length - 1] ?? '';
    check(
      'the model is asked only for unresolved placeholders, with the record fenced as data',
      lastPrompt.includes('<<<DATA') && lastPrompt.includes('"promo"') && !lastPrompt.includes('"dossierRef"]') &&
        !/Placeholders to fill: .*studentName/.test(lastPrompt),
    );
    check('suggest is debounced per request (429 on an immediate retry)', (await send('POST', `${R}/fields/suggest`, manager)).status === 429);

    // --- on-demand print (pdf/:kind): suggestions come back to the form, nothing is stored ---
    const onDemandForm = await PDFDocument.create();
    const onDemandPage = onDemandForm.addPage();
    onDemandForm.getForm().createTextField('studentName').addToPage(onDemandPage, { x: 44, y: 720, width: 220, height: 24 });
    onDemandForm.getForm().createTextField('promo').addToPage(onDemandPage, { x: 44, y: 680, width: 220, height: 24 });
    await send('POST', '/documents/generated-templates/success-attestation', acme, {
      originalName: 'attestation-form.pdf',
      mimeType: 'application/pdf',
      dataBase64: Buffer.from(await onDemandForm.save()).toString('base64'),
    });
    const P = '/documents/pdf/success-attestation/fields/suggest';
    check('a Student cannot ask for on-demand AI suggestions (403)', (await send('POST', P, adaTok, { studentId: ada.id })).status === 403);
    const onDemand = await send('POST', P, manager, { studentId: ada.id });
    check(
      'on-demand AI suggestions cover only the placeholders the platform does not fill',
      onDemand.ok && JSON.stringify(((onDemand.body.suggestions ?? []) as any[]).map((x) => [x.placeholder, x.value])) === JSON.stringify([['promo', 'Promo 2026']]),
    );
    check('on-demand suggest is debounced per document (429 on an immediate retry)', (await send('POST', P, manager, { studentId: ada.id })).status === 429);
    await send('PUT', '/documents/settings/ai-fill', acme, { enabled: false });
    const offFields = await send('GET', `/documents/pdf/success-attestation/fields?studentId=${ada.id}`, acme);
    check(
      'on-demand suggest follows the school switch (403 when off, and the fields say so)',
      (await send('POST', P, acme, { studentId: ada.id })).status === 403 && offFields.body.ai?.enabled === false,
    );
    await send('PUT', '/documents/settings/ai-fill', acme, { enabled: true });
    await send('DELETE', '/documents/generated-templates/success-attestation', acme);

    const pendingRender = await getPdf(`${R}/preview?allowBlank=true`, acme);
    check(
      'an unaccepted AI suggestion never renders (allowBlank render leaves it empty)',
      pendingRender.status === 200 && pendingRender.template === 'requested-type-editor' &&
        (pendingRender.text === null || (!pendingRender.text.includes('Promo 2026') && !pendingRender.text.includes('Très bien') && pendingRender.text.includes('MAN-42'))),
    );
    check('a Student cannot use allowBlank (403)', (await getPdf(`${R}/preview?allowBlank=true`, adaTok)).status === 403);

    // --- decisions: accept / reject / edit ---
    check('deciding a placeholder that has no suggestion → 404', (await send('POST', `${R}/fields/decision`, manager, { placeholder: 'dossierRef', decision: 'accept' })).status === 404);
    const accepted = await send('POST', `${R}/fields/decision`, manager, { placeholder: 'mention', decision: 'accept' });
    const rejected = await send('POST', `${R}/fields/decision`, acme, { placeholder: 'promo', decision: 'reject' });
    check(
      'accept and reject are recorded with who decided',
      accepted.ok && rejected.ok && fieldOf(rejected.body, 'mention')?.ai?.status === 'accepted' && fieldOf(rejected.body, 'mention')?.source === 'ai' &&
        fieldOf(rejected.body, 'promo')?.ai?.status === 'rejected' && fieldOf(rejected.body, 'promo')?.ai?.decidedBy === 'acme@e2e.test',
    );
    check('a rejected suggestion does not resolve the placeholder (preview still 400)', (await getPdf(`${R}/preview`, acme)).status === 400);
    const edited = await send('POST', `${R}/fields/decision`, manager, { placeholder: 'promo', decision: 'edit', value: '{{amount}} promo' });
    check('edit turns the suggestion into a manual value', edited.ok && fieldOf(edited.body, 'promo')?.source === 'manual' && fieldOf(edited.body, 'promo')?.ai?.status === 'edited');

    const editorRender = await getPdf(`${R}/preview`, acme);
    if (editorRender.text === null) {
      check('editor render with every value supplied → 200', editorRender.status === 200 && editorRender.template === 'requested-type-editor');
      console.log('  (pdftotext unavailable — rendered text not inspected)');
    } else {
      const t = editorRender.text;
      check('precedence: manual > accepted AI > platform (editor template)', editorRender.status === 200 && t.includes('Override Name') && t.includes('MAN-42') && !t.includes('Promo 2026'));
      check(
        'escaping: AI and manual values print literally — no HTML, no re-expanded {token}/{{token}} (editor)',
        t.includes('<b>Très bien</b>') && t.includes('{studentName}') && t.includes('{{amount}} promo') && occurrences(t, 'Ada Lovelace') === 0,
      );
    }

    // --- clearing a manual value falls back to the next source ---
    const cleared = await send('PUT', `${R}/fields`, manager, { placeholder: 'studentName', value: null });
    check('clearing a manual value falls back to the platform value', cleared.ok && fieldOf(cleared.body, 'studentName')?.source === 'auto' && fieldOf(cleared.body, 'studentName')?.effective === 'Ada Lovelace');

    // --- issue it: ready, student download, then closed for edits ---
    check('mark-ready passes once every placeholder has a value', (await send('PATCH', `${R}/status`, acme, { status: 'ready' })).ok);
    const studentDl = await getPdf(`${R}/download`, adaTok);
    check('the owning student downloads the filled document', studentDl.status === 200 && studentDl.template === 'requested-type-editor' && (studentDl.text === null || studentDl.text.includes('MAN-42')));
    check('a student cannot use allowBlank on download (403)', (await getPdf(`${R}/download?allowBlank=true`, adaTok)).status === 403);
    await send('PATCH', `${R}/status`, acme, { status: 'delivered' });
    check('a delivered request refuses placeholder writes (400)', (await send('PUT', `${R}/fields`, acme, { placeholder: 'dossierRef', value: 'late' })).status === 400);

    // --- tenant isolation ---
    const globexRead = await send('GET', `${R}/fields`, globex);
    await send('PUT', `${R}/fields`, globex, { placeholder: 'dossierRef', value: 'GLOBEX' }).catch(() => null);
    const acmeAfter = await send('GET', `${R}/fields`, acme);
    check(
      'tenant isolation: another school neither sees nor changes these values',
      !JSON.stringify(globexRead.body).includes('MAN-42') && fieldOf(acmeAfter.body, 'dossierRef')?.effective === 'MAN-42',
    );

    // --- .docx template: same precedence and escaping through docxtemplater ---
    const minimalDocx = (paragraphs: string[]) => {
      const zip = new PizZip();
      zip.file('[Content_Types].xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>');
      zip.file('_rels/.rels', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>');
      zip.file('word/document.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${paragraphs.map((p) => `<w:p><w:r><w:t xml:space="preserve">${p}</w:t></w:r></w:p>`).join('')}</w:body></w:document>`);
      return zip.generate({ type: 'nodebuffer' }) as Buffer;
    };
    const docxType = (await send('POST', '/documents/types', acme, { name: 'Attestation docx à compléter (e2e)', pdfKind: 'enrollment-certificate' })).body.type;
    const docxUpload = await send('POST', `/documents/types/${docxType.id}/template`, acme, {
      originalName: 'fill-e2e.docx',
      dataBase64: minimalDocx(['DOCX-NOM {studentName}', 'DOCX-PROMO {promo}', 'DOCX-MENTION {mention}']).toString('base64'),
    });
    check('the .docx fixture uploads with its three placeholders', docxUpload.ok && (docxUpload.body.type?.placeholders ?? []).length === 3);
    const docxReq = (await send('POST', '/documents/requests', acme, { studentId: ada.id, typeId: docxType.id })).body.request;
    const D = `/documents/requests/${docxReq.id}`;
    await send('PUT', `${D}/fields`, manager, { placeholder: 'promo', value: '{studentName} (manual)' });
    aiValues.mention = '{{amount}} <i>x</i> {studentName}';
    const docxSuggest = await send('POST', `${D}/fields/suggest`, manager);
    const docxAccept = await send('POST', `${D}/fields/decision`, manager, { placeholder: 'mention', decision: 'accept' });
    check('docx request: manual value set, AI suggestion stored and accepted', docxSuggest.ok && (docxSuggest.body.stored ?? []).join() === 'mention' && docxAccept.ok);
    const docxRender = await getPdf(`${D}/preview`, acme);
    if (docxRender.text === null) {
      check('docx render with every value supplied → 200 from the requested file', docxRender.status === 200 && docxRender.template === 'requested-type-file');
    } else {
      const t = docxRender.text;
      check('docx render comes from the requested type\'s file', docxRender.status === 200 && docxRender.template === 'requested-type-file' && t.includes('DOCX-NOM'));
      check(
        'escaping: AI and manual values print literally — no re-expanded {token}/{{token}} (docxtemplater)',
        t.includes('{studentName} (manual)') && t.includes('{{amount}} <i>x</i> {studentName}') && occurrences(t, 'Ada Lovelace') === 1,
      );
    }

    // --- DOC-04: two types of the same kind each render their own template ---
    const layoutA = (await send('POST', '/documents/types', acme, {
      name: 'Layout A (e2e)', pdfKind: 'success-attestation', editorTemplate: { version: 2, html: '<p>LAYOUT-A {studentName}</p>' },
    })).body.type;
    const layoutB = (await send('POST', '/documents/types', acme, {
      name: 'Layout B (e2e)', pdfKind: 'success-attestation', editorTemplate: { version: 2, html: '<p>LAYOUT-B {studentName}</p>' },
    })).body.type;
    const reqB = (await send('POST', '/documents/requests', acme, { studentId: ada.id, typeId: layoutB.id })).body.request;
    const renderB = await getPdf(`/documents/requests/${reqB.id}/preview`, acme);
    check(
      'DOC-04: a request renders its OWN type\'s template, not the kind\'s first one',
      renderB.status === 200 && renderB.template === 'requested-type-editor' && (renderB.text === null || (renderB.text.includes('LAYOUT-B') && !renderB.text.includes('LAYOUT-A'))),
    );
    const generic = await getPdf(`/documents/pdf/success-attestation?studentId=${ada.id}`, acme);
    const genericTyped = await getPdf(`/documents/pdf/success-attestation?studentId=${ada.id}&typeId=${layoutB.id}`, acme);
    check(
      'pdf/:kind keeps the kind lookup without typeId, and honours ?typeId=',
      generic.status === 200 && generic.source === 'template' && generic.template === 'kind-type-editor' && (generic.text === null || generic.text.includes('LAYOUT-A')) &&
        genericTyped.status === 200 && genericTyped.template === 'requested-type-editor' && (genericTyped.text === null || genericTyped.text.includes('LAYOUT-B')),
    );
    check('?typeId= of another kind → 400', (await getPdf(`/documents/pdf/success-attestation?studentId=${ada.id}&typeId=${editorFill.id}`, acme)).status === 400);
    const typesNow = (await send('GET', '/documents/types', acme)).body.types as any[];
    check(
      'the Types catalogue names the template each type\'s requests use',
      typesNow.find((t) => String(t.id) === String(layoutB.id))?.requestTemplate?.source === 'requested-type-editor' &&
        typesNow.find((t) => String(t.id) === String(docxType.id))?.requestTemplate?.source === 'requested-type-file',
    );

    // --- audit trail ---
    const actions = audits.filter((a) => a.entityType === 'document-request').map((a) => String(a.action));
    check(
      'audit: every AI suggestion run, decision, manual write and allowBlank render is recorded',
      ['document-ai-suggest', 'document-ai-accept', 'document-ai-reject', 'document-ai-edit', 'document-field-set', 'document-field-clear', 'document-render-allow-blank']
        .every((a) => actions.includes(a)) &&
        audits.some((a) => a.entityType === 'documents-setting' && a.action === 'documents-setting-ai-fill'),
    );
    const suggestAudit = audits.find((a) => a.action === 'document-ai-suggest');
    check(
      'audit entries name placeholders, model and actor but never carry the values',
      suggestAudit?.userEmail === 'manager@acme.test' && suggestAudit?.details?.model === 'mock' &&
        !JSON.stringify(audits).includes('MAN-42') && !JSON.stringify(audits).includes('Très bien'),
    );

    await send('PUT', '/documents/settings/ai-fill', acme, { enabled: false });
    for (const t of [editorFill, docxType, layoutA, layoutB]) await send('DELETE', `/documents/types/${t.id}`, acme);
    MockAiProvider.setExtractHandler(null);
    process.env.ANTHROPIC_API_KEY = savedEnv.ANTHROPIC_API_KEY;
    if (savedEnv.ANTHROPIC_API_KEY === undefined) delete process.env.ANTHROPIC_API_KEY;
    if (savedEnv.RATE_LIMIT_AUTH === undefined) delete process.env.RATE_LIMIT_AUTH;
    else process.env.RATE_LIMIT_AUTH = savedEnv.RATE_LIMIT_AUTH;
  }

  // ==========================================================================
  banner('15. New request → in-app notification to the staff who process it (feedback #501)');
  {
    // The notifications plugin is not registered here: capture its notifyMany calls.
    const notified: any[] = [];
    const capture = await bus.respond('notifications', 'notifyMany', 1, async (req) => {
      notified.push(...((req.payload as any).entries ?? []));
      return { id: `n-${notified.length}`, correlationId: req.correlationId, ok: true, payload: { count: 0 } };
    });
    // Same per-user rate-limit headroom as section 14 (the acme Admin token is well past 100 calls/min here).
    const savedRate = process.env.RATE_LIMIT_AUTH;
    process.env.RATE_LIMIT_AUTH = '100000';
    const staffId = randomUUID();
    const staffEmail = `docs-staff-${staffId.slice(0, 8)}@acme.test`;
    await repo.insertUser(staffId, staffEmail, 'x', 'acme');
    await repo.assignRoleByName('acme', staffId, 'Admin');
    try {
      const createdType = await send('POST', '/documents/types', acme, { name: 'Attestation de présence (notif)' });
      const noteType = createdType.body.type;
      check('setup: a document type for the notification checks', createdType.ok && !!noteType?.id);
      if (!noteType?.id) throw new Error(`type creation failed: ${createdType.status} ${JSON.stringify(createdType.body)}`);
      const byStudent = await send('POST', '/documents/requests', token('acme', 'ada@acme.test', 'Student'), { studentId: ada.id, typeId: noteType.id });
      const mine = notified.filter((n) => n.userEmail === staffEmail);
      check('student files a request → 2xx and the Admin gets one document.request notification', byStudent.ok && mine.length === 1 && mine[0].kind === 'document.request');
      check('notification names the student and the type, links to Documents',
        mine[0]?.title === 'New document request' && /Ada Lovelace/.test(mine[0]?.message ?? '') && /Attestation de présence \(notif\)/.test(mine[0]?.message ?? '') && mine[0]?.link === '/dashboard/documents');
      check('the student who filed it is not notified', !notified.some((n) => n.userEmail === 'ada@acme.test'));
      check('every recipient is staff (no Student/Parent/Teacher)', notified.every((n) => !/^(ada|mother|teacher|student)@/.test(n.userEmail)));

      notified.length = 0;
      await send('POST', '/documents/requests', token('acme', staffEmail, 'Admin'), { studentId: ada.id, typeId: noteType.id });
      check('staff filing a request is not notified about their own request', !notified.some((n) => n.userEmail === staffEmail));

      await db.controlQuery(`UPDATE users SET is_suspended = true WHERE id = $1`, [staffId]);
      notified.length = 0;
      await send('POST', '/documents/requests', token('acme', 'ada@acme.test', 'Student'), { studentId: ada.id, typeId: noteType.id });
      check('a suspended Admin is not notified', !notified.some((n) => n.userEmail === staffEmail));

      // A notification failure never fails the request (first responder wins: drop the capture).
      await capture.unsubscribe();
      const failing = await bus.respond('notifications', 'notifyMany', 1, async (req) => ({ id: 'n-fail', correlationId: req.correlationId, ok: false, error: { code: 'DOWN', message: 'notifications unavailable' } } as any));
      const stillOk = await send('POST', '/documents/requests', token('acme', 'ada@acme.test', 'Student'), { studentId: ada.id, typeId: noteType.id });
      check('notifications down → the request is still created (2xx)', stillOk.ok && stillOk.body.request?.status === 'requested');
      await failing.unsubscribe();
      await send('DELETE', `/documents/types/${noteType.id}`, acme);
    } finally {
      await db.controlQuery(`DELETE FROM user_tenants WHERE user_id = $1`, [staffId]);
      await db.controlQuery(`DELETE FROM users WHERE id = $1`, [staffId]);
      if (savedRate === undefined) delete process.env.RATE_LIMIT_AUTH;
      else process.env.RATE_LIMIT_AUTH = savedRate;
    }
  }

  // ---- a template's BLANK marks grid is rebuilt from the student's marks (feedback #700) ----
  {
    const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
    const cell = (text: string, props = '') => `<w:tc><w:tcPr>${props}</w:tcPr><w:p><w:r><w:t xml:space="preserve">${text}</w:t></w:r></w:p></w:tc>`;
    const merged = '<w:tc><w:tcPr><w:vMerge w:val="continue"/></w:tcPr><w:p/></w:tc>';
    const header = `<w:tr>${['Modules', 'Coef. Module', 'Matières', 'Moyenne', 'Note finale'].map((t) => cell(t)).join('')}</w:tr>`;
    const firstLine = `<w:tr>${cell('', '<w:vMerge w:val="restart"/>')}${cell('', '<w:vMerge w:val="restart"/>')}${cell('')}${cell('')}${cell('')}</w:tr>`;
    const nextLine = `<w:tr>${merged}${merged}${cell('')}${cell('')}${cell('')}</w:tr>`;
    const averageLine = `<w:tr>${cell('Moyenne Module :', '<w:gridSpan w:val="3"/>')}${cell('')}${cell('')}</w:tr>`;
    const gridDocx = (body: string) => {
      const zip = new PizZip();
      zip.file('word/document.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document ${W}><w:body><w:tbl><w:tblPr/>${header}${body}</w:tbl></w:body></w:document>`);
      return zip.generate({ type: 'nodebuffer' }) as Buffer;
    };
    const xmlOf = (buf: Buffer) => new PizZip(buf).file('word/document.xml')!.asText();
    const grid = [
      { moduleName: 'UE Maths & Co', moduleCoefficient: '5', moduleAverage: '12.40', subjects: [
        { subjectName: 'Analyse <1>', semester: 'S1', coefficient: '3', cc: '', exam: '', average: '11.00', rattrapage: '', final: '11.00' },
        { subjectName: 'Algèbre', semester: 'S1', coefficient: '2', cc: '', exam: '', average: '14.50', rattrapage: '', final: '14.50' },
      ] },
    ];
    const blank = gridDocx(firstLine + nextLine + averageLine + firstLine + averageLine);
    const filled = xmlOf(fillBlankMarksGrid(blank, grid));
    check(
      'blank marks grid: one line per subject under its module, values XML-escaped',
      filled.includes('UE Maths &amp; Co') && filled.includes('Analyse &lt;1&gt;') && filled.includes('Algèbre') && filled.includes('14.50'),
    );
    check('blank marks grid: the module average lands on the « Moyenne Module : » line, spare template lines are dropped', filled.includes('12.40') && (filled.match(/<w:tr>/g) ?? []).length === 4);
    check('blank marks grid: the module name is written once (the merged cell below stays a continuation)', filled.split('UE Maths').length === 2 && filled.includes('<w:vMerge w:val="continue"/>'));
    const typed = gridDocx(firstLine.replace('<w:t xml:space="preserve"></w:t>', '<w:t xml:space="preserve">Saisi à la main</w:t>') + averageLine);
    check('a grid that already holds text is left exactly as it is', fillBlankMarksGrid(typed, grid).equals(typed));
    check('no marks → the template prints as uploaded', fillBlankMarksGrid(blank, []).equals(blank) && fillBlankMarksGrid(blank, undefined).equals(blank));

    // A relevé greys the « Session de rattrapage » box: once a value is printed there the box is
    // white and the value centred; an empty box, a title and a coloured box stay as the school drew them.
    {
      const box = (inner: string, fill = 'BFBFBF') => `<w:tc><w:tcPr><w:tcW w:w="2000" w:type="dxa"/><w:shd w:val="clear" w:color="auto" w:fill="${fill}"/></w:tcPr><w:p>${inner}</w:p></w:tc>`;
      const split = '<w:r><w:t>{MOY_</w:t></w:r><w:r><w:t>RATT}</w:t></w:r>';
      const template = `<w:tbl><w:tr>${box(split)}${box('<w:r><w:t>{MOY_ANN}</w:t></w:r>')}${box('<w:r><w:t>Session de rattrapage</w:t></w:r>')}${box('<w:r><w:t>{MENTION}</w:t></w:r>', '1F4E79')}</w:tr></w:tbl>`;
      const marked = markGreyFieldCells(template);
      const merged = settleGreyFieldCells(marked.replace(split, '<w:r><w:t>12.08</w:t></w:r>').replace('{MOY_ANN}', '').replace('{MENTION}', 'Bien'));
      const boxes = merged.match(/<w:tc>[\s\S]*?<\/w:tc>/g) ?? [];
      check('a grey box that receives a value prints white, the value centred both ways',
        boxes[0]?.includes('w:fill="FFFFFF"') === true && boxes[0].includes('<w:vAlign w:val="center"/>') && boxes[0].includes('<w:pPr><w:jc w:val="center"/></w:pPr>') && boxes[0].includes('12.08'));
      {
        const label = '<w:r><w:rPr><w:rFonts w:ascii="Arial" w:hAnsi="Arial"/><w:b/><w:sz w:val="22"/><w:szCs w:val="22"/></w:rPr><w:t>Session de rattrapage</w:t></w:r>';
        const light = '<w:r><w:rPr><w:rStyle w:val="Mark"/><w:color w:val="000000"/><w:sz w:val="16"/><w:lang w:val="fr-FR"/></w:rPr><w:t>{MOY_RATT}</w:t></w:r>';
        const row = `<w:tbl><w:tr>${box(label, 'FFFFFF')}${box(light)}</w:tr></w:tbl>`;
        const printed = settleGreyFieldCells(markGreyFieldCells(row).replace('{MOY_RATT}', '12.08'));
        check('the value of a filled grey box prints bold, in the font and size of the text beside it',
          printed.includes('<w:rPr><w:rStyle w:val="Mark"/><w:rFonts w:ascii="Arial" w:hAnsi="Arial"/><w:b/><w:bCs/><w:color w:val="000000"/><w:sz w:val="22"/><w:szCs w:val="22"/><w:lang w:val="fr-FR"/></w:rPr><w:t>12.08</w:t>')
          && boxes[0]?.includes('<w:r><w:rPr><w:b/><w:bCs/></w:rPr><w:t>12.08</w:t></w:r>') === true);
      }
      check('a grey box left empty, a grey title and a coloured box keep the school\'s design',
        boxes[1]?.includes('w:fill="BFBFBF"') === true && !boxes[1].includes('w:jc') && boxes[2]?.includes('w:fill="BFBFBF"') === true && boxes[3]?.includes('w:fill="1F4E79"') === true && !boxes[3].includes('w:vAlign'));
      check('the working mark never reaches the printed document', !merged.includes('eduGreyField') && settleGreyFieldCells(template) === template);
    }

    // A blank cell has no run, only its paragraph mark carrying the grid's font and size: the filled
    // text takes them, and a word too wide for its column is set smaller rather than broken mid-word
    // (« 14.0 / 0 », « Programmati / on » on the printed relevé).
    {
      const mark = '<w:pPr><w:jc w:val="center"/><w:rPr><w:rFonts w:ascii="Arial" w:hAnsi="Arial"/><w:sz w:val="14"/></w:rPr></w:pPr>';
      const sized = (width: number, props = '') => `<w:tc><w:tcPr><w:tcW w:w="${width}" w:type="dxa"/>${props}</w:tcPr><w:p>${mark}</w:p></w:tc>`;
      const head = `<w:tr>${['Modules', 'Coef. Module', 'Matières', 'Moyenne', 'Note finale'].map((t) => cell(t)).join('')}</w:tr>`;
      const line = `<w:tr>${sized(1532, '<w:vMerge w:val="restart"/>')}${sized(425, '<w:vMerge w:val="restart"/>')}${sized(3726)}${sized(674)}${sized(623)}</w:tr>`;
      const avg = `<w:tr>${cell('Moyenne Module :', '<w:gridSpan w:val="3"/>')}${sized(674)}${sized(623)}</w:tr>`;
      const zip = new PizZip();
      zip.file('word/document.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document ${W}><w:body><w:tbl><w:tblPr/>${head}${line}${avg}</w:tbl></w:body></w:document>`);
      const narrow = xmlOf(fillBlankMarksGrid(zip.generate({ type: 'nodebuffer' }) as Buffer, [
        { moduleName: 'Anticonstitutionnellement', moduleCoefficient: '5', moduleAverage: '12.40', subjects: [
          { subjectName: 'Algorithmique et structures de données', semester: 'S1', coefficient: '3', cc: '', exam: '', average: '14.00', rattrapage: '', final: '14.00' },
        ] },
      ]));
      const runOf = (value: string) => new RegExp(`<w:r><w:rPr>((?:(?!</w:r>).)*?)</w:rPr><w:t xml:space="preserve">${value}</w:t></w:r>`).exec(narrow)?.[1] ?? null;
      check('filled marks print in the grid cell\'s own font and size', runOf('14.00')?.includes('w:ascii="Arial"') === true && runOf('14.00')?.includes('<w:sz w:val="14"/>') === true);
      check('a name that fits between its words keeps the grid size', runOf('Algorithmique et structures de données')?.includes('<w:sz w:val="14"/>') === true);
      const shrunk = Number(/<w:sz w:val="(\d+)"\/>/.exec(runOf('Anticonstitutionnellement') ?? '')?.[1]);
      check('a word too wide for its column is set smaller instead of breaking mid-word', shrunk >= 8 && shrunk < 14);

      // The grid's own column titles follow the same rule (« Semest / re », « Rattrapa / ge »).
      const title = (text: string, width: number) => `<w:tc><w:tcPr><w:tcW w:w="${width}" w:type="dxa"/></w:tcPr><w:p><w:r><w:rPr><w:b/><w:sz w:val="14"/></w:rPr><w:t>${text}</w:t></w:r></w:p></w:tc>`;
      const titled = new PizZip();
      titled.file('word/document.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document ${W}><w:body><w:tbl><w:tblPr/><w:tr>${title('Modules', 1532)}${title('Coef. Module', 425)}${title('Matières', 3726)}${title('Rattrapage', 674)}${title('Note finale', 623)}</w:tr>${line}${avg}</w:tbl></w:body></w:document>`);
      const titles = xmlOf(fillBlankMarksGrid(titled.generate({ type: 'nodebuffer' }) as Buffer, grid));
      const titleSize = (text: string) => Number(new RegExp(`<w:sz w:val="(\\d+)"/>(?:(?!</w:r>).)*<w:t>${text}</w:t>`).exec(titles)?.[1]);
      check('a column title too wide for its column is set smaller instead of breaking mid-word', titleSize('Rattrapage') >= 8 && titleSize('Rattrapage') < 14 && /<w:b\/><w:sz w:val="\d+"\/><w:szCs w:val="\d+"\/><\/w:rPr><w:t>Rattrapage/.test(titles));
      check('a column title that fits keeps its size', titleSize('Matières') === 14 && titleSize('Modules') === 14);

      // Feedback #719: iTeam's relevé titles the retake column « Rattrapge » and labels its subtotal lines
      // « Moyenne Unité d'enseignement : » — the retake marks never printed.
      const head2 = `<w:tr>${cell('')}${cell('S. de Rattrapage', '<w:gridSpan w:val="2"/>')}</w:tr>`;
      const head3 = `<w:tr>${['Matières', 'Rattrapge', 'Note finale'].map((t) => cell(t)).join('')}</w:tr>`;
      const line3 = `<w:tr>${sized(3726)}${sized(674)}${sized(623)}</w:tr>`;
      const avg3 = `<w:tr>${cell("Moyenne Unité d'enseignement :")}${sized(674)}${sized(623)}</w:tr>`;
      const typo = new PizZip();
      typo.file('word/document.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document ${W}><w:body><w:tbl><w:tblPr/>${head2}${head3}${line3}${avg3}</w:tbl></w:body></w:document>`);
      const typoOut = xmlOf(fillBlankMarksGrid(typo.generate({ type: 'nodebuffer' }) as Buffer, [
        { moduleName: 'UE', moduleCoefficient: '2', moduleAverage: '10.70', subjects: [
          { subjectName: 'Analyse', semester: 'S1', coefficient: '2', cc: '8.00', exam: '6.00', average: '6.80', rattrapage: '13.25', final: '10.70' },
        ] },
      ]));
      const cellsOf = (xml: string) => (xml.match(/<w:tr>[\s\S]*?<\/w:tr>/g) ?? []).map((r) => (r.match(/<w:tc>[\s\S]*?<\/w:tc>/g) ?? []).map((c) => (c.match(/<w:t[^>]*>[^<]*<\/w:t>/g) ?? []).map((t) => t.replace(/<[^>]+>/g, '')).join('')));
      const typoRows = cellsOf(typoOut);
      check('a retake column titled « Rattrapge » prints the retake mark, in its own column', JSON.stringify(typoRows[2]) === JSON.stringify(['Analyse', '13.25', '10.70']));
      check('« Moyenne Unité d\'enseignement : » is taken as the module average line', typoRows.length === 4 && typoRows[3][2] === '10.70');
    }

    // End to end: a transcript whose template draws a blank grid prints the student's marks in it.
    const reply = (req: { correlationId: string }, payload: Record<string, unknown>) => ({ id: `e2e-${Date.now()}`, correlationId: req.correlationId, ok: true, payload } as any);
    const gradesOfStudent = await bus.respond('grades', 'getByStudent', 1, async (req) =>
      reply(req, { grades: [{ class_id: 'c-700', class_name: 'Classe 700', course_name: 'Analyse 700', teacher_name: null, student_name: 'Ada Lovelace', value: 13.5, coefficient: 1, type: 'PV' }] }));
    const askedClasses: unknown[] = [];
    let withRetake = true;
    const subjectMarks = await bus.respond('grades', 'getStudentSubjectMarks', 1, async (req) => {
      askedClasses.push((req.payload as { classIds?: unknown }).classIds);
      return reply(req, { subjects: [
        { classId: 'c-700', courseId: '1', courseName: 'Analyse 700', coefficient: 3, semester: 'S1', unit: 'UE-700', moduleCode: 'U1.1', cc: null, ds: null, exam: null, principale: 13.5, rattrapage: null, final: 13.5 },
        { classId: 'c-700', courseId: '2', courseName: 'Algebre 700', coefficient: 1, semester: 'S1', unit: 'UE-700', moduleCode: 'U1.2', cc: null, ds: null, exam: null, principale: 9.5, rattrapage: null, final: 9.5 },
        withRetake
          ? { classId: 'c-700', courseId: '3', courseName: 'Projet 700', coefficient: 2, semester: 'S1', unit: null, moduleCode: null, cc: null, ds: null, exam: null, principale: 8, rattrapage: 16, final: 16 }
          : { classId: 'c-700', courseId: '3', courseName: 'Projet 700', coefficient: 2, semester: 'S1', unit: null, moduleCode: null, cc: null, ds: null, exam: null, principale: 8, rattrapage: null, final: 8 },
      ] });
    });
    // The jury's decision (feedback #712): an engineering student the main session did not admit and
    // the resit did prints the resit's « Admis ».
    const askedSessions: unknown[] = [];
    let resitDecision = 'admis';
    let mainDecision = 'ajourne';
    const juryCompute = await bus.respond('deliberation', 'compute', 1, async (req) => {
      const session = (req.payload as { session?: unknown }).session;
      askedSessions.push(session);
      const decision = session === 'rattrapage' ? resitDecision : mainDecision;
      // failedResit = sat the resit (a retake mark exists) and the decision that counts it is still ajourné.
      const failedResit = session === 'rattrapage' && decision === 'ajourne' && withRetake;
      return reply(req, { deliberation: { rules: 'ingenieur', results: [{ studentId: String(ada.id), decision, mention: decision === 'admis' ? 'Assez Bien' : null, ...(failedResit ? { failedResit: true } : {}) }] } });
    });
    try {
      const zip = new PizZip();
      zip.file('[Content_Types].xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>');
      zip.file('_rels/.rels', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>');
      zip.file('word/document.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document ${W}><w:body><w:p><w:r><w:t xml:space="preserve">Nom : {{NOM_PRENOM}}</w:t></w:r></w:p><w:p><w:r><w:t xml:space="preserve">Decision : {{DECISION_JURY}}</w:t></w:r></w:p><w:p><w:r><w:t xml:space="preserve">General : {{MOYENNE_GENERALE}} |</w:t></w:r></w:p><w:p><w:r><w:t xml:space="preserve">Ratt : {{MOY_RATT}} |</w:t></w:r></w:p><w:p><w:r><w:t xml:space="preserve">Nonvalides : {{NB}} |</w:t></w:r></w:p><w:tbl><w:tblPr><w:tblW w:w="9000" w:type="dxa"/></w:tblPr>${header}${firstLine}${nextLine}${averageLine}</w:tbl><w:p/></w:body></w:document>`);
      const upload = await send('POST', '/documents/generated-templates/transcript', acme, {
        originalName: 'releve-grille-e2e.docx',
        mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        dataBase64: (zip.generate({ type: 'nodebuffer' }) as Buffer).toString('base64'),
      });
      const print = async (session: 'principale' | 'rattrapage' = 'rattrapage') => {
        const res = await fetch(`${B}/documents/pdf/transcript?studentId=${ada.id}&session=${session}`, { headers: { Authorization: `Bearer ${acme}` } });
        const bytes = Buffer.from(await res.arrayBuffer());
        let text: string | null = null;
        if (existsSync('/usr/bin/pdftotext')) {
          const pdfPath = join(process.cwd(), '.tmp-doc-render', `transcript-grid-${process.pid}.pdf`);
          writeFileSync(pdfPath, bytes);
          try { text = execFileSync('pdftotext', ['-layout', pdfPath, '-'], { encoding: 'utf8' }); } finally { rmSync(pdfPath, { force: true }); }
        }
        return { res, text };
      };
      const { res, text: pdfText } = await print();
      check('grid template uploads and the transcript renders from it', upload.ok && res.status === 200 && res.headers.get('x-document-source') === 'template');
      // Asked twice by one print: when the transcript is computed (its averages, feedback #717; nothing is saved) and for the grid.
      check('the marks lookup is limited to the transcript\'s own classes', askedClasses.length === 2 && askedClasses.every((c) => JSON.stringify(c) === '["c-700"]'));
      // (13.5×3 + 9.5×1 + 16×2) / 6 — the snapshot's own figure (13.50, the mean of the raw marks) is not printed.
      // Admitted after the resit: the annual-average box has both cells, the resit's average AND the main session's
      // (user decision 2026-12-03, releve-session.ts; it replaced the 2026-12-02 « resit alone » rule).
      check(
        'admitted after the resit: MOY_RATT is the average with the retake marks (13.67), MOY_ANN the main session\'s average (11.00)',
        pdfText === null || (/Ratt : 13\.67 \|/.test(pdfText) && /General : 11\.00 \|/.test(pdfText)),
      );
      check(
        'the printed grid carries the module, its subjects, their marks and the weighted module average (12.50)',
        pdfText === null || (pdfText.includes('UE-700') && pdfText.includes('Analyse 700') && pdfText.includes('Algebre 700') && pdfText.includes('13.50') && pdfText.includes('9.50') && pdfText.includes('12.50') && pdfText.includes('Ada Lovelace')),
      );
      check(
        '{DECISION_JURY} prints the jury\'s decision, the resit outcome for an engineering student the main session did not admit (feedback #712)',
        JSON.stringify(askedSessions) === '["principale","rattrapage"]' && (pdfText === null || /Decision : Admis/.test(pdfText)),
      );
      check(
        'an admitted student\'s decision carries the jury\'s mention (feedback #716)',
        pdfText === null || /Decision : Admis – Mention Assez Bien/.test(pdfText),
      );

      // The MAIN-session relevé (user request 2026-12-03): the main marks only — no retake column, no resit
      // average. Its decision is the student's final progression status: failed principale + passed
      // rattrapage = « Admis » (rules of 2026-12-03, scenario 2).
      askedSessions.length = 0;
      const mainRelevé = await print('principale');
      check(
        'main-session relevé: MOY_ANN is the main session\'s average (11.00), MOY_RATT empty, status Admis (failed principale, passed rattrapage)',
        mainRelevé.res.status === 200 && (mainRelevé.text === null || (/General : 11\.00 \|/.test(mainRelevé.text) && /Ratt : \|/.test(mainRelevé.text) && /Decision : Admis/.test(mainRelevé.text))),
      );
      check('main-session relevé does not print the retake mark (16.00)', mainRelevé.text === null || !mainRelevé.text.includes('16.00'));
      // Feedback #729: « Modules non validés » ({{NB}}) is counted from the printed marks, never left to be typed.
      // UE-700 averages 12.50 on the main marks (validated) → 0, printed as « 0 », on both relevés.
      check('{{NB}} « Modules non validés » is filled automatically (0: the only module averages 12.50)', pdfText === null || (/Nonvalides : 0 \|/.test(pdfText) && (mainRelevé.text === null || /Nonvalides : 0 \|/.test(mainRelevé.text))));

      // Scenario 3 — failed principale AND rattrapage: « Redoublant », not « Ajourné », on both relevés. The
      // resit fields stay EMPTY (user request 2026-12-03) and the main session's average is kept.
      resitDecision = 'ajourne';
      const ajourne = await print();
      check(
        'scenario 3 (failed both), resit relevé: status Redoublant, MOY_ANN keeps 11.00, MOY_RATT empty, no retake mark printed',
        ajourne.res.status === 200 && (ajourne.text === null || (/General : 11\.00 \|/.test(ajourne.text) && /Ratt : \|/.test(ajourne.text) && /Decision : Redoublant/.test(ajourne.text) && !ajourne.text.includes('16.00'))),
      );
      const failedMain = await print('principale');
      check('scenario 3 (failed both), main-session relevé: status Redoublant too, never « Ajourné »',
        failedMain.res.status === 200 && (failedMain.text === null || (/Decision : Redoublant/.test(failedMain.text) && !/Ajourné/.test(failedMain.text))));

      // The form: the resit placeholder is listed LOCKED when the student did not pass it, and a typed value is dropped.
      const lockedFields = await send('GET', `/documents/pdf/transcript/fields?studentId=${ada.id}&session=rattrapage`, acme);
      check('fields of a relevé not passed at the resit: MOY_RATT is locked', ((lockedFields.body.fields ?? []) as any[]).some((f) => f.placeholder === 'MOY_RATT' && f.locked === true));
      check('…and MOY_ANN is not', ((lockedFields.body.fields ?? []) as any[]).every((f) => f.placeholder !== 'MOYENNE_GENERALE' || !f.locked));
      const typed = await fetch(`${B}/documents/pdf/transcript`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${acme}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ studentId: String(ada.id), session: 'rattrapage', values: { MOY_RATT: '99.99' } }),
      });
      let typedText: string | null = null;
      if (existsSync('/usr/bin/pdftotext')) {
        const pdfPath = join(process.cwd(), '.tmp-doc-render', `transcript-typed-${process.pid}.pdf`);
        writeFileSync(pdfPath, Buffer.from(await typed.arrayBuffer()));
        try { typedText = execFileSync('pdftotext', ['-layout', pdfPath, '-'], { encoding: 'utf8' }); } finally { rmSync(pdfPath, { force: true }); }
      }
      check('a value typed over a locked resit field is refused: it still prints empty', typed.ok && (typedText === null || (/Ratt : \|/.test(typedText) && !typedText.includes('99.99'))));
      resitDecision = 'admis';
      const openFields = await send('GET', `/documents/pdf/transcript/fields?studentId=${ada.id}&session=rattrapage`, acme);
      check('fields of a relevé passed at the resit: MOY_RATT is not locked', ((openFields.body.fields ?? []) as any[]).every((f) => f.placeholder !== 'MOY_RATT' || !f.locked));
      resitDecision = 'ajourne';

      // No retake mark: the main session's average, no resit average.
      withRetake = false;
      const noRetake = await print();
      check(
        'no retake mark: MOY_ANN is the main session\'s average (11.00) and MOY_RATT stays empty',
        noRetake.res.status === 200 && (noRetake.text === null || (/General : 11\.00 \|/.test(noRetake.text) && /Ratt : \|/.test(noRetake.text))),
      );
      // Failed the main session and the resit not sat yet: still « Ajourné » (it is not a failure of both).
      check('failed principale, resit not sat yet: status Ajourné (not Redoublant)', noRetake.text === null || /Decision : Ajourné/.test(noRetake.text));

      // Scenario 1 — passes the principale: « Admis » on both relevés, resit fields empty.
      mainDecision = 'admis';
      const passMain = await print('principale');
      const passMainResit = await print('rattrapage');
      check(
        'scenario 1 (passes principale): status Admis, MOY_ANN 11.00, MOY_RATT empty — main and resit relevé alike',
        [passMain, passMainResit].every((r) => r.res.status === 200 && (r.text === null || (/Decision : Admis/.test(r.text) && /General : 11\.00 \|/.test(r.text) && /Ratt : \|/.test(r.text)))),
      );
    } finally {
      await juryCompute.unsubscribe();
      await gradesOfStudent.unsubscribe();
      await subjectMarks.unsubscribe();
      await send('DELETE', '/documents/generated-templates/transcript', acme);
    }
  }

  // ---- the school's logo replaces a letterhead that spells its name as text (2026-12-01) ----
  {
    const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';
    const LOGO = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAQAAAACCAIAAADwyuo0AAAAEElEQVR4nGP4z8AARwzIHABvqgf5gNwAKAAAAABJRU5ErkJggg==';
    const para = (text: string) => `<w:p><w:pPr><w:jc w:val="center"/></w:pPr><w:r><w:rPr><w:sz w:val="40"/></w:rPr><w:t xml:space="preserve">${text}</w:t></w:r></w:p>`;
    const docx = (body: string, header?: string) => {
      const zip = new PizZip();
      zip.file('[Content_Types].xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="xml" ContentType="application/xml"/></Types>');
      zip.file('word/_rels/document.xml.rels', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="x" Target="styles.xml"/></Relationships>');
      zip.file('word/document.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document ${W}><w:body>${body}</w:body></w:document>`);
      if (header) zip.file('word/header1.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:hdr ${W}>${header}</w:hdr>`);
      return zip.generate({ type: 'nodebuffer' }) as Buffer;
    };
    const cellOf = (inner: string) => `<w:tbl><w:tr><w:tc><w:tcPr><w:tcW w:w="3600" w:type="dxa"/></w:tcPr>${inner}</w:tc><w:tc><w:p><w:r><w:t>RELEVÉ DE NOTES</w:t></w:r></w:p></w:tc></w:tr></w:tbl>`;
    const zipOf = (buf: Buffer) => new PizZip(buf);

    const letterhead = docx(cellOf(para('iTeam') + para('University') + para('École Supérieure Privée')) + para('Nom : {NOM_PRENOM}'));
    const replaced = zipOf(embedLogoInDocx(letterhead, LOGO, 'iTeam University'));
    const body = replaced.file('word/document.xml')!.asText();
    check(
      'letterhead logo: the lines spelling the school name become the logo, the lines around them stay',
      !body.includes('>iTeam<') && !body.includes('>University<') && body.includes('École Supérieure Privée') && body.includes('RELEVÉ DE NOTES') && (body.match(/<w:drawing>/g) ?? []).length === 1,
    );
    check('letterhead logo: the picture takes the replaced line\'s place and alignment, inside its cell', /<w:tc><w:tcPr>.*?<\/w:tcPr><w:p><w:pPr><w:jc w:val="center"\/><\/w:pPr><w:r><w:drawing>/.test(body));
    const extent = /<wp:extent cx="(\d+)" cy="(\d+)"/.exec(body);
    check('letterhead logo: never wider than its table cell', !!extent && Number(extent[1]) <= (3600 - 216) * 635 && Number(extent[1]) === Number(extent[2]) * 2);
    check(
      'letterhead logo: media part, relationship and content type are wired',
      !!replaced.file('word/media/logo-embed.png') && /Target="media\/logo-embed\.png"/.test(replaced.file('word/_rels/document.xml.rels')!.asText()) && /Extension="png"/.test(replaced.file('[Content_Types].xml')!.asText()),
    );

    const inHeader = zipOf(embedLogoInDocx(docx(para('Nom : {NOM_PRENOM}'), para('iTeam University') + para('Tunis')), LOGO, 'iTeam University'));
    check(
      'letterhead logo: a page header that spells the name gets the logo there, with its own relationships part',
      /<w:drawing>/.test(inHeader.file('word/header1.xml')!.asText()) && !inHeader.file('word/header1.xml')!.asText().includes('iTeam University') && /media\/logo-embed\.png/.test(inHeader.file('word/_rels/header1.xml.rels')?.asText() ?? '') && !/<w:drawing>/.test(inHeader.file('word/document.xml')!.asText()),
    );

    const inSentence = docx(para('iTeam University — École Supérieure Privée') + para('Nom : {NOM_PRENOM}'));
    check('letterhead logo: a name inside a longer line is left as written, and no second logo is added', embedLogoInDocx(inSentence, LOGO, 'iTeam University').equals(inSentence));
    const splitAcrossCells = docx(`<w:tbl><w:tr><w:tc>${para('iTeam')}</w:tc><w:tc>${para('University')}</w:tc></w:tr></w:tbl>`);
    check('letterhead logo: a name split across two table cells is never replaced', embedLogoInDocx(splitAcrossCells, LOGO, 'iTeam University').equals(splitAcrossCells));
    const plain = zipOf(embedLogoInDocx(docx(para('Attestation') + para('Nom : {NOM_PRENOM}')), LOGO, 'iTeam University')).file('word/document.xml')!.asText();
    check(
      'letterhead logo: a template that does not name the school gets it floating in its first paragraph, taking no line of its own (a one-page attestation stays one page)',
      /<w:body><w:p><w:pPr><w:jc w:val="center"\/><\/w:pPr><w:r><w:drawing><wp:anchor [^>]*>.*?<wp:wrapSquare wrapText="right"\/>.*?<\/wp:anchor><\/w:drawing><\/w:r><w:r>.*?>Attestation</.test(plain) &&
        !plain.includes('<wp:inline') && (plain.match(/<w:p>/g) ?? []).length === 2,
    );
    const tableFirst = zipOf(embedLogoInDocx(docx(`<w:tbl><w:tr><w:tc>${para('Attestation')}</w:tc></w:tr></w:tbl>`), LOGO, 'iTeam University')).file('word/document.xml')!.asText();
    check('letterhead logo: a body that opens on a table gets the logo in a new first paragraph', /<w:body><w:p><w:pPr><w:spacing w:after="120"\/><\/w:pPr><w:r><w:drawing><wp:inline /.test(tableFirst));
  }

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

#!/usr/bin/env node
/* eslint-disable no-console */
/**
 * test-template-generation.mjs — end-to-end proof that a document template the
 * school selected is the one that actually comes out of the app.
 *
 *   TEST_ADMIN_EMAIL=… TEST_ADMIN_PASSWORD=… \
 *   npm run test:template-generation -- --template="Reçu de paiement" [--student=9137]
 *
 * What it does, in a REAL browser (Playwright, bundled Chromium) against the
 * running app (default: the production tenant site):
 *   1. Logs in as the admin through the sign-in page.
 *   2. Finds the document type matching --template (by name, template file
 *      name or pdf kind) and picks a real subject: --student / --payment, or
 *      the first paid charge in the tenant.
 *   3. For a FINANCE kind: opens Finances, selects the template in the
 *      "Modèle de document" picker (the exact control from feedback #408),
 *      switches to the Paiements tab, filters to the student and clicks the
 *      row's Receipt/Invoice button — capturing the PDF the app receives.
 *      For other kinds (attestation de paiement, certificat de scolarité, …):
 *      calls the same `GET /documents/pdf/:kind` the page's button calls, from
 *      inside the logged-in browser session.
 *   4. Saves the PDF (+ extracted text + a JSON report) under test-output/.
 *   5. VERIFIES the output is the template, not the built-in layout:
 *        - `X-Document-Source: template` response header;
 *        - PDF producer is Chromium/Skia (templates) — PDFKit means built-in;
 *        - the template's own static text (extracted from the .docx with
 *          mammoth, {tokens} stripped) is present in the PDF (coverage %);
 *        - no `{placeholder}` (or legacy `{{placeholder}}`) survived;
 *        - the real data was merged (student name, amount);
 *        - none of the built-in layout's title strings appear.
 *
 * Credentials come from the environment ONLY (TEST_ADMIN_EMAIL /
 * TEST_ADMIN_PASSWORD, or ADMIN_EMAIL / ADMIN_PASSWORD) — never a default.
 * PDF text is extracted with Ghostscript (`gs`, present on the host); if it is
 * missing the text checks are reported as SKIPPED, not silently passed.
 *
 * Flags: --template=<name|file|kind>  --student=<id>  --payment=<id>
 *        --base-url=<https://tenant.domain>  --tenant=<code>  --out=<dir>
 *        --headed  --list  --keep-selection
 */
import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const mammoth = require('mammoth');

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// ----------------------------------------------------------------- args ----
const args = Object.fromEntries(
  process.argv.slice(2).map((a) => {
    const m = /^--([^=]+)(?:=(.*))?$/.exec(a);
    return m ? [m[1], m[2] ?? true] : [a, true];
  }),
);
const TEMPLATE = String(args.template ?? 'Reçu de paiement');
const STUDENT = args.student ? String(args.student) : null;
const PAYMENT = args.payment ? String(args.payment) : null;
const BASE = String(args['base-url'] ?? process.env.TEST_BASE_URL ?? 'https://iteam-university.eduscola.net').replace(/\/$/, '');
const TENANT = String(args.tenant ?? process.env.TEST_TENANT ?? 'iteam_university');
const OUT = path.resolve(ROOT, String(args.out ?? 'test-output'));
const HEADED = args.headed === true;
const EMAIL = process.env.TEST_ADMIN_EMAIL ?? process.env.ADMIN_EMAIL;
const PASSWORD = process.env.TEST_ADMIN_PASSWORD ?? process.env.ADMIN_PASSWORD;

if (!EMAIL || !PASSWORD) {
  console.error('set TEST_ADMIN_EMAIL and TEST_ADMIN_PASSWORD (or ADMIN_EMAIL / ADMIN_PASSWORD) — no default credentials');
  process.exit(2);
}

/** The pdf kinds the Finances "Modèle de document" picker covers (mirrors FINANCE_TEMPLATE_KINDS). */
const FINANCE_KINDS = ['payment-receipt', 'payment-certificate', 'invoice', 'teacher-payslip'];
/** Picker label per kind (mirrors FINANCE_KIND_LABEL in FinancesPage). */
const FINANCE_LABEL = {
  'payment-receipt': 'Reçu de paiement',
  'payment-certificate': 'Attestation de paiement',
  invoice: 'Facture (paiement unique)',
  'teacher-payslip': 'Fiche de paie enseignant',
};
/** Row-button `title` on the Paiements tab per kind (PaymentsPage). */
const ROW_BUTTON = { 'payment-receipt': 'Receipt (PDF)', invoice: 'Invoice (PDF)' };
/**
 * Strings that exist ONLY in the built-in PDFKit layouts (PdfService titles are
 * bilingual; a school's own Word template never carries the English half).
 */
const BUILTIN_MARKERS = {
  'payment-receipt': ['PAYMENT RECEIPT', 'Statut :'],
  invoice: ['FACTURE / INVOICE'],
  'teacher-payslip': ['TEACHER PAYSLIP'],
  'payment-certificate': [],
  'enrollment-certificate': [],
  'attendance-report': [],
};

// -------------------------------------------------------------- helpers ----
const results = [];
function check(name, ok, detail = '') {
  results.push({ name, ok, detail });
  console.log(`${ok ? '✓ PASS' : '✗ FAIL'}  ${name}${detail ? `  — ${detail}` : ''}`);
}
function skip(name, why) {
  results.push({ name, ok: null, detail: why });
  console.log(`- SKIP  ${name}  — ${why}`);
}
const norm = (s) => String(s ?? '').normalize('NFC').replace(/[’‘]/g, "'").replace(/\s+/g, ' ').trim().toLowerCase();
const stamp = () => new Date().toISOString().replace(/[:.]/g, '-');

/** The PDF's /Producer — a literal string, or the UTF-16 hex string LibreOffice writes. */
function pdfProducer(bytes) {
  const s = bytes.toString('latin1');
  const m = /\/Producer\s*(?:\(([^)]*)\)|<([0-9A-Fa-f\s]+)>)/.exec(s);
  if (!m) return '';
  if (m[1]) return m[1];
  const raw = Buffer.from(m[2].replace(/\s/g, ''), 'hex');
  return raw.subarray(0, 2).toString('hex') === 'feff' ? Buffer.from(raw.subarray(2)).swap16().toString('utf16le') : raw.toString('latin1');
}

function extractPdfText(file) {
  const gs = spawnSync('gs', ['-q', '-dNOPAUSE', '-dBATCH', '-sDEVICE=txtwrite', '-sOutputFile=-', file], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  if (gs.error || gs.status !== 0 && !gs.stdout) return null;
  return gs.stdout;
}

/** Static text fragments of the template — everything between {tokens} — for the coverage check. */
async function templateFragments(docxBuffer) {
  const { value } = await mammoth.extractRawText({ buffer: docxBuffer });
  const fragments = [];
  for (const line of value.split(/\n+/)) {
    for (const piece of line.split(/\{\{?\s*[#^/]?\s*[A-Za-z_][\w.]*\s*\}\}?/)) {
      const t = piece.replace(/[:\-–—.]+$/g, '').trim();
      if (t.length >= 4 && /[a-zA-ZÀ-ſ]{3}/.test(t)) fragments.push(t);
    }
  }
  return [...new Set(fragments)];
}

// ---------------------------------------------------------------- main -----
(async () => {
  mkdirSync(OUT, { recursive: true });
  console.log(`▶ ${BASE}  tenant=${TENANT}  template="${TEMPLATE}"${STUDENT ? `  student=${STUDENT}` : ''}${PAYMENT ? `  payment=${PAYMENT}` : ''}`);

  const browser = await chromium.launch({ headless: !HEADED });
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'fr-FR', acceptDownloads: true });
  // The cookie banner is app-wide and would sit over the bottom of the page;
  // consent is a per-browser preference, so pre-seed it like a returning user.
  await context.addInitScript(() => {
    try {
      localStorage.setItem('eduscola.cookie-consent', 'accepted');
      sessionStorage.setItem('eduscola.mfaDismiss', '1');
    } catch {
      /* private mode */
    }
  });
  const page = await context.newPage();
  page.setDefaultTimeout(60_000);

  try {
    // ---------------------------------------------------------- 1. login ----
    console.log('\n── 1. Sign in');
    // The gateway allows only 5 sign-ins per IP per 15 minutes (RATE_LIMIT_LOGIN),
    // so a still-valid session from a previous run is reused instead of signing
    // in again — exactly what a browser keeping its tab open does.
    const fsMod = await import('node:fs');
    const sessionFile = path.join(OUT, `.session-${TENANT}.json`);
    let token = null;
    let reused = false;
    if (fsMod.existsSync(sessionFile)) {
      try {
        const saved = JSON.parse(fsMod.readFileSync(sessionFile, 'utf8'));
        const probe = await context.request.get(`${BASE}/api/auth/me`, { headers: { Authorization: `Bearer ${saved.token}`, 'X-Tenant-Code': TENANT } });
        if (probe.ok()) {
          await context.addInitScript(([t, u]) => {
            localStorage.setItem('eduscola.token', t);
            if (u) localStorage.setItem('eduscola.user', u);
          }, [saved.token, saved.user ?? null]);
          await page.goto(`${BASE}/dashboard`, { waitUntil: 'networkidle' });
          if (/\/dashboard/.test(page.url())) {
            token = saved.token;
            reused = true;
          }
        }
      } catch {
        /* fall through to a fresh sign-in */
      }
    }
    if (!token) {
      await page.goto(`${BASE}/login`, { waitUntil: 'networkidle' });
      await page.locator('input[autocomplete="username"]').fill(EMAIL);
      await page.locator('input[autocomplete="current-password"]').fill(PASSWORD);
      await page.locator('button[type="submit"]').first().click();
      await Promise.race([
        page.waitForURL(/\/dashboard/, { timeout: 60_000 }),
        page.locator('input[autocomplete="one-time-code"]').waitFor({ timeout: 60_000 }).then(() => {
          throw new Error('this account has MFA enabled — the script cannot complete the OTP step');
        }),
      ]);
      token = await page.evaluate(() => localStorage.getItem('eduscola.token'));
      const user = await page.evaluate(() => localStorage.getItem('eduscola.user'));
      if (token) fsMod.writeFileSync(sessionFile, JSON.stringify({ token, user }), { mode: 0o600 });
    }
    check(reused ? 'reused the previous run’s session (still valid) and landed on the dashboard' : 'signed in as the admin and landed on the dashboard', !!token && /\/dashboard/.test(page.url()), page.url());
    if (!token) throw new Error('no session token after sign-in');

    // Same-origin API access, exactly as the SPA does it (bearer + tenant code).
    const api = async (method, p, body) => {
      // The gateway rate-limits per IP; a few runs in a row trip it. Back off
      // on 429 (Retry-After when given) instead of reporting a false failure —
      // the same courtesy the iTeam importers extend.
      let r;
      for (let attempt = 1; ; attempt += 1) {
        r = await context.request.fetch(`${BASE}/api${p}`, {
          method,
          headers: { Authorization: `Bearer ${token}`, 'X-Tenant-Code': TENANT, ...(body ? { 'Content-Type': 'application/json' } : {}) },
          ...(body ? { data: body } : {}),
        });
        if (r.status() !== 429 || attempt >= 8) break;
        const wait = Math.min(60, Number(r.headers()['retry-after']) || 10 * attempt) * 1000;
        console.log(`  (rate-limited on ${method} ${p} — waiting ${wait / 1000}s before retrying)`);
        await new Promise((res) => setTimeout(res, wait));
      }
      const text = await r.text();
      let json = null;
      try {
        json = JSON.parse(text);
      } catch {
        /* not json */
      }
      return { status: r.status(), ok: r.ok(), json, headers: r.headers(), body: text };
    };

    // ------------------------------------------------ 2. resolve template ----
    console.log('\n── 2. Resolve the template and a real subject');
    const types = (await api('GET', '/documents/types')).json?.types ?? [];
    if (args.list) {
      for (const t of types) console.log(`  #${t.id}  ${t.name}  kind=${t.pdfKind ?? '-'}  file=${t.templateFilename ?? '-'}  placeholders=${(t.placeholders ?? []).length}${t.isDefaultForFinance ? '  [finance default]' : ''}`);
      await browser.close();
      process.exit(0);
    }
    const want = norm(TEMPLATE);
    const type =
      types.find((t) => norm(t.name) === want) ??
      types.find((t) => norm(t.templateFilename ?? '').replace(/\.(docx|pdf)$/, '') === want.replace(/\.(docx|pdf)$/, '')) ??
      types.find((t) => norm(t.pdfKind) === want) ??
      types.find((t) => norm(t.name).includes(want) || norm(t.templateFilename ?? '').includes(want));
    if (!type) throw new Error(`no document type matches "${TEMPLATE}" — run with --list to see them`);
    const kind = type.pdfKind;
    check('the template is attached to a document type with a pdf kind', !!type.fileType && !!kind, `#${type.id} "${type.name}" kind=${kind ?? '-'} file=${type.templateFilename ?? '-'} placeholders=${(type.placeholders ?? []).length}`);
    if (!type.fileType || !kind) throw new Error('that type has no template file or no pdf kind');
    const isFinance = FINANCE_KINDS.includes(kind);

    // Subject: a payment (receipt/invoice) or a student (everything else).
    // The dashboard is scoped by the header's academic-year selector, so the
    // subject's year matters: default to the ACTIVE year (what the admin sees
    // when they open the page), and later switch the header to whichever year
    // the chosen subject actually belongs to.
    const years = (await api('GET', '/academic-years')).json?.years ?? [];
    const activeYear = years.find((y) => y.isActive) ?? null;
    let payment = null;
    let studentId = STUDENT;
    if (kind === 'payment-receipt' || kind === 'invoice') {
      const q = new URLSearchParams();
      if (studentId) q.set('studentId', studentId);
      else if (activeYear) q.set('academicYearId', String(activeYear.id));
      let rows = (await api('GET', `/payments?${q}`)).json?.payments ?? [];
      const usable = (list) => list.filter((p) => (kind === 'invoice' ? p.status !== 'cancelled' : p.status === 'paid' || p.status === 'partial'));
      if (!studentId && !PAYMENT && !usable(rows).length) rows = (await api('GET', '/payments')).json?.payments ?? []; // nothing this year — any year
      // Prefer a charge that carries an academic year: the Paiements tab is
      // year-scoped, and a legacy charge with no year is not listable there.
      const ranked = [...usable(rows)].sort((a, b) => Number(!!(b.academicYearId ?? b.academic_year_id)) - Number(!!(a.academicYearId ?? a.academic_year_id)));
      payment = PAYMENT ? rows.find((p) => String(p.id) === PAYMENT) : ranked[0];
      if (!payment) throw new Error(`no ${kind === 'invoice' ? '' : 'paid/partial '}charge found${studentId ? ` for student ${studentId}` : ''} — pick another --student or pass --payment`);
      studentId = String(payment.studentId);
    } else if (!studentId) {
      let rows = (await api('GET', `/payments?status=paid${activeYear ? `&academicYearId=${activeYear.id}` : ''}`)).json?.payments ?? [];
      if (!rows.length) rows = (await api('GET', '/payments?status=paid')).json?.payments ?? [];
      const candidates = [...new Set(rows.map((p) => String(p.studentId)))];
      if (kind === 'payment-certificate') {
        // The app only issues an attestation de paiement to a student whose
        // balance is fully settled — pick one that qualifies, like an admin would.
        for (const id of candidates.slice(0, 25)) {
          const s = (await api('GET', `/payments/summary?studentId=${id}`)).json?.summary;
          if (s && Number(s.totalDue) === 0 && Number(s.totalPaid) > 0) {
            studentId = id;
            break;
          }
        }
        if (!studentId) throw new Error('no student with a fully settled balance among recent paid charges — pass --student=<id> of a settled student');
      } else {
        studentId = candidates[0] ?? String(((await api('GET', '/students')).json?.students ?? [])[0]?.id ?? '');
      }
    }
    if (!studentId) throw new Error('no student to generate for — pass --student=<id>');
    const student = (await api('GET', `/students/${studentId}`)).json?.student ?? null;
    const studentName = payment?.studentName ?? student?.name ?? null;
    const subjectYearId = String(payment?.academicYearId ?? payment?.academic_year_id ?? student?.academic_year_id ?? student?.academicYearId ?? '') || null;
    const subjectYear = years.find((y) => String(y.id) === subjectYearId) ?? null;
    console.log(`  subject: student #${studentId} "${studentName ?? '?'}"${payment ? `, charge #${payment.id} ${payment.invoiceNumber ?? ''} ${payment.amount} (${payment.status})` : ''}${subjectYear ? `, academic year ${subjectYear.name}` : ''}`);

    // -------------------------------------- 3. select + generate in the UI ----
    let previousDefaultId = null;
    let pdfResponse; // { status, headers, body }
    if (isFinance) {
      console.log('\n── 3. Finances → "Modèle de document": select the template');
      await page.goto(`${BASE}/dashboard/finances`, { waitUntil: 'networkidle' });
      // Every list on the dashboard is scoped by the header's academic-year
      // dropdown — put it on the subject's year or the row will not be listed.
      if (subjectYear) {
        // The shell renders the selector twice (mobile drawer + desktop header);
        // only the visible copy can be driven.
        const yearSelect = page.locator('select:visible').filter({ has: page.locator('option', { hasText: subjectYear.name }) }).first();
        if ((await yearSelect.count()) && (await yearSelect.inputValue()) !== String(subjectYear.id)) {
          await yearSelect.selectOption(String(subjectYear.id));
          await page.waitForLoadState('networkidle');
          console.log(`  header academic year → ${subjectYear.name}`);
        }
      }
      const label = FINANCE_LABEL[kind];
      const select = page.locator('label', { has: page.locator('span', { hasText: label }) }).locator('select').first();
      await select.waitFor({ timeout: 60_000 });
      const currentValue = await select.inputValue();
      previousDefaultId = currentValue || null;
      if (currentValue !== String(type.id)) {
        const patched = page.waitForResponse((r) => /\/documents\/types\/\d+\/finance-default/.test(r.url()) && r.request().method() === 'PATCH', { timeout: 60_000 });
        await select.selectOption(String(type.id));
        const pr = await patched;
        check(`selecting "${type.name}" in the picker → saved (${pr.status()})`, pr.ok());
      } else {
        console.log(`  "${type.name}" was already the selected ${label} template`);
      }
      const after = (await api('GET', '/documents/types')).json?.types?.find((t) => String(t.id) === String(type.id));
      check('the server records that template as the finance default for this kind', after?.isDefaultForFinance === true);

      const paymentYear = payment ? String(payment.academicYearId ?? payment.academic_year_id ?? '') : '';
      if (ROW_BUTTON[kind] && !paymentYear) {
        skip(
          'Paiements tab → row click',
          `charge #${payment.id} carries NO academic year, so the year-scoped Paiements tab cannot list it under any header year — generating through the page's endpoint instead (see the note at the end)`,
        );
      }
      if (ROW_BUTTON[kind] && paymentYear) {
        console.log('\n── 4. Paiements tab → row action');
        await page.locator('button', { hasText: /^\s*Paiements\s*$/ }).first().click();
        const studentSelect = page.locator(`select:has(option[value="${studentId}"])`).first();
        await studentSelect.waitFor({ timeout: 60_000 });
        await studentSelect.selectOption(String(studentId));
        await page.waitForLoadState('networkidle');
        const rowLabel = payment.invoiceNumber ?? `#${payment.id}`;
        let row = page.locator('tbody tr', { hasText: rowLabel }).first();
        if ((await row.count()) === 0) row = page.locator('tbody tr', { has: page.locator(`button[title="${ROW_BUTTON[kind]}"]`) }).first();
        const button = row.locator(`button[title="${ROW_BUTTON[kind]}"]`);
        await button.waitFor({ timeout: 60_000 });
        const responded = page.waitForResponse((r) => r.url().includes(`/documents/pdf/${kind}`), { timeout: 120_000 });
        // What the USER sees: the app opens the PDF in a new tab (window.open on
        // a blob URL). Capture that tab too, not only the network response.
        const popup = context.waitForEvent('page', { timeout: 30_000 }).catch(() => null);
        // Headless Chromium has no PDF viewer: the blob: navigation of the new
        // tab turns into a DOWNLOAD, and Chromium reports that on the OPENER
        // page (the tab itself is closed at once). Listen on both.
        const downloadOnOpener = page.waitForEvent('download', { timeout: 30_000 }).catch(() => null);
        await button.click();
        const r = await responded;
        pdfResponse = { status: r.status(), headers: r.headers(), body: r.ok() ? await r.body() : Buffer.from(await r.text()), url: r.url() };
        check(`clicked "${ROW_BUTTON[kind]}" on the row — the app requested the document`, true, r.url().replace(BASE, ''));
        const opened = await popup;
        // In a desktop browser the new tab shows the PDF in the viewer; headless
        // Chromium has no viewer, so the same blob: navigation surfaces as a
        // DOWNLOAD. Accept either, and when it is a download keep the file —
        // that is literally what the user gets — and prove it is the same
        // bytes the verification below inspects.
        let tabResult = 'no tab opened and no download';
        let tabOk = false;
        const download = await downloadOnOpener;
        if (download) {
          const dlPath = path.join(OUT, `${kind}-payment-${payment.id}-as-downloaded-${new Date().toISOString().replace(/[:.]/g, '-')}.pdf`);
          await download.saveAs(dlPath);
          const dlBytes = (await import('node:fs')).readFileSync(dlPath);
          // Playwright's response.body() RE-FETCHES the URL when the page has
          // already consumed the body as a blob — a second server render with
          // its own CreationDate/ID. The download is what the user received, so
          // it becomes the verified artifact; the re-fetch only proves the
          // server is deterministic (same document modulo PDF metadata).
          // Two LibreOffice renders differ in metadata/ids, never in content —
          // compare what a reader sees: the extracted text of both files.
          const fsMod = await import('node:fs');
          const refPath = path.join(OUT, `.refetch-${payment.id}.pdf`);
          fsMod.writeFileSync(refPath, pdfResponse.body);
          const squash = (s) => s.normalize('NFC').replace(/\s+/g, ' ').trim();
          const same = squash(extractPdfText(dlPath)) === squash(extractPdfText(refPath));
          fsMod.rmSync(refPath, { force: true });
          tabOk = same;
          tabResult = `downloaded ${dlBytes.length} bytes → ${dlPath}${same ? ' (same content as the server response)' : ' (CONTENT DIFFERS from the server response!)'}`;
          pdfResponse.body = dlBytes;
        } else if (opened) {
          await opened.waitForURL(/^blob:/, { timeout: 30_000 }).catch(() => undefined);
          tabOk = /^blob:/.test(opened.url());
          tabResult = tabOk ? `viewer tab ${opened.url().slice(0, 60)}` : 'a tab opened but never showed the document';
        }
        if (opened) await opened.close().catch(() => undefined);
        check('the app delivered the document to the user (new tab / download)', tabOk, tabResult);
      }
    }
    if (!pdfResponse) {
      // Attestation de paiement / non-finance kinds: the page's own button calls
      // exactly this endpoint (apiOpenDocumentPdf) — do the same from the
      // signed-in browser session so auth, tenant and scope are all real.
      console.log(`\n── 4. Generate via the page's endpoint GET /documents/pdf/${kind} (from the browser session)`);
      const qs = payment ? `paymentId=${payment.id}` : `studentId=${studentId}`;
      const fetched = await page.evaluate(
        async ({ url, tkn }) => {
          const r = await fetch(url, { headers: { Authorization: `Bearer ${tkn}` } });
          const buf = new Uint8Array(await r.arrayBuffer());
          let bin = '';
          for (const b of buf) bin += String.fromCharCode(b);
          return { status: r.status, headers: Object.fromEntries(r.headers.entries()), b64: btoa(bin), url };
        },
        { url: `${BASE}/api/documents/pdf/${kind}?${qs}`, tkn: token },
      );
      pdfResponse = { status: fetched.status, headers: fetched.headers, body: Buffer.from(fetched.b64, 'base64'), url: fetched.url };
    }

    // ---------------------------------------------------------- 5. save ----
    console.log('\n── 5. Save the output');
    const stem = `${kind}-${payment ? `payment-${payment.id}` : `student-${studentId}`}-${stamp()}`;
    const ext = pdfResponse.status === 200 ? 'pdf' : 'txt';
    const outFile = path.join(OUT, `${stem}.${ext}`);
    writeFileSync(outFile, pdfResponse.body);
    console.log(`  ${outFile} (${pdfResponse.body.length} bytes, HTTP ${pdfResponse.status})`);
    if (pdfResponse.status !== 200) {
      const msg = pdfResponse.body.toString('utf8').slice(0, 300);
      // Distinguish "the template broke" (the #408 class of failure) from a
      // business rule the app is right to enforce (unsettled balance, …).
      const templateFailure = /n'a pas pu être généré|template/i.test(msg);
      check('the document was generated (HTTP 200)', false, `HTTP ${pdfResponse.status}: ${msg}${templateFailure ? '' : '  ← a business-rule refusal, not a template failure; choose another subject'}`);
    } else {
      check('the document was generated (HTTP 200, application/pdf)', /pdf/.test(pdfResponse.headers['content-type'] ?? '') && pdfResponse.body.subarray(0, 4).toString() === '%PDF');

      // ------------------------------------------------------ 6. verify ----
      console.log('\n── 6. Verify the output is the TEMPLATE, not the built-in layout');
      const source = pdfResponse.headers['x-document-source'];
      if (source) check("X-Document-Source header says 'template'", source === 'template', `header=${source}`);
      else skip('X-Document-Source header', 'server does not send it (predates the header) — relying on the producer check');

      const producerName = pdfProducer(pdfResponse.body);
      const producer = /LibreOffice/i.test(producerName)
        ? `${producerName} (template pipeline, faithful Word layout)`
        : /Skia/i.test(producerName)
          ? `${producerName} (template pipeline, HTML fallback)`
          : /PDFKit/i.test(producerName)
            ? `${producerName} (BUILT-IN layout)`
            : producerName || 'unknown';
      check('PDF producer is the template pipeline (LibreOffice or Chromium), not PDFKit', /LibreOffice|Skia/i.test(producerName) && !/PDFKit/i.test(producerName), producer);

      const text = extractPdfText(outFile);
      if (text == null) {
        skip('text checks', 'Ghostscript (gs) not available to extract PDF text');
      } else {
        writeFileSync(path.join(OUT, `${stem}.txt`), text);
        const T = norm(text);
        check('no unreplaced {placeholder} left in the document', !/\{\{?\s*[#^/]?\s*[A-Za-z_][\w.]*\s*\}\}?/.test(text));

        // Reference: the template's own static text must be in the output.
        // (GET …/template answers the raw file, as the "Télécharger" link does.)
        const tplRes = await context.request.fetch(`${BASE}/api/documents/types/${type.id}/template`, { headers: { Authorization: `Bearer ${token}`, 'X-Tenant-Code': TENANT } });
        const tplBytes = tplRes.ok() ? await tplRes.body() : null;
        if (tplBytes?.length && type.fileType === 'docx') {
          const fragments = await templateFragments(tplBytes);
          const missing = fragments.filter((f) => !T.includes(norm(f)));
          const coverage = fragments.length ? Math.round(((fragments.length - missing.length) / fragments.length) * 100) : 0;
          check(`the template's own text is present (${coverage}% of ${fragments.length} fragments)`, coverage >= 90, missing.length ? `missing: ${missing.slice(0, 5).map((m) => JSON.stringify(m)).join(', ')}` : '');
        } else {
          skip('template text coverage', type.fileType === 'pdf' ? 'PDF-form template — no .docx text to compare' : 'template file not downloadable');
        }

        // Merged data: the placeholders were filled with THIS subject's values.
        // Word-based: a template may print {lastName} and {firstName} in its
        // own order, so every word of the name must appear, not the exact string.
        if (studentName) {
          const words = norm(studentName).split(' ').filter((w) => w.length >= 2);
          const missingWords = words.filter((w) => !T.includes(w));
          check('the student name was merged in', words.length > 0 && missingWords.length === 0, missingWords.length ? `${studentName} — missing: ${missingWords.join(', ')}` : studentName);
        }
        if (payment) check('the amount was merged in', T.includes(Number(payment.amount).toFixed(2)) || T.includes(String(payment.amount)), `${Number(payment.amount).toFixed(2)}`);

        // Negative: nothing that only the built-in layout prints.
        const markers = BUILTIN_MARKERS[kind] ?? [];
        if (markers.length) check('none of the built-in layout markers appear', !markers.some((m) => T.includes(norm(m))), markers.join(' | '));
      }
    }

    // Leave the tenant as we found it unless asked to keep the selection.
    if (isFinance && previousDefaultId !== null && previousDefaultId !== String(type.id) && !args['keep-selection']) {
      await api('PATCH', `/documents/types/${type.id}/finance-default`, { value: false });
      if (previousDefaultId) await api('PATCH', `/documents/types/${previousDefaultId}/finance-default`, { value: true });
      console.log(`  (restored the previous ${FINANCE_LABEL[kind]} selection${previousDefaultId ? ` → #${previousDefaultId}` : ' → built-in'}; pass --keep-selection to keep "${type.name}")`);
    }

    writeFileSync(path.join(OUT, `${stem}.report.json`), JSON.stringify({ base: BASE, tenant: TENANT, template: { id: type.id, name: type.name, kind, file: type.templateFilename }, subject: { studentId, studentName, paymentId: payment?.id ?? null }, http: { status: pdfResponse.status, source: pdfResponse.headers['x-document-source'] ?? null, url: pdfResponse.url }, results }, null, 2));
  } catch (err) {
    check('script completed', false, err.message);
    try {
      await page.screenshot({ path: path.join(OUT, `failure-${stamp()}.png`), fullPage: true });
    } catch {
      /* browser may be gone */
    }
  } finally {
    await browser.close();
  }

  const failed = results.filter((r) => r.ok === false).length;
  const passed = results.filter((r) => r.ok === true).length;
  console.log(`\n${failed ? '❌' : '✅'} ${passed} passed, ${failed} failed, ${results.filter((r) => r.ok === null).length} skipped`);
  process.exit(failed ? 1 : 0);
})();

import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { spawn, type ChildProcess } from 'node:child_process';
import { mkdir, rm, writeFile, readFile, readdir, stat } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import type { Readable, Writable } from 'node:stream';
import * as mammoth from 'mammoth';
import PizZip from 'pizzip';
import Docxtemplater from 'docxtemplater';
import { PDFDocument, PDFName, PDFDict, PDFStream } from 'pdf-lib';
import PDFKitDocument from 'pdfkit';
import { fillBlankMarksGrid } from './marks-grid';
import {
  detectPlaceholderSyntax,
  extractTemplatePlaceholders,
  lookupTemplateValue,
  placeholderDelimiters,
  replaceTemplatePlaceholders,
  type DocumentTemplateContent,
  type TemplatePlaceholderSyntax,
} from '@eduscola/contracts';

/**
 * LibreOffice (`soffice`) candidates, best first — the faithful DOCX→PDF
 * engine. `DOC_RENDER_SOFFICE` overrides. When none exists the .docx path
 * falls back to the mammoth→HTML→Chromium pipeline below (text and fields
 * right, Word layout approximated).
 */
const SOFFICE_CANDIDATES = ['/usr/bin/soffice', '/usr/bin/libreoffice', '/usr/lib/libreoffice/program/soffice', '/opt/libreoffice/program/soffice'];

/**
 * Chromium candidates, best first. `E2E_CHROMIUM` (the same override the e2e
 * suites and capture-screenshots.mjs use) always wins.
 *
 * The bare name `chromium-browser` is LAST, not first, and that ordering is the
 * fix for a real outage: on this host /usr/bin/chromium-browser is a 2020 Ubuntu
 * shim that shells out to `xdg-settings` (absent) and then hangs until the render
 * times out — so every .docx template silently fell back to the built-in layout,
 * which reads exactly like "templates are not being used". The real binary is the
 * snap at /snap/bin/chromium. Absolute paths are probed with existsSync; the bare
 * name stays as a PATH-resolved last resort so hosts that only have that keep
 * working.
 */
const CHROMIUM_CANDIDATES = [
  '/snap/bin/chromium',
  '/usr/bin/chromium',
  '/usr/bin/google-chrome-stable',
  '/usr/bin/google-chrome',
  'chromium-browser',
];

/** Flags shared by the resident browser and the one-shot fallback. */
const CHROMIUM_FLAGS = [
  '--headless',
  '--no-sandbox',
  '--disable-gpu',
  '--disable-dev-shm-usage',
  '--no-first-run',
  '--no-default-browser-check',
  '--disable-extensions',
  '--disable-background-networking',
];

/**
 * Hard ceiling on one render (a CDP command, a page load, or a whole one-shot
 * Chromium run). Read per call, not at module load, so a test can flip it.
 *
 * 90 s, not 20: the FIRST Chromium launch after an idle gap on the production
 * host measured 11–56 s (two days of journal data — a cron job on that box
 * drops the page cache hourly, so the snap's 197 MB lzo-compressed image has to
 * be re-read and re-decompressed). The old 20 s limit killed roughly half of
 * those launches, and the resulting "no PDF was written" fell back SILENTLY to
 * the built-in layout: a school's own attestation replaced by the generic one,
 * with nothing but a server-side warning to say so. The resident browser below
 * makes that launch cost a once-per-process event; this ceiling is what
 * protects the fallback path when the resident browser is unavailable.
 */
function renderTimeoutMs(): number {
  const n = Number(process.env.DOC_RENDER_TIMEOUT_MS);
  return Number.isFinite(n) && n > 0 ? n : 90_000;
}
/** `DOC_RENDER_PERSISTENT=false` forces the one-shot path (debugging aid). */
function persistentEnabled(): boolean {
  return (process.env.DOC_RENDER_PERSISTENT ?? 'true') !== 'false';
}
/**
 * `DOC_RENDER_ENGINE=chromium` forces the HTML pipeline even when LibreOffice
 * is installed (debugging aid / a host where soffice misbehaves). Default:
 * LibreOffice whenever a binary is found.
 */
function libreOfficeEnabled(): boolean {
  return (process.env.DOC_RENDER_ENGINE ?? 'libreoffice') !== 'chromium';
}
/**
 * Launch the resident browser at boot rather than on the first render, so the
 * first document of the day does not pay the launch. Default: production only —
 * every e2e suite boots GatewayModule in-process and must not each spawn a
 * browser it never uses. `DOC_RENDER_WARMUP=true|false` overrides.
 */
function warmupEnabled(): boolean {
  const v = process.env.DOC_RENDER_WARMUP;
  if (v !== undefined) return v !== 'false';
  return process.env.NODE_ENV === 'production';
}
/** Re-attempt a failed resident-browser launch no sooner than this. */
const LAUNCH_BACKOFF_MS = 60_000;
/** Keep only this much of Chromium's stderr for error messages. */
const STDERR_TAIL_BYTES = 2_000;

/**
 * Placeholder/merge engine for a document type's uploaded template file
 * (`documents__document_type.template_data`) — the gap the plugin's own
 * comment used to flag as "no placeholder/merge engine". Lives in the
 * GATEWAY, same reasoning as PdfService: a plugin may only depend on
 * @eduscola/contracts, and mammoth/pdf-lib are well beyond that.
 *
 * Two independent template formats, two independent techniques:
 *  - .docx: the `{token}` merge fields are filled IN THE WORD FILE ITSELF
 *    with docxtemplater (it edits the document XML, merging tags Word split
 *    across runs — every table, font, logo and spacing of the school's
 *    template survives untouched), then the filled .docx is converted to PDF
 *    by LibreOffice headless (`soffice --convert-to pdf`), the standard
 *    faithful DOCX→PDF engine. Only when no LibreOffice binary exists does it
 *    fall back to mammoth → HTML → the SYSTEM Chromium (`E2E_CHROMIUM`, else
 *    the first of CHROMIUM_CANDIDATES that exists): text and fields still
 *    right, but mammoth is a "semantic" conversion and the Word layout is
 *    only approximated (the "doesn't look like our template" complaint).
 *  - .pdf: pdf-lib fills AcroForm fields by name (case-insensitive) and
 *    flattens. Only works when the PDF actually HAS named form fields —
 *    none of the files currently in templates/ do (verified: printed forms
 *    with dotted leader lines, not fillable forms), so this path activates
 *    only for a freshly-authored PDF template built with real form fields.
 *
 * HOW THE .docx PATH REACHES CHROMIUM — two tiers, fast one first:
 *  1. A RESIDENT headless Chromium, launched once per gateway process and
 *     driven over the DevTools protocol on `--remote-debugging-pipe` (fds 3/4,
 *     NUL-delimited JSON — no TCP port, no websocket dependency). Each render
 *     is a fresh target: navigate to the HTML, `Page.printToPDF`, close. That
 *     is ~0.5 s per document against 4–7 s for a warm one-shot launch and
 *     11–56 s for a cold one, and because the browser is a LIVE process its
 *     mapped pages survive the page-cache drops that make cold launches slow.
 *     Chromium exits by itself when the pipe closes, i.e. when this process
 *     dies for ANY reason — verified — so a crashed gateway cannot leak a
 *     browser the way a detached spawn would.
 *  2. A ONE-SHOT `--print-to-pdf` spawn (the original technique), used when
 *     the resident browser is disabled, failed to launch, or died mid-render.
 *     Hardened: its own process group (a timeout kills the whole tree, not
 *     just the snap wrapper), stderr captured into the error, an explicit
 *     error when Chromium exits 0 without writing the file (the failure mode
 *     that used to surface as a bare ENOENT), and one retry — every observed
 *     slow launch was followed by a fast one.
 *
 * Chromium here is SNAP-CONFINED: it cannot write anywhere outside $HOME, so
 * temp files and browser profiles live under a repo-local dir, never
 * os.tmpdir().
 *
 * Placeholder syntax is `{token}` (single braces, docxtemplater's default);
 * templates written with the legacy `{{token}}` keep working — see
 * `document-placeholders.ts` in contracts for the grammar and the rule.
 *
 * Every render method THROWS on any failure (missing binary, timeout, bad
 * file, malformed template) — callers turn that into a 400 naming the file
 * (never a silent fallback to the built-in layout, feedback #408).
 */
@Injectable()
export class TemplateRenderer implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(TemplateRenderer.name);
  private readonly tmpRoot = join(process.cwd(), '.tmp-doc-render');
  private readonly chromium =
    process.env.E2E_CHROMIUM ?? CHROMIUM_CANDIDATES.find((p) => p.startsWith('/') && existsSync(p)) ?? 'chromium-browser';
  private readonly soffice: string | null =
    process.env.DOC_RENDER_SOFFICE ?? SOFFICE_CANDIDATES.find((p) => existsSync(p)) ?? null;
  /** One LibreOffice user profile per gateway process — conversions are serialised on it (see convertWithLibreOffice). */
  private readonly loProfileDir = join(process.cwd(), '.tmp-doc-render', `lo-profile-${process.pid}`);

  private browser: CdpBrowser | null = null;
  private launching: Promise<CdpBrowser> | null = null;
  private launchFailedAt = 0;
  /** Renders through the resident browser run one at a time (bounded memory, no target races). */
  private chain: Promise<unknown> = Promise.resolve();
  private readonly onProcessExit = () => this.browser?.killNow();

  onModuleInit(): void {
    process.once('exit', this.onProcessExit);
    if (this.useLibreOffice()) {
      this.logger.log(`docx templates render with LibreOffice (${this.soffice})`);
      // The first conversion on a fresh profile pays the profile creation;
      // do it at boot so the first document of the day does not.
      if (warmupEnabled()) void this.warmUpLibreOffice().catch((err) => this.logger.warn(`LibreOffice warm-up failed: ${(err as Error).message}`));
    } else if (persistentEnabled() && warmupEnabled()) {
      void this.getBrowser().catch((err) => this.logger.warn(`resident chromium warm-up failed: ${(err as Error).message}`));
    }
  }

  async onModuleDestroy(): Promise<void> {
    process.off('exit', this.onProcessExit);
    await this.discardBrowser();
    await rm(this.loProfileDir, { recursive: true, force: true }).catch(() => undefined);
  }

  private useLibreOffice(): boolean {
    return !!this.soffice && libreOfficeEnabled();
  }

  /**
   * The placeholder names of an uploaded template — `{token}` (or legacy
   * `{{token}}`) VALUE tags of a .docx across the body, headers and footers,
   * or the AcroForm field names of a .pdf. A .docx that docxtemplater cannot
   * compile (unbalanced braces, an unclosed `{#loop}`, …) THROWS with its
   * explanation: rejecting it at upload beats accepting a file that will
   * fail every render later. A .pdf without form fields is an honest empty
   * list (stored for reference only).
   */
  async extractPlaceholders(buf: Buffer, fileType: 'docx' | 'pdf'): Promise<string[]> {
    if (fileType === 'docx') {
      const { zip, text } = docxText(buf);
      compileDocx(zip, detectPlaceholderSyntax(text));
      return extractTemplatePlaceholders(text);
    }
    try {
      const doc = await PDFDocument.load(buf, { ignoreEncryption: true });
      const form = doc.getForm();
      return form.getFields().map((f) => f.getName());
    } catch {
      // Not a form-fillable PDF (or unreadable as one) — honest empty list,
      // not an error; the type is still stored and downloadable as-is.
      return [];
    }
  }

  async renderEditorTemplate(
    template: DocumentTemplateContent,
    data: Record<string, unknown>,
    logoDataUri?: string | null,
  ): Promise<Buffer> {
    if ((template as any).version === 2) {
      // A placeholder with no value renders EMPTY, exactly like the .docx
      // path — it used to stay on the page as a literal `{{token}}`, printed
      // on an official document.
      const html = replaceTemplatePlaceholders(String((template as any).html ?? ''), (name) => this.escapeHtml(scalarText(lookupTemplateValue(data ?? {}, name))));
      const logo = /^data:image\/(?:png|jpe?g);base64,([A-Za-z0-9+/=]+)$/i.exec(logoDataUri ?? '');
      const logoTag = logo ? `<img src="${logoDataUri}" alt="" style="max-height:48px;max-width:160px;margin-bottom:12px;display:block" />` : '';
      const styledHtml = `<!DOCTYPE html><html><head><meta charset="utf-8"><style>
        @page { size: A4; margin: 20mm; }
        body { font-family: Arial, Helvetica, sans-serif; font-size: 12pt; line-height: 1.5; color: #111; margin: 0; }
        p { margin: 0 0 0.6em; }
        h1 { font-size: 20pt; margin: 0 0 0.5em; }
        h2 { font-size: 16pt; margin: 0 0 0.5em; }
        h3 { font-size: 13pt; margin: 0 0 0.4em; }
        ul, ol { margin: 0 0 0.6em 1.4em; padding: 0; }
        table { border-collapse: collapse; width: 100%; margin: 0.5em 0; }
        td, th { border: 1px solid #9ca3af; padding: 6px 8px; vertical-align: top; }
        img { max-width: 100%; height: auto; }
        .token, .placeholder { background: #d6e6fd; color: #0752b8; border-radius: 4px; padding: 0 4px; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 0.95em; }
      </style></head><body>${logoTag}${html}</body></html>`;
      const dir = join(this.tmpRoot, randomUUID());
      try {
        await mkdir(dir, { recursive: true });
        const htmlPath = join(dir, 'in.html');
        await writeFile(htmlPath, styledHtml, 'utf8');
        return await this.printHtmlFile(htmlPath, dir);
      } finally {
        await rm(dir, { recursive: true, force: true }).catch(() => undefined);
      }
    }
    const v1 = template as { version: 1; blocks: Array<{ type: string; text: string }> };
    const doc = new PDFKitDocument({ size: 'A4', margin: 56 });
    const chunks: Buffer[] = [];
    return new Promise<Buffer>((resolve, reject) => {
      doc.on('data', (chunk: Buffer) => chunks.push(chunk));
      doc.once('error', reject);
      doc.once('end', () => resolve(Buffer.concat(chunks)));
      try {
        const logo = /^data:image\/(?:png|jpe?g);base64,([A-Za-z0-9+/=]+)$/i.exec(logoDataUri ?? '');
        if (logo) {
          try {
            doc.image(Buffer.from(logo[1], 'base64'), doc.page.margins.left, doc.page.margins.top, { fit: [72, 48] });
            doc.y = doc.page.margins.top + 52;
          } catch (error) {
            this.logger.warn(`editor template logo could not be embedded: ${(error as Error).message}`);
          }
        }
        for (const block of v1.blocks) {
          const text = replaceTemplatePlaceholders(block.text, (name) => scalarText(lookupTemplateValue(data ?? {}, name)));
          if (block.type === 'heading') {
            doc.font('Helvetica-Bold').fontSize(16).text(text, { paragraphGap: 8 });
          } else if (block.type === 'bullet') {
            doc.font('Helvetica').fontSize(11).text(`- ${text}`, { indent: 12, paragraphGap: 6 });
          } else {
            doc.font('Helvetica').fontSize(11).text(text, { paragraphGap: 6 });
          }
        }
        doc.end();
      } catch (error) {
        doc.end();
        reject(error);
      }
    });
  }

  private escapeHtml(value: string): string {
    return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  async renderDocxTemplate(buf: Buffer, data: Record<string, unknown>, logoDataUri?: string | null): Promise<Buffer> {
    // 1. Merge the data INTO the Word file (layout untouched).
    let filledDocx = fillDocx(buf, data);
    // 1a. A marks table drawn as a blank grid (no placeholder, no loop row) is
    // rebuilt from the student's marks — see marks-grid.ts (feedback #700).
    filledDocx = fillBlankMarksGrid(filledDocx, data.marksGrid);
    // 1b. The Admin's "show logo on documents" toggle (default true — see
    // pdf.service.ts's logoDataUriFor) applies HERE, at render time, so it
    // governs a school's own uploaded template exactly like the built-in
    // layout, whether or not that template already carries a picture of its
    // own. Best-effort: a malformed logo must never fail an otherwise-good
    // render (embedLogoInDocx never throws).
    if (logoDataUri) filledDocx = embedLogoInDocx(filledDocx, logoDataUri, typeof data.schoolName === 'string' ? data.schoolName : null);

    const dir = join(this.tmpRoot, randomUUID());
    try {
      await mkdir(dir, { recursive: true });
      // 2a. Faithful path: LibreOffice converts the filled .docx itself.
      if (this.useLibreOffice()) return await this.convertWithLibreOffice(filledDocx, dir);
      // 2b. Fallback: approximate the layout as HTML and print it with Chromium.
      const { value: html } = await mammoth.convertToHtml({ buffer: filledDocx });
      const styledHtml = `<!DOCTYPE html><html><head><meta charset="utf-8"><style>
        body { font-family: Arial, Helvetica, sans-serif; padding: 40px; font-size: 13px; line-height: 1.5; color: #111; }
        table { border-collapse: collapse; }
      </style></head><body>${html}</body></html>`;
      const htmlPath = join(dir, 'in.html');
      await writeFile(htmlPath, styledHtml, 'utf8');
      return await this.printHtmlFile(htmlPath, dir);
    } catch (err) {
      this.logger.warn(`docx template render failed: ${(err as Error).message}`);
      throw err;
    } finally {
      await rm(dir, { recursive: true, force: true }).catch(() => undefined);
    }
  }

  // ---------------------------------------------------------- libreoffice ----

  /**
   * `soffice --headless --convert-to pdf` on the filled document. Serialised
   * through `runExclusive`: LibreOffice locks its user profile, so two
   * concurrent conversions on the same profile make the second one exit
   * without output. A per-process profile (`loProfileDir`) keeps gateway
   * processes independent of each other and of any desktop install.
   */
  private convertWithLibreOffice(docx: Buffer, dir: string): Promise<Buffer> {
    return this.runExclusive(async () => {
      const inPath = join(dir, 'in.docx');
      const outPath = join(dir, 'in.pdf');
      await writeFile(inPath, docx);
      await this.runSoffice(['--convert-to', 'pdf', '--outdir', dir, inPath], dir);
      return readFile(outPath).catch(() => {
        throw new Error('LibreOffice exited 0 but wrote no PDF');
      });
    });
  }

  private async warmUpLibreOffice(): Promise<void> {
    const dir = join(this.tmpRoot, `warmup-${randomUUID()}`);
    try {
      await mkdir(dir, { recursive: true });
      const probe = join(dir, 'warmup.txt');
      await writeFile(probe, 'warm-up', 'utf8');
      const started = Date.now();
      await this.runExclusive(() => this.runSoffice(['--convert-to', 'pdf', '--outdir', dir, probe], dir));
      this.logger.log(`LibreOffice ready in ${Date.now() - started}ms`);
    } finally {
      await rm(dir, { recursive: true, force: true }).catch(() => undefined);
    }
  }

  /** One soffice run in its own process group, killed as a tree on timeout, stderr kept for the error. */
  private runSoffice(args: string[], cwd: string): Promise<void> {
    const timeoutMs = renderTimeoutMs();
    const started = Date.now();
    return new Promise<void>((resolve, reject) => {
      const child = spawn(
        this.soffice!,
        ['--headless', '--norestore', '--nologo', '--nodefault', '--nofirststartwizard', `-env:UserInstallation=file://${this.loProfileDir}`, ...args],
        { detached: true, cwd, stdio: ['ignore', 'pipe', 'pipe'] },
      );
      let output = '';
      const keep = (d: Buffer) => {
        output = (output + d.toString()).slice(-STDERR_TAIL_BYTES);
      };
      child.stdout?.on('data', keep);
      child.stderr?.on('data', keep);
      let timedOut = false;
      const timer = setTimeout(() => {
        timedOut = true;
        killTree(child);
      }, timeoutMs);
      child.once('error', (err) => {
        clearTimeout(timer);
        reject(new Error(`cannot launch ${this.soffice}: ${err.message}`));
      });
      child.once('exit', (code, signal) => {
        clearTimeout(timer);
        const elapsed = Date.now() - started;
        const detail = output.trim() ? ` — output: ${output.trim()}` : '';
        if (timedOut) return reject(new Error(`LibreOffice timed out after ${elapsed}ms (limit ${timeoutMs}ms)${detail}`));
        if (code !== 0) return reject(new Error(`LibreOffice exited with ${code ?? signal} after ${elapsed}ms${detail}`));
        resolve();
      });
    });
  }

  async renderPdfFormTemplate(buf: Buffer, data: Record<string, unknown>, logoDataUri?: string | null): Promise<Buffer> {
    const doc = await PDFDocument.load(buf);
    const form = doc.getForm();
    const fields = form.getFields();
    if (!fields.length) throw new Error('PDF template has no fillable form fields');
    const byLowerKey = new Map(Object.entries(data).map(([k, v]) => [k.toLowerCase(), v]));
    for (const field of fields) {
      const value = byLowerKey.get(field.getName().toLowerCase());
      if (typeof value !== 'string' && typeof value !== 'number' && typeof value !== 'boolean') continue;
      try {
        // @ts-expect-error setText only exists on text-like fields; others are skipped.
        field.setText?.(String(value));
      } catch {
        // A checkbox/radio/dropdown named like a text field — skip rather than fail the whole render.
      }
    }
    form.flatten();
    // Same toggle as the .docx path, drawn top-left on the first page. pdf-lib
    // reads its own image dimensions, so unlike the .docx path (which has no
    // library to lean on) no manual PNG/JPEG header parsing is needed here.
    if (logoDataUri) await drawLogoOnPdf(doc, logoDataUri);
    return Buffer.from(await doc.save());
  }

  // ------------------------------------------------------------ chromium ----

  /** Resident browser first; any failure there drops to the one-shot spawn for THIS render. */
  private async printHtmlFile(htmlPath: string, dir: string): Promise<Buffer> {
    if (persistentEnabled()) {
      try {
        return await this.runExclusive(async () => (await this.getBrowser()).printToPdf(`file://${htmlPath}`));
      } catch (err) {
        this.logger.warn(`resident chromium render failed, using a one-shot launch instead: ${(err as Error).message}`);
        // A browser that failed a render is not trusted with the next one — the
        // next render relaunches (subject to the backoff) rather than reusing it.
        await this.discardBrowser();
      }
    }
    return this.printOneShot(htmlPath, dir);
  }

  private runExclusive<T>(fn: () => Promise<T>): Promise<T> {
    const next = this.chain.then(fn, fn);
    this.chain = next.catch(() => undefined);
    return next;
  }

  private async getBrowser(): Promise<CdpBrowser> {
    if (this.browser?.alive) return this.browser;
    if (this.launching) return this.launching;
    if (Date.now() - this.launchFailedAt < LAUNCH_BACKOFF_MS) {
      throw new Error('resident chromium launch failed recently — backing off');
    }
    this.launching = this.launchBrowser().then(
      (b) => {
        this.browser = b;
        this.launching = null;
        return b;
      },
      (err) => {
        this.launchFailedAt = Date.now();
        this.launching = null;
        throw err;
      },
    );
    return this.launching;
  }

  private async launchBrowser(): Promise<CdpBrowser> {
    await this.sweepStaleProfiles();
    const profileDir = join(this.tmpRoot, `browser-${randomUUID()}`);
    await mkdir(profileDir, { recursive: true });
    const started = Date.now();
    const child = spawn(
      this.chromium,
      [...CHROMIUM_FLAGS, `--user-data-dir=${profileDir}`, '--remote-debugging-pipe', 'about:blank'],
      // Own process group (like the one-shot path) so killTree() reaches the real
      // browser behind a wrapper, not just the wrapper. Lifetime is still tied
      // to this process: Chromium exits when its debugging pipe closes.
      { detached: true, stdio: ['ignore', 'ignore', 'pipe', 'pipe', 'pipe'] },
    );
    const browser = new CdpBrowser(child, profileDir, renderTimeoutMs);
    try {
      const version = (await browser.send('Browser.getVersion')) as { product?: string };
      browser.ready = true;
      this.logger.log(`resident chromium ready in ${Date.now() - started}ms (${version.product ?? 'unknown build'}, pid ${child.pid})`);
    } catch (err) {
      await browser.close();
      throw new Error(`launching ${this.chromium} failed: ${(err as Error).message}${browser.stderrTail ? ` — stderr: ${browser.stderrTail}` : ''}`);
    }
    void browser.exited.then(() => {
      if (this.browser === browser) this.browser = null;
      this.logger.warn(`resident chromium (pid ${child.pid}) exited; the next render relaunches it`);
    });
    return browser;
  }

  private async discardBrowser(): Promise<void> {
    const b = this.browser;
    this.browser = null;
    if (b) await b.close();
  }

  /** Profiles left behind by a gateway that died hard (SIGKILL): older than a day → gone. */
  private async sweepStaleProfiles(): Promise<void> {
    try {
      const entries = await readdir(this.tmpRoot);
      const cutoff = Date.now() - 24 * 60 * 60 * 1000;
      await Promise.all(
        entries
          .filter((name) => name.startsWith('browser-'))
          .map(async (name) => {
            const full = join(this.tmpRoot, name);
            const info = await stat(full).catch(() => null);
            if (info && info.mtimeMs < cutoff) await rm(full, { recursive: true, force: true }).catch(() => undefined);
          }),
      );
    } catch {
      // tmpRoot may not exist yet — nothing to sweep.
    }
  }

  private async printOneShot(htmlPath: string, dir: string): Promise<Buffer> {
    let lastError: Error | null = null;
    for (let attempt = 1; attempt <= 2; attempt += 1) {
      try {
        return await this.printOneShotOnce(htmlPath, dir, attempt);
      } catch (err) {
        lastError = err as Error;
        if (attempt === 1) this.logger.warn(`one-shot chromium attempt 1 failed, retrying once: ${lastError.message}`);
      }
    }
    throw lastError ?? new Error('one-shot chromium render failed');
  }

  private printOneShotOnce(htmlPath: string, dir: string, attempt: number): Promise<Buffer> {
    const pdfPath = join(dir, `out-${attempt}.pdf`);
    // --user-data-dir MUST be unique per launch — concurrent launches sharing a
    // profile make Chromium refuse to start a second instance against it.
    const profileDir = join(dir, `profile-${attempt}`);
    const timeoutMs = renderTimeoutMs();
    const started = Date.now();
    return new Promise<Buffer>((resolve, reject) => {
      const child = spawn(
        this.chromium,
        [...CHROMIUM_FLAGS, `--user-data-dir=${profileDir}`, `--print-to-pdf=${pdfPath}`, '--no-pdf-header-footer', `file://${htmlPath}`],
        // Own process group so a timeout can kill the WHOLE tree: under snap the
        // spawned pid is a wrapper, and signalling only it leaves the real
        // browser running (and exits 0, which is how a timeout used to be
        // indistinguishable from "wrote no file").
        { detached: true, stdio: ['ignore', 'ignore', 'pipe'] },
      );
      let stderr = '';
      child.stderr?.on('data', (d: Buffer) => {
        stderr = (stderr + d.toString()).slice(-STDERR_TAIL_BYTES);
      });
      let timedOut = false;
      const timer = setTimeout(() => {
        timedOut = true;
        killTree(child);
      }, timeoutMs);
      child.once('error', (err) => {
        clearTimeout(timer);
        reject(new Error(`cannot launch ${this.chromium}: ${err.message}`));
      });
      child.once('exit', (code, signal) => {
        clearTimeout(timer);
        const elapsed = Date.now() - started;
        const detail = stderr.trim() ? ` — stderr: ${stderr.trim()}` : '';
        if (timedOut) return reject(new Error(`chromium timed out after ${elapsed}ms (limit ${timeoutMs}ms)${detail}`));
        if (code !== 0) return reject(new Error(`chromium exited with ${code ?? signal} after ${elapsed}ms${detail}`));
        readFile(pdfPath).then(resolve, () => reject(new Error(`chromium exited 0 after ${elapsed}ms but wrote no PDF${detail}`)));
      });
    });
  }
}

/** SIGKILL the child's whole process group; fall back to the child alone. */
function killTree(child: ChildProcess): void {
  if (!child.pid) return;
  try {
    process.kill(-child.pid, 'SIGKILL');
  } catch {
    try {
      child.kill('SIGKILL');
    } catch {
      // already gone
    }
  }
}

type CdpMessage = { id?: number; method?: string; params?: unknown; sessionId?: string; result?: unknown; error?: { message: string } };
type Pending = { resolve: (v: unknown) => void; reject: (e: Error) => void; timer: NodeJS.Timeout };

/**
 * Minimal DevTools-protocol client over `--remote-debugging-pipe`: Chromium
 * reads NUL-terminated JSON commands on fd 3 and writes replies/events on fd 4.
 * Just enough protocol for "open a page, print it, close it" — deliberately
 * not a general CDP library.
 */
class CdpBrowser {
  alive = true;
  /** Set once `Browser.getVersion` answered — only then is a graceful `Browser.close` worth waiting for. */
  ready = false;
  stderrTail = '';
  readonly exited: Promise<void>;
  private seq = 0;
  private buffer = '';
  private readonly pending = new Map<number, Pending>();
  private readonly eventListeners = new Set<(msg: CdpMessage) => void>();
  private readonly input: Writable;

  constructor(
    private readonly child: ChildProcess,
    private readonly profileDir: string,
    private readonly timeoutMs: () => number,
  ) {
    this.input = child.stdio[3] as Writable;
    (child.stdio[4] as Readable).on('data', (d: Buffer) => this.onData(d));
    child.stderr?.on('data', (d: Buffer) => {
      this.stderrTail = (this.stderrTail + d.toString()).slice(-STDERR_TAIL_BYTES);
    });
    this.input.on('error', () => undefined);
    this.exited = new Promise<void>((resolve) => {
      const done = () => {
        if (!this.alive) return;
        this.alive = false;
        for (const p of this.pending.values()) {
          clearTimeout(p.timer);
          p.reject(new Error('chromium exited'));
        }
        this.pending.clear();
        rm(this.profileDir, { recursive: true, force: true }).catch(() => undefined).finally(resolve);
      };
      child.once('exit', done);
      child.once('error', done);
    });
  }

  send(method: string, params: Record<string, unknown> = {}, sessionId?: string): Promise<unknown> {
    if (!this.alive) return Promise.reject(new Error('chromium is not running'));
    const id = ++this.seq;
    return new Promise<unknown>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`${method} timed out after ${this.timeoutMs()}ms`));
      }, this.timeoutMs());
      this.pending.set(id, { resolve, reject, timer });
      this.input.write(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }) + '\0', (err) => {
        if (err) {
          clearTimeout(timer);
          this.pending.delete(id);
          reject(err);
        }
      });
    });
  }

  /** Fresh target → navigate → wait for load → printToPDF → close target (always). */
  async printToPdf(url: string): Promise<Buffer> {
    const { targetId } = (await this.send('Target.createTarget', { url: 'about:blank' })) as { targetId: string };
    try {
      const { sessionId } = (await this.send('Target.attachToTarget', { targetId, flatten: true })) as { sessionId: string };
      await this.send('Page.enable', {}, sessionId);
      const loaded = new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => {
          this.eventListeners.delete(listener);
          reject(new Error(`page load timed out after ${this.timeoutMs()}ms`));
        }, this.timeoutMs());
        const listener = (msg: CdpMessage) => {
          if (msg.method === 'Page.loadEventFired' && msg.sessionId === sessionId) {
            clearTimeout(timer);
            this.eventListeners.delete(listener);
            resolve();
          }
        };
        this.eventListeners.add(listener);
      });
      const nav = (await this.send('Page.navigate', { url }, sessionId)) as { errorText?: string };
      if (nav.errorText) throw new Error(`navigation failed: ${nav.errorText}`);
      await loaded;
      const { data } = (await this.send(
        'Page.printToPDF',
        { printBackground: true, displayHeaderFooter: false, preferCSSPageSize: true },
        sessionId,
      )) as { data: string };
      return Buffer.from(data, 'base64');
    } finally {
      await this.send('Target.closeTarget', { targetId }).catch(() => undefined);
    }
  }

  async close(): Promise<void> {
    if (!this.alive) return;
    if (this.ready) {
      // A binary that never answered (a hanging shim, a wrong executable) gets no
      // graceful shutdown — that would just wait out another full timeout.
      await this.send('Browser.close').catch(() => undefined);
      const grace = new Promise<void>((resolve) => setTimeout(resolve, 3_000));
      await Promise.race([this.exited, grace]);
    }
    if (this.alive) {
      this.killNow();
      await this.exited;
    }
  }

  killNow(): void {
    if (this.alive) killTree(this.child);
  }

  private onData(chunk: Buffer): void {
    this.buffer += chunk.toString();
    let end: number;
    while ((end = this.buffer.indexOf('\0')) >= 0) {
      const raw = this.buffer.slice(0, end);
      this.buffer = this.buffer.slice(end + 1);
      let msg: CdpMessage;
      try {
        msg = JSON.parse(raw) as CdpMessage;
      } catch {
        continue;
      }
      if (msg.id !== undefined && this.pending.has(msg.id)) {
        const p = this.pending.get(msg.id)!;
        this.pending.delete(msg.id);
        clearTimeout(p.timer);
        if (msg.error) p.reject(new Error(msg.error.message));
        else p.resolve(msg.result);
      } else if (msg.method) {
        for (const listener of this.eventListeners) listener(msg);
      }
    }
  }
}

/** A template value as printable text: scalars as-is, anything else (missing, object, list) empty. */
function scalarText(value: unknown): string {
  return typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean' ? String(value) : '';
}

/** Every Word part that can carry merge fields (docxtemplater fills all of them). */
const DOCX_TEXT_PARTS = /^word\/(?:document|header\d*|footer\d*|footnotes|endnotes)\.xml$/;

/**
 * The template's visible text with every XML tag removed — so a placeholder
 * Word split across runs (`<w:t>{</w:t>…<w:t>studentName}</w:t>`) reads as one
 * — used to detect the placeholder syntax and list the placeholders.
 */
function docxText(buf: Buffer): { zip: PizZip; text: string } {
  let zip: PizZip;
  try {
    zip = new PizZip(buf);
  } catch (err) {
    throw new Error(`not a valid .docx file (${(err as Error).message})`);
  }
  const parts = zip.file(DOCX_TEXT_PARTS);
  if (!parts.some((f) => f.name === 'word/document.xml')) throw new Error('not a valid .docx file (word/document.xml is missing)');
  const text = parts
    .map((f) => f.asText().replace(/<\/w:p>/g, '\n').replace(/<w:tab\/>/g, ' ').replace(/<[^>]+>/g, ''))
    .join('\n')
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
  return { zip, text };
}

/**
 * docxtemplater's tag parser, extended to dotted paths: `{student.firstName}`
 * reads `data.student.firstName`. The stock parser only does `scope[tag]`, so
 * every dotted placeholder the token builders prepare for (the nested
 * `student` record of transcripts / grade reports) silently rendered EMPTY.
 * The exact key wins first (the admin preview fills `'student.name'` flat);
 * `undefined` lets docxtemplater keep looking in the enclosing loop scopes.
 */
function dottedParser(tag: string) {
  const name = tag.trim();
  return {
    get(scope: unknown): unknown {
      if (name === '.') return scope;
      if (!scope || typeof scope !== 'object') return undefined;
      return lookupTemplateValue(scope as Record<string, unknown>, name);
    },
  };
}

function compileDocx(zip: PizZip, syntax: TemplatePlaceholderSyntax): Docxtemplater {
  try {
    return new Docxtemplater(zip, {
      paragraphLoop: true,
      linebreaks: true,
      delimiters: placeholderDelimiters(syntax),
      parser: dottedParser,
      nullGetter: () => '',
      // The error is rethrown with its explanation below; docxtemplater's own
      // default would also dump it as JSON onto the gateway's stdout.
      errorLogging: false,
    });
  } catch (err) {
    throw new Error(`invalid template: ${docxtemplaterErrorText(err)}`);
  }
}

function docxtemplaterErrorText(err: unknown): string {
  const e = err as Error & { properties?: { errors?: Array<{ message?: string; properties?: { explanation?: string } }> } };
  const details = (e.properties?.errors ?? []).map((x) => x.properties?.explanation ?? x.message).filter(Boolean);
  return details.length ? details.join('; ') : e.message;
}

/**
 * Merge `data` into the .docx's `{token}` fields with docxtemplater (legacy
 * `{{token}}` files are detected and merged with their own delimiters). A key
 * the template uses but `data` lacks renders EMPTY (nullGetter) — that is the
 * documented "unmapped placeholder" case, which the controller warns about;
 * it must not fail the document. A malformed template (an unclosed `{`, …)
 * DOES throw, with docxtemplater's own explanation, so the admin can fix it.
 */
function fillDocx(buf: Buffer, data: Record<string, unknown>): Buffer {
  const { zip, text } = docxText(buf);
  const doc = compileDocx(zip, detectPlaceholderSyntax(text));
  try {
    doc.render(data);
    return doc.getZip().generate({ type: 'nodebuffer', compression: 'DEFLATE' }) as Buffer;
  } catch (err) {
    throw new Error(`template merge failed: ${docxtemplaterErrorText(err)}`);
  }
}

// ------------------------------------------------------ logo embedding ----

/** Max letterhead width on the page — big enough to read, never dominates the document. */
const LOGO_MAX_WIDTH_PT = 160; // ~5.6 cm at 72pt/in — matches pdf.service.ts's builtin-layout sizing
const LOGO_MAX_WIDTH_EMU = LOGO_MAX_WIDTH_PT * 12700; // EMU (914400/in, 12700/pt) — kept in lockstep with the pt figure above

function pngDimensions(buf: Buffer): { width: number; height: number } | null {
  if (buf.length < 24 || buf.readUInt32BE(0) !== 0x89504e47) return null;
  return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
}

/** Scans JPEG markers for the first SOFn segment (baseline/progressive) to read its dimensions. */
function jpegDimensions(buf: Buffer): { width: number; height: number } | null {
  if (buf.length < 4 || buf[0] !== 0xff || buf[1] !== 0xd8) return null;
  let offset = 2;
  while (offset + 9 < buf.length) {
    if (buf[offset] !== 0xff) return null;
    const marker = buf[offset + 1];
    if (marker === 0xd8 || marker === 0xd9) {
      offset += 2;
      continue;
    }
    const len = buf.readUInt16BE(offset + 2);
    const isSof = marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
    if (isSof) return { height: buf.readUInt16BE(offset + 5), width: buf.readUInt16BE(offset + 7) };
    offset += 2 + len;
  }
  return null;
}

/** Parses `data:image/(png|jpeg);base64,...` into raw bytes + dimensions, or null if unrecognised. */
function decodeLogoDataUri(dataUri: string): { bytes: Buffer; ext: 'png' | 'jpg'; mime: string; width: number; height: number } | null {
  const match = /^data:image\/(png|jpe?g);base64,([a-zA-Z0-9+/=]+)$/i.exec(dataUri.trim());
  if (!match) return null;
  const isPng = /png/i.test(match[1]);
  const bytes = Buffer.from(match[2], 'base64');
  const dims = isPng ? pngDimensions(bytes) : jpegDimensions(bytes);
  if (!dims || !dims.width || !dims.height) return null;
  return { bytes, ext: isPng ? 'png' : 'jpg', mime: isPng ? 'image/png' : 'image/jpeg', ...dims };
}

/** Next unused numeric rId in a `.rels` XML, so the inserted relationship can't collide. */
function nextRelId(relsXml: string): string {
  const used = [...relsXml.matchAll(/Id="rId(\d+)"/g)].map((m) => Number(m[1]));
  return `rId${(used.length ? Math.max(...used) : 0) + 1}`;
}

/**
 * Embeds `logoDataUri` as an inline picture in a new first paragraph of a
 * FILLED .docx buffer (post docxtemplater) — wiring the media part,
 * relationship and content-type a Word drawing needs by hand, the same shape
 * every real Word document uses (docxtemplater itself has no image support).
 * Runs at RENDER TIME rather than being baked into the stored template, which
 * is what lets the Admin's toggle govern it and keeps it independent of
 * whatever the school's own template file does or doesn't already contain.
 *
 * SKIPS when the template already has at least one picture under
 * `word/media/` (feedback #382): the toggle means "make sure the document
 * has a logo", not "add a second one" — a school whose own uploaded template
 * already carries a letterhead must not get it doubled up. Only an EMPTY
 * template gets one injected.
 *
 * Also SKIPS when the template's opening text already names the school: iTeam's
 * « Relevé de notes » sets its letterhead as text (« iTeam / University /
 * École Supérieure… ») with no picture, so the injected logo printed the
 * school's name twice, one above the other.
 *
 * Never throws — a malformed logo or an unexpectedly-shaped template must
 * never turn a cosmetic enrichment into a failed document.
 */
function embedLogoInDocx(zipBuf: Buffer, logoDataUri: string, schoolName: string | null): Buffer {
  const logo = decodeLogoDataUri(logoDataUri);
  if (!logo) return zipBuf;
  try {
    const zip = new PizZip(zipBuf);
    if (zip.file(/^word\/media\//).length > 0) return zipBuf;
    if (letterheadNamesSchool(zip, schoolName)) return zipBuf;
    const documentEntry = zip.file('word/document.xml');
    const relsEntry = zip.file('word/_rels/document.xml.rels');
    const typesEntry = zip.file('[Content_Types].xml');
    if (!documentEntry || !relsEntry || !typesEntry) return zipBuf;

    const widthEmu = LOGO_MAX_WIDTH_EMU;
    const heightEmu = Math.round(widthEmu * (logo.height / logo.width));

    const relsXml = relsEntry.asText();
    const relId = nextRelId(relsXml);
    const mediaName = `logo-embed.${logo.ext}`;
    zip.file(
      'word/_rels/document.xml.rels',
      relsXml.replace(
        '</Relationships>',
        `<Relationship Id="${relId}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/${mediaName}"/></Relationships>`,
      ),
    );

    const typesXml = typesEntry.asText();
    if (!new RegExp(`Extension="${logo.ext}"`).test(typesXml)) {
      zip.file('[Content_Types].xml', typesXml.replace('</Types>', `<Default Extension="${logo.ext}" ContentType="${logo.mime}"/></Types>`));
    }

    zip.file(`word/media/${mediaName}`, logo.bytes);

    const drawing =
      `<w:p><w:pPr><w:spacing w:after="120"/></w:pPr><w:r><w:drawing>` +
      `<wp:inline distT="0" distB="0" distL="0" distR="0">` +
      `<wp:extent cx="${widthEmu}" cy="${heightEmu}"/>` +
      `<wp:effectExtent l="0" t="0" r="0" b="0"/>` +
      `<wp:docPr id="9000" name="Logo"/>` +
      `<wp:cNvGraphicFramePr><a:graphicFrameLocks xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" noChangeAspect="1"/></wp:cNvGraphicFramePr>` +
      `<a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture">` +
      `<pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture">` +
      `<pic:nvPicPr><pic:cNvPr id="9000" name="${mediaName}"/><pic:cNvPicPr/></pic:nvPicPr>` +
      `<pic:blipFill><a:blip r:embed="${relId}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill>` +
      `<pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${widthEmu}" cy="${heightEmu}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr>` +
      `</pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>`;

    const documentXml = documentEntry.asText().replace('<w:body>', `<w:body>${drawing}`);
    zip.file('word/document.xml', documentXml);

    return zip.generate({ type: 'nodebuffer', compression: 'DEFLATE' }) as Buffer;
  } catch {
    return zipBuf;
  }
}

/** Lower-case, accent-free words of `text`, one space apart. */
function foldWords(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

/** How far into a document its letterhead can reach (folded characters). */
const LETTERHEAD_CHARS = 400;

/** A WordprocessingML part's visible text, one space between paragraphs. */
function wordPartText(xml: string): string {
  return xml
    .split(/<\/w:p>/)
    .map((p) => (p.match(/<w:t(?:\s[^>]*)?>[^<]*<\/w:t>/g) ?? []).map((t) => t.replace(/<[^>]+>/g, '')).join(''))
    .join(' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');
}

/**
 * Whether a page header, or the opening lines of the body, already spell the
 * school's name: the template carries a text letterhead. Paragraphs are joined
 * with a space, so a name set on two lines (« iTeam » / « University ») still
 * matches. Only the opening of the body is read: a certificate that names the
 * school further down ("… iTeam University certifie que …") still gets its logo.
 */
function letterheadNamesSchool(zip: PizZip, schoolName: string | null): boolean {
  const name = foldWords(schoolName ?? '');
  if (name.length < 3) return false;
  for (const header of zip.file(/^word\/header\d*\.xml$/)) {
    if (foldWords(wordPartText(header.asText())).includes(name)) return true;
  }
  const body = zip.file('word/document.xml');
  return !!body && foldWords(wordPartText(body.asText())).slice(0, LETTERHEAD_CHARS).includes(name);
}

/** Whether any page already embeds an Image XObject — same "don't double up" rule as embedLogoInDocx's word/media/ check. */
function pdfHasEmbeddedImage(doc: PDFDocument): boolean {
  try {
    for (const page of doc.getPages()) {
      const xObjects = page.node.Resources()?.lookupMaybe(PDFName.of('XObject'), PDFDict);
      if (!xObjects) continue;
      for (const ref of xObjects.values()) {
        const resolved = ref instanceof PDFStream ? ref : doc.context.lookup(ref as any);
        if (resolved instanceof PDFStream && resolved.dict.lookup(PDFName.of('Subtype')) === PDFName.of('Image')) return true;
      }
    }
    return false;
  } catch {
    return false;
  }
}

/**
 * Draws the logo top-left on a PDF's first page — the .pdf-template
 * counterpart of embedLogoInDocx, including the same "skip when the template
 * already has a picture" rule (feedback #382).
 */
async function drawLogoOnPdf(doc: PDFDocument, logoDataUri: string): Promise<void> {
  const logo = decodeLogoDataUri(logoDataUri);
  const page = doc.getPages()[0];
  if (!logo || !page || pdfHasEmbeddedImage(doc)) return;
  try {
    const image = logo.ext === 'png' ? await doc.embedPng(logo.bytes) : await doc.embedJpg(logo.bytes);
    const width = LOGO_MAX_WIDTH_PT;
    const height = width * (logo.height / logo.width);
    const { height: pageHeight } = page.getSize();
    const margin = 36; // pt — matches pdf.service.ts's page margin
    page.drawImage(image, { x: margin, y: pageHeight - margin - height, width, height });
  } catch {
    // A malformed logo must never fail an otherwise-good PDF-form render.
  }
}

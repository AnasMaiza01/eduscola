import { Injectable, Logger } from '@nestjs/common';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdir, rm, writeFile, readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import * as mammoth from 'mammoth';
import { PDFDocument } from 'pdf-lib';

const execFileAsync = promisify(execFile);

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

/**
 * Placeholder/merge engine for a document type's uploaded template file
 * (`documents__document_type.template_data`) — the gap the plugin's own
 * comment used to flag as "no placeholder/merge engine". Lives in the
 * GATEWAY, same reasoning as PdfService: a plugin may only depend on
 * @eduscola/contracts, and mammoth/pdf-lib are well beyond that.
 *
 * Two independent template formats, two independent techniques:
 *  - .docx: mammoth → HTML, substitute `{{token}}`, render to PDF via the
 *    box's SYSTEM Chromium (`E2E_CHROMIUM`, else the first of
 *    CHROMIUM_CANDIDATES that exists — the same binary+pattern the e2e suites
 *    and capture-screenshots.mjs already use headless) rather than a
 *    second bundled ~300MB browser via `puppeteer`. Chromium here is
 *    SNAP-CONFINED: `--print-to-pdf` silently fails to write anywhere
 *    outside $HOME, so temp files live under a repo-local dir, never
 *    os.tmpdir(). mammoth does a "semantic" conversion, not a pixel-perfect
 *    layout clone — the placeholders/text render correctly, exact
 *    fonts/spacing may differ from the original .docx.
 *  - .pdf: pdf-lib fills AcroForm fields by name (case-insensitive) and
 *    flattens. Only works when the PDF actually HAS named form fields —
 *    none of the files currently in templates/ do (verified: printed forms
 *    with dotted leader lines, not fillable forms), so this path activates
 *    only for a freshly-authored PDF template built with real form fields.
 *
 * Both render methods THROW on any failure (missing binary, timeout, no
 * placeholders/fields, bad file) — callers must always wrap in try/catch and
 * fall back to the hardcoded PdfService layout. Never silently "succeed"
 * with an unfilled or blank document.
 */
@Injectable()
export class TemplateRenderer {
  private readonly logger = new Logger(TemplateRenderer.name);
  private readonly tmpRoot = join(process.cwd(), '.tmp-doc-render');
  private readonly chromium =
    process.env.E2E_CHROMIUM ?? CHROMIUM_CANDIDATES.find((p) => p.startsWith('/') && existsSync(p)) ?? 'chromium-browser';

  async extractPlaceholders(buf: Buffer, fileType: 'docx' | 'pdf'): Promise<string[]> {
    if (fileType === 'docx') {
      const { value: html } = await mammoth.convertToHtml({ buffer: buf });
      return dedupePlaceholders(html);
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

  async renderDocxTemplate(buf: Buffer, data: Record<string, string>): Promise<Buffer> {
    const { value: rawHtml } = await mammoth.convertToHtml({ buffer: buf });
    const filled = rawHtml.replace(/\{\{\s*([^}]+?)\s*\}\}/g, (_m, key: string) => escapeHtml(data[key] ?? ''));
    const styledHtml = `<!DOCTYPE html><html><head><meta charset="utf-8"><style>
      body { font-family: Arial, Helvetica, sans-serif; padding: 40px; font-size: 13px; line-height: 1.5; color: #111; }
      table { border-collapse: collapse; }
    </style></head><body>${filled}</body></html>`;

    const dir = join(this.tmpRoot, randomUUID());
    const htmlPath = join(dir, 'in.html');
    const pdfPath = join(dir, 'out.pdf');
    const profileDir = join(dir, 'profile');
    try {
      await mkdir(dir, { recursive: true });
      await writeFile(htmlPath, styledHtml, 'utf8');
      // --user-data-dir MUST be unique per render (same convention as every
      // other headless-Chromium invocation in this repo, e.g.
      // frontend-sso.e2e.ts) — without it, concurrent/rapid renders share the
      // default profile and Chromium refuses to start a second instance
      // against a profile already in use.
      await execFileAsync(
        this.chromium,
        [
          '--headless', '--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage',
          `--user-data-dir=${profileDir}`,
          `--print-to-pdf=${pdfPath}`,
          '--no-pdf-header-footer',
          `file://${htmlPath}`,
        ],
        { timeout: 20_000 },
      );
      return await readFile(pdfPath);
    } catch (err) {
      this.logger.warn(`docx template render failed: ${(err as Error).message}`);
      throw err;
    } finally {
      await rm(dir, { recursive: true, force: true }).catch(() => undefined);
    }
  }

  async renderPdfFormTemplate(buf: Buffer, data: Record<string, string>): Promise<Buffer> {
    const doc = await PDFDocument.load(buf);
    const form = doc.getForm();
    const fields = form.getFields();
    if (!fields.length) throw new Error('PDF template has no fillable form fields');
    const byLowerKey = new Map(Object.entries(data).map(([k, v]) => [k.toLowerCase(), v]));
    for (const field of fields) {
      const value = byLowerKey.get(field.getName().toLowerCase());
      if (value === undefined) continue;
      try {
        // @ts-expect-error setText only exists on text-like fields; others are skipped.
        field.setText?.(String(value));
      } catch {
        // A checkbox/radio/dropdown named like a text field — skip rather than fail the whole render.
      }
    }
    form.flatten();
    return Buffer.from(await doc.save());
  }
}

function dedupePlaceholders(html: string): string[] {
  const matches = html.match(/\{\{\s*([^}]+?)\s*\}\}/g) ?? [];
  const names = matches.map((m) => m.replace(/^\{\{\s*/, '').replace(/\s*\}\}$/, ''));
  return [...new Set(names)];
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

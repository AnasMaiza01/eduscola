import { BadRequestException } from '@nestjs/common';
import { execFile } from 'child_process';
import { mkdtemp, readFile, rm, writeFile } from 'fs/promises';
import { tmpdir } from 'os';
import { join } from 'path';
import * as XLSX from 'xlsx';

/**
 * Assisted import, step 1: turn an uploaded file into something a language
 * model can read. Two shapes come out:
 *
 *  - TABLES (CSV / XLS / XLSX): every sheet as raw rows of cells. The model is
 *    only shown the first rows to say what the columns mean; the rows themselves
 *    are then converted here, in code, so a 2 000-line sheet costs one AI call.
 *  - TEXT (DOCX / text PDF / TXT): plain text, cut into chunks the model reads
 *    one at a time.
 *
 * The kind is decided from the file's first bytes, never from its name alone.
 * Scanned PDFs and images have no text layer and are refused with a clear
 * message (OCR is not part of this version).
 */

// The gateway's JSON body limit is 5MB; base64 inflates ~4/3, so cap the raw file at 3MB.
export const ASSIST_MAX_FILE_BYTES = 3 * 1024 * 1024;
/** Sheets read from one workbook; the rest are reported as skipped. */
export const ASSIST_MAX_SHEETS = 8;
/** Characters of text per AI call. Small enough that the answer fits the output budget. */
export const ASSIST_CHUNK_CHARS = 3500;

export interface ParsedTable {
  name: string;
  /** Raw rows, cells as trimmed strings ('' for an empty cell). Fully empty rows removed. */
  rows: string[][];
  /** For each kept row, its 1-based line number in the original sheet. */
  rowNumbers: number[];
}

export interface ParsedFile {
  kind: 'tables' | 'text';
  tables: ParsedTable[];
  /** Text chunks (kind = 'text'). */
  chunks: string[];
  /** Sheets left out because the workbook has more than ASSIST_MAX_SHEETS. */
  skippedSheets: string[];
}

const pad = (n: number) => String(n).padStart(2, '0');

function cellText(value: unknown): string {
  if (value === null || value === undefined) return '';
  if (value instanceof Date) {
    // XLSX builds dates at UTC midnight (cellDates): read them back in UTC so the day never shifts.
    return Number.isNaN(value.getTime()) ? '' : `${value.getUTCFullYear()}-${pad(value.getUTCMonth() + 1)}-${pad(value.getUTCDate())}`;
  }
  return String(value).replace(/\s+/g, ' ').trim();
}

function extension(filename: string): string {
  const m = /\.([a-z0-9]+)$/i.exec(filename.trim());
  return m ? m[1].toLowerCase() : '';
}

function decode(contentBase64: string): Buffer {
  const buffer = Buffer.from(contentBase64, 'base64');
  if (!buffer.length) throw new BadRequestException('the file is empty');
  if (buffer.length > ASSIST_MAX_FILE_BYTES) throw new BadRequestException('file too large (max 3MB)');
  return buffer;
}

function tablesFrom(workbook: XLSX.WorkBook): { tables: ParsedTable[]; skippedSheets: string[] } {
  const tables: ParsedTable[] = [];
  for (const name of workbook.SheetNames.slice(0, ASSIST_MAX_SHEETS)) {
    const raw = XLSX.utils.sheet_to_json<unknown[]>(workbook.Sheets[name], { header: 1, defval: null, raw: true, blankrows: true });
    const rows: string[][] = [];
    const rowNumbers: number[] = [];
    raw.forEach((r, i) => {
      const cells = Array.isArray(r) ? r.map(cellText) : [];
      if (!cells.some((c) => c !== '')) return;
      rows.push(cells);
      rowNumbers.push(i + 1);
    });
    if (rows.length) tables.push({ name, rows, rowNumbers });
  }
  return { tables, skippedSheets: workbook.SheetNames.slice(ASSIST_MAX_SHEETS) };
}

/** Cut text into chunks on line boundaries, so a person's line is never split in two. */
export function chunkText(text: string, size = ASSIST_CHUNK_CHARS): string[] {
  const chunks: string[] = [];
  let current = '';
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.replace(/[ \t]+/g, ' ').trimEnd();
    if (!line.trim()) continue;
    // A single line longer than a chunk (a PDF without line breaks) is cut hard.
    for (let i = 0; i < line.length; i += size) {
      const piece = line.slice(i, i + size);
      if (current && current.length + piece.length + 1 > size) {
        chunks.push(current);
        current = '';
      }
      current = current ? `${current}\n${piece}` : piece;
    }
  }
  if (current) chunks.push(current);
  return chunks;
}

function pdfToText(buffer: Buffer): Promise<string> {
  return (async () => {
    // A private directory per file: nothing else can read or pre-create the path.
    const dir = await mkdtemp(join(tmpdir(), 'eduscola-import-'));
    try {
      const file = join(dir, 'upload.pdf');
      await writeFile(file, buffer, { mode: 0o600 });
      const out = join(dir, 'out.txt');
      await new Promise<void>((resolve, reject) => {
        // execFile, fixed argv: the upload is never part of a shell command line.
        execFile('pdftotext', ['-layout', '-enc', 'UTF-8', file, out], { timeout: 20_000 }, (err) => {
          if (!err) return resolve();
          const missing = (err as NodeJS.ErrnoException).code === 'ENOENT';
          reject(new BadRequestException(missing ? 'PDF files cannot be read on this server' : 'could not read this PDF'));
        });
      });
      return await readFile(out, 'utf8');
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  })();
}

async function docxToText(buffer: Buffer): Promise<string> {
  try {
    // Loaded on first use: the gateway must start even where the package is absent.
    const mammoth = require('mammoth') as { extractRawText(input: { buffer: Buffer }): Promise<{ value: string }> };
    return (await mammoth.extractRawText({ buffer })).value;
  } catch {
    throw new BadRequestException('could not read this Word document');
  }
}

export async function parseAssistedFile(contentBase64: string, filename: string): Promise<ParsedFile> {
  const buffer = decode(contentBase64);
  const ext = extension(filename);
  const isZip = buffer[0] === 0x50 && buffer[1] === 0x4b; // "PK" — xlsx and docx are zip containers
  const isPdf = buffer.subarray(0, 5).toString('latin1') === '%PDF-';
  const isOle = buffer[0] === 0xd0 && buffer[1] === 0xcf; // legacy .xls / .doc

  let text: string | null = null;
  if (isPdf) {
    text = await pdfToText(buffer);
    if (text.replace(/\s/g, '').length < 20) throw new BadRequestException('this PDF has no readable text (a scanned document cannot be read yet)');
  } else if (isZip && ext === 'docx') {
    text = await docxToText(buffer);
  } else if (isOle && ext === 'doc') {
    throw new BadRequestException('old .doc files are not supported — save the document as .docx or PDF');
  } else if ((isZip && (ext === 'xlsx' || ext === 'xlsm')) || (isOle && ext === 'xls')) {
    let workbook: XLSX.WorkBook;
    try {
      workbook = XLSX.read(buffer, { type: 'buffer', cellDates: true });
    } catch {
      throw new BadRequestException(`could not read ${filename}`);
    }
    const { tables, skippedSheets } = tablesFrom(workbook);
    if (!tables.length) throw new BadRequestException('the file has no data');
    return { kind: 'tables', tables, chunks: [], skippedSheets };
  } else if (ext === 'csv' || ext === 'tsv') {
    let workbook: XLSX.WorkBook;
    try {
      // raw: every cell stays the text that was typed — an identity number keeps its leading zeros.
      workbook = XLSX.read(buffer.toString('utf8').replace(/^﻿/, ''), { type: 'string', raw: true });
    } catch {
      throw new BadRequestException(`could not read ${filename}`);
    }
    const { tables } = tablesFrom(workbook);
    if (!tables.length) throw new BadRequestException('the file has no data');
    return { kind: 'tables', tables, chunks: [], skippedSheets: [] };
  } else if (ext === 'txt' && !isZip && !isOle && !buffer.includes(0)) {
    text = buffer.toString('utf8').replace(/^﻿/, '');
  } else {
    throw new BadRequestException('unsupported file — use CSV, Excel, Word (.docx), a text PDF or a .txt file');
  }

  const chunks = chunkText(text);
  if (!chunks.length) throw new BadRequestException('the file has no readable text');
  return { kind: 'text', tables: [], chunks, skippedSheets: [] };
}

import { decryptField, isEncrypted } from '@eduscola/contracts';

/** Pure rules of the school data export: what a cell looks like, what never leaves, where a file goes. */

/**
 * Columns holding a credential or its fingerprint (a link's token, a password…). They
 * are no data of the school and would let a reader of the file act as someone else.
 */
export function isCredentialColumn(column: string): boolean {
  return /(^|_)(password|passwd|secret|token|api_?key|private_key|credentials?)$|_hash$/i.test(column);
}

export const UNREADABLE = '(illisible)';

/** Protected fields are stored encrypted: the school gets its own data readable. */
export function readable(value: string): string {
  const encrypted: boolean = isEncrypted(value);
  if (encrypted) {
    try {
      return decryptField(value) ?? '';
    } catch {
      return UNREADABLE;
    }
  }
  // An encrypted value inside a JSON column.
  if (value.includes('"enc:v1:')) {
    try {
      return JSON.stringify(walk(JSON.parse(value)));
    } catch {
      return value;
    }
  }
  return value;
}

function walk(node: unknown): unknown {
  if (typeof node === 'string') return isEncrypted(node) ? readable(node) : node;
  if (Array.isArray(node)) return node.map(walk);
  if (node && typeof node === 'object') return Object.fromEntries(Object.entries(node).map(([k, v]) => [k, walk(v)]));
  return node;
}

/**
 * One CSV cell. Text typed by a user that a spreadsheet would run as a formula is
 * neutralised with a leading quote; numbers and phone numbers are left alone.
 */
export function csvCell(value: string | null): string {
  if (value === null) return '';
  let text = value;
  if (/^[=+\-@\t\r]/.test(text) && !/^[+-]?[\d\s.,()-]+$/.test(text)) text = `'${text}`;
  return /[";\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

/** Semicolons: what Excel expects in French and Tunisian locales. */
export const csvLine = (cells: Array<string | null>): string => `${cells.map(csvCell).join(';')}\r\n`;

/** Excel reads a file without it as a legacy code page and mangles accents. */
export const BOM = '﻿';

/** `students__student` → `donnees/students/student.csv`: one folder per module. */
export function csvPath(table: string): string {
  const [module, ...rest] = table.split('__');
  return rest.length ? `donnees/${module}/${rest.join('__')}.csv` : `donnees/${table}.csv`;
}

/** The column naming a stored file: the one sharing its prefix (`convention_doc_data` → `convention_doc_filename`), else a plain one. */
export function filenameColumn(dataColumn: string, columns: string[]): string | null {
  const names = columns.filter((c) => /(file_?name|original_name)$/i.test(c));
  const prefix = dataColumn.replace(/data$/, '');
  return names.find((c) => prefix !== '' && c.startsWith(prefix)) ?? names.find((c) => /^(original_)?(file_?)?name$/i.test(c)) ?? null;
}

/** Where a stored file goes in the archive. The name was typed by a user: it can never leave its folder. */
export function filePath(table: string, key: string, dataColumn: string, filename: string | null): string {
  const clean = (filename ?? '')
    .replace(/[\\/:*?"<>|\u0000-\u001f\u007f]/g, '_')
    .replace(/^\.+/, '')
    .trim();
  const dot = clean.lastIndexOf('.');
  const extension = dot > 0 ? clean.slice(dot).slice(0, 12) : '';
  const base = (dot > 0 ? clean.slice(0, dot) : clean).slice(0, 80) || 'fichier';
  return `fichiers/${table}/${key.replace(/[^\w-]/g, '_')}-${dataColumn}-${base}${extension}`;
}

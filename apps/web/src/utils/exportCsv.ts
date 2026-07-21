/**
 * CSV export, shared by every list page.
 *
 * WHY CSV RATHER THAN .xlsx: SheetJS would add ~400KB to a dashboard chunk that
 * is already ~290KB, to produce a file Excel opens either way. If true workbooks
 * (multiple sheets, formatting) are ever needed, swapping the writer here is a
 * contained change — every caller goes through `downloadCsv`.
 *
 * TWO DETAILS THAT DECIDE WHETHER THIS ACTUALLY WORKS IN EXCEL:
 *
 * 1. UTF-8 BOM. Without it Excel reads the file as its legacy 8-bit codepage and
 *    every accented name in the export is mangled — "Préparatoire" becomes
 *    "PrÃ©paratoire". Given the data here is French and Arabic-transliterated
 *    names, this is not a corner case, it is most of the file.
 *
 * 2. Semicolon delimiter + a `sep=` hint. Excel picks its delimiter from the
 *    system list separator, which is `;` in French/Tunisian locales. A
 *    comma-separated file opens there as ONE column of text. The `sep=;` first
 *    line is an Excel-specific instruction that removes the guesswork in every
 *    locale. Non-Excel parsers that do not understand it will show it as a
 *    stray first row — an acceptable trade for a file whose purpose is Excel.
 */

const DELIMITER = ';';

/** A column: the header text, and how to pull the cell out of a row. */
export interface CsvColumn<T> {
  header: string;
  value: (row: T) => unknown;
}

/**
 * Quote a cell. A field is wrapped when it contains the delimiter, a quote, or a
 * newline; embedded quotes are doubled, per RFC 4180. Null/undefined become an
 * empty cell rather than the strings "null"/"undefined".
 */
function cell(raw: unknown): string {
  if (raw === null || raw === undefined) return '';
  // Dates arrive as ISO strings from the API; trim to the date part so Excel
  // does not render a timestamp for what is conceptually a day.
  let s = String(raw);
  if (/^\d{4}-\d{2}-\d{2}T[\d:.]+Z?$/.test(s)) s = s.slice(0, 10);
  if (s.includes(DELIMITER) || s.includes('"') || s.includes('\n') || s.includes('\r')) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

/** Build the CSV text for a set of rows. Exposed for tests/reuse. */
export function toCsv<T>(rows: T[], columns: Array<CsvColumn<T>>): string {
  const head = columns.map((c) => cell(c.header)).join(DELIMITER);
  const body = rows.map((r) => columns.map((c) => cell(c.value(r))).join(DELIMITER));
  return [`sep=${DELIMITER}`, head, ...body].join('\r\n');
}

/**
 * Trigger a download. `basename` gets a date suffix so a user exporting the same
 * list twice in a week does not silently overwrite the first file.
 */
export function downloadCsv<T>(basename: string, rows: T[], columns: Array<CsvColumn<T>>): void {
  const csv = toCsv(rows, columns);
  // '﻿' is the BOM — see the note at the top of this file.
  const blob = new Blob(['﻿' + csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${basename}-${new Date().toISOString().slice(0, 10)}.csv`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  // Revoke on the next tick: revoking synchronously can cancel the download in
  // some browsers before it has read the blob.
  setTimeout(() => URL.revokeObjectURL(url), 0);
}

import PizZip from 'pizzip';

/**
 * Fills a Word template's BLANK marks grid (feedback #700).
 *
 * iTeam's « Relevé de notes » draws its marks table as a fixed, empty grid —
 * header row(s) « Modules | Coef. Module | Matières | Semestre | Coef. Matière |
 * Contrôle Continu | Examen | Moyenne | Rattrapage | Note finale », then blank
 * lines and « Moyenne Module : » lines — with no placeholder and no loop row, so
 * the document printed its header and an empty table. Such a grid is rebuilt
 * from the student's marks: one line per subject, grouped by module, each cell
 * found by its COLUMN TITLE (never by position), the template's own rows cloned
 * so borders, shading and merged cells stay the school's.
 *
 * Only a grid that is still blank is touched: a table whose body holds any text
 * of its own (a template that carries a `{#modules}` loop, or hand-typed lines)
 * is left exactly as rendered.
 */

export interface MarksGridSubject {
  subjectName: string;
  semester: string;
  coefficient: string;
  cc: string;
  exam: string;
  average: string;
  rattrapage: string;
  final: string;
}

export interface MarksGridModule {
  moduleName: string;
  moduleCoefficient: string;
  moduleAverage: string;
  subjects: MarksGridSubject[];
}

type Field = keyof MarksGridSubject | 'moduleName' | 'moduleCoefficient';

/** Column titles (accent-free, lower-case words) → what the column prints. */
const COLUMN_TITLES: Record<string, Field> = {
  modules: 'moduleName',
  module: 'moduleName',
  'unites d enseignement': 'moduleName',
  'unite d enseignement': 'moduleName',
  ue: 'moduleName',
  'coef module': 'moduleCoefficient',
  'coefficient module': 'moduleCoefficient',
  'coef ue': 'moduleCoefficient',
  matieres: 'subjectName',
  matiere: 'subjectName',
  semestre: 'semester',
  'coef matiere': 'coefficient',
  'coefficient matiere': 'coefficient',
  coef: 'coefficient',
  coefficient: 'coefficient',
  'controle continu': 'cc',
  cc: 'cc',
  examen: 'exam',
  moyenne: 'average',
  rattrapage: 'rattrapage',
  'note finale': 'final',
  'moyenne finale': 'final',
};

const text = (value: unknown): string => (typeof value === 'string' ? value : typeof value === 'number' && Number.isFinite(value) ? String(value) : '');

/** The grid's data as the renderer was handed it (`data.modules`), or [] when it is not that shape. */
function readModules(value: unknown): MarksGridModule[] {
  if (!Array.isArray(value)) return [];
  const out: MarksGridModule[] = [];
  for (const raw of value) {
    if (!raw || typeof raw !== 'object') continue;
    const m = raw as Record<string, unknown>;
    const subjects = (Array.isArray(m.subjects) ? m.subjects : [])
      .filter((s): s is Record<string, unknown> => !!s && typeof s === 'object')
      .map((s) => ({
        subjectName: text(s.subjectName),
        semester: text(s.semester),
        coefficient: text(s.coefficient),
        cc: text(s.cc),
        exam: text(s.exam),
        average: text(s.average),
        rattrapage: text(s.rattrapage),
        final: text(s.final),
      }));
    if (!subjects.length) continue;
    out.push({ moduleName: text(m.moduleName), moduleCoefficient: text(m.moduleCoefficient), moduleAverage: text(m.moduleAverage), subjects });
  }
  return out;
}

function fold(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

const unescapeXml = (value: string): string =>
  value.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
const escapeXml = (value: string): string => value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

const visibleText = (xml: string): string =>
  unescapeXml((xml.match(/<w:t(?: [^>]*)?>[^<]*<\/w:t>/g) ?? []).map((t) => t.replace(/<[^>]+>/g, '')).join(''));

const CELL = /<w:tc(?: [^>]*)?>[\s\S]*?<\/w:tc>/g;
const ROW = /<w:tr(?: [^>]*)?>[\s\S]*?<\/w:tr>/g;
/** A table with no table inside it — the only kind whose rows a flat scan can tell apart. */
const INNERMOST_TABLE = /<w:tbl>(?:(?!<w:tbl>)[\s\S])*?<\/w:tbl>/g;

const spanOf = (cell: string): number => {
  const m = /<w:gridSpan w:val="(\d+)"/.exec(cell);
  return m ? Math.max(1, Number(m[1])) : 1;
};
/** A vertically merged cell that only continues the one above: it shows nothing of its own. */
const continuesMerge = (cell: string): boolean => /<w:vMerge(?:\s+w:val="continue")?\s*\/>/.test(cell);

function setCellText(cell: string, value: string): string {
  const run = `<w:t xml:space="preserve">${escapeXml(value)}</w:t>`;
  if (/<w:t(?: [^>]*)?>[^<]*<\/w:t>/.test(cell)) return cell.replace(/<w:t(?: [^>]*)?>[^<]*<\/w:t>/, run);
  if (/<w:t(?: [^>]*)?\/>/.test(cell)) return cell.replace(/<w:t(?: [^>]*)?\/>/, run);
  if (/<w:p(?: [^>]*)?\/>/.test(cell)) return cell.replace(/<w:p(?: [^>]*)?\/>/, `<w:p><w:r>${run}</w:r></w:p>`);
  return cell.replace('</w:p>', `<w:r>${run}</w:r></w:p>`);
}

/** `row` with `values` written into the cells standing on those grid columns. A cell that already shows text keeps it. */
function fillRow(row: string, values: Array<{ column: number | undefined; value: string }>): string {
  let column = 0;
  return row.replace(CELL, (cell) => {
    const start = column;
    column += spanOf(cell);
    const hit = values.find((v) => v.column !== undefined && v.column >= start && v.column < column && v.value !== '');
    if (!hit || continuesMerge(cell) || visibleText(cell).trim()) return cell;
    return setCellText(cell, hit.value);
  });
}

function fillTable(table: string, modules: MarksGridModule[]): string | null {
  const rows = table.match(ROW) ?? [];
  const firstRow = rows[0];
  const lastRow = rows[rows.length - 1];
  if (rows.length < 2 || !firstRow || !lastRow) return null;
  const first = table.indexOf(firstRow);
  const end = table.lastIndexOf(lastRow) + lastRow.length;

  const labels = rows.map((r) => fold(visibleText(r)));
  const isAverageRow = (label: string | undefined) =>
    !!label && (label.startsWith('moyenne module') || label.startsWith('moyenne ue') || label.startsWith('moyenne de l unite'));
  let headerCount = 0;
  while (headerCount < rows.length && labels[headerCount] && !isAverageRow(labels[headerCount])) headerCount++;
  if (headerCount === 0 || headerCount === rows.length) return null;

  const columns: Partial<Record<Field, number>> = {};
  for (const row of rows.slice(0, headerCount)) {
    let column = 0;
    for (const cell of row.match(CELL) ?? []) {
      const field = COLUMN_TITLES[fold(visibleText(cell))];
      if (field && columns[field] === undefined) columns[field] = column;
      column += spanOf(cell);
    }
  }
  const markColumn = columns.final ?? columns.average ?? columns.exam ?? columns.cc;
  if (columns.subjectName === undefined || markColumn === undefined) return null;

  // Blank means blank: any line of the body with words of its own (other than the
  // « Moyenne Module : » label) is somebody's content — leave the table alone.
  const body = rows.slice(headerCount);
  if (body.some((_r, i) => labels[headerCount + i] && !isAverageRow(labels[headerCount + i]))) return null;
  const blank = body.filter((_r, i) => !labels[headerCount + i]);
  const startsMerge = (row: string) => !(row.match(CELL) ?? []).some(continuesMerge);
  const firstLine = blank.find(startsMerge);
  if (!firstLine) return null;
  const nextLine = blank.find((r) => !startsMerge(r)) ?? firstLine;
  const averageLine = body.find((_r, i) => isAverageRow(labels[headerCount + i])) ?? null;

  const out: string[] = [];
  for (const m of modules) {
    m.subjects.forEach((s, i) => {
      out.push(
        fillRow(i === 0 ? firstLine : nextLine, [
          ...(i === 0
            ? [
                { column: columns.moduleName, value: m.moduleName },
                { column: columns.moduleCoefficient, value: m.moduleCoefficient },
              ]
            : []),
          { column: columns.subjectName, value: s.subjectName },
          { column: columns.semester, value: s.semester },
          { column: columns.coefficient, value: s.coefficient },
          { column: columns.cc, value: s.cc },
          { column: columns.exam, value: s.exam },
          { column: columns.average, value: s.average },
          { column: columns.rattrapage, value: s.rattrapage },
          { column: columns.final, value: s.final },
        ]),
      );
    });
    if (averageLine) out.push(fillRow(averageLine, [{ column: columns.average ?? markColumn, value: m.moduleAverage }]));
  }
  return table.slice(0, first) + rows.slice(0, headerCount).join('') + out.join('') + table.slice(end);
}

/**
 * `zipBuf` (an already-filled .docx) with its blank marks grid rebuilt from
 * `modules`. Returns the buffer untouched when there is no mark to print, no
 * such grid, or anything unexpected — never throws: a document with an empty
 * grid is still better than no document.
 */
export function fillBlankMarksGrid(zipBuf: Buffer, modulesValue: unknown): Buffer {
  const modules = readModules(modulesValue);
  if (!modules.length) return zipBuf;
  try {
    const zip = new PizZip(zipBuf);
    const entry = zip.file('word/document.xml');
    if (!entry) return zipBuf;
    let done = false;
    const xml = entry.asText().replace(INNERMOST_TABLE, (table) => {
      if (done) return table;
      const filled = fillTable(table, modules);
      if (!filled) return table;
      done = true;
      return filled;
    });
    if (!done) return zipBuf;
    zip.file('word/document.xml', xml);
    return zip.generate({ type: 'nodebuffer', compression: 'DEFLATE' }) as Buffer;
  } catch {
    return zipBuf;
  }
}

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

/**
 * The field a column title names. Exact titles first; then the retake column however the school
 * spelled it (feedback #719: iTeam's own relevé titles it « Rattrapge », so its retake marks never
 * printed) — one word starting « rattrap », or « Note (de) rattrapage ». The group title over it
 * (« S. de Rattrapage ») is not a column and stays unmatched.
 */
function fieldOfTitle(title: string): Field | undefined {
  return COLUMN_TITLES[title] ?? (/^(note (de )?)?rattrap[a-z]*$/.test(title) ? 'rattrapage' : undefined);
}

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

/**
 * How the filled text is set, so it reads like the rest of the grid. A blank grid cell
 * has no run, only its paragraph mark (`<w:pPr><w:rPr>`) carrying the school's font and
 * size: a bare run ignored it and printed at the document default (11 pt where the grid
 * is 7 pt), so « 14.00 » broke into « 14.0 / 0 » and « Programmation » into
 * « Programmati / on » in the narrow columns. The run now takes that mark's formatting,
 * and its size is lowered when the LONGEST WORD would still not fit the cell's width —
 * a word, a mark or a coefficient never breaks across lines (names still wrap between words).
 */
interface TextFit {
  /** The cell's text width in twips (cell width less its margins), when the grid says. */
  width: number | null;
  /** The size (half-points) a run without its own `w:sz` takes, from the paragraph's style or the document default. */
  sizeOf: (paragraphStyle: string | null) => number;
}

/** Below this (4 pt) a grid prints nothing legible: the smallest size a value is shrunk to. */
const MIN_SIZE = 8;

/**
 * A word's printed width in em, on the wide side of Arial / Liberation Sans / DejaVu Sans
 * (LibreOffice may substitute any of them), so a word judged to fit does fit.
 */
function wordEm(word: string): number {
  let em = 0;
  for (const c of word) {
    if (/[0-9]/.test(c)) em += 0.64;
    else if (/[.,:;'’!|()\[\]\/-]/.test(c) || /[ijlrtfI]/.test(c)) em += 0.36;
    else if (/[mwMW]/.test(c)) em += 0.94;
    else if (/[A-ZÀ-Ý&%@]/.test(c)) em += 0.74;
    else em += 0.6;
  }
  return em;
}

const attr = (xml: string, tag: string): string | null => new RegExp(`<w:${tag} w:val="([^"]*)"`).exec(xml)?.[1] ?? null;

/** `rPr` (a `<w:rPr>…</w:rPr>`, or '') whose size lets `value`'s longest word fit `fit.width`. */
function fittedRunProps(rPr: string, value: string, paragraphStyle: string | null, fit: TextFit): string {
  const SIZES = /<w:sz(?:Cs)? w:val="[^"]*"\/>/g;
  let props = rPr;
  let size = Number(attr(props, 'sz'));
  // A paragraph mark shrunk to a hairline (1 pt) is a spacer, not the size text is meant to print at:
  // the run drops it and prints at its style's size.
  if (!(size >= MIN_SIZE)) {
    props = props.replace(SIZES, '');
    size = fit.sizeOf(paragraphStyle);
  }
  const bold = /<w:b(?: w:val="(?:1|true|on)")?\/>/.test(props) ? 1.08 : 1;
  // Lines may break between words and after a hyphen or a slash, nowhere else.
  const longest = Math.max(0, ...value.split(/\s+|(?<=[-/])/).map(wordEm)) * bold;
  // A word's width in twips at `size` half-points: em × (size / 2) pt × 20 twips per pt.
  if (fit.width === null || fit.width <= 0 || longest * size * 10 <= fit.width) return props;
  const fitted = Math.max(MIN_SIZE, Math.floor(fit.width / (longest * 10)));
  const sizes = `<w:sz w:val="${fitted}"/><w:szCs w:val="${fitted}"/>`;
  props = props.replace(SIZES, '');
  if (!props) return `<w:rPr>${sizes}</w:rPr>`;
  // Schema order: w:sz / w:szCs come before highlight, underline, effects, shading, vertical alignment and language.
  const after = /<w:(?:highlight|u|effect|bdr|shd|fitText|vertAlign|rtl|cs|em|lang|eastAsianLayout|specVanish|oMath)[ />]/.exec(props);
  return after ? props.slice(0, after.index) + sizes + props.slice(after.index) : props.replace('</w:rPr>', () => `${sizes}</w:rPr>`);
}

/** The paragraph mark's run properties (what an empty paragraph's text would print in), or ''. */
function paragraphMarkProps(paragraph: string): string {
  const pPr = /<w:pPr>([\s\S]*?)<\/w:pPr>/.exec(paragraph)?.[1] ?? '';
  const rPr = /<w:rPr>[\s\S]*?<\/w:rPr>/.exec(pPr)?.[0] ?? '';
  // Revision marks belong to the paragraph mark, never to the run that inherits its look.
  return rPr.replace(/<w:(?:ins|del|moveFrom|moveTo)(?: [^>]*)?\/>/g, '').replace(/<w:rPrChange[\s\S]*?<\/w:rPrChange>/g, '');
}

function setCellText(cell: string, value: string, fit: TextFit): string {
  const paragraph = /<w:p(?: [^>]*)?(?:\/>|>[\s\S]*?<\/w:p>)/.exec(cell)?.[0] ?? '';
  const style = attr(paragraph, 'pStyle');
  const text = `<w:t xml:space="preserve">${escapeXml(value)}</w:t>`;
  // An existing (empty) run keeps its own formatting, resized when the value would not fit.
  const RUN_WITH_T = /<w:r(?: [^>]*)?>(?:(?!<\/w:r>)[\s\S])*?<w:t(?: [^>]*)?(?:\/>|>[^<]*<\/w:t>)(?:(?!<\/w:r>)[\s\S])*?<\/w:r>/;
  const run = RUN_WITH_T.exec(cell)?.[0];
  // Function replacers throughout: a value is never read as a `$&` replacement pattern.
  if (run) {
    const open = /^<w:r(?: [^>]*)?>/.exec(run)![0];
    const inner = run.slice(open.length);
    const rPr = /^\s*<w:rPr>[\s\S]*?<\/w:rPr>/.exec(inner)?.[0] ?? '';
    const rest = inner.slice(rPr.length).replace(/<w:t(?: [^>]*)?(?:\/>|>[^<]*<\/w:t>)/, () => text);
    return cell.replace(run, () => open + fittedRunProps(rPr.trim(), value, style, fit) + rest);
  }
  const newRun = `<w:r>${fittedRunProps(paragraphMarkProps(paragraph), value, style, fit)}${text}</w:r>`;
  if (/<w:p(?: [^>]*)?\/>/.test(cell)) return cell.replace(/<w:p(?: [^>]*)?\/>/, () => `<w:p>${newRun}</w:p>`);
  return cell.replace('</w:p>', () => `${newRun}</w:p>`);
}

/** The table's twips per grid column and its cells' default left + right margins. */
interface GridGeometry {
  columns: number[];
  margins: number;
  sizeOf: TextFit['sizeOf'];
}

/** Word's default cell margins (0.19 cm each side) when the table sets none. */
const DEFAULT_CELL_MARGINS = 2 * 108;

function sideMargins(xml: string): number | null {
  const side = (names: string) => {
    const m = new RegExp(`<w:(?:${names}) w:w="(\\d+)"(?: w:type="dxa")?\\s*/>`).exec(xml);
    return m ? Number(m[1]) : null;
  };
  const left = side('left|start');
  const right = side('right|end');
  return left === null && right === null ? null : (left ?? 108) + (right ?? 108);
}

/** The text width of `cell`, standing on grid columns [start, start + span): its width less its margins and indents. */
function textWidth(cell: string, start: number, geometry: GridGeometry): number | null {
  const tcW = /<w:tcW w:w="(\d+)" w:type="dxa"\/>/.exec(cell);
  const span = spanOf(cell);
  const gridWidth = geometry.columns.slice(start, start + span).reduce((a, w) => a + w, 0);
  const width = tcW ? Number(tcW[1]) : geometry.columns.length >= start + span ? gridWidth : 0;
  if (!width) return null;
  const tcMar = /<w:tcMar>[\s\S]*?<\/w:tcMar>/.exec(cell)?.[0];
  const margins = (tcMar ? sideMargins(tcMar) : null) ?? geometry.margins;
  const ind = /<w:ind [^>]*\/>/.exec(cell)?.[0] ?? '';
  const indent = ['left', 'start', 'right', 'end'].reduce((a, k) => a + Math.max(0, Number(new RegExp(`w:${k}="(-?\\d+)"`).exec(ind)?.[1] ?? 0)), 0);
  return width - margins - indent;
}

const PARAGRAPH = /<w:p(?: [^>]*)?>[\s\S]*?<\/w:p>/g;
const RUN = /<w:r(?: [^>]*)?>[\s\S]*?<\/w:r>/g;

/**
 * `row` with the text it already shows (the grid's column titles) set small enough that no
 * word breaks: « Semestre » printed « Semest / re » and « Rattrapage » « Rattrapa / ge » in
 * their narrow columns. Same rule as a filled value — only a word wider than its cell shrinks.
 */
function fitRowWords(row: string, geometry: GridGeometry): string {
  let column = 0;
  return row.replace(CELL, (cell) => {
    const start = column;
    column += spanOf(cell);
    const fit: TextFit = { width: textWidth(cell, start, geometry), sizeOf: geometry.sizeOf };
    if (fit.width === null || continuesMerge(cell)) return cell;
    return cell.replace(PARAGRAPH, (paragraph) => {
      const words = visibleText(paragraph).trim();
      if (!words) return paragraph;
      const style = attr(paragraph, 'pStyle');
      return paragraph.replace(RUN, (run) => {
        if (!/<w:t[ >]/.test(run)) return run;
        const open = /^<w:r(?: [^>]*)?>/.exec(run)![0];
        const inner = run.slice(open.length);
        const rPr = /^\s*<w:rPr>[\s\S]*?<\/w:rPr>/.exec(inner)?.[0] ?? '';
        return open + fittedRunProps(rPr.trim(), words, style, fit) + inner.slice(rPr.length);
      });
    });
  });
}

/** `row` with `values` written into the cells standing on those grid columns. A cell that already shows text keeps it. */
function fillRow(row: string, values: Array<{ column: number | undefined; value: string }>, geometry: GridGeometry): string {
  let column = 0;
  return row.replace(CELL, (cell) => {
    const start = column;
    column += spanOf(cell);
    const hit = values.find((v) => v.column !== undefined && v.column >= start && v.column < column && v.value !== '');
    if (!hit || continuesMerge(cell) || visibleText(cell).trim()) return cell;
    return setCellText(cell, hit.value, { width: textWidth(cell, start, geometry), sizeOf: geometry.sizeOf });
  });
}

function fillTable(table: string, modules: MarksGridModule[], sizeOf: TextFit['sizeOf']): string | null {
  const rows = table.match(ROW) ?? [];
  const firstRow = rows[0];
  const lastRow = rows[rows.length - 1];
  if (rows.length < 2 || !firstRow || !lastRow) return null;
  const first = table.indexOf(firstRow);
  const end = table.lastIndexOf(lastRow) + lastRow.length;

  const labels = rows.map((r) => fold(visibleText(r)));
  const isAverageRow = (label: string | undefined) =>
    // « Moyenne Unité d'enseignement : » is how iTeam's own relevé labels the line.
    !!label && (label.startsWith('moyenne module') || label.startsWith('moyenne ue') || label.startsWith('moyenne de l unite') || label.startsWith('moyenne unite'));
  let headerCount = 0;
  while (headerCount < rows.length && labels[headerCount] && !isAverageRow(labels[headerCount])) headerCount++;
  if (headerCount === 0 || headerCount === rows.length) return null;

  const columns: Partial<Record<Field, number>> = {};
  for (const row of rows.slice(0, headerCount)) {
    let column = 0;
    for (const cell of row.match(CELL) ?? []) {
      const field = fieldOfTitle(fold(visibleText(cell)));
      if (field && columns[field] === undefined) columns[field] = column;
      column += spanOf(cell);
    }
  }
  const markColumn = columns.final ?? columns.average ?? columns.exam ?? columns.cc;
  if (columns.subjectName === undefined || markColumn === undefined) return null;
  const tblPr = /<w:tblPr>[\s\S]*?<\/w:tblPr>/.exec(table.slice(0, first))?.[0] ?? '';
  const cellMar = /<w:tblCellMar>[\s\S]*?<\/w:tblCellMar>/.exec(tblPr)?.[0];
  const geometry: GridGeometry = {
    columns: [...(/<w:tblGrid>([\s\S]*?)<\/w:tblGrid>/.exec(table)?.[1] ?? '').matchAll(/<w:gridCol w:w="(\d+)"/g)].map((m) => Number(m[1])),
    margins: (cellMar ? sideMargins(cellMar) : null) ?? DEFAULT_CELL_MARGINS,
    sizeOf,
  };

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
        ], geometry),
      );
    });
    if (averageLine) out.push(fillRow(averageLine, [{ column: columns.average ?? markColumn, value: m.moduleAverage }], geometry));
  }
  return table.slice(0, first) + rows.slice(0, headerCount).map((r) => fitRowWords(r, geometry)).join('') + out.join('') + table.slice(end);
}

/**
 * The size (half-points) text prints at when its run sets none: its paragraph style's
 * (or that style's parent's), else the document default, else Word's 10 pt.
 */
function textSizes(styles: string): TextFit['sizeOf'] {
  const defaults = /<w:docDefaults>[\s\S]*?<\/w:docDefaults>/.exec(styles)?.[0] ?? '';
  const fallback = Number(attr(/<w:rPrDefault>[\s\S]*?<\/w:rPrDefault>/.exec(defaults)?.[0] ?? '', 'sz')) || 20;
  const styleXml = (id: string) => new RegExp(`<w:style [^>]*w:styleId="${id.replace(/[^\w-]/g, '')}"[^>]*>[\\s\\S]*?<\\/w:style>`).exec(styles)?.[0] ?? '';
  const defaultParagraph = /<w:style [^>]*w:type="paragraph"[^>]*w:default="1"[^>]*>[\s\S]*?<\/w:style>/.exec(styles)?.[0] ?? '';
  return (paragraphStyle) => {
    let xml = paragraphStyle ? styleXml(paragraphStyle) : defaultParagraph;
    for (let depth = 0; xml && depth < 5; depth++) {
      const size = Number(attr(/<w:rPr>[\s\S]*?<\/w:rPr>/.exec(xml)?.[0] ?? '', 'sz'));
      if (size) return size;
      const parent = attr(xml, 'basedOn');
      xml = parent ? styleXml(parent) : '';
    }
    return Number(attr(/<w:rPr>[\s\S]*?<\/w:rPr>/.exec(defaultParagraph)?.[0] ?? '', 'sz')) || fallback;
  };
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
    const sizeOf = textSizes(zip.file('word/styles.xml')?.asText() ?? '');
    let done = false;
    const xml = entry.asText().replace(INNERMOST_TABLE, (table) => {
      if (done) return table;
      const filled = fillTable(table, modules, sizeOf);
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

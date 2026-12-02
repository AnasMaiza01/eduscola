/**
 * A school's template greys the box of a value that may stay empty (a relevé's
 * « Session de rattrapage » average: grey = not concerned). Once the platform
 * prints a value there, the grey read as "nothing here" behind a mark, and the
 * mark sat at the top of the box in whatever alignment the empty paragraph had.
 *
 * So a GREY table cell that holds nothing but placeholders is marked before the
 * merge and looked at again after it: filled → white background, value centred
 * (both ways); still empty → left exactly as the school drew it. Coloured cells,
 * cells with a label beside the field and loop tags are never touched.
 *
 * Both steps work on `word/document.xml` as text and never throw into the render.
 */

/** A cell with no cell inside it (`<w:tcPr>` is not a cell). */
const INNERMOST_CELL = /<w:tc(?: [^>]*)?>(?:(?!<w:tc[ >])[\s\S])*?<\/w:tc>/g;
const SHADING = /<w:shd [^>]*\/>/g;
/** Not a WordprocessingML attribute: it lives only between `markGreyFieldCells` and `settleGreyFieldCells`. */
const MARK = ' w:eduGreyField="1"';
/** `{token}` or legacy `{{token}}` — never a loop tag (`{#rows}`, `{/rows}`, `{^rows}`). */
const FIELD = /\{\{?\s*[\w.\-À-ÿ][\w.\- À-ÿ]*\}?\}/g;

const visibleText = (xml: string): string =>
  (xml.match(/<w:t(?: [^>]*)?>[^<]*<\/w:t>/g) ?? []).map((t) => t.replace(/<[^>]+>/g, '')).join('');

/** A neutral grey fill (white and near-white are not a shading; a colour is the school's design). */
function isGrey(shading: string): boolean {
  const fill = /w:fill="([0-9A-Fa-f]{6})"/.exec(shading)?.[1];
  if (!fill) return false;
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(fill.slice(i, i + 2), 16));
  return Math.max(r, g, b) - Math.min(r, g, b) <= 16 && Math.max(r, g, b) < 0xf5 && Math.min(r, g, b) > 0x40;
}

/** Template XML with each grey, field-only cell marked for `settleGreyFieldCells`. */
export function markGreyFieldCells(xml: string): string {
  return xml.replace(INNERMOST_CELL, (cell) => {
    const text = visibleText(cell);
    if (!FIELD.test(text)) return cell;
    FIELD.lastIndex = 0;
    if (text.replace(FIELD, '').trim() !== '') return cell;
    if (!(cell.match(SHADING) ?? []).some(isGrey)) return cell;
    return cell.replace(SHADING, (shd) => (isGrey(shd) ? shd.replace('<w:shd', () => `<w:shd${MARK}`) : shd));
  });
}

const WHITE = '<w:shd w:val="clear" w:color="auto" w:fill="FFFFFF"/>';
const CENTRED = '<w:jc w:val="center"/>';
const MIDDLE = '<w:vAlign w:val="center"/>';
/** What follows `w:jc` in a `w:pPr`, and `w:vAlign` in a `w:tcPr` (schema order). */
const AFTER_JC = /<w:(?:textDirection|textAlignment|textboxTightWrap|outlineLvl|divId|cnfStyle|rPr|sectPr|pPrChange)[ >/]/;
const AFTER_VALIGN = /<w:(?:hideMark|headers|cellIns|cellDel|cellMerge|tcPrChange)[ >/]/;

function insertBefore(props: string, later: RegExp, closing: string, element: string): string {
  const at = later.exec(props)?.index ?? props.lastIndexOf(closing);
  return at < 0 ? props : props.slice(0, at) + element + props.slice(at);
}

function centreParagraph(paragraph: string): string {
  const pPr = /<w:pPr>[\s\S]*?<\/w:pPr>/.exec(paragraph)?.[0];
  if (!pPr) return paragraph.replace(/^<w:p(?: [^>]*)?>/, (open) => `${open}<w:pPr>${CENTRED}</w:pPr>`);
  const centred = /<w:jc [^>]*\/>/.test(pPr)
    ? pPr.replace(/<w:jc [^>]*\/>/, () => CENTRED)
    : insertBefore(pPr, AFTER_JC, '</w:pPr>', CENTRED);
  return paragraph.replace(pPr, () => centred);
}

function whiteAndCentred(cell: string): string {
  // An empty line the school left under the field would hold the value above the middle of the box.
  let out = cell
    .replace(/<w:p(?: [^>]*)?\/>/g, '')
    .replace(/<w:p(?: [^>]*)?>[\s\S]*?<\/w:p>/g, (paragraph) => (visibleText(paragraph).trim() === '' && !/<w:(?:drawing|pict|object)[ >]/.test(paragraph) ? '' : paragraph));
  out = out.replace(/<w:p(?: [^>]*)?>[\s\S]*?<\/w:p>/g, (paragraph) => centreParagraph(paragraph.replace(SHADING, (shd) => (shd.includes(MARK) ? '' : shd))));
  const tcPr = /<w:tcPr>[\s\S]*?<\/w:tcPr>/.exec(out)?.[0];
  if (!tcPr) return out.replace(/^<w:tc(?: [^>]*)?>/, (open) => `${open}<w:tcPr>${MIDDLE}</w:tcPr>`);
  let props = tcPr.replace(SHADING, (shd) => (shd.includes(MARK) ? WHITE : shd)).replace(/<w:vAlign [^>]*\/>/, '');
  props = insertBefore(props, AFTER_VALIGN, '</w:tcPr>', MIDDLE);
  out = out.replace(tcPr, () => props);
  return out;
}

/** Merged XML: a marked cell that now shows a value turns white and centred; every mark is removed. */
export function settleGreyFieldCells(xml: string): string {
  if (!xml.includes(MARK)) return xml;
  const settled = xml.replace(INNERMOST_CELL, (cell) => {
    if (!cell.includes(MARK)) return cell;
    return visibleText(cell).trim() === '' ? cell : whiteAndCentred(cell);
  });
  return settled.split(MARK).join('');
}

import PizZip from 'pizzip';

/** Max letterhead width on the page — big enough to read, never dominates the document. */
export const LOGO_MAX_WIDTH_PT = 160; // ~5.6 cm at 72pt/in — matches pdf.service.ts's builtin-layout sizing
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
export function decodeLogoDataUri(dataUri: string): { bytes: Buffer; ext: 'png' | 'jpg'; mime: string; width: number; height: number } | null {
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

type DecodedLogo = NonNullable<ReturnType<typeof decodeLogoDataUri>>;

/**
 * Puts the school's logo on a FILLED .docx buffer (post docxtemplater) —
 * wiring the media part, relationship and content-type a Word drawing needs by
 * hand, the same shape every real Word document uses (docxtemplater itself has
 * no image support). Runs at RENDER TIME rather than being baked into the
 * stored template, which is what lets the Admin's toggle govern it and keeps
 * it independent of whatever the school's own template file does or doesn't
 * already contain.
 *
 * SKIPS when the template already has at least one picture under
 * `word/media/` (feedback #382): the toggle means "make sure the document
 * has a logo", not "add a second one" — a school whose own uploaded template
 * already carries a letterhead must not get it doubled up.
 *
 * A template whose letterhead is the school's name written as TEXT (iTeam's
 * « Relevé de notes »: « iTeam / University / École Supérieure… », no
 * picture) gets the logo IN PLACE of that name (2026-12-01, owner request):
 * the paragraph(s) that spell exactly the name become the picture, keeping
 * their alignment; the lines around them stay. When the name is there but not
 * on paragraphs of its own (part of a longer line, split across table cells),
 * nothing is injected — printing the name twice is what 14e5d1f fixed.
 * Otherwise the logo FLOATS at the top left of the first paragraph, the text
 * wrapping beside it (a Word letterhead logo): a one-page attestation is laid
 * out to fill its page, and a logo on a line of its own pushed the signature
 * onto a second page. Only a body that does not open on a paragraph (a table)
 * gets it in a new first paragraph.
 *
 * Never throws — a malformed logo or an unexpectedly-shaped template must
 * never turn a cosmetic enrichment into a failed document.
 */
export function embedLogoInDocx(zipBuf: Buffer, logoDataUri: string, schoolName: string | null): Buffer {
  const logo = decodeLogoDataUri(logoDataUri);
  if (!logo) return zipBuf;
  try {
    const zip = new PizZip(zipBuf);
    if (zip.file(/^word\/media\//).length > 0) return zipBuf;
    if (!zip.file('[Content_Types].xml')) return zipBuf;
    if (replaceLetterheadName(zip, schoolName, logo)) return zip.generate({ type: 'nodebuffer', compression: 'DEFLATE' }) as Buffer;
    if (letterheadNamesSchool(zip, schoolName)) return zipBuf;
    const documentEntry = zip.file('word/document.xml');
    if (!documentEntry || !zip.file('word/_rels/document.xml.rels')) return zipBuf;

    const widthEmu = LOGO_MAX_WIDTH_EMU;
    const heightEmu = Math.round(widthEmu * (logo.height / logo.width));
    const xml = documentEntry.asText();
    const relId = addLogoPart(zip, 'word/document.xml', logo);
    const first = FIRST_BODY_PARAGRAPH.exec(xml);
    if (first && !/<w:(?:txbxContent|p)[\s>]/.test(first[0].slice(first[1].length))) {
      // Right after the paragraph's properties: they must stay its first child.
      const at = first.index + first[1].length + (/^\s*(?:<w:pPr\b[\s\S]*?<\/w:pPr>|<w:pPr\s*\/>)/.exec(first[0].slice(first[1].length))?.[0].length ?? 0);
      zip.file('word/document.xml', xml.slice(0, at) + floatingLogoRun(relId, logo, widthEmu, heightEmu) + xml.slice(at));
    } else {
      const drawing = `<w:p><w:pPr><w:spacing w:after="120"/></w:pPr>${logoRun(relId, logo, widthEmu, heightEmu)}</w:p>`;
      zip.file('word/document.xml', xml.replace('<w:body>', `<w:body>${drawing}`));
    }

    return zip.generate({ type: 'nodebuffer', compression: 'DEFLATE' }) as Buffer;
  } catch {
    return zipBuf;
  }
}

const LOGO_MEDIA_NAME = 'logo-embed';

/** Adds the logo's media part, content type and a relationship from `partPath` to it; returns the relationship id. */
function addLogoPart(zip: PizZip, partPath: string, logo: DecodedLogo): string {
  const slash = partPath.lastIndexOf('/');
  const relsPath = `${partPath.slice(0, slash)}/_rels/${partPath.slice(slash + 1)}.rels`;
  const relsXml =
    zip.file(relsPath)?.asText() ??
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"></Relationships>';
  const relId = nextRelId(relsXml);
  const mediaName = `${LOGO_MEDIA_NAME}.${logo.ext}`;
  zip.file(
    relsPath,
    relsXml.replace(
      '</Relationships>',
      `<Relationship Id="${relId}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/${mediaName}"/></Relationships>`,
    ),
  );
  const typesXml = zip.file('[Content_Types].xml')!.asText();
  if (!new RegExp(`Extension="${logo.ext}"`).test(typesXml)) {
    zip.file('[Content_Types].xml', typesXml.replace('</Types>', `<Default Extension="${logo.ext}" ContentType="${logo.mime}"/></Types>`));
  }
  zip.file(`word/media/${mediaName}`, logo.bytes);
  return relId;
}

/**
 * An inline picture run. The `wp:` and `r:` prefixes are declared on the
 * elements themselves: a header part written by another tool need not declare
 * them at its root.
 */
function logoRun(relId: string, logo: DecodedLogo, widthEmu: number, heightEmu: number): string {
  const mediaName = `${LOGO_MEDIA_NAME}.${logo.ext}`;
  return (
    `<w:r><w:drawing>` +
    `<wp:inline xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" distT="0" distB="0" distL="0" distR="0">` +
    `<wp:extent cx="${widthEmu}" cy="${heightEmu}"/>` +
    `<wp:effectExtent l="0" t="0" r="0" b="0"/>` +
    `<wp:docPr id="9000" name="Logo"/>` +
    `<wp:cNvGraphicFramePr><a:graphicFrameLocks xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" noChangeAspect="1"/></wp:cNvGraphicFramePr>` +
    `<a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture">` +
    `<pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture">` +
    `<pic:nvPicPr><pic:cNvPr id="9000" name="${mediaName}"/><pic:cNvPicPr/></pic:nvPicPr>` +
    `<pic:blipFill><a:blip xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" r:embed="${relId}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill>` +
    `<pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${widthEmu}" cy="${heightEmu}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr>` +
    `</pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>`
  );
}

/** The body's first element when it is a paragraph: group 1 is its opening tag. */
const FIRST_BODY_PARAGRAPH = /(?<=<w:body>\s*)(<w:p(?=[\s>])[^>]*>)[\s\S]*?<\/w:p>/;

/** Gap kept between a floating logo and the text wrapping beside it (~0.3 cm). */
const FLOAT_GAP_EMU = 114300;

/**
 * A picture run anchored at the left margin, level with its paragraph, the
 * text wrapping on its right: it takes no line of its own.
 */
function floatingLogoRun(relId: string, logo: DecodedLogo, widthEmu: number, heightEmu: number): string {
  return logoRun(relId, logo, widthEmu, heightEmu).replace(
    /<wp:inline [^>]*>([\s\S]*?)<wp:docPr /,
    (_m, extents: string) =>
      `<wp:anchor xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" distT="0" distB="0" distL="0" distR="${FLOAT_GAP_EMU}" simplePos="0" relativeHeight="251659264" behindDoc="0" locked="0" layoutInCell="1" allowOverlap="1">` +
      `<wp:simplePos x="0" y="0"/>` +
      `<wp:positionH relativeFrom="margin"><wp:align>left</wp:align></wp:positionH>` +
      `<wp:positionV relativeFrom="paragraph"><wp:posOffset>0</wp:posOffset></wp:positionV>` +
      `${extents}<wp:wrapSquare wrapText="right"/><wp:docPr `,
  ).replace('</wp:inline>', '</wp:anchor>');
}

/** An innermost paragraph (one holding no other paragraph — a text box's lines, not the paragraph anchoring it). */
const INNER_PARAGRAPH = /<w:p(?=[\s>])[^>]*>(?:(?!<w:p[\s>])[\s\S])*?<\/w:p>/g;
/** Markup a letterhead's lines must not straddle: replacing across it would empty a cell or a text box. */
const CONTAINER_EDGE = /<\/?w:(?:tc|tr|tbl|txbxContent|sdt|sdtContent)\b/;
const LOGO_MIN_HEIGHT_PT = 36;
const LOGO_MAX_HEIGHT_PT = 72;
const EMU_PER_PT = 12700;
const EMU_PER_TWIP = 635;
/** Word's default left + right cell margins (0.19 cm each). */
const CELL_MARGINS_TWIPS = 216;

/**
 * Replaces the paragraph(s) that spell exactly the school's name — in a page
 * header, or among the opening lines of the body — with the logo. True when it
 * did. Consecutive lines may carry the name between them (« iTeam » /
 * « University »), empty lines in between are kept. The first line keeps its
 * paragraph properties (alignment, spacing) and holds the picture; the
 * others are removed. The picture is about as tall as the text it replaces
 * (36–72 pt), never wider than LOGO_MAX_WIDTH nor than its table cell.
 */
function replaceLetterheadName(zip: PizZip, schoolName: string | null, logo: DecodedLogo): boolean {
  const name = foldWords(schoolName ?? '');
  if (name.length < 3) return false;
  const parts = [...zip.file(/^word\/header\d*\.xml$/).map((f) => f.name), 'word/document.xml'];
  for (const part of parts) {
    const entry = zip.file(part);
    if (!entry) continue;
    const xml = entry.asText();
    const paragraphs = [...xml.matchAll(INNER_PARAGRAPH)].map((m) => ({ start: m.index!, end: m.index! + m[0].length, xml: m[0], text: foldWords(wordPartText(m[0])) }));
    const isBody = part === 'word/document.xml';
    let reach = 0;
    for (let i = 0; i < paragraphs.length; i += 1) {
      if (isBody && reach > LETTERHEAD_CHARS) break;
      reach += paragraphs[i].text.length + 1;
      const text = paragraphs[i].text;
      if (!text || (name !== text && !name.startsWith(`${text} `))) continue;
      const lines = [paragraphs[i]];
      let spelled = paragraphs[i].text;
      for (let j = i + 1; j < paragraphs.length && spelled.length < name.length; j += 1) {
        if (CONTAINER_EDGE.test(xml.slice(paragraphs[j - 1].end, paragraphs[j].start))) break;
        if (!paragraphs[j].text) continue;
        spelled = `${spelled} ${paragraphs[j].text}`;
        lines.push(paragraphs[j]);
      }
      if (spelled !== name) continue;

      const textPt = lines.reduce((sum, p) => sum + largestFontPt(p.xml) * 1.15, 0);
      let heightEmu = Math.round(Math.min(Math.max(textPt, LOGO_MIN_HEIGHT_PT), LOGO_MAX_HEIGHT_PT) * EMU_PER_PT);
      let widthEmu = Math.round(heightEmu * (logo.width / logo.height));
      const maxWidth = Math.min(LOGO_MAX_WIDTH_EMU, cellWidthEmu(xml, lines[0].start) ?? Infinity);
      if (widthEmu > maxWidth) {
        widthEmu = Math.round(maxWidth);
        heightEmu = Math.round(widthEmu * (logo.height / logo.width));
      }

      const relId = addLogoPart(zip, part, logo);
      const first = lines[0].xml;
      const open = /^<w:p(?=[\s>])[^>]*>/.exec(first)![0];
      const pPr = /<w:pPr\b[\s\S]*?<\/w:pPr>|<w:pPr\s*\/>/.exec(first)?.[0] ?? '';
      let out = xml;
      for (const line of [...lines].reverse()) {
        const replacement = line === lines[0] ? `${open}${pPr}${logoRun(relId, logo, widthEmu, heightEmu)}</w:p>` : '';
        out = out.slice(0, line.start) + replacement + out.slice(line.end);
      }
      zip.file(part, out);
      return true;
    }
  }
  return false;
}

/** The largest font size (pt) set on a paragraph's runs; 11 pt (Word's default) when none is. */
function largestFontPt(paragraphXml: string): number {
  const sizes = [...paragraphXml.matchAll(/<w:sz w:val="(\d+)"/g)].map((m) => Number(m[1]) / 2);
  return sizes.length ? Math.max(...sizes) : 11;
}

/** Usable width of the table cell holding offset `at` (fixed `dxa` widths only), or null outside a table. */
function cellWidthEmu(xml: string, at: number): number | null {
  const before = xml.slice(0, at);
  const open = Math.max(before.lastIndexOf('<w:tc>'), before.lastIndexOf('<w:tc '));
  if (open < 0 || before.lastIndexOf('</w:tc>') > open) return null;
  const width = /<w:tcW w:w="(\d+)" w:type="dxa"/.exec(before.slice(open));
  if (!width) return null;
  return Math.max(Number(width[1]) - CELL_MARGINS_TWIPS, 0) * EMU_PER_TWIP;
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

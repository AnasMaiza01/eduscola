#!/usr/bin/env node
/**
 * tokenize-iteam-templates.mjs — turn the hand-typed blanks in iTeam's four
 * .docx templates into `{{token}}` merge fields the gateway's TemplateRenderer
 * can actually fill.
 *
 *   node scripts/tokenize-iteam-templates.mjs           # DRY RUN (report only)
 *   node scripts/tokenize-iteam-templates.mjs --write   # emit templates/generated/
 *
 * WHY THIS EXISTS
 *
 * The originals in `templates/` are the school's real Word documents and they
 * carry NO MERGEFIELD and NO placeholder — just hand-typed dotted blanks
 * (`Nom : [………]`, `[…Niveau+Filière+Spécialité…]`, `[20../20..]`). The
 * documents plugin refuses to override the hardcoded PdfService layout with a
 * template that has zero fill points, precisely so an unfilled blank form is
 * never served in place of a generated document — so until the blanks become
 * tokens, uploading these files changes nothing at render time.
 *
 * This script produces TOKENIZED COPIES; it never touches the originals, which
 * stay the authoritative blanks staff download from Documents → Types.
 *
 * WHY PATTERN-MATCHED, NOT INDEX-MATCHED
 *
 * Word splits a paragraph's text across arbitrary `<w:r>` runs — `Tunis le
 * [..Date_Impression]` is three runs in Document_Recu_Paiement — so a rule
 * written against a single `<w:t>` misses half the blanks, and a rule written
 * against run ORDINALS silently targets the wrong text the moment anyone opens
 * the file in Word and saves it. Rules here are anchored on the visible label
 * ("Nom :", "Reste à payer Frais de scolarité :"), matched against the
 * paragraph's JOINED text, and every rule must fire or the script fails — a
 * template that quietly half-tokenizes is worse than one that doesn't build.
 *
 * The filled text is written back into the paragraph's first `<w:t>` with the
 * rest blanked. That collapses per-run formatting WITHIN a rewritten paragraph
 * (untouched paragraphs keep theirs), which costs nothing here: the render path
 * is mammoth → HTML → Chromium, a semantic conversion that already drops
 * run-level layout.
 *
 * LOGO — NOT handled here, on purpose. It used to be baked into the generated
 * .docx by this script, but that made it impossible to turn off per tenant: an
 * image embedded in the stored file bytes renders unconditionally. The tenant
 * logo is now injected at RENDER TIME instead (TemplateRenderer.renderDocxTemplate,
 * gated by the Admin's `tenants.show_logo_on_documents` toggle — see
 * pdf.service.ts's `logoDataUriFor`), the same mechanism whether the school's
 * own template already has a letterhead baked in or not.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

// A .docx is a zip. This box has `unzip` but no `zip`, and shelling out to
// either would make the script depend on what happens to be installed — jszip
// (a devDependency, already in the tree as mammoth's own zip reader) does both
// halves in-process.
const JSZip = createRequire(import.meta.url)('jszip');

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SRC = path.join(ROOT, 'templates');
const OUT = path.join(SRC, 'generated');
const WRITE = process.argv.includes('--write');

/**
 * A hand-typed blank: a bracketed gap (`[………]`, `[…Niveau+Filière…]`,
 * `[Inscription/ Scolarité]`), a run of ellipsis characters (optionally
 * trailed by periods, as in `……. DT`), a run of periods, or underscores.
 */
const BLANK = String.raw`(?:\[[^\]]*\]|…+\.*|\.{3,}|_{3,})`;
const b = (s) => new RegExp(s.replace(/BLANK/g, BLANK));

/**
 * The identity block is byte-identical across the three attestations (only the
 * closing sentence differs), so the same rules drive all three. `Document_Presence`
 * says "Date de nationalité" where the others say "De nationalité" — a typo in
 * the school's own file, matched by anchoring on `nationalité` alone rather than
 * "fixing" a document that is theirs, not ours.
 */
const IDENTITY_RULES = [
  { token: 'printDate', find: b(String.raw`(Tunis\s*(?:le)?\s*,?\s*)BLANK`), to: '$1{{printDate}}' },
  { token: 'firstName', find: b(String.raw`(Prénom\s*:\s*)BLANK`), to: '$1{{firstName}}' },
  { token: 'lastName', find: b(String.raw`(\bNom\s*:\s*)BLANK`), to: '$1{{lastName}}' },
  { token: 'dateOfBirth+placeOfBirth', find: b(String.raw`(Né\(e\)\s*le\s*:\s*)BLANK(\s*à\s*)BLANK`), to: '$1{{dateOfBirth}}$2{{placeOfBirth}}' },
  { token: 'nationality', find: b(String.raw`(nationalité\s*:\s*)BLANK`), to: '$1{{nationality}}' },
  { token: 'cin', find: b(String.raw`(CIN\s*(?:N°)?\s*:\s*)BLANK`), to: '$1{{cin}}' },
  { token: 'programLabel', find: /\[[^\]]*Niveau[^\]]*\]/, to: '{{programLabel}}' },
  { token: 'academicYear', find: /\[\s*20\s*\.*\s*\/\s*20\s*\.*\s*\]/, to: '{{academicYear}}' },
];

const FILES = [
  { file: 'Document_Inscription.docx', rules: IDENTITY_RULES },
  { file: 'Document_PAIEMENT.docx', rules: IDENTITY_RULES },
  { file: 'Document_Presence.docx', rules: IDENTITY_RULES },
  {
    file: 'Document_Recu_Paiement.docx',
    rules: [
      // The original reads `Tunis le [..Date_Impression]` — the date the receipt
      // is ISSUED, not the date the money arrived (which has no line of its own).
      // Mapping this to the payment date would leave it blank on every payment
      // recorded without one, which is most of them.
      { token: 'printDate', find: b(String.raw`(Tunis\s*le\s*)BLANK`), to: '$1{{printDate}}' },
      // `RECU N° : …../20..` — the blank and the year are one gap, and the
      // receipt number the app already assigns (invoice_number) carries its
      // own year, so the whole thing becomes a single token.
      { token: 'receiptNumber', find: /(RECU\s*N°\s*:\s*).*$/, to: '$1{{receiptNumber}}' },
      { token: 'studentCode', find: b(String.raw`(Code\s*Etudiant\(e\)\s*:\s*)BLANK`), to: '$1{{studentCode}}' },
      { token: 'studentName', find: b(String.raw`(Reçu\s*de\s*:\s*)BLANK`), to: '$1{{studentName}}' },
      { token: 'amount', find: b(String.raw`(La\s*somme\s*de\s*:\s*)BLANK`), to: '$1{{amount}}' },
      { token: 'paymentMethod', find: b(String.raw`(Mode\s*de\s*règlement\s*:\s*)BLANK`), to: '$1{{paymentMethod}}' },
      { token: 'reference', find: b(String.raw`(Référence\s*:\s*)BLANK`), to: '$1{{reference}}' },
      { token: 'feeType', find: b(String.raw`(Objet\s*:\s*Frais\s*de\s*)BLANK`), to: '$1{{feeType}}' },
      { token: 'programLabel', find: /\[[^\]]*Niveau[^\]]*\]/, to: '{{programLabel}}' },
      { token: 'remainingTuition', find: b(String.raw`(Reste\s*à\s*payer\s*Frais\s*de\s*scolarité\s*:\s*)BLANK`), to: '$1{{remainingTuition}}' },
      { token: 'remainingRegistration', find: b(String.raw`(Reste\s*à\s*payer\s*Frais\s*d[’']inscription\s*:\s*)BLANK`), to: '$1{{remainingRegistration}}' },
    ],
  },
];

const unescapeXml = (s) =>
  s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
const escapeXml = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/**
 * Rewrite one `word/document.xml`, paragraph by paragraph. Returns the new XML
 * plus which rules fired, so the caller can fail on a rule that matched nothing.
 */
function tokenizeDocumentXml(xml, rules) {
  const fired = new Set();
  const out = xml.replace(/<w:p(?:\s[^>]*)?>[\s\S]*?<\/w:p>|<w:p(?:\s[^>]*)?\/>/g, (para) => {
    const texts = [...para.matchAll(/<w:t(\s[^>]*)?>([\s\S]*?)<\/w:t>/g)];
    if (!texts.length) return para;
    const joined = unescapeXml(texts.map((m) => m[2]).join(''));
    let next = joined;
    for (const rule of rules) {
      const replaced = next.replace(rule.find, rule.to);
      if (replaced !== next) fired.add(rule.token);
      next = replaced;
    }
    if (next === joined) return para;

    // Everything goes into the paragraph's first <w:t>; the rest are emptied.
    // xml:space="preserve" is mandatory — without it Word/mammoth strip the
    // leading and trailing spaces the label text depends on.
    let seen = 0;
    return para.replace(/<w:t(\s[^>]*)?>([\s\S]*?)<\/w:t>/g, () => {
      seen += 1;
      return seen === 1 ? `<w:t xml:space="preserve">${escapeXml(next)}</w:t>` : '<w:t xml:space="preserve"></w:t>';
    });
  });
  return { xml: out, fired };
}

/** Plain text of a document.xml, for the leftover-blank report. */
function plainText(xml) {
  return unescapeXml(
    xml
      .replace(/<\/w:p>/g, '\n')
      .replace(/<w:tab\/>/g, '\t')
      .replace(/<[^>]+>/g, ''),
  );
}

let failures = 0;
console.log(`\n  iTeam template tokenizer — ${WRITE ? 'WRITE' : 'DRY RUN'}`);
console.log(`  ${SRC} → ${OUT}\n`);

if (WRITE) fs.mkdirSync(OUT, { recursive: true });

for (const spec of FILES) {
  const abs = path.join(SRC, spec.file);
  if (!fs.existsSync(abs)) {
    console.log(`  ✗ ${spec.file}: not found on disk`);
    failures += 1;
    continue;
  }

  const zip = await JSZip.loadAsync(fs.readFileSync(abs));
  const entry = zip.file('word/document.xml');
  if (!entry) {
    console.log(`  ✗ ${spec.file}: not a Word document (no word/document.xml)`);
    failures += 1;
    continue;
  }
  const { xml, fired } = tokenizeDocumentXml(await entry.async('string'), spec.rules);

  const missed = spec.rules.filter((r) => !fired.has(r.token)).map((r) => r.token);
  const tokens = [...new Set([...(xml.match(/\{\{\s*([^}]+?)\s*\}\}/g) ?? [])].map((t) => t.replace(/[{}\s]/g, '')))];
  const leftover = [...new Set(plainText(xml).match(new RegExp(BLANK, 'g')) ?? [])];

  console.log(`  ${missed.length ? '✗' : '✓'} ${spec.file}`);
  console.log(`      ${tokens.length} tokens: ${tokens.join(', ') || '(none)'}`);
  if (missed.length) {
    console.log(`      RULES THAT MATCHED NOTHING: ${missed.join(', ')}`);
    failures += 1;
  }
  // Not a failure: the signature/date lines at the bottom of a form stay blank
  // on purpose (they are signed by hand). Reported so a genuinely missed field
  // is visible rather than silently shipped.
  if (leftover.length) console.log(`      blanks left unfilled (expected for hand-signed lines): ${leftover.join(' | ')}`);

  if (WRITE && !missed.length) {
    zip.file('word/document.xml', xml);
    const dest = path.join(OUT, spec.file);
    // DEFLATE + no date entropy, so re-running on an unchanged input produces a
    // byte-identical file and the import script's "same file already attached"
    // check stays meaningful.
    const bytes = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE', compressionOptions: { level: 9 } });
    fs.writeFileSync(dest, bytes);
    console.log(`      → ${path.relative(ROOT, dest)} (${Math.round(bytes.length / 1024)} KB)`);
  }
}

if (failures) {
  console.error(`\n  ${failures} file(s) failed — nothing usable was written for them.\n`);
  process.exit(1);
}
console.log(WRITE ? '\n  Done. Upload with: node scripts/import-iteam-templates.mjs --apply\n' : '\n  DRY RUN — nothing written. Re-run with --write.\n');

/**
 * Document-template placeholder grammar — ONE definition for the gateway's
 * TemplateRenderer, the documents plugin (editor-template extraction) and the
 * e2e suites. The web SPA cannot import contracts and hand-mirrors the same
 * patterns in `apps/web/src/pages/DocumentsPage.tsx`; keep the two in step.
 *
 * Canonical syntax (2026-11-18, product-owner decision): SINGLE braces —
 * `{studentName}`, a dotted path into nested data `{student.firstName}`, and
 * docxtemplater sections `{#items}…{/items}` / `{^items}…{/items}` for .docx
 * repeating rows and conditions. Single braces are docxtemplater's own
 * default, so a template written against its documentation works as-is.
 *
 * LEGACY syntax: double braces `{{studentName}}`. Every template uploaded
 * before the switch (the tokenized iTeam attestations and receipts on prod,
 * editor templates saved from the old UI) uses it, and those files are
 * official documents in daily use, so they keep rendering: a template whose
 * text contains a double-brace placeholder is read in LEGACY mode as a whole
 * (detectPlaceholderSyntax). A file never mixes the two — in legacy mode a
 * lone `{x}` is ordinary text, in canonical mode `{{x}}` is a template error.
 * New templates, the editor's Insert menu, the tokenizer script and every
 * message the app shows use single braces only.
 *
 * NAMES are free text, exactly as docxtemplater reads them: schools' own
 * Word templates use `{{Nom et Prénom}}`, `{{Matière_1}}`, `{{CIN/Pass}}`,
 * even `{{…….}}`. Anything but a brace, `<`/`>` (so an HTML editor template
 * can never match across a tag) or a line break is part of the name; it is
 * trimmed. Only a plain identifier can be a typed "custom" charge field
 * (`TemplateFieldsSchema`), which the gateway decides, not this grammar.
 * `scripts/migrate-template-placeholders.mjs` converts stored templates.
 */

/** A placeholder NAME: free text without braces, `<`, `>` or line breaks, not blank (`studentName`, `student.cin`, `Nom et Prénom`). */
export const TEMPLATE_PLACEHOLDER_NAME = '[^{}<>\\r\\n]*?[^{}<>\\s]';

/** `#` opens a loop/section, `^` an inverted section, `/` closes one. */
const CONTROL = '[#^/]';

/** Matches one placeholder of EITHER syntax; groups: 1/2 = legacy control/name, 3/4 = canonical control/name. */
function placeholderRegex(): RegExp {
  return new RegExp(
    `\\{\\{\\s*(${CONTROL}?)\\s*(${TEMPLATE_PLACEHOLDER_NAME})\\s*\\}\\}|\\{\\s*(${CONTROL}?)\\s*(${TEMPLATE_PLACEHOLDER_NAME})\\s*\\}`,
    'g',
  );
}

const LEGACY_PROBE = new RegExp(`\\{\\{\\s*${CONTROL}?\\s*${TEMPLATE_PLACEHOLDER_NAME}\\s*\\}\\}`);

export type TemplatePlaceholderSyntax = 'single' | 'double';

/** `double` when the text carries at least one legacy `{{name}}` placeholder, else the canonical `single`. */
export function detectPlaceholderSyntax(text: string): TemplatePlaceholderSyntax {
  return LEGACY_PROBE.test(text) ? 'double' : 'single';
}

/** The delimiters docxtemplater must be configured with for a given syntax. */
export function placeholderDelimiters(syntax: TemplatePlaceholderSyntax): { start: string; end: string } {
  return syntax === 'double' ? { start: '{{', end: '}}' } : { start: '{', end: '}' };
}

/** `studentName` → `{studentName}` — the only form the app ever writes or shows. */
export function formatTemplatePlaceholder(name: string): string {
  return `{${name}}`;
}

interface PlaceholderMatch {
  index: number;
  length: number;
  control: string;
  name: string;
}

function matchesIn(text: string): PlaceholderMatch[] {
  const syntax = detectPlaceholderSyntax(text);
  const out: PlaceholderMatch[] = [];
  for (const m of text.matchAll(placeholderRegex())) {
    const legacy = m[2] !== undefined;
    // In legacy mode a lone `{x}` is ordinary text; in canonical mode the
    // regex's legacy alternative never matches (detect said there is none).
    if (syntax === 'double' && !legacy) continue;
    out.push({ index: m.index ?? 0, length: m[0].length, control: (legacy ? m[1] : m[3]) ?? '', name: ((legacy ? m[2] : m[4]) ?? '').trim() });
  }
  return out;
}

/**
 * The VALUE placeholders of a template text, deduplicated in order of first
 * appearance. Section markers (`#items`, `^items`, `/items`) are structure,
 * not values — they are left out, so a loop never surfaces as a field to type.
 */
export function extractTemplatePlaceholders(text: string): string[] {
  const names = new Set<string>();
  for (const m of matchesIn(text)) if (!m.control) names.add(m.name);
  return [...names];
}

/**
 * Replace every VALUE placeholder of `text` with `resolve(name)` (section
 * markers are left untouched — the flat editor templates have no loops).
 * Applies the same legacy/canonical rule as extraction.
 */
export function replaceTemplatePlaceholders(text: string, resolve: (name: string) => string): string {
  let out = '';
  let last = 0;
  for (const m of matchesIn(text)) {
    if (m.control) continue;
    out += text.slice(last, m.index) + resolve(m.name);
    last = m.index + m.length;
  }
  return out + text.slice(last);
}

/**
 * Look a placeholder up in template data: the exact key first (a flat
 * `'student.name'` key, as the admin preview builds), then a case-insensitive
 * flat key, then the dotted path. `undefined` when nothing matches.
 */
export function lookupTemplateValue(data: Record<string, unknown>, name: string): unknown {
  if (Object.prototype.hasOwnProperty.call(data, name)) return data[name];
  const lower = name.toLowerCase();
  for (const key of Object.keys(data)) if (key.toLowerCase() === lower) return data[key];
  let current: unknown = data;
  for (const part of name.split('.')) {
    if (!current || typeof current !== 'object' || !Object.prototype.hasOwnProperty.call(current, part)) return undefined;
    current = (current as Record<string, unknown>)[part];
  }
  return current;
}

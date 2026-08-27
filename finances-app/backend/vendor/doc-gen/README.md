# @eduscola/doc-gen (TypeScript)

DOCX template renderer for EduScola. Fills `[……Field……]` placeholders
(Unicode ellipsis U+2026) in Word documents. Verified paragraph-by-paragraph
against the original prototype's verified output (see Tests).

## Why a custom renderer instead of docxtemplater?

Analysis of the real templates showed placeholders are frequently split
across up to 12 runs (e.g. `[……` + `Date_impression` + `……]`), so the common
"pre-process XML then use docxtemplater" approach would silently miss most
fields. This package ports the prototype's algorithm instead:

1. **Normalize** — every `…` becomes `...`; a location map tracks each
   normalized character back to its `w:t` chunk and offset.
2. **Plan** — tokens are classified and resolved:
   - named: `[……Field……]`, `[..Field]`
   - anonymous blanks `[………]` → resolved from the preceding label text via
     ordered rules (année universitaire, filière, lieu, né(e) le,
     nationalité, CIN, prénom, nom); `Né(e) le […] à […]` forces the second
     blank to *Lieu de naissance*
   - year slots `[20../20..]` → `Année universitaire`
   - case-insensitive lookup with accent/punctuation-insensitive fallback;
   - allow-listed text (`[Inscription/ Scolarité]`) is never touched.
3. **Apply** — replacements are spliced right-to-left into the exact
   `w:t` offsets, so split-run placeholders survive and all formatting is
   preserved. Values are XML-escaped; `xml:space="preserve"` is set when a
   value has leading/trailing spaces.

docxtemplater can still be layered on top later for loops/conditions if a
need arises — this engine handles the scalar field-filling reliably.

## Install / scripts

```bash
cd ts
npm install
npm run build        # tsc -> dist/
npm test             # vitest: unit + parity tests
npm run generate -- ../templates/Document_Inscription.docx ../data.json out.docx
```

## CLI

`generate` and `cli` are aliases:

```bash
# single document (JSON data)
npm run generate -- ../templates/Document_Inscription.docx ../data.json out.docx

# batch from Excel (aliases applied, defaults injected)
npm run generate -- ../templates/Document_Presence.docx "../data/Inscription 2025 - 2026.xls" out_dir --excel --limit 10

# list detected placeholders
npm run generate -- ../templates/Document_Recu_Paiement.docx --inspect
```

## Library API

```ts
import { TemplateRenderer, FileSystemStore } from '@eduscola/doc-gen';

const store = new FileSystemStore('./templates');
const renderer = new TemplateRenderer(store);

// inspect
renderer.extractPlaceholders(buffer); // ["Nom", "Prénom", …]

// render from buffer or stored template id
const { buffer, replacements, warnings } = await renderer.renderDocument(
  'Document_Inscription',
  { Nom: 'Ben Ali', Prénom: 'Mohamed', /* … */ },
);
```

Data normalization for Excel rows lives in `src/mappings.ts`
(column aliases like `CIN / Passeport`→`CIN`, composite
`Niveau+Filière+Spécialité`, defaults for `Date_impression` /
`Année universitaire`). JSON data goes through the same normalizer.

## Tests

- Unit tests for token classification, lookup fallbacks, label rules,
  birth pairing, allow-list, split-run surgery, XML escaping.
- **Parity tests**: fixtures in `test/fixtures/*.json` capture the exact
  paragraph text of reference documents produced by the original verified
  pipeline; the renderer must reproduce them exactly.
- **E2E**: `scripts/e2e-check.ts` renders all 12 templates and asserts the
  expected replacement/warning counts, plus scans outputs for leftover
  placeholders. Outputs land in `test_out/ts_ref/`.

## Backend integration (`integration/`)

Excluded from this package's build; copy files into the EduScola backend:

| file | purpose |
| --- | --- |
| `nestjs/document-gen.module.ts` | NestJS module wiring |
| `nestjs/documents.controller.ts` | `POST /api/documents/generate` + `/generate-upload` |
| `nestjs/templates.controller.ts` | placeholder inspection endpoints |
| `nestjs/prisma-store.ts` | `TemplateStore` over the Prisma model |
| `react/TemplateAdminPage.tsx` | admin page: upload → inspect → fill → download |

Prisma model: `prisma/document-template.prisma`. Import existing templates:

```bash
cd <backend> && npx prisma migrate dev --name add_document_templates
npx tsx <path>/scripts/import-templates.ts --dir ./templates
```

To switch storage, implement the one-method `TemplateStore` interface
(`get(idOrName) -> { fileName, data }`) — e.g. S3, DB, filesystem.

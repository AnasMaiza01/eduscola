#!/usr/bin/env node
/**
 * import-iteam-templates.mjs — register the 12 documents in `templates/` as
 * document types in the `iteam_university` tenant, with the original file
 * attached to each.
 *
 *   node scripts/import-iteam-templates.mjs            # DRY RUN
 *   node scripts/import-iteam-templates.mjs --apply
 *
 * Env: as import-iteam-data.mjs (GATEWAY_URL, TENANT, ADMIN_PASSWORD | AUTH_SECRET).
 *
 * WHICH FILE ACTUALLY GETS UPLOADED
 *
 * None of the 12 originals is machine-fillable as authored. They were checked one
 * by one: the 4 .docx carry no MERGEFIELD and no {placeholder} — they use
 * hand-typed dotted blanks like `Nom : [………]` — and the 8 .pdf have no AcroForm
 * fields at all; they are printed forms with dotted leader lines and pen-and-stamp
 * signature blocks.
 *
 * `scripts/tokenize-iteam-templates.mjs` rewrites the four .docx blanks into
 * `{token}` merge fields under `templates/generated/`. THIS script prefers that
 * tokenized copy when it exists and falls back to the original otherwise, so the
 * upload is fillable when the tokenizer has been run and store-and-attach when it
 * hasn't. The 8 Stage PDFs have no tokenized form and never will — see below.
 *
 * Each template is stored as the school's own authoritative document, downloadable
 * from Documents → Types, and the ones that correspond to a document EduScola
 * already generates are additionally linked to that generator via `pdfKind`:
 *
 *   Document_Inscription      → enrollment-certificate   (generated + blank attached)
 *   Document_Recu_Paiement    → payment-receipt          (generated + blank attached)
 *   Document_Presence         → attendance-report        (generated + blank attached)
 *   Document_PAIEMENT         → payment-certificate      (generated + blank attached —
 *                                                          re-authored in PdfService,
 *                                                          not "filled"; refuses unless
 *                                                          the student's balance is
 *                                                          actually clear)
 *   Stage *                   → (no generator)           blank only
 *
 * The 8 Stage forms deliberately get NO pdfKind: a convention de stage is signed
 * in three counterparts by the company, the student and the school, and an
 * evaluation grid is filled in by hand by a supervisor — printing a pre-filled
 * one would misrepresent a document whose whole purpose is the wet signature.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIR = path.join(ROOT, 'templates');
const TOKENIZED_DIR = path.join(DIR, 'generated');
const GATEWAY = process.env.GATEWAY_URL ?? 'http://localhost:4020';
const TENANT = (process.env.TENANT ?? 'iteam_university').replace(/-/g, '_'); // people type the hyphen form (iteam-university)
const ADMIN_EMAIL = process.env.ADMIN_EMAIL ?? 'anas.maiza@iteam-univ.tn';
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD;
const APPLY = process.argv.includes('--apply');

if (TENANT !== 'iteam_university') {
  console.error(`refusing to run against tenant "${TENANT}" — these templates are iteam_university's own`);
  process.exit(1);
}
if (!ADMIN_PASSWORD && !process.env.AUTH_SECRET) {
  console.error('set ADMIN_PASSWORD or AUTH_SECRET — neither has a default');
  process.exit(1);
}

/**
 * file → the document type it becomes. `signature: true` marks the ones a
 * parent/student physically signs, which is what the documents plugin's
 * e-signature flag already means.
 */
const TEMPLATES = [
  { file: 'Document_Inscription.docx', name: "Attestation d'inscription", pdfKind: 'enrollment-certificate', description: "Atteste qu'un étudiant est inscrit pour l'année universitaire." },
  { file: 'Document_PAIEMENT.docx', name: 'Attestation de paiement', pdfKind: 'payment-certificate', description: "Atteste que l'étudiant s'est acquitté de ses frais d'études." },
  { file: 'Document_Presence.docx', name: 'Attestation de présence', pdfKind: 'attendance-report', description: "Atteste qu'un étudiant suit régulièrement ses cours." },
  { file: 'Document_Recu_Paiement.docx', name: 'Reçu de paiement', pdfKind: 'payment-receipt', description: 'Reçu remis lors du règlement de frais de scolarité ou d’inscription.' },
  { file: 'Stage DEMANDE DE STAGE.pdf', name: 'Demande de stage', description: "Lettre de demande de stage adressée à l'entreprise d'accueil." },
  { file: 'Stage CONVENTION DE STAGE EN ENTREPRISE.pdf', name: 'Convention de stage en entreprise', signature: true, description: 'Convention tripartite école / entreprise / étudiant, signée en trois exemplaires.' },
  { file: 'Stage_Cahier de charge.pdf', name: 'Cahier de charge (stage)', description: 'Cahier des charges du projet de stage : sujet, objectifs, planning mensuel.' },
  { file: 'Stage Autorisation de dépôt PFE.pdf', name: 'Autorisation de dépôt PFE', signature: true, description: "Autorisation de l'encadrant académique pour le dépôt du rapport de PFE." },
  { file: 'Stage Autorisation de passage de la soutenance de suivi.pdf', name: 'Autorisation de soutenance de suivi', signature: true, description: 'Attestation permettant à l’étudiant de passer sa soutenance de suivi.' },
  { file: 'Stage GRILLE D’EVALUATION.pdf', name: 'Grille d’évaluation — soutenance de suivi', description: 'Grille de notation sur 20 de la soutenance de suivi.' },
  { file: 'Stage GRILLE D’EVALUATION SOUTENANCE TECHNIQUE.pdf', name: 'Grille d’évaluation — soutenance technique', description: 'Grille de notation sur 40 de la soutenance technique.' },
  { file: 'Stage Fiche d’évaluation de l’encadrant de l\'entreprise.pdf', name: "Fiche d'évaluation de l'encadrant d'entreprise", description: "Évaluation sur 80 du stagiaire par son encadrant en entreprise." },
];

const MIME = { '.pdf': 'application/pdf', '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' };

let TOKEN = null;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function api(method, url, body, attempt = 0) {
  const res = await fetch(`${GATEWAY}${url}`, {
    method,
    headers: { 'Content-Type': 'application/json', 'X-Tenant-Code': TENANT, ...(TOKEN ? { Authorization: `Bearer ${TOKEN}` } : {}) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const text = await res.text();
  let parsed = null;
  try { parsed = text ? JSON.parse(text) : null; } catch { /* non-JSON */ }
  if (res.status === 429 && attempt < 5) {
    const wait = Number(res.headers.get('retry-after')) * 1000 || 5000 * 2 ** attempt;
    process.stdout.write(`[429 ${Math.round(wait / 1000)}s] `);
    await sleep(wait);
    return api(method, url, body, attempt + 1);
  }
  if (!res.ok) {
    const m = parsed?.message ?? text.slice(0, 200);
    throw new Error(`${method} ${url} → ${res.status}: ${Array.isArray(m) ? m.join('; ') : m}`);
  }
  return parsed;
}

const norm = (s) => String(s ?? '').trim().toLowerCase().replace(/\s+/g, ' ');

/** Raw bytes of the file already attached to a type — `null` if it has none. */
async function currentTemplateBytes(typeId) {
  const res = await fetch(`${GATEWAY}/documents/types/${typeId}/template`, {
    headers: { 'X-Tenant-Code': TENANT, Authorization: `Bearer ${TOKEN}` },
  });
  if (!res.ok) return null;
  return Buffer.from(await res.arrayBuffer());
}

/**
 * The `{token}` names in a .docx (legacy `{{token}}` files too), read roughly
 * the way the gateway reads them at upload time. Used for the idempotency
 * check below, NOT to decide anything at render time — the gateway
 * re-extracts server-side and stores its own list.
 */
async function tokensIn(buf, ext) {
  if (ext !== '.docx') return [];
  const JSZip = require('jszip');
  const xml = await (await JSZip.loadAsync(buf)).file('word/document.xml')?.async('string');
  const text = (xml ?? '').replace(/<\/w:p>/g, '\n').replace(/<[^>]+>/g, '');
  return [...new Set([...text.matchAll(/\{\{?\s*([A-Za-z_][\w.]*)\s*\}\}?/g)].map((m) => m[1]))];
}

(async () => {
  console.log(`\n  iTeam templates — tenant ${TENANT} @ ${GATEWAY}`);
  console.log(`  mode: ${APPLY ? 'APPLY (writing)' : 'DRY RUN (no writes)'}\n`);

  if (ADMIN_PASSWORD) {
    const login = await api('POST', '/auth/login', { username: ADMIN_EMAIL, password: ADMIN_PASSWORD, tenantCode: TENANT });
    TOKEN = login.token ?? login.accessToken;
  } else {
    const jwt = require('jsonwebtoken');
    TOKEN = jwt.sign({ userId: 'iteam-import-cli', email: ADMIN_EMAIL, tenantId: TENANT, role: 'Admin' }, process.env.AUTH_SECRET, { algorithm: 'HS256', expiresIn: 1800 });
  }

  const existing = (await api('GET', '/documents/types')).types ?? [];
  const byName = new Map(existing.map((t) => [norm(t.name), t]));
  let created = 0, updated = 0, skipped = 0, failed = 0;
  const notes = [];

  for (const tpl of TEMPLATES) {
    // Prefer the tokenized copy — same filename, fillable content. The name
    // stored in the DB stays the ORIGINAL one either way: it is what staff
    // recognise in Documents → Types, and the tokenized file is an internal
    // rendering detail, not a different document.
    const tokenized = path.join(TOKENIZED_DIR, tpl.file);
    const abs = fs.existsSync(tokenized) ? tokenized : path.join(DIR, tpl.file);
    if (!fs.existsSync(abs)) { failed++; notes.push(`${tpl.file}: not found on disk`); continue; }
    const buf = fs.readFileSync(abs);
    const ext = path.extname(tpl.file).toLowerCase();
    const tokens = await tokensIn(buf, ext);
    let type = byName.get(norm(tpl.name));

    try {
      if (!type) {
        if (APPLY) {
          type = (await api('POST', '/documents/types', {
            name: tpl.name,
            description: tpl.description,
            requiresSignature: !!tpl.signature,
            ...(tpl.pdfKind ? { pdfKind: tpl.pdfKind } : {}),
          })).type;
        }
        created++;
      } else {
        // The type row (and its file) may already exist from an earlier run —
        // but `pdfKind` can change later (e.g. a generator gets added for a
        // template that had none), and that must not require re-uploading the
        // file to take effect.
        const pdfKindChanged = (type.pdfKind ?? null) !== (tpl.pdfKind ?? null);
        if (APPLY && pdfKindChanged) {
          await api('PATCH', `/documents/types/${type.id}`, { pdfKind: tpl.pdfKind ?? null });
        }
        // Filename alone is NOT enough to call this unchanged: the tokenized
        // copy is uploaded under the original's name, so a type still holding
        // the pre-tokenizer blank matches by name while differing in exactly
        // the way that matters. Compare the token list too — but the token
        // list ALSO isn't enough: re-tokenizing to embed a letterhead image
        // (or any other content-only change) touches no token, so a type
        // whose filename+tokens already match is byte-compared against what's
        // actually stored before it's called unchanged.
        const storedTokens = [...(type.placeholders ?? [])].sort();
        const tokensMatch = type.templateFilename === tpl.file && String(storedTokens) === String([...tokens].sort());
        const sameContent = tokensMatch && Buffer.compare(buf, (await currentTemplateBytes(type.id)) ?? Buffer.alloc(0)) === 0;
        if (sameContent) {
          // Nothing left to do. Re-uploading would churn template_uploaded_at
          // on every run for no change.
          skipped++;
          if (pdfKindChanged) notes.push(`${tpl.name}: pdfKind → ${tpl.pdfKind ?? 'null'}`);
          continue;
        }
        updated++;
      }

      if (APPLY && type) {
        await api('POST', `/documents/types/${type.id}/template`, {
          originalName: tpl.file,
          mimeType: MIME[ext] ?? 'application/octet-stream',
          dataBase64: buf.toString('base64'),
        });
        await sleep(150);
      }
      notes.push(
        `${tpl.name} ← ${path.relative(ROOT, abs)} (${Math.round(buf.length / 1024)} KB)` +
          `${tpl.pdfKind ? ` [generator: ${tpl.pdfKind}]` : ''}` +
          `${tokens.length ? ` [${tokens.length} placeholders: ${tokens.join(', ')}]` : ' [no placeholders — attach only]'}`,
      );
    } catch (e) { failed++; notes.push(`${tpl.name}: ${e.message}`); }
  }

  console.log(`  created ${created}   re-attached ${updated}   unchanged ${skipped}   failed ${failed}\n`);
  for (const n of notes) console.log(`  • ${n}`);
  if (!APPLY) console.log('\n  DRY RUN — nothing written. Re-run with --apply.\n'); else console.log('');
})().catch((e) => { console.error('\nFATAL:', e.message); process.exit(1); });

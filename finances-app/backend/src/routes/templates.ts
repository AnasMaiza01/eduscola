import { Router } from 'express';
import multer from 'multer';
import PizZip from 'pizzip';
import path from 'node:path';
import { existsSync, readFileSync, readdirSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { TEMPLATES_DIR, ensureTemplates, renderer } from '../documents.js';
import type { DocType } from '../documents.js';
import { db } from '../db/database.js';
import { HttpError, wrap } from '../lib/helpers.js';
import { entityDocData, type Entity } from '../lib/docdata.js';

export const templatesRouter = Router();

const BUILTIN = ['RECU_PAIEMENT.docx', 'FACTURE.docx', 'BULLETIN_PAIE.docx'];
const DOC_TYPES: DocType[] = ['receipt', 'invoice', 'payslip'];
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 15 * 1024 * 1024 } });

function safeName(raw: unknown): string {
  const base = path.basename(String(raw ?? ''));
  if (!base || base.includes('..') || !base.toLowerCase().endsWith('.docx')) {
    throw new HttpError(400, 'nom de fichier invalide (fichier .docx attendu)');
  }
  return base;
}

function placeholdersOf(buf: Buffer): string[] {
  try {
    return [...new Set(renderer.extractPlaceholders(buf))];
  } catch {
    return [];
  }
}

templatesRouter.get(
  '/',
  wrap((_req, res) => {
    const rows = readdirSync(TEMPLATES_DIR)
      .filter((f) => f.toLowerCase().endsWith('.docx'))
      .map((name) => {
        const buf = readFileSync(path.join(TEMPLATES_DIR, name));
        const st = statSync(path.join(TEMPLATES_DIR, name));
        return {
          name,
          size: st.size,
          modifiedAt: st.mtime.toISOString(),
          placeholders: placeholdersOf(buf),
          builtin: BUILTIN.includes(name),
        };
      })
      .sort((a, b) => Number(b.builtin) - Number(a.builtin) || a.name.localeCompare(b.name));
    res.json(rows);
  }),
);

templatesRouter.post(
  '/',
  upload.single('file'),
  wrap((req, res) => {
    const file = req.file;
    if (!file) throw new HttpError(400, "fichier manquant (champ 'file')");
    const original = file.originalname ?? '';
    if (!original.toLowerCase().endsWith('.docx')) {
      throw new HttpError(400, 'seuls les fichiers .docx sont acceptés');
    }
    try {
      const zip = new PizZip(file.buffer);
      if (!zip.file('word/document.xml')) throw new Error('pas un document Word');
    } catch {
      throw new HttpError(400, 'document DOCX invalide');
    }
    const name = safeName((req.body as Record<string, unknown>)?.name || original);
    writeFileSync(path.join(TEMPLATES_DIR, name), file.buffer);
    res.status(201).json({
      name,
      size: file.buffer.length,
      modifiedAt: new Date().toISOString(),
      placeholders: placeholdersOf(file.buffer),
      builtin: BUILTIN.includes(name),
    });
  }),
);

/* ---------- template assignment (which file drives each document type) ---------- */

templatesRouter.get(
  '/settings',
  wrap((_req, res) => {
    const rows = db.prepare("SELECT key, value FROM app_settings WHERE key LIKE 'template.%'").all() as Array<{
      key: string;
      value: string;
    }>;
    const map: Record<string, string | null> = { receipt: null, invoice: null, payslip: null };
    for (const r of rows) {
      const t = r.key.replace('template.', '') as DocType;
      if (DOC_TYPES.includes(t)) map[t] = existsSync(path.join(TEMPLATES_DIR, r.value)) ? r.value : null;
    }
    res.json(map);
  }),
);

templatesRouter.put(
  '/settings',
  wrap((req, res) => {
    const body = req.body as Record<string, unknown>;
    const docType = String(body.docType ?? '');
    if (!DOC_TYPES.includes(docType as DocType)) {
      throw new HttpError(400, 'type de document invalide (receipt, invoice ou payslip)');
    }
    const name = body.name ? safeName(body.name) : null;
    if (name && !existsSync(path.join(TEMPLATES_DIR, name))) throw new HttpError(404, 'modèle introuvable');
    if (name) {
      db.prepare(
        'INSERT INTO app_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
      ).run(`template.${docType}`, name);
    } else {
      db.prepare('DELETE FROM app_settings WHERE key = ?').run(`template.${docType}`);
    }
    res.json({ ok: true });
  }),
);

/* ---------- on-demand generation with any template ---------- */

templatesRouter.post(
  '/:name/generate',
  wrap((req, res) => {
    const name = safeName(req.params.name);
    const p = path.join(TEMPLATES_DIR, name);
    if (!existsSync(p)) throw new HttpError(404, 'modèle introuvable');
    const body = req.body as Record<string, unknown>;
    const entity = String(body.entity ?? '') as Entity;
    if (!['payment', 'invoice', 'payroll', 'student'].includes(entity)) {
      throw new HttpError(400, "type d'élément invalide");
    }
    const id = String(body.id ?? '');
    if (!id) throw new HttpError(400, 'identifiant manquant');
    const data = entityDocData(entity, id);
    const result = renderer.renderBuffer(readFileSync(p), data);
    const unfilled = [...new Set(renderer.inspect(result.buffer).map((t) => t.name))];
    res
      .set({
        'Content-Type': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        'Content-Disposition': `attachment; filename="${name}"`,
        'X-Champs-Vides': encodeURIComponent(unfilled.join(', ')),
      })
      .send(result.buffer);
  }),
);

/* ---------- download / delete / restore ---------- */

templatesRouter.get(
  '/:name',
  wrap((req, res) => {
    const name = safeName(req.params.name);
    const p = path.join(TEMPLATES_DIR, name);
    if (!existsSync(p)) throw new HttpError(404, 'modèle introuvable');
    res.download(p, name);
  }),
);

templatesRouter.delete(
  '/:name',
  wrap((req, res) => {
    const name = safeName(req.params.name);
    const p = path.join(TEMPLATES_DIR, name);
    if (!existsSync(p)) throw new HttpError(404, 'modèle introuvable');
    unlinkSync(p);
    db.prepare('DELETE FROM app_settings WHERE value = ?').run(name);
    if (BUILTIN.includes(name)) ensureTemplates();
    res.json({ ok: true });
  }),
);

templatesRouter.post(
  '/restore',
  wrap((_req, res) => {
    ensureTemplates();
    res.json({ ok: true });
  }),
);

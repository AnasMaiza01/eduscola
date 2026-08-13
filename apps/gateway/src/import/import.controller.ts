import { BadRequestException, Controller, Get, Header, Body, Param, Post, UseGuards } from '@nestjs/common';
import { EventBus, RequestContextService } from '@eduscola/bus';
import * as XLSX from 'xlsx';
import { AuthGuard } from '../auth/auth.guard';
import { RolesGuard } from '../auth/roles.guard';
import { Roles } from '../auth/roles.decorator';

/**
 * Bulk data import (iteam/Audexy parity, simplified) — Admin-only, entirely in
 * the gateway: the client uploads a CSV/XLSX file as base64 JSON,
 * /import/analyze parses it (headers, sample rows) and SUGGESTS the target
 * entity + column mapping via header heuristics, then /import/execute maps
 * every row and fans the creates (or, in upsert mode, update-if-found) out
 * over the bus to the owning plugin, reporting per-row failures. No staging
 * tables — the file itself is the staging area, re-analyzed on every request.
 * /import/template/:entityType hands back a blank CSV whose headers already
 * match the synonym list, so a re-upload of the filled-in file auto-maps.
 */

// The gateway's JSON body limit is 5MB; base64 inflates ~4/3, so cap the raw file at 3MB.
const MAX_FILE_BYTES = 3 * 1024 * 1024;

/** Importable entities: target plugin + create op + field synonyms for header matching. */
const ENTITIES: Record<
  string,
  { plugin: string; operation: string; fields: Record<string, { synonyms: string[]; required?: boolean; kind?: 'number' }> }
> = {
  students: {
    plugin: 'students',
    operation: 'create',
    fields: {
      name: { synonyms: ['name', 'nom', 'fullname', 'full name', 'student', 'etudiant', 'étudiant'], required: true },
      email: { synonyms: ['email', 'e-mail', 'mail', 'courriel'], required: true },
      programId: { synonyms: ['programid', 'program id', 'program', 'filiere', 'filière'] },
    },
  },
  teachers: {
    plugin: 'teachers',
    operation: 'create',
    fields: {
      name: { synonyms: ['name', 'nom', 'fullname', 'full name', 'teacher', 'enseignant'], required: true },
      email: { synonyms: ['email', 'e-mail', 'mail', 'courriel'], required: true },
    },
  },
  courses: {
    plugin: 'courses',
    operation: 'create',
    fields: {
      name: { synonyms: ['name', 'nom', 'course', 'matiere', 'matière', 'intitule', 'intitulé'], required: true },
      code: { synonyms: ['code', 'course code', 'ref'], required: true },
      credits: { synonyms: ['credits', 'crédits', 'credit', 'ects'], required: true, kind: 'number' },
    },
  },
  programs: {
    plugin: 'programs',
    operation: 'create',
    fields: {
      name: { synonyms: ['name', 'nom', 'program', 'filiere', 'filière'], required: true },
      code: { synonyms: ['code', 'ref'], required: true },
      durationYears: { synonyms: ['duration', 'durationyears', 'years', 'duree', 'durée'], kind: 'number' },
    },
  },
  parents: {
    plugin: 'parents',
    operation: 'create',
    fields: {
      name: { synonyms: ['name', 'nom', 'parent'], required: true },
      email: { synonyms: ['email', 'e-mail', 'mail', 'courriel'], required: true },
      phone: { synonyms: ['phone', 'telephone', 'téléphone', 'tel', 'tél', 'gsm'] },
    },
  },
  grades: {
    plugin: 'grades',
    operation: 'create',
    fields: {
      studentId: { synonyms: ['studentid', 'student id', 'student', 'etudiant', 'étudiant'], required: true },
      classId: { synonyms: ['classid', 'class id', 'class', 'classe'], required: true },
      value: { synonyms: ['value', 'note', 'grade', 'score'], required: true, kind: 'number' },
      category: { synonyms: ['category', 'categorie', 'catégorie'] },
      coefficient: { synonyms: ['coefficient', 'coef'], kind: 'number' },
      date: { synonyms: ['date'] },
    },
  },
};

const norm = (s: string) => s.toLowerCase().replace(/[_\-\s]+/g, ' ').trim();

@Controller('import')
@UseGuards(AuthGuard, RolesGuard)
@Roles('Admin', 'Manager')
export class ImportController {
  constructor(
    private readonly bus: EventBus,
    private readonly context: RequestContextService,
  ) {}

  private parseSheet(contentBase64: string, filename: string): { headers: string[]; rows: Record<string, unknown>[] } {
    let buffer: Buffer;
    try {
      buffer = Buffer.from(contentBase64, 'base64');
    } catch {
      throw new BadRequestException('contentBase64 is not valid base64');
    }
    if (!buffer.length) throw new BadRequestException('the file is empty');
    if (buffer.length > MAX_FILE_BYTES) throw new BadRequestException('file too large (max 3MB)');
    let workbook: XLSX.WorkBook;
    try {
      workbook = XLSX.read(buffer, { type: 'buffer' });
    } catch {
      throw new BadRequestException(`could not parse ${filename} — expected CSV or XLSX`);
    }
    const sheetName = workbook.SheetNames[0];
    if (!sheetName) throw new BadRequestException('the file has no sheets');
    const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(workbook.Sheets[sheetName], { defval: null });
    if (!rows.length) throw new BadRequestException('the sheet has no data rows');
    const headers = Object.keys(rows[0]);
    return { headers, rows };
  }

  /** Suggest a column mapping (field → header) for one entity; returns null on poor fit. */
  private suggestMapping(entity: string, headers: string[]): { mapping: Record<string, string>; score: number } {
    const spec = ENTITIES[entity];
    const mapping: Record<string, string> = {};
    let score = 0;
    for (const [field, def] of Object.entries(spec.fields)) {
      const hit = headers.find((h) => def.synonyms.map(norm).includes(norm(h)));
      if (hit) {
        mapping[field] = hit;
        score += def.required ? 2 : 1;
      } else if (def.required) {
        score -= 2;
      }
    }
    return { mapping, score };
  }

  @Post('analyze')
  analyze(@Body() body: { filename?: string; contentBase64?: string; entityType?: string }) {
    if (!body?.contentBase64) throw new BadRequestException('contentBase64 is required');
    const filename = body.filename ?? 'upload';
    const { headers, rows } = this.parseSheet(body.contentBase64, filename);

    let best: { entityType: string; mapping: Record<string, string>; score: number } | null = null;
    const candidates = body.entityType ? [body.entityType] : Object.keys(ENTITIES);
    for (const entity of candidates) {
      if (!ENTITIES[entity]) throw new BadRequestException(`unknown entityType: ${entity}`);
      const { mapping, score } = this.suggestMapping(entity, headers);
      if (!best || score > best.score) best = { entityType: entity, mapping, score };
    }

    return {
      filename,
      headers,
      rowCount: rows.length,
      sample: rows.slice(0, 5),
      suggestion: best && best.score > 0 ? { entityType: best.entityType, mapping: best.mapping } : null,
      entities: Object.fromEntries(
        Object.entries(ENTITIES).map(([k, v]) => [
          k,
          Object.entries(v.fields).map(([f, d]) => ({ field: f, required: !!d.required })),
        ]),
      ),
    };
  }

  /** A blank CSV whose headers are the canonical field names — fill it in and re-upload. */
  @Get('template/:entityType')
  @Header('Content-Type', 'text/csv; charset=utf-8')
  template(@Param('entityType') entityType: string): string {
    const spec = ENTITIES[entityType];
    if (!spec) throw new BadRequestException(`unknown entityType: ${entityType}`);
    return Object.keys(spec.fields).join(',') + '\n';
  }

  @Post('execute')
  async execute(
    @Body()
    body: {
      filename?: string;
      contentBase64?: string;
      entityType?: string;
      mapping?: Record<string, string>;
      /** 'upsert' updates a matching existing row instead of always creating. */
      mode?: 'create' | 'upsert';
      /** Which column identifies an existing row: the entity's own id, or its email. */
      upsertKey?: 'id' | 'email';
    },
  ) {
    const entityType = body?.entityType ?? '';
    const spec = ENTITIES[entityType];
    if (!spec) throw new BadRequestException(`unknown entityType: ${entityType || '(missing)'}`);
    if (!body?.contentBase64) throw new BadRequestException('contentBase64 is required');
    const mapping = body.mapping ?? {};
    for (const [field, def] of Object.entries(spec.fields)) {
      if (def.required && !mapping[field]) throw new BadRequestException(`mapping for required field "${field}" is missing`);
    }
    const upsert = body.mode === 'upsert';
    const upsertKey = body.upsertKey ?? 'id';
    if (upsert) {
      if (!mapping[upsertKey]) throw new BadRequestException(`upsert by "${upsertKey}" needs that column mapped too`);
      if (upsertKey === 'email' && !spec.fields.email) throw new BadRequestException(`${entityType} has no email field to upsert by`);
    }

    const { rows } = this.parseSheet(body.contentBase64, body.filename ?? 'upload');
    const ctx = this.context.get();
    const requestBase = { targetPlugin: spec.plugin, version: 1, tenantId: ctx.tenantId, source: 'gateway', correlationId: ctx.correlationId };

    // Upsert: one list() up front, matched in memory — cheaper than a lookup
    // call per row and keeps ordinary create-only imports (the common case)
    // from paying for it at all.
    const existingByKey = new Map<string, string>();
    if (upsert) {
      const listRes = await this.bus.request({ ...requestBase, operation: 'list', payload: {} });
      if (!listRes.ok) throw new BadRequestException(listRes.error?.message ?? 'could not read existing records');
      const existing = (listRes.payload?.[spec.plugin] as Record<string, unknown>[] | undefined) ?? [];
      for (const row of existing) {
        const keyVal = row[upsertKey];
        if (keyVal !== null && keyVal !== undefined && String(keyVal).trim()) {
          existingByKey.set(String(keyVal).trim().toLowerCase(), String(row.id));
        }
      }
    }

    let created = 0;
    let updated = 0;
    const failed: Array<{ row: number; error: string }> = [];
    for (let i = 0; i < rows.length; i++) {
      const payload: Record<string, unknown> = {};
      for (const [field, header] of Object.entries(mapping)) {
        if (!header) continue;
        let value: unknown = rows[i][header];
        if (value === null || value === undefined || value === '') continue;
        if (spec.fields[field]?.kind === 'number') {
          value = Number(value);
          if (Number.isNaN(value)) {
            failed.push({ row: i + 1, error: `"${field}" is not a number` });
            continue;
          }
        } else {
          value = String(value).trim();
        }
        payload[field] = value;
      }
      const missing = Object.entries(spec.fields).find(([f, d]) => d.required && payload[f] === undefined);
      if (missing) {
        failed.push({ row: i + 1, error: `missing required "${missing[0]}"` });
        continue;
      }

      const matchId = upsert ? existingByKey.get(String(payload[upsertKey] ?? '').trim().toLowerCase()) : undefined;
      const res = matchId
        ? await this.bus.request({ ...requestBase, operation: 'update', payload: { ...payload, id: matchId } })
        : await this.bus.request({ ...requestBase, operation: spec.operation, payload });
      if (res.ok) matchId ? updated++ : created++;
      else failed.push({ row: i + 1, error: res.error?.message ?? (matchId ? 'update failed' : 'create failed') });
    }

    return { entityType, total: rows.length, created, updated, failed };
  }
}

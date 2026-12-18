import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { EventBus } from '@eduscola/bus';
import { randomUUID } from 'crypto';
import { CoreClient } from '../core-client.service';
import {
  AssistEntity, FIELDS_BY_ENTITY, TABLE_SYSTEM, TABLE_TOOL, TEXT_SYSTEM, TEXT_TOOL,
  cleanFields, fold, foldId, readTableDescription, tablePrompt, textPrompt,
} from './assisted-import.ai';
import { ParsedTable, parseAssistedFile } from './assisted-import.parse';

/**
 * Assisted import (feedback #626): an Admin uploads a file in whatever shape the
 * school's old records are in, a language model reads it, and the Admin reviews
 * the proposed students and teachers before anything is written.
 *
 *   start   parse the file, queue the AI calls, return a job id
 *   get     progress, then the proposed records with what blocks each one
 *   apply   create the records the Admin kept, through the owning plugins
 *
 * JOBS LIVE IN MEMORY, on purpose: the proposals are personal data read out of
 * a document, and nothing of them is stored until the Admin confirms. A restart
 * loses a running analysis (the page says so and the file is uploaded again);
 * jobs expire after two hours.
 *
 * PACING: the API key's per-minute limit is shared by every school and every
 * AI feature. One queue for the whole process spaces the calls
 * (AI_IMPORT_REQUESTS_PER_MINUTE, default 30 — under the 50/min of the lowest
 * Claude API tier, leaving room for the assistants), and a "rate limited"
 * answer is a wait with backoff, never a failure — the job reports
 * `waiting: 'capacity'`. A key on a higher tier only changes the value.
 *
 * The model proposes; the plugins decide. Every create goes through the same
 * plugin operation the forms use, so plan limits, duplicate e-mails and every
 * other rule apply unchanged. Classes are only MATCHED to existing ones, never
 * created: on a cohort-mode school a created class would hide every cohort.
 */

const JOB_TTL_MS = 2 * 60 * 60 * 1000;
const MAX_RECORDS = 5000;
const MAX_RATE_LIMIT_WAITS = 6;
const MAX_BACKOFF_MS = 5 * 60 * 1000;
/** A text chunk this short is not split further when the model's answer is cut off. */
const MIN_SPLIT_CHARS = 600;

function envInt(name: string, fallback: number, min: number, max: number): number {
  const raw = (process.env[name] ?? '').trim();
  const n = Number(raw);
  return raw && Number.isFinite(n) ? Math.min(max, Math.max(min, Math.floor(n))) : fallback;
}
const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export type AssistIssue = 'missing_name' | 'missing_email' | 'exists' | 'duplicate_in_file' | 'class_not_found' | 'class_ambiguous';
const BLOCKING: ReadonlySet<AssistIssue> = new Set<AssistIssue>(['missing_name', 'missing_email', 'exists', 'duplicate_in_file']);

export interface AssistRecord {
  key: string;
  entity: AssistEntity;
  fields: Record<string, string>;
  /** Where the record was read: a sheet row, or a part of the document. */
  source: { sheet?: string; row?: number; part?: number };
  issues: AssistIssue[];
  /** The existing class the student's className matched, when exactly one did. */
  classId: string | null;
  matchedClass: string | null;
  applied: boolean;
}

export type AssistWarning =
  | { code: 'sheet_not_recognised' | 'sheet_unreadable' | 'sheet_skipped'; sheet: string }
  | { code: 'part_unreadable'; part: number }
  | { code: 'too_many_records' };

type JobStatus = 'queued' | 'running' | 'waiting' | 'done' | 'failed';
type JobError = 'cap_exceeded' | 'not_configured' | 'ai_busy' | 'ai_failed';

interface Job {
  id: string;
  tenantId: string;
  userId: string | null;
  filename: string;
  status: JobStatus;
  waiting: 'pace' | 'capacity' | null;
  totalCalls: number;
  doneCalls: number;
  pending: number;
  failedCalls: number;
  error: JobError | null;
  warnings: AssistWarning[];
  records: AssistRecord[];
  createdAt: number;
  applying: boolean;
}

interface Task {
  jobId: string;
  table?: ParsedTable;
  chunk?: string;
  part: number;
  parts: number;
  attempts: number;
  rateWaits: number;
  notBefore: number;
}

interface Directory {
  studentEmails: Set<string>;
  studentIds: Set<string>; // folded CIN / passport numbers
  teacherEmails: Set<string>;
  classes: Map<string, Array<{ id: string; name: string }>>;
}

export interface AssistApplyResult {
  created: { students: number; teachers: number; parents: number };
  classAssigned: number;
  failed: Array<{ key: string; name: string; issue: AssistIssue | null; error: string | null }>;
}

@Injectable()
export class AssistedImportService {
  private readonly jobs = new Map<string, Job>();
  private readonly queue: Task[] = [];
  private pumping = false;
  private nextCallAt = 0;

  constructor(
    private readonly bus: EventBus,
    private readonly core: CoreClient,
  ) {}

  // --- public API ---------------------------------------------------------------

  async start(tenantId: string, userId: string | null, filename: string, contentBase64: string) {
    this.sweep();
    for (const j of this.jobs.values()) {
      if (j.tenantId === tenantId && (j.status === 'queued' || j.status === 'running' || j.status === 'waiting')) {
        throw new ConflictException('another file is already being analysed for this school');
      }
    }
    if (!(await this.core.aiStatus()).configured) throw new BadRequestException('the AI service is not configured on this server');

    const parsed = await parseAssistedFile(contentBase64, filename);
    const maxCalls = envInt('AI_IMPORT_MAX_CALLS', 40, 1, 500);
    const units = parsed.kind === 'tables' ? parsed.tables.length : parsed.chunks.length;
    if (units > maxCalls) throw new BadRequestException('this document is too long to be analysed in one go — split it into smaller files');

    // One job per school: a new upload replaces the previous, finished one.
    for (const [id, j] of this.jobs) if (j.tenantId === tenantId) this.jobs.delete(id);

    const job: Job = {
      id: randomUUID(), tenantId, userId, filename: filename.slice(0, 200),
      status: 'queued', waiting: null, totalCalls: units, doneCalls: 0, pending: units, failedCalls: 0,
      error: null, warnings: parsed.skippedSheets.map((sheet) => ({ code: 'sheet_skipped' as const, sheet })),
      records: [], createdAt: Date.now(), applying: false,
    };
    this.jobs.set(job.id, job);
    const base = { jobId: job.id, parts: units, attempts: 0, rateWaits: 0, notBefore: 0 };
    if (parsed.kind === 'tables') parsed.tables.forEach((table, i) => this.queue.push({ ...base, table, part: i + 1 }));
    else parsed.chunks.forEach((chunk, i) => this.queue.push({ ...base, chunk, part: i + 1 }));
    void this.pump();
    return this.view(job);
  }

  get(tenantId: string, jobId: string) {
    this.sweep();
    return this.view(this.find(tenantId, jobId));
  }

  cancel(tenantId: string, jobId: string): { ok: true } {
    this.find(tenantId, jobId);
    this.jobs.delete(jobId); // queued tasks of a missing job are dropped by the pump
    return { ok: true };
  }

  async apply(tenantId: string, jobId: string, selections: Array<{ key?: unknown; fields?: unknown }>): Promise<AssistApplyResult> {
    const job = this.find(tenantId, jobId);
    if (job.status !== 'done') throw new BadRequestException('the analysis is not finished');
    if (job.applying) throw new ConflictException('this import is already running');
    if (!Array.isArray(selections) || !selections.length) throw new BadRequestException('select at least one record');
    job.applying = true;
    try {
      return await this.applySelections(job, selections);
    } finally {
      job.applying = false;
    }
  }

  // --- the queue ----------------------------------------------------------------

  private async pump(): Promise<void> {
    if (this.pumping) return;
    this.pumping = true;
    try {
      for (;;) {
        const task = this.queue.shift();
        if (!task) break;
        let job = this.jobs.get(task.jobId);
        if (!job || job.status === 'failed') continue;
        const wait = Math.max(this.nextCallAt, task.notBefore) - Date.now();
        if (wait > 0) {
          // A busy provider is always reported; ordinary spacing only when it is long enough to notice.
          if (task.rateWaits > 0 || wait > 1500) {
            job.status = 'waiting';
            job.waiting = task.rateWaits > 0 ? 'capacity' : 'pace';
          }
          await sleep(wait);
          job = this.jobs.get(task.jobId);
          if (!job || job.status === 'failed') continue; // cancelled while waiting
        }
        job.status = 'running';
        job.waiting = null;
        this.nextCallAt = Date.now() + Math.ceil(60_000 / envInt('AI_IMPORT_REQUESTS_PER_MINUTE', 30, 1, 6000));
        try {
          await this.runTask(job, task);
          if (job.pending === 0 && this.jobs.has(job.id) && (job.status as JobStatus) !== 'failed') await this.finish(job);
        } catch {
          this.fail(job, 'ai_failed');
        }
      }
    } finally {
      this.pumping = false;
    }
  }

  private fail(job: Job, error: JobError): void {
    job.status = 'failed';
    job.waiting = null;
    job.error = error;
    job.records = [];
  }

  private async runTask(job: Job, task: Task): Promise<void> {
    const req = task.table
      ? { system: TABLE_SYSTEM, prompt: tablePrompt(task.table.name, task.table.rows), tool: TABLE_TOOL, maxTokens: 2000 }
      : { system: TEXT_SYSTEM, prompt: textPrompt(task.chunk!, task.part, task.parts), tool: TEXT_TOOL, maxTokens: 8000 };
    const res = await this.core
      .aiExtractForTenant(job.tenantId, { ...req, userId: job.userId })
      .catch(() => ({ status: 'provider_error' as const, input: null }));

    if (res.status === 'ok' && res.input) {
      if (task.table) this.consumeTable(job, task.table, res.input);
      else this.consumeText(job, task.part, res.input);
      return this.settle(job);
    }
    if (res.status === 'cap_exceeded') return this.fail(job, 'cap_exceeded');
    if (res.status === 'not_configured' || res.status === 'auth') return this.fail(job, 'not_configured');
    if (res.status === 'rate_limited') {
      // Not a failure: the provider is busy. Wait longer each time, then try the same call again.
      if (++task.rateWaits > MAX_RATE_LIMIT_WAITS) return this.fail(job, 'ai_busy');
      task.notBefore = Date.now() + Math.min(MAX_BACKOFF_MS, envInt('AI_IMPORT_BACKOFF_MS', 30_000, 1, MAX_BACKOFF_MS) * 2 ** (task.rateWaits - 1));
      this.queue.unshift(task);
      return;
    }
    // The answer was cut off or malformed: the passage held more than one answer can carry. Halve it.
    if (task.chunk && (res.status === 'truncated' || res.status === 'invalid_output') && task.chunk.length > MIN_SPLIT_CHARS) {
      const cut = task.chunk.lastIndexOf('\n', Math.floor(task.chunk.length / 2));
      const at = cut > 0 ? cut : Math.floor(task.chunk.length / 2);
      const halves = [task.chunk.slice(0, at), task.chunk.slice(at)].filter((h) => h.trim());
      job.totalCalls += halves.length - 1;
      job.pending += halves.length - 1;
      this.queue.unshift(...halves.map((chunk) => ({ ...task, chunk, attempts: 0, rateWaits: 0, notBefore: 0 })));
      return;
    }
    if (++task.attempts < 2) {
      this.queue.unshift(task);
      return;
    }
    job.failedCalls++;
    job.warnings.push(task.table ? { code: 'sheet_unreadable', sheet: task.table.name } : { code: 'part_unreadable', part: task.part });
    this.settle(job);
  }

  private settle(job: Job): void {
    job.doneCalls++;
    job.pending--;
  }

  private push(job: Job, entity: AssistEntity, raw: Record<string, unknown>, source: AssistRecord['source']): void {
    const fields = cleanFields(entity, raw);
    // A line with no name and no identifier is a title, a total or a blank form row.
    if (!fields.name && !fields.email && !fields.cin && !fields.passport) return;
    if (job.records.length >= MAX_RECORDS) {
      if (!job.warnings.some((w) => w.code === 'too_many_records')) job.warnings.push({ code: 'too_many_records' });
      return;
    }
    job.records.push({ key: randomUUID(), entity, fields, source, issues: [], classId: null, matchedClass: null, applied: false });
  }

  private consumeTable(job: Job, table: ParsedTable, input: Record<string, unknown>): void {
    const width = Math.max(...table.rows.map((r) => r.length));
    const desc = readTableDescription(input, width);
    const fields = new Set(desc.columns.values());
    if (desc.entity === 'unknown' || !(fields.has('name') || fields.has('firstName') || fields.has('lastName'))) {
      job.warnings.push({ code: 'sheet_not_recognised', sheet: table.name });
      return;
    }
    for (let i = desc.headerRow + 1; i < table.rows.length; i++) {
      const raw: Record<string, unknown> = {};
      for (const [index, field] of desc.columns) raw[field] = table.rows[i][index] ?? '';
      this.push(job, desc.entity, raw, { sheet: table.name, row: table.rowNumbers[i] });
    }
  }

  private consumeText(job: Job, part: number, input: Record<string, unknown>): void {
    for (const entity of ['students', 'teachers'] as const) {
      for (const raw of Array.isArray(input[entity]) ? (input[entity] as Array<Record<string, unknown>>) : []) {
        if (raw && typeof raw === 'object') this.push(job, entity, raw, { part });
      }
    }
  }

  private async finish(job: Job): Promise<void> {
    if (job.failedCalls > 0 && job.failedCalls === job.totalCalls) return this.fail(job, 'ai_failed');
    this.evaluate(job.records, await this.directory(job.tenantId));
    job.status = 'done';
    job.waiting = null;
  }

  // --- review -------------------------------------------------------------------

  private async list(tenantId: string, plugin: string, operation: string, key: string): Promise<Array<Record<string, unknown>>> {
    const res = await this.bus
      .request({ targetPlugin: plugin, operation, version: 1, tenantId, source: 'gateway', correlationId: randomUUID(), payload: {} })
      .catch(() => null);
    return res?.ok ? ((res.payload?.[key] as Array<Record<string, unknown>> | undefined) ?? []) : [];
  }

  /** What the school already holds, read once per review / apply. A plugin the school lacks reads as empty. */
  private async directory(tenantId: string): Promise<Directory> {
    const [students, teachers, classes] = await Promise.all([
      this.list(tenantId, 'students', 'listFull', 'students'),
      this.list(tenantId, 'teachers', 'list', 'teachers'),
      this.list(tenantId, 'classes', 'list', 'classes'),
    ]);
    const dir: Directory = { studentEmails: new Set(), studentIds: new Set(), teacherEmails: new Set(), classes: new Map() };
    const text = (v: unknown) => (v === null || v === undefined ? '' : String(v).trim());
    for (const s of students) {
      if (text(s.email)) dir.studentEmails.add(text(s.email).toLowerCase());
      for (const id of [text(s.cin), text(s.passport)]) if (id) dir.studentIds.add(foldId(id));
    }
    for (const t of teachers) if (text(t.email)) dir.teacherEmails.add(text(t.email).toLowerCase());
    for (const c of classes) {
      const id = text(c.id);
      const name = text(c.name);
      if (!id || !name) continue;
      const k = fold(name);
      dir.classes.set(k, [...(dir.classes.get(k) ?? []), { id, name }]);
    }
    return dir;
  }

  /**
   * Stamp each record with what blocks it. Mutates `dir` as it goes, so the
   * second of two identical rows in the same file is the duplicate, not both.
   */
  private evaluate(records: AssistRecord[], dir: Directory): void {
    for (const r of records) {
      if (r.applied) continue;
      const f = r.fields;
      const issues: AssistIssue[] = [];
      r.classId = null;
      r.matchedClass = null;
      if (!f.name) issues.push('missing_name');
      if (!f.email) issues.push('missing_email');
      const emails = r.entity === 'students' ? dir.studentEmails : dir.teacherEmails;
      const ids = r.entity === 'students' ? [f.cin, f.passport].filter(Boolean).map(foldId) : [];
      const seenKey = (v: string) => `\u0000seen:${v}`;
      const known = (set: Set<string>, v: string) => set.has(v) && !set.has(seenKey(v));
      const repeated = (set: Set<string>, v: string) => set.has(seenKey(v));
      const idSet = dir.studentIds;
      if ((f.email && known(emails, f.email)) || ids.some((id) => known(idSet, id))) issues.push('exists');
      else if ((f.email && repeated(emails, f.email)) || ids.some((id) => repeated(idSet, id))) issues.push('duplicate_in_file');
      if (!issues.includes('exists') && !issues.includes('duplicate_in_file')) {
        if (f.email) { emails.add(f.email); emails.add(seenKey(f.email)); }
        for (const id of ids) { idSet.add(id); idSet.add(seenKey(id)); }
      }
      if (r.entity === 'students' && f.className) {
        const hits = dir.classes.get(fold(f.className)) ?? [];
        if (hits.length === 1) { r.classId = hits[0].id; r.matchedClass = hits[0].name; }
        else issues.push(hits.length ? 'class_ambiguous' : 'class_not_found');
      }
      r.issues = issues;
    }
  }

  // --- apply --------------------------------------------------------------------

  private async call(tenantId: string, plugin: string, operation: string, payload: Record<string, unknown>) {
    return this.bus.request({ targetPlugin: plugin, operation, version: 1, tenantId, source: 'gateway', correlationId: randomUUID(), payload });
  }

  private async applySelections(job: Job, selections: Array<{ key?: unknown; fields?: unknown }>): Promise<AssistApplyResult> {
    const byKey = new Map(job.records.map((r) => [r.key, r]));
    const chosen: AssistRecord[] = [];
    for (const sel of selections) {
      const record = byKey.get(String(sel?.key ?? ''));
      if (!record || record.applied || chosen.includes(record)) continue;
      // The Admin may have corrected values in the review; they are cleaned exactly like the model's.
      if (sel.fields && typeof sel.fields === 'object') record.fields = cleanFields(record.entity, sel.fields as Record<string, unknown>);
      chosen.push(record);
    }
    if (!chosen.length) throw new BadRequestException('select at least one record');

    // Judged again against what the school holds NOW, not what it held at analysis time.
    this.evaluate(chosen, await this.directory(job.tenantId));

    const limits = await this.core.checkLimits(job.tenantId);
    // null = unlimited. A numeric stand-in would eventually block an enterprise school.
    const left: { students: number | null; teachers: number | null } = {
      students: limits.maxStudents === null ? null : Math.max(0, limits.maxStudents - limits.studentCount),
      teachers: limits.maxTeachers === null ? null : Math.max(0, limits.maxTeachers - limits.teacherCount),
    };
    const result: AssistApplyResult = { created: { students: 0, teachers: 0, parents: 0 }, classAssigned: 0, failed: [] };

    for (const r of chosen) {
      const name = r.fields.name ?? '';
      const blocking = r.issues.find((i) => BLOCKING.has(i));
      if (blocking) {
        result.failed.push({ key: r.key, name, issue: blocking, error: null });
        continue;
      }
      const room = r.entity === 'students' || r.entity === 'teachers' ? left[r.entity] : null;
      if (room !== null && room <= 0) {
        result.failed.push({ key: r.key, name, issue: null, error: `Upgrade your subscription to add more ${r.entity}` });
        continue;
      }
      const payload: Record<string, unknown> = {};
      for (const field of FIELDS_BY_ENTITY[r.entity]) if (field !== 'className' && r.fields[field]) payload[field] = r.fields[field];
      if (r.entity === 'teachers') { delete payload.firstName; delete payload.lastName; }
      const res = await this.call(job.tenantId, r.entity, 'create', payload).catch(() => null);
      if (!res?.ok) {
        result.failed.push({ key: r.key, name, issue: null, error: res?.error?.message ?? 'create failed' });
        continue;
      }
      r.applied = true;
      if (r.entity === 'students' || r.entity === 'teachers') {
        const remaining = left[r.entity];
        if (remaining !== null) left[r.entity] = remaining - 1;
      }
      result.created[r.entity]++;
      if (r.entity !== 'students') continue;

      const studentId = String((res.payload?.student as { id?: unknown } | undefined)?.id ?? '');
      if (!studentId) continue;
      if (r.classId) {
        // The one write path for class membership (cohort or class, the plugin knows which).
        const set = await this.call(job.tenantId, 'classes', 'setStudentClass', { studentId, classId: r.classId }).catch(() => null);
        if (set?.ok) result.classAssigned++;
      }
      if (await this.linkParent(job.tenantId, studentId, r.fields)) result.created.parents++;
    }
    return result;
  }

  /**
   * A parent with an e-mail AND a name becomes a parent record linked to the
   * student (an existing parent with that e-mail is linked, not duplicated).
   * Without both, the contact simply stays on the student's own file. Best
   * effort: a school without the parents module keeps the student regardless.
   * Returns true when a NEW parent record was created.
   */
  private async linkParent(tenantId: string, studentId: string, f: Record<string, string>): Promise<boolean> {
    const parentName = f.fatherName || f.motherName;
    if (!f.parentEmail || !parentName) return false;
    const found = await this.call(tenantId, 'parents', 'getByEmail', { email: f.parentEmail }).catch(() => null);
    if (!found?.ok) return false;
    const existing = found.payload?.parent as { id?: unknown } | null | undefined;
    if (existing?.id) {
      await this.call(tenantId, 'parents', 'linkStudent', { parentId: String(existing.id), studentId }).catch(() => null);
      return false;
    }
    const created = await this.call(tenantId, 'parents', 'create', {
      name: parentName, email: f.parentEmail, ...(f.parentPhone ? { phone: f.parentPhone } : {}), studentIds: [studentId],
    }).catch(() => null);
    return created?.ok === true;
  }

  // --- helpers ------------------------------------------------------------------

  private find(tenantId: string, jobId: string): Job {
    const job = this.jobs.get(jobId);
    // Another school's job id answers exactly like an unknown one.
    if (!job || job.tenantId !== tenantId) throw new NotFoundException('analysis not found — it may have expired; upload the file again');
    return job;
  }

  private sweep(): void {
    const cutoff = Date.now() - JOB_TTL_MS;
    for (const [id, j] of this.jobs) if (j.createdAt < cutoff) this.jobs.delete(id);
  }

  private view(job: Job) {
    return {
      id: job.id,
      filename: job.filename,
      status: job.status,
      waiting: job.waiting,
      totalCalls: job.totalCalls,
      doneCalls: job.doneCalls,
      error: job.error,
      warnings: job.warnings,
      records: job.status === 'done'
        ? job.records.filter((r) => !r.applied).map((r) => ({ key: r.key, entity: r.entity, fields: r.fields, source: r.source, issues: r.issues, matchedClass: r.matchedClass }))
        : [],
    };
  }
}

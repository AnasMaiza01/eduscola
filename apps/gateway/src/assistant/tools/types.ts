import { z } from 'zod';
import { ApiClient } from '../api-client';

/** Risk of a tool that changes data. Read tools are `low` by construction. */
export type WriteRisk = 'medium' | 'high' | 'critical';

interface ToolBase<S extends z.ZodRawShape> {
  /** Stable machine name, snake_case. */
  name: string;
  /** Shown in the interface next to the tool indicator and on the approval card. */
  title: { en: string; fr: string };
  /** For the model: what the tool returns or changes, and when to use it. */
  description: string;
  input: S;
  /**
   * The permission key the underlying route requires (tier + role `view`/`write`),
   * or null when the route is open to every signed-in user. Checked before the
   * tool is even listed; the route checks again when it is called.
   */
  feature: string | null;
  /** Roles the underlying route is restricted to, when it has a role allow-list. */
  roles?: readonly string[];
}

/** A page of the app the user is taken to. The permission is the page's own. */
export interface Destination {
  path: string;
  label: { en: string; fr: string };
  feature: string | null;
  roles?: readonly string[];
  /** Other names people use for the page (French, synonyms); shown to the model only. */
  aka?: string;
}

export interface ReadTool<S extends z.ZodRawShape = z.ZodRawShape> extends ToolBase<S> {
  kind: 'read';
  run(api: ApiClient, args: z.objectOutputType<S, z.ZodTypeAny>): Promise<unknown>;
  /** Navigation tools only: where the user is taken. The server checks the permission first. */
  destination?(args: z.objectOutputType<S, z.ZodTypeAny>): Destination;
  /**
   * Screen tools only: the step the user's interface is to carry out. The MCP
   * server only validates and hands it back; the assistant's loop reads the
   * screen it holds or passes the step to the browser. Nothing runs server-side.
   */
  screen?(args: z.objectOutputType<S, z.ZodTypeAny>): ScreenStep;
}

/** A screen tool's request, before the loop gives it a call id. */
export type ScreenStep =
  | { kind: 'read' }
  | { kind: 'click'; ref: string }
  | { kind: 'fill'; fields: Array<{ ref: string; value: string }> };

/** A label in both interface languages. */
export interface Bilingual {
  en: string;
  fr: string;
}
export const L = (en: string, fr: string): Bilingual => ({ en, fr });
/** A label that is a name (a person, a record): the same in every language. */
export const same = (text: string): Bilingual => ({ en: text, fr: text });

export interface PreparedChange {
  label: Bilingual;
  before: string | null;
  after: string | null;
}

/** What the user is shown before deciding, and what must still be true when they do. */
export interface Preparation {
  /** Who or what the action is about (a name), shown under the tool's title. */
  subject: string;
  changes: PreparedChange[];
  /**
   * The current state the action was prepared against. It is hashed and stored;
   * at approval the tool prepares again and a different hash means the data
   * moved in between: the action is refused as stale instead of applied blind.
   */
  version: unknown;
}

export interface WriteTool<S extends z.ZodRawShape = z.ZodRawShape> extends ToolBase<S> {
  kind: 'write';
  /** Fixed in code. `riskOf` may only RAISE it, by rules on the validated arguments. */
  risk: WriteRisk;
  riskOf?(args: z.objectOutputType<S, z.ZodTypeAny>): WriteRisk;
  /** Reads only. Never changes anything. */
  prepare(api: ApiClient, args: z.objectOutputType<S, z.ZodTypeAny>): Promise<Preparation>;
  /** Runs ONLY from the approval endpoint, as the approving user. */
  execute(api: ApiClient, args: z.objectOutputType<S, z.ZodTypeAny>): Promise<unknown>;
}

export type AssistantTool = ReadTool | WriteTool;

export const readTool = <S extends z.ZodRawShape>(tool: Omit<ReadTool<S>, 'kind'>): AssistantTool => ({ ...tool, kind: 'read' }) as unknown as AssistantTool;
export const writeTool = <S extends z.ZodRawShape>(tool: Omit<WriteTool<S>, 'kind'>): AssistantTool => ({ ...tool, kind: 'write' }) as unknown as AssistantTool;

const RISK_ORDER: readonly WriteRisk[] = ['medium', 'high', 'critical'];
/** The tool's class, or a higher one its own rule asks for. Never lower. */
export function riskFor(tool: WriteTool, args: Record<string, unknown>): WriteRisk {
  const asked = tool.riskOf?.(args) ?? tool.risk;
  return RISK_ORDER.indexOf(asked) > RISK_ORDER.indexOf(tool.risk) ? asked : tool.risk;
}

// ── Argument building blocks ────────────────────────────────────────────────

/** A record id: digits or a UUID. Goes into a URL path, so nothing else is accepted. */
export const id = () => z.string().trim().regex(/^(\d{1,18}|[0-9a-fA-F-]{36})$/, 'must be a record id');
export const day = () => z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'must be a date YYYY-MM-DD');
/** One line of text: no control characters. */
export const line = (max: number) => z.string().trim().min(1).max(max).regex(/^[^\u0000-\u001f\u007f]*$/, 'must be one line of plain text');
export const limit = (max = 25) => z.number().int().min(1).max(max).optional();

// ── Result shaping ──────────────────────────────────────────────────────────

type Row = Record<string, unknown>;

/** Keep only the named fields: what is not listed never reaches the model. */
export function pick(row: unknown, fields: readonly string[]): Row {
  const src = (row ?? {}) as Row;
  const out: Row = {};
  for (const f of fields) if (src[f] !== undefined && src[f] !== null && src[f] !== '') out[f] = src[f];
  return out;
}

/** A bounded list: the model is told how many rows exist beyond what it sees. */
export function page(rows: unknown, fields: readonly string[], max = 25): { total: number; shown: number; rows: Row[] } {
  const all = Array.isArray(rows) ? rows : [];
  const shown = all.slice(0, max).map((r) => pick(r, fields));
  return { total: all.length, shown: shown.length, rows: shown };
}

export function show(v: unknown): string | null {
  if (v === null || v === undefined || v === '') return null;
  if (typeof v === 'boolean') return v ? 'yes' : 'no';
  return String(v).slice(0, 200);
}

import { createHash, randomInt } from 'crypto';
import { Injectable } from '@nestjs/common';
import { z } from 'zod';
import { EventBus, LoggerService } from '@eduscola/bus';
import { AssistantAction, AssistantRisk } from '@eduscola/contracts';
import { ApiClient, ApiError } from './api-client';
import { AssistantCaller } from './caller';
import { AssistantAccess } from './access.service';
import { WriteTool, riskFor, toolByName } from './tools';

/** How long a prepared action waits for its user. The riskier, the shorter. */
const TTL_SECONDS: Record<Exclude<AssistantRisk, 'low'>, number> = { medium: 900, high: 600, critical: 300 };
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

/** Raised to the HTTP layer with the status it should answer. */
export class ActionError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly action?: AssistantAction,
  ) {
    super(message);
    this.name = 'ActionError';
  }
}

/** Same value → same string, whatever the key order. */
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value && typeof value === 'object') {
    return `{${Object.keys(value as object).sort().map((k) => `${JSON.stringify(k)}:${canonical((value as Record<string, unknown>)[k])}`).join(',')}}`;
  }
  return JSON.stringify(value ?? null);
}
export function fingerprint(value: unknown): string {
  return createHash('sha256').update(canonical(value)).digest('hex');
}

function confirmationCode(): string {
  return Array.from({ length: 6 }, () => CODE_ALPHABET[randomInt(CODE_ALPHABET.length)]).join('');
}

interface SealedAction {
  action: AssistantAction;
  args: Record<string, unknown>;
  argsHash: string;
  dataVersion: string;
  confirmationCode: string | null;
}

/**
 * The two-phase rule, in one place.
 *
 *   prepare  (reachable by the model, through an MCP write tool)
 *            validates, reads the current values, classifies the risk and stores
 *            a pending action. It changes nothing.
 *   approve  (reachable ONLY from the user's own request to the approval route)
 *            re-checks permission, confirmation, integrity and freshness, claims
 *            the action atomically, then runs it as that user.
 *
 * There is no third path: no tool executes a change, and `execute` is called
 * from `approve` alone.
 */
@Injectable()
export class AssistantActions {
  private readonly log;

  constructor(
    private readonly bus: EventBus,
    private readonly access: AssistantAccess,
    logger: LoggerService,
  ) {
    this.log = logger.forComponent('assistant-actions');
  }

  async prepare(caller: AssistantCaller, tool: WriteTool, args: Record<string, unknown>, conversationId: string | null): Promise<AssistantAction> {
    const preparation = await tool.prepare(new ApiClient(caller), args);
    const risk = riskFor(tool, args);
    const { action } = await this.store<{ action: AssistantAction }>(caller, 'actions.create', {
      conversationId,
      tool: tool.name,
      risk,
      title: tool.title.en,
      titleFr: tool.title.fr,
      summary: preparation.subject,
      args,
      argsHash: fingerprint(args),
      changes: preparation.changes.map((c) => ({ label: c.label.en, labelFr: c.label.fr, before: c.before, after: c.after })),
      dataVersion: fingerprint(preparation.version),
      confirmationCode: risk === 'critical' ? confirmationCode() : null,
      ttlSeconds: TTL_SECONDS[risk],
    });
    this.audit(caller, 'assistant_prepare', action, { risk });
    return action;
  }

  async get(caller: AssistantCaller, id: string): Promise<AssistantAction> {
    return (await this.store<{ action: AssistantAction }>(caller, 'actions.get', { id })).action;
  }

  async reject(caller: AssistantCaller, id: string): Promise<AssistantAction> {
    const res = await this.store<{ rejected: boolean; action: AssistantAction }>(caller, 'actions.reject', { id });
    if (!res.rejected) throw new ActionError(409, `This action is already ${res.action.status}.`, res.action);
    this.audit(caller, 'assistant_reject', res.action, {});
    return res.action;
  }

  async approve(caller: AssistantCaller, id: string, confirmation: string | undefined): Promise<{ action: AssistantAction; result: unknown }> {
    // Checks that must not consume the action come first.
    const sealed = await this.store<SealedAction>(caller, 'actions.get', { id, sealed: true });
    if (sealed.action.status !== 'pending') throw new ActionError(409, `This action is already ${sealed.action.status}.`, sealed.action);
    const tool = toolByName(sealed.action.tool);
    if (!tool || tool.kind !== 'write') throw new ActionError(409, 'This action is no longer available.', sealed.action);
    if (!(await this.access.allowed(caller.user, tool))) throw new ActionError(403, 'Your role may not perform this action.', sealed.action);
    if (sealed.action.risk === 'critical' && (!sealed.confirmationCode || (confirmation ?? '').toUpperCase() !== sealed.confirmationCode)) {
      throw new ActionError(400, 'Type the confirmation code shown on the action to approve it.', sealed.action);
    }

    // From here the action is spent, whatever happens: it can never be claimed again.
    const claim = await this.store<SealedAction & { claimed: boolean }>(caller, 'actions.claim', { id });
    if (!claim.claimed) throw new ActionError(409, `This action is already ${claim.action.status}.`, claim.action);

    const finish = async (status: 'executed' | 'failed' | 'stale', error?: string) =>
      (await this.store<{ action: AssistantAction }>(caller, 'actions.finish', { id, status, error })).action;

    // The stored arguments are what was shown and approved: they must be intact
    // and must still pass the tool's own validation.
    const parsed = z.object(tool.input).strict().safeParse(claim.args);
    if (!parsed.success || fingerprint(claim.args) !== claim.argsHash || riskFor(tool, claim.args) !== claim.action.risk) {
      const failed = await finish('failed', 'The prepared action failed its integrity check.');
      this.audit(caller, 'assistant_integrity_failure', failed, {});
      throw new ActionError(409, 'This action failed its integrity check and was not run.', failed);
    }

    const api = new ApiClient(caller);
    try {
      const current = await tool.prepare(api, parsed.data);
      if (fingerprint(current.version) !== claim.dataVersion) throw new StaleError();
    } catch (err) {
      const stale = await finish('stale', err instanceof StaleError ? 'The data changed after this action was prepared.' : messageOf(err));
      this.audit(caller, 'assistant_stale', stale, {});
      throw new ActionError(409, 'The data changed since this action was prepared, so it was not run. Ask again to prepare it on the current data.', stale);
    }

    try {
      const result = await tool.execute(api, parsed.data);
      const executed = await finish('executed');
      this.audit(caller, 'assistant_execute', executed, {});
      return { action: executed, result };
    } catch (err) {
      const failed = await finish('failed', messageOf(err));
      this.audit(caller, 'assistant_execute_failed', failed, { status: err instanceof ApiError ? err.status : 500 });
      throw new ActionError(err instanceof ApiError && err.status < 500 ? err.status : 502, failed.error ?? 'The action failed.', failed);
    }
  }

  /** The ai-assistant plugin, always as the caller: the user id comes from the session. */
  async store<T>(caller: AssistantCaller, operation: string, payload: Record<string, unknown>): Promise<T> {
    const res = await this.bus.request({
      targetPlugin: 'ai-assistant',
      operation,
      version: 1,
      tenantId: caller.user.tenantId,
      source: 'gateway',
      correlationId: caller.correlationId,
      payload: { ...payload, userId: caller.user.userId },
    });
    if (!res.ok) {
      const message = res.error?.message ?? 'The assistant store failed.';
      throw new ActionError(/not found/i.test(message) ? 404 : /too many/i.test(message) ? 429 : /invalid|required/i.test(message) ? 400 : 500, message);
    }
    return res.payload as T;
  }

  /** The school's audit trail: who prepared, approved, rejected what. Never the arguments. */
  private audit(caller: AssistantCaller, action: string, target: AssistantAction, details: Record<string, unknown>): void {
    this.log.info(action, { actionId: target.id, tool: target.tool, risk: target.risk, status: target.status, userId: caller.user.userId });
    void this.bus
      .request({
        targetPlugin: 'audit',
        operation: 'record',
        version: 1,
        tenantId: caller.user.tenantId,
        source: 'gateway',
        correlationId: caller.correlationId,
        payload: {
          userEmail: caller.user.impersonatorEmail ?? caller.user.email,
          action,
          entityType: 'assistant_action',
          entityId: target.id,
          details: { tool: target.tool, risk: target.risk, status: target.status, summary: target.summary, ...details },
          ip: caller.headers['X-Real-IP'] || undefined,
        },
      })
      .catch(() => undefined);
  }
}

class StaleError extends Error {}

function messageOf(err: unknown): string {
  return (err instanceof Error ? err.message : 'The action failed.').slice(0, 300);
}

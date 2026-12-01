import { Injectable } from '@nestjs/common';
import {
  AiCompleteRequest,
  AiCompleteResult,
  AiConverseRequest,
  AiConverseResult,
  AiError,
  AiExtractRequest,
  AiExtractResult,
  AiFeature,
  AiUsage,
  PluginAi,
} from '@eduscola/contracts';
import { LoggerService } from '@eduscola/bus';
import { Database } from '../database/database.service';
import { estimateCostMicroUsd } from './pricing';
import { schemaViolation, strictSchemaProblem } from './schema-check';
import { AiProvider, ProviderRequest } from './ai-provider';
import { AnthropicProvider } from './anthropic.provider';
import { MockAiProvider } from './mock.provider';

const DEFAULT_ANTHROPIC_MODEL = 'claude-haiku-5-5';
/** Room for the answer AND the model's thinking, which counts toward the limit. */
const DEFAULT_MAX_TOKENS = 4096;

function env(name: string): string {
  return (process.env[name] ?? '').trim();
}
function envInt(name: string, fallback: number, min: number, max: number): number {
  const n = Number(env(name));
  return env(name) && Number.isFinite(n) ? Math.min(max, Math.max(min, Math.floor(n))) : fallback;
}

function providerRequest(req: AiCompleteRequest): ProviderRequest {
  return { system: req.system, prompt: req.prompt, maxTokens: req.maxTokens ?? DEFAULT_MAX_TOKENS, cacheSystem: req.cacheSystem === true };
}

/**
 * A cap from the environment, in micro-dollars. Unset = the default; `off` = no
 * cap (null). Anything unparseable falls back to the default, never to "no cap".
 */
function envCapMicroUsd(name: string, fallbackUsd: number): number | null {
  const raw = env(name).toLowerCase();
  if (raw === 'off') return null;
  const n = Number(raw);
  return Math.round((raw && Number.isFinite(n) && n >= 0 ? n : fallbackUsd) * 1_000_000);
}

/** One call's metadata, written to `ai_usage` whether it succeeded or not. */
interface AiCallRecord {
  tenantId: string | null;
  userId: string | null;
  feature: AiFeature;
  provider: string;
  model: string;
  usage: AiUsage;
  status: 'ok' | AiError['code'];
  latencyMs: number;
}

/**
 * The single door to a language model. Resolves the provider from the
 * environment at call time (so a key added to the environment needs a restart,
 * not a code change, and tests can flip it), applies the timeout/retry policy,
 * enforces the monthly cap and writes one `ai_usage` row per call.
 *
 * Cap: estimated spend per school per calendar month. AI_MONTHLY_CAP_USD
 * (default 5) covers every feature; AI_IMPORT_MONTHLY_CAP_USD (default 2) covers
 * `data-import` alone; a row in `ai_tenant_limits` overrides either for one
 * school. The check runs before the call, so a single call can overshoot by its
 * own cost. Platform calls (no tenant) are logged but not capped here: the
 * backoffice assistant has its own hourly budget.
 *
 * Provider: Claude (Anthropic) only. ANTHROPIC_API_KEY enables it, AI_MODEL
 * overrides the model (default claude-haiku-5-5); no key = not configured.
 * A key of `test-mock` / `test-invalid` selects the offline mock.
 */
@Injectable()
export class AiService {
  private readonly log;
  private cached: { signature: string; provider: AiProvider } | null = null;

  constructor(
    logger: LoggerService,
    private readonly db: Database,
  ) {
    this.log = logger.forComponent('ai');
  }

  /** The AI surface for one tenant (null = the platform itself, e.g. the backoffice). */
  forTenant(tenantId: string | null): PluginAi {
    return {
      complete: (req) => this.complete(tenantId, req),
      extract: (req) => this.extract(tenantId, req),
    };
  }

  /** Which provider would serve a call right now, or null when none is configured. */
  activeProvider(): { name: string; model: string } | null {
    const p = this.resolve();
    return p ? { name: p.name, model: p.model } : null;
  }

  async complete(tenantId: string | null, req: AiCompleteRequest): Promise<AiCompleteResult> {
    return this.run(tenantId, req, async (provider) => {
      const res = await provider.complete(providerRequest(req));
      return { result: { text: res.text, provider: provider.name, model: provider.model, usage: res.usage }, usage: res.usage };
    });
  }

  async extract(tenantId: string | null, req: AiExtractRequest): Promise<AiExtractResult> {
    return this.run(tenantId, req, async (provider) => {
      const schemaProblem = strictSchemaProblem(req.tool.inputSchema);
      if (schemaProblem) {
        this.log.error('ai tool schema is not strict-compatible', { feature: req.feature, tool: req.tool.name, problem: schemaProblem });
        throw new AiError('provider_error', 'The AI request was malformed.');
      }
      const res = await provider.extract(providerRequest(req), req.tool);
      // Verified here, for every provider alike: `strict` is a vendor promise.
      const violation = schemaViolation(res.input, req.tool.inputSchema);
      if (violation) {
        this.log.warn('ai structured answer rejected', { feature: req.feature, provider: provider.name, violation });
        // The tokens were spent: keep them on the usage row.
        throw Object.assign(new AiError('invalid_output', 'The AI returned data that does not match the expected structure.'), { usage: res.usage });
      }
      return { result: { input: res.input, provider: provider.name, model: provider.model, usage: res.usage }, usage: res.usage };
    });
  }

  /**
   * One step of a tool-calling conversation (the caller runs the loop and the
   * tools). Metered and capped like every other call: one usage row per step.
   */
  async converse(tenantId: string | null, req: AiConverseRequest): Promise<AiConverseResult> {
    return this.run(tenantId, req, async (provider) => {
      const res = await provider.converse({
        system: req.system,
        messages: req.messages,
        tools: req.tools,
        maxTokens: req.maxTokens ?? DEFAULT_MAX_TOKENS,
        cacheSystem: req.cacheSystem === true,
      });
      return {
        result: { content: res.content, text: res.text, toolCalls: res.toolCalls, stopReason: res.stopReason, provider: provider.name, model: provider.model, usage: res.usage },
        usage: res.usage,
      };
    });
  }

  /** Estimated spend this calendar month, in micro-dollars (optionally one feature's). */
  async monthSpendMicroUsd(tenantId: string, feature?: AiFeature): Promise<number> {
    const rows = await this.db.controlQuery<{ spent: string }>(
      `SELECT COALESCE(SUM(cost_micro_usd), 0)::text AS spent
         FROM ai_usage
        WHERE tenant_id = $1 AND created_at >= date_trunc('month', now())
          AND ($2::text IS NULL OR feature = $2)`,
      [tenantId, feature ?? null],
    );
    return Number(rows[0]?.spent ?? 0);
  }

  /** The caps that apply to a school right now (null = uncapped), in micro-dollars. */
  async capsFor(tenantId: string): Promise<{ monthly: number | null; importMonthly: number | null }> {
    const rows = await this.db.controlQuery<{ monthly: string | null; import_monthly: string | null }>(
      `SELECT monthly_cap_micro_usd::text AS monthly, import_monthly_cap_micro_usd::text AS import_monthly
         FROM ai_tenant_limits WHERE tenant_id = $1`,
      [tenantId],
    );
    const row = rows[0];
    return {
      monthly: row?.monthly != null ? Number(row.monthly) : envCapMicroUsd('AI_MONTHLY_CAP_USD', 5),
      importMonthly: row?.import_monthly != null ? Number(row.import_monthly) : envCapMicroUsd('AI_IMPORT_MONTHLY_CAP_USD', 2),
    };
  }

  private async assertUnderCap(tenantId: string | null, feature: AiFeature): Promise<void> {
    if (tenantId === null) return;
    const caps = await this.capsFor(tenantId);
    if (caps.monthly !== null && (await this.monthSpendMicroUsd(tenantId)) >= caps.monthly) {
      throw new AiError('cap_exceeded', "This school's monthly AI budget is used up.");
    }
    if (feature === 'data-import' && caps.importMonthly !== null && (await this.monthSpendMicroUsd(tenantId, feature)) >= caps.importMonthly) {
      throw new AiError('cap_exceeded', "This school's monthly AI budget for data import is used up.");
    }
  }

  private async store(r: AiCallRecord): Promise<void> {
    await this.db.controlQuery(
      `INSERT INTO ai_usage
         (tenant_id, user_id, feature, provider, model, input_tokens, output_tokens,
          cache_read_tokens, cache_write_tokens, cost_micro_usd, status, latency_ms)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
      [
        r.tenantId, r.userId, r.feature, r.provider, r.model,
        r.usage.inputTokens, r.usage.outputTokens, r.usage.cacheReadTokens, r.usage.cacheWriteTokens,
        estimateCostMicroUsd(r.provider, r.model, r.usage), r.status, r.latencyMs,
      ],
    );
  }

  private async run<T>(
    tenantId: string | null,
    req: { feature: AiFeature; userId?: string | null },
    call: (provider: AiProvider) => Promise<{ result: T; usage: AiUsage }>,
  ): Promise<T> {
    const provider = this.resolve();
    if (!provider) throw new AiError('not_configured', 'No AI provider is configured on the server.');
    await this.assertUnderCap(tenantId, req.feature);

    const started = Date.now();
    const base = { tenantId, userId: req.userId ?? null, feature: req.feature, provider: provider.name, model: provider.model };
    try {
      const { result, usage } = await call(provider);
      await this.record({ ...base, usage, status: 'ok', latencyMs: Date.now() - started });
      return result;
    } catch (err) {
      const aiErr = err instanceof AiError ? err : new AiError('provider_error', 'The AI request failed.');
      await this.record({
        ...base,
        usage: (aiErr as AiError & { usage?: AiUsage }).usage ?? { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 },
        status: aiErr.code,
        latencyMs: Date.now() - started,
      });
      throw aiErr;
    }
  }

  /** Metering must never turn a good answer into a failure. Metadata only: no prompt, no answer. */
  private async record(record: AiCallRecord): Promise<void> {
    this.log.info('ai call', {
      feature: record.feature,
      provider: record.provider,
      model: record.model,
      status: record.status,
      inputTokens: record.usage.inputTokens,
      outputTokens: record.usage.outputTokens,
      latencyMs: record.latencyMs,
    });
    try {
      await this.store(record);
    } catch (err) {
      this.log.error('ai usage could not be recorded', { reason: (err as Error).name });
    }
  }

  private resolve(): AiProvider | null {
    const key = env('ANTHROPIC_API_KEY');
    if (!key) return null;

    const model = env('AI_MODEL') || DEFAULT_ANTHROPIC_MODEL;
    const timeoutMs = envInt('AI_TIMEOUT_MS', 60_000, 1_000, 600_000);
    const maxRetries = envInt('AI_MAX_RETRIES', 3, 0, 8);
    // Rebuild only when the configuration changes; the signature never holds the key itself.
    const signature = [model, timeoutMs, maxRetries, key.length, key.slice(-4)].join('|');
    if (this.cached?.signature === signature) return this.cached.provider;

    const provider: AiProvider =
      key === 'test-mock' || key === 'test-invalid'
        ? new MockAiProvider(key === 'test-invalid')
        : new AnthropicProvider(key, model, { timeoutMs, maxRetries });
    this.cached = { signature, provider };
    this.log.info('ai provider selected', { provider: provider.name, model: provider.model });
    return provider;
  }
}

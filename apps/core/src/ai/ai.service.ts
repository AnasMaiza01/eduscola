import { Injectable } from '@nestjs/common';
import {
  AiCompleteRequest,
  AiCompleteResult,
  AiError,
  AiExtractRequest,
  AiExtractResult,
  AiFeature,
  AiUsage,
  PluginAi,
} from '@eduscola/contracts';
import { LoggerService } from '@eduscola/bus';
import { AiProvider, ProviderRequest } from './ai-provider';
import { AnthropicProvider } from './anthropic.provider';
import { MistralProvider } from './mistral.provider';
import { MockAiProvider } from './mock.provider';

const DEFAULT_ANTHROPIC_MODEL = 'claude-haiku-5-5';
const DEFAULT_MISTRAL_MODEL = 'mistral-small-latest';
/** Room for the answer AND the model's thinking, which counts toward the limit. */
const DEFAULT_MAX_TOKENS = 4096;

function env(name: string): string {
  return (process.env[name] ?? '').trim();
}
function envInt(name: string, fallback: number, min: number, max: number): number {
  const n = Number(env(name));
  return env(name) && Number.isFinite(n) ? Math.min(max, Math.max(min, Math.floor(n))) : fallback;
}

/** What one call cost, handed to the meter whether it succeeded or not. */
export interface AiCallRecord {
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
 * and reports every call to the meter.
 *
 * Provider resolution:
 *   AI_PROVIDER=anthropic|mistral   explicit choice, wins.
 *   unset                           Anthropic when ANTHROPIC_API_KEY is set,
 *                                   else Mistral when MISTRAL_API_KEY is set
 *                                   (so deploying this code before the new key
 *                                   exists keeps the assistant working), else
 *                                   not configured.
 * A key of `test-mock` / `test-invalid` selects the offline mock.
 */
@Injectable()
export class AiService {
  private readonly log;
  private cached: { signature: string; provider: AiProvider } | null = null;

  constructor(logger: LoggerService) {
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
    return this.run(tenantId, req, async (provider, providerReq) => {
      const res = await provider.complete(providerReq);
      return { result: { text: res.text, provider: provider.name, model: provider.model, usage: res.usage }, usage: res.usage };
    });
  }

  async extract(tenantId: string | null, req: AiExtractRequest): Promise<AiExtractResult> {
    return this.run(tenantId, req, async (provider, providerReq) => {
      const res = await provider.extract(providerReq, req.tool);
      return { result: { input: res.input, provider: provider.name, model: provider.model, usage: res.usage }, usage: res.usage };
    });
  }

  /** Hook for the meter: called before a call (may throw `cap_exceeded`). */
  protected async beforeCall(_tenantId: string | null, _feature: AiFeature): Promise<void> {}
  /** Hook for the meter: called after every call, successful or not. */
  protected async afterCall(_record: AiCallRecord): Promise<void> {}

  private async run<T>(
    tenantId: string | null,
    req: AiCompleteRequest,
    call: (provider: AiProvider, providerReq: ProviderRequest) => Promise<{ result: T; usage: AiUsage }>,
  ): Promise<T> {
    const provider = this.resolve();
    if (!provider) throw new AiError('not_configured', 'No AI provider is configured on the server.');
    await this.beforeCall(tenantId, req.feature);

    const providerReq: ProviderRequest = {
      system: req.system,
      prompt: req.prompt,
      maxTokens: req.maxTokens ?? DEFAULT_MAX_TOKENS,
      cacheSystem: req.cacheSystem === true,
    };
    const started = Date.now();
    const base = { tenantId, userId: req.userId ?? null, feature: req.feature, provider: provider.name, model: provider.model };
    try {
      const { result, usage } = await call(provider, providerReq);
      await this.record({ ...base, usage, status: 'ok', latencyMs: Date.now() - started });
      return result;
    } catch (err) {
      const aiErr = err instanceof AiError ? err : new AiError('provider_error', 'The AI request failed.');
      await this.record({
        ...base,
        usage: { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 },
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
      await this.afterCall(record);
    } catch (err) {
      this.log.error('ai usage could not be recorded', { reason: (err as Error).name });
    }
  }

  private resolve(): AiProvider | null {
    const anthropicKey = env('ANTHROPIC_API_KEY');
    const mistralKey = env('MISTRAL_API_KEY');
    const explicit = env('AI_PROVIDER').toLowerCase();
    const name = explicit === 'anthropic' || explicit === 'mistral' ? explicit : anthropicKey ? 'anthropic' : mistralKey ? 'mistral' : '';
    if (!name) return null;
    const key = name === 'anthropic' ? anthropicKey : mistralKey;
    if (!key) return null;

    const model = name === 'anthropic' ? env('AI_MODEL') || DEFAULT_ANTHROPIC_MODEL : env('MISTRAL_MODEL') || DEFAULT_MISTRAL_MODEL;
    const timeoutMs = envInt('AI_TIMEOUT_MS', 60_000, 1_000, 600_000);
    const maxRetries = envInt('AI_MAX_RETRIES', 3, 0, 8);
    // Rebuild only when the configuration changes; the signature never holds the key itself.
    const signature = [name, model, timeoutMs, maxRetries, key.length, key.slice(-4)].join('|');
    if (this.cached?.signature === signature) return this.cached.provider;

    let provider: AiProvider;
    if (key === 'test-mock' || key === 'test-invalid') provider = new MockAiProvider(key === 'test-invalid');
    else if (name === 'anthropic') provider = new AnthropicProvider(key, model, { timeoutMs, maxRetries });
    else provider = new MistralProvider(key, model, { timeoutMs, maxRetries });
    this.cached = { signature, provider };
    this.log.info('ai provider selected', { provider: provider.name, model: provider.model });
    return provider;
  }
}

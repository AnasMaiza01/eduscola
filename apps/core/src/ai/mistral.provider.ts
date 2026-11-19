import { Mistral } from '@mistralai/mistralai';
import { AiError, AiUsage } from '@eduscola/contracts';
import { AiProvider, ProviderRequest, ProviderTextResult, ProviderTool, ProviderToolResult } from './ai-provider';

/** HTTP statuses worth another attempt: rate limiting and server-side failures. */
function retryable(status: number | undefined): boolean {
  return status === 408 || status === 409 || status === 429 || (status !== undefined && status >= 500);
}

function statusOf(err: unknown): number | undefined {
  const s = (err as { statusCode?: unknown })?.statusCode;
  return typeof s === 'number' ? s : undefined;
}

/**
 * Mistral behind the same interface: the fallback while the Claude switch is
 * being proven (`AI_PROVIDER=mistral`). Same request as before the provider
 * layer existed (system + user message, temperature 0.2), plus a timeout and
 * retries with exponential backoff on 429/5xx.
 */
export class MistralProvider implements AiProvider {
  readonly name = 'mistral';
  private readonly client: Mistral;

  constructor(
    apiKey: string,
    readonly model: string,
    private readonly opts: { timeoutMs: number; maxRetries: number },
  ) {
    this.client = new Mistral({ apiKey, timeoutMs: opts.timeoutMs });
  }

  async complete(req: ProviderRequest): Promise<ProviderTextResult> {
    const res = await this.withRetry(() =>
      this.client.chat.complete({
        model: this.model,
        temperature: 0.2, // grounded in the provided data, not creative
        maxTokens: req.maxTokens,
        messages: [
          { role: 'system', content: req.system },
          { role: 'user', content: req.prompt },
        ],
      }),
    );
    const content = res.choices?.[0]?.message?.content;
    // A content chunk is a string, a text chunk, or a non-text chunk (image,
    // reference); only the first two carry answer text.
    const text =
      typeof content === 'string'
        ? content
        : Array.isArray(content)
          ? content.map((c) => (typeof c === 'string' ? c : 'text' in c && typeof c.text === 'string' ? c.text : '')).join('')
          : '';
    return { text: text.trim(), usage: usageOf(res.usage) };
  }

  async extract(req: ProviderRequest, tool: ProviderTool): Promise<ProviderToolResult> {
    const res = await this.withRetry(() =>
      this.client.chat.complete({
        model: this.model,
        temperature: 0,
        maxTokens: req.maxTokens,
        messages: [
          { role: 'system', content: req.system },
          { role: 'user', content: req.prompt },
        ],
        tools: [{ type: 'function', function: { name: tool.name, description: tool.description, parameters: tool.inputSchema } }],
        toolChoice: 'any',
      }),
    );
    const call = res.choices?.[0]?.message?.toolCalls?.find((c) => c.function.name === tool.name);
    if (!call) throw new AiError('no_tool_call', 'The AI did not return structured data.');
    const args = call.function.arguments;
    let input: unknown = args;
    if (typeof args === 'string') {
      try {
        input = JSON.parse(args);
      } catch {
        throw new AiError('no_tool_call', 'The AI returned malformed structured data.');
      }
    }
    if (!input || typeof input !== 'object' || Array.isArray(input)) {
      throw new AiError('no_tool_call', 'The AI returned malformed structured data.');
    }
    return { input: input as Record<string, unknown>, usage: usageOf(res.usage) };
  }

  private async withRetry<T>(fn: () => Promise<T>): Promise<T> {
    for (let attempt = 0; ; attempt++) {
      try {
        return await fn();
      } catch (err) {
        const status = statusOf(err);
        if (attempt < this.opts.maxRetries && (retryable(status) || isNetwork(err))) {
          await new Promise((resolve) => setTimeout(resolve, Math.min(8000, 500 * 2 ** attempt)));
          continue;
        }
        throw toAiError(err, status);
      }
    }
  }
}

function isNetwork(err: unknown): boolean {
  const name = (err as { name?: unknown })?.name;
  return name === 'ConnectionError' || name === 'RequestTimeoutError';
}

function usageOf(u: { promptTokens?: number; completionTokens?: number } | undefined): AiUsage {
  return { inputTokens: u?.promptTokens ?? 0, outputTokens: u?.completionTokens ?? 0, cacheReadTokens: 0, cacheWriteTokens: 0 };
}

/** Status and class only: an SDK error message can quote the request body. */
function toAiError(err: unknown, status: number | undefined): AiError {
  if (err instanceof AiError) return err;
  if (status === 401 || status === 403) return new AiError('auth', 'The AI provider rejected the API key.');
  if (status === 429) return new AiError('rate_limited', 'The AI provider is rate limiting requests.');
  if ((err as { name?: unknown })?.name === 'RequestTimeoutError') return new AiError('timeout', 'The AI provider timed out.');
  if (status !== undefined) return new AiError('provider_error', `The AI provider returned HTTP ${status}.`);
  return new AiError('provider_error', 'The AI request failed.');
}

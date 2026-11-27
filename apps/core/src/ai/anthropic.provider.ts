import Anthropic from '@anthropic-ai/sdk';
import { AiError, AiUsage } from '@eduscola/contracts';
import { AiProvider, ProviderConverseRequest, ProviderConverseResult, ProviderRequest, ProviderTextResult, ProviderTool, ProviderToolResult } from './ai-provider';

/**
 * Claude through the official SDK.
 *
 * - No `temperature`/`top_p`/`top_k`: Claude Haiku 5.5 does not take sampling
 *   parameters, so groundedness comes from the prompt and from `effort: low`.
 * - Thinking is on by default on this model family, so the answer is read by
 *   block TYPE (a response may start with thinking blocks) and `max_tokens`
 *   leaves room for it.
 * - Timeouts and retries are the SDK's own (`maxRetries` backs off on
 *   408/409/429/5xx and connection errors); nothing is hand-rolled here.
 */
export class AnthropicProvider implements AiProvider {
  readonly name = 'anthropic';
  private readonly client: Anthropic;

  constructor(
    apiKey: string,
    readonly model: string,
    opts: { timeoutMs: number; maxRetries: number },
  ) {
    this.client = new Anthropic({ apiKey, timeout: opts.timeoutMs, maxRetries: opts.maxRetries });
  }

  async complete(req: ProviderRequest): Promise<ProviderTextResult> {
    const res = await this.send({
      model: this.model,
      max_tokens: req.maxTokens,
      system: this.system(req),
      messages: [{ role: 'user', content: req.prompt }],
      output_config: { effort: 'low' },
    });
    const text = res.content
      .map((block) => (block.type === 'text' ? block.text : ''))
      .join('')
      .trim();
    if (!text && res.stop_reason === 'max_tokens') throw new AiError('truncated', 'The AI answer was cut off before it started.');
    return { text, usage: usageOf(res.usage) };
  }

  async extract(req: ProviderRequest, tool: ProviderTool): Promise<ProviderToolResult> {
    const res = await this.send({
      model: this.model,
      max_tokens: req.maxTokens,
      system: this.system(req),
      messages: [{ role: 'user', content: req.prompt }],
      output_config: { effort: 'low' },
      // `strict` makes the API guarantee the input matches the schema. The call
      // is requested by instruction with `auto` rather than forced: several
      // current Claude models reject a forced tool_choice, and AI_MODEL is
      // configurable.
      tools: [
        {
          name: tool.name,
          description: tool.description,
          input_schema: tool.inputSchema as Anthropic.Tool.InputSchema,
          strict: true,
          ...(req.cacheSystem ? { cache_control: { type: 'ephemeral' as const } } : {}),
        },
      ],
      tool_choice: { type: 'auto', disable_parallel_tool_use: true },
    });
    if (res.stop_reason === 'max_tokens') throw new AiError('truncated', 'The AI answer was cut off before it was complete.');
    for (const block of res.content) {
      if (block.type === 'tool_use' && block.name === tool.name) {
        return { input: (block.input ?? {}) as Record<string, unknown>, usage: usageOf(res.usage) };
      }
    }
    throw new AiError('no_tool_call', 'The AI did not return structured data.');
  }

  /**
   * One step of a tool-calling conversation; the caller owns the loop and runs
   * the tools. The assistant blocks come back untouched (thinking included) so
   * the caller can replay them exactly, which the API requires while a tool
   * call is open. Tools are not `strict` (their schemas have optional fields):
   * whoever executes a call validates its input.
   */
  async converse(req: ProviderConverseRequest): Promise<ProviderConverseResult> {
    const last = req.tools.length - 1;
    const res = await this.send({
      model: this.model,
      max_tokens: req.maxTokens,
      system: this.system(req),
      messages: req.messages as unknown as Anthropic.MessageParam[],
      output_config: { effort: 'medium' },
      // Render order is tools → system → messages: one breakpoint on the last
      // tool and one on the system prompt cache the whole fixed prefix.
      tools: req.tools.map((tool, i) => ({
        name: tool.name,
        description: tool.description,
        input_schema: tool.inputSchema as Anthropic.Tool.InputSchema,
        ...(req.cacheSystem && i === last ? { cache_control: { type: 'ephemeral' as const } } : {}),
      })),
    });
    const toolCalls = res.content.flatMap((block) =>
      block.type === 'tool_use' ? [{ id: block.id, name: block.name, input: (block.input ?? {}) as Record<string, unknown> }] : [],
    );
    const text = res.content
      .map((block) => (block.type === 'text' ? block.text : ''))
      .join('')
      .trim();
    return {
      content: res.content as unknown as Array<Record<string, unknown>>,
      text,
      toolCalls: res.stop_reason === 'tool_use' ? toolCalls : [],
      stopReason: res.stop_reason === 'tool_use' ? 'tool_use' : res.stop_reason === 'max_tokens' ? 'max_tokens' : 'end',
      usage: usageOf(res.usage),
    };
  }

  private system(req: { system: string; cacheSystem: boolean }): Anthropic.TextBlockParam[] {
    return [{ type: 'text', text: req.system, ...(req.cacheSystem ? { cache_control: { type: 'ephemeral' as const } } : {}) }];
  }

  private async send(params: Anthropic.MessageCreateParamsNonStreaming): Promise<Anthropic.Message> {
    let res: Anthropic.Message;
    try {
      res = await this.client.messages.create(params);
    } catch (err) {
      throw toAiError(err);
    }
    if (res.stop_reason === 'refusal') throw new AiError('refused', 'The AI provider declined this request.');
    return res;
  }
}

function usageOf(u: Anthropic.Usage): AiUsage {
  return {
    inputTokens: u.input_tokens ?? 0,
    outputTokens: u.output_tokens ?? 0,
    cacheReadTokens: u.cache_read_input_tokens ?? 0,
    cacheWriteTokens: u.cache_creation_input_tokens ?? 0,
  };
}

/** Status and class only: an SDK error message can quote the request. */
function toAiError(err: unknown): AiError {
  if (err instanceof AiError) return err;
  if (err instanceof Anthropic.AuthenticationError || err instanceof Anthropic.PermissionDeniedError) {
    return new AiError('auth', 'The AI provider rejected the API key.');
  }
  if (err instanceof Anthropic.RateLimitError) return new AiError('rate_limited', 'The AI provider is rate limiting requests.');
  if (err instanceof Anthropic.APIConnectionTimeoutError) return new AiError('timeout', 'The AI provider timed out.');
  if (err instanceof Anthropic.APIConnectionError) return new AiError('provider_error', 'The AI provider could not be reached.');
  if (err instanceof Anthropic.APIError) return new AiError('provider_error', `The AI provider returned HTTP ${err.status ?? 'error'}.`);
  return new AiError('provider_error', 'The AI request failed.');
}

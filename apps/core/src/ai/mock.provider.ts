import { AiError } from '@eduscola/contracts';
import { AiProvider, NO_USAGE, ProviderConverseRequest, ProviderConverseResult, ProviderRequest, ProviderTextResult, ProviderTool, ProviderToolResult } from './ai-provider';

/** Rough token count for the mock's usage figures (so metering is testable offline). */
function approxTokens(text: string): number {
  return Math.ceil(text.length / 4);
}

type ExtractHandler = (req: ProviderRequest, tool: ProviderTool) => Record<string, unknown>;

/** What a scripted conversation step answers: text, tool calls, or both. */
export interface MockConverseStep {
  text?: string;
  toolCalls?: Array<{ name: string; input: Record<string, unknown> }>;
}
type ConverseHandler = (req: ProviderConverseRequest) => MockConverseStep;

/**
 * Deterministic provider for tests, no network. Selected by the API key value
 * (ANTHROPIC_API_KEY): `test-mock` echoes the prompt (so a suite
 * can assert what data reached the model), `test-invalid` simulates a provider
 * failure. Structured calls answer through a handler the suite registers.
 */
export class MockAiProvider implements AiProvider {
  readonly name = 'mock';
  readonly model = 'mock';
  private static extractHandler: ExtractHandler | null = null;

  private static converseHandler: ConverseHandler | null = null;
  private static callSeq = 0;

  constructor(private readonly failing: boolean) {}

  /** Test hook: how `converse` answers each step. Pass null to clear. */
  static setConverseHandler(handler: ConverseHandler | null): void {
    MockAiProvider.converseHandler = handler;
  }

  /** Test hook: how `extract` answers. Pass null to clear. */
  static setExtractHandler(handler: ExtractHandler | null): void {
    MockAiProvider.extractHandler = handler;
  }

  async complete(req: ProviderRequest): Promise<ProviderTextResult> {
    if (this.failing) throw new AiError('auth', 'The AI provider rejected the API key.');
    const text = `MOCK_ANSWER:\n${req.system}\n${req.prompt}`;
    return {
      text,
      usage: { ...NO_USAGE, inputTokens: approxTokens(req.system + req.prompt), outputTokens: approxTokens(text) },
    };
  }

  async extract(req: ProviderRequest, tool: ProviderTool): Promise<ProviderToolResult> {
    if (this.failing) throw new AiError('auth', 'The AI provider rejected the API key.');
    if (!MockAiProvider.extractHandler) throw new AiError('no_tool_call', 'The AI did not return structured data.');
    const input = MockAiProvider.extractHandler(req, tool);
    return {
      input,
      usage: { ...NO_USAGE, inputTokens: approxTokens(req.system + req.prompt), outputTokens: approxTokens(JSON.stringify(input)) },
    };
  }

  /** Scripted by the suite; with no script it answers in text and calls nothing. */
  async converse(req: ProviderConverseRequest): Promise<ProviderConverseResult> {
    if (this.failing) throw new AiError('auth', 'The AI provider rejected the API key.');
    const step = MockAiProvider.converseHandler?.(req) ?? { text: 'MOCK_ANSWER' };
    const toolCalls = (step.toolCalls ?? []).map((c) => ({ id: `mock_call_${++MockAiProvider.callSeq}`, name: c.name, input: c.input }));
    const text = step.text ?? '';
    const content: Array<Record<string, unknown>> = [
      ...(text ? [{ type: 'text', text }] : []),
      ...toolCalls.map((c) => ({ type: 'tool_use', id: c.id, name: c.name, input: c.input })),
    ];
    return {
      content,
      text,
      toolCalls,
      stopReason: toolCalls.length ? 'tool_use' : 'end',
      usage: { ...NO_USAGE, inputTokens: approxTokens(req.system + JSON.stringify(req.messages)), outputTokens: approxTokens(JSON.stringify(content)) },
    };
  }
}

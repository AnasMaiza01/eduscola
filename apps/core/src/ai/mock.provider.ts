import { AiError } from '@eduscola/contracts';
import { AiProvider, NO_USAGE, ProviderRequest, ProviderTextResult, ProviderTool, ProviderToolResult } from './ai-provider';

/** Rough token count for the mock's usage figures (so metering is testable offline). */
function approxTokens(text: string): number {
  return Math.ceil(text.length / 4);
}

type ExtractHandler = (req: ProviderRequest, tool: ProviderTool) => Record<string, unknown>;

/**
 * Deterministic provider for tests, no network. Selected by the API key value,
 * exactly as the Mistral hooks were: `test-mock` echoes the prompt (so a suite
 * can assert what data reached the model), `test-invalid` simulates a provider
 * failure. Structured calls answer through a handler the suite registers.
 */
export class MockAiProvider implements AiProvider {
  readonly name = 'mock';
  readonly model = 'mock';
  private static extractHandler: ExtractHandler | null = null;

  constructor(private readonly failing: boolean) {}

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
}

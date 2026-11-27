import { AiConverseMessage, AiToolCall, AiToolDefinition, AiUsage } from '@eduscola/contracts';

/** One provider call, already stripped of everything that is not sent to the vendor. */
export interface ProviderRequest {
  system: string;
  prompt: string;
  maxTokens: number;
  cacheSystem: boolean;
}

export interface ProviderTool {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
}

export interface ProviderTextResult {
  text: string;
  usage: AiUsage;
}

export interface ProviderToolResult {
  input: Record<string, unknown>;
  usage: AiUsage;
}

/** One step of a tool-calling conversation. */
export interface ProviderConverseRequest {
  system: string;
  messages: AiConverseMessage[];
  tools: AiToolDefinition[];
  maxTokens: number;
  cacheSystem: boolean;
}

export interface ProviderConverseResult {
  content: Array<Record<string, unknown>>;
  text: string;
  toolCalls: AiToolCall[];
  stopReason: 'end' | 'tool_use' | 'max_tokens';
  usage: AiUsage;
}

/**
 * A model vendor behind one interface. Implementations throw `AiError` only, and
 * never put prompt or response text in an error message.
 */
export interface AiProvider {
  readonly name: string;
  readonly model: string;
  complete(req: ProviderRequest): Promise<ProviderTextResult>;
  extract(req: ProviderRequest, tool: ProviderTool): Promise<ProviderToolResult>;
  converse(req: ProviderConverseRequest): Promise<ProviderConverseResult>;
}

export const NO_USAGE: AiUsage = { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 };
